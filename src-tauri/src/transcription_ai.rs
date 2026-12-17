use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;

const SAMPLE_RATE: usize = 16000;
const MAX_SECONDS: f64 = 7200.0;
// 8 minutes of 16 kHz mono 16-bit WAV is about 15 MB, below common 25 MB upload limits.
const CHUNK_SECONDS: usize = 480;
const DEFAULT_MODEL: &str = "scribe_v2";
const ENDPOINT: &str = "https://api.elevenlabs.io/v1/speech-to-text";
const MAX_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Default, Serialize, Deserialize, Clone)]
pub struct AiConfig {
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub model: String,
    // Read legacy direct ElevenLabs keys only. Never migrate gateway credentials.
    #[serde(default, skip_serializing)]
    pub api_key: String,
    #[serde(default)]
    pub keys: Vec<ApiKey>,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub next_key: usize,
}

fn default_mode() -> String {
    "round_robin".into()
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[derive(Default, Serialize, Deserialize, Clone)]
pub struct ApiKey {
    pub id: String,
    pub name: String,
    pub api_key: String,
    #[serde(default)]
    pub cooldown_until: u64,
    #[serde(default)]
    pub last_error: String,
}

#[derive(Deserialize)]
pub struct KeyInput {
    pub id: String,
    pub name: String,
    pub api_key: String,
}

impl AiConfig {
    fn migrated(mut self) -> Self {
        if self.provider != "elevenlabs" {
            return Self::default();
        }
        if self.keys.is_empty() && !self.api_key.trim().is_empty() {
            self.keys.push(ApiKey {
                id: "legacy".into(),
                name: "Main".into(),
                api_key: self.api_key.clone(),
                ..Default::default()
            });
        }
        self.api_key.clear();
        if self.mode.is_empty() {
            self.mode = default_mode();
        }
        self
    }
    pub fn is_configured(&self) -> bool {
        self.provider == "elevenlabs" && (!self.keys.is_empty() || !self.api_key.trim().is_empty())
    }
}

#[derive(Serialize)]
pub struct KeyStatus {
    id: String,
    name: String,
    cooldown_until: u64,
    last_error: String,
}
#[derive(Serialize)]
pub struct AiStatus {
    pub configured: bool,
    pub model: String,
    pub mode: String,
    pub has_key: bool,
    pub keys: Vec<KeyStatus>,
}

fn status_of(config: &AiConfig) -> AiStatus {
    let config = config.clone().migrated();
    AiStatus {
        configured: config.is_configured(),
        model: if config.model.is_empty() {
            DEFAULT_MODEL.into()
        } else {
            config.model.clone()
        },
        mode: if config.mode.is_empty() {
            default_mode()
        } else {
            config.mode.clone()
        },
        has_key: config.is_configured(),
        keys: config
            .keys
            .iter()
            .map(|key| KeyStatus {
                id: key.id.clone(),
                name: key.name.clone(),
                cooldown_until: key.cooldown_until,
                last_error: key.last_error.clone(),
            })
            .collect(),
    }
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("transcription.json"))
}

pub fn load(app: &tauri::AppHandle) -> Result<AiConfig, String> {
    let path = config_path(app)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str::<AiConfig>(&text)
            .map(AiConfig::migrated)
            .map_err(|_| {
                "Saved AI settings are unreadable. Clear the AI key in Settings.".to_string()
            }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(AiConfig::default()),
        Err(error) => Err(format!("Cannot read AI settings: {error}")),
    }
}

pub(super) fn store(app: &tauri::AppHandle, config: &AiConfig) -> Result<(), String> {
    let path = config_path(app)?;
    let parent = path.parent().ok_or("Invalid AI settings path")?;
    std::fs::create_dir_all(parent).map_err(|e| format!("Cannot create app data folder: {e}"))?;
    let part = path.with_extension("json.part");
    std::fs::write(
        &part,
        serde_json::to_vec(config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("Cannot save AI settings: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&part, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&part, &path).map_err(|e| format!("Cannot finish saving AI settings: {e}"))
}

#[tauri::command]
pub fn get_transcription_ai_config(app: tauri::AppHandle) -> Result<AiStatus, String> {
    Ok(status_of(&load(&app)?))
}

#[tauri::command]
pub fn save_transcription_ai_config(
    app: tauri::AppHandle,
    model: String,
    mode: String,
    keys: Vec<KeyInput>,
) -> Result<AiStatus, String> {
    let _guard = super::transcription::acquire()?;
    let config = updated_config(load(&app)?, &model, &mode, keys)?;
    store(&app, &config)?;
    Ok(status_of(&config))
}

#[tauri::command]
pub fn clear_transcription_ai_config(app: tauri::AppHandle) -> Result<AiStatus, String> {
    let _guard = super::transcription::acquire()?;
    let path = config_path(&app)?;
    match std::fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Cannot remove AI settings: {error}")),
    }
    Ok(status_of(&AiConfig::default()))
}

#[derive(Serialize)]
pub struct KeyTestResult {
    state: String,
    message: String,
}

#[tauri::command]
pub async fn test_transcription_api_key(
    app: tauri::AppHandle,
    api_key: String,
    id: String,
) -> Result<KeyTestResult, String> {
    let key = if api_key.trim().is_empty() {
        load(&app)?
            .keys
            .into_iter()
            .find(|key| key.id == id)
            .ok_or("Enter an API key or select a saved key.")?
            .api_key
    } else {
        validate_key(&api_key)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        test_key_at(&key, "https://api.elevenlabs.io/v1/user")
    })
    .await
    .map_err(|_| "API key test could not complete.".to_string())?
}

fn test_key_at(key: &str, url: &str) -> Result<KeyTestResult, String> {
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Cannot create API test client.")?;
    let response = client
        .get(url)
        .header("xi-api-key", validate_key(key)?)
        .send()
        .map_err(|_| {
            "Cannot reach ElevenLabs. Check connection and retry; key validity unknown."
        })?;
    let code = response.status().as_u16();
    let mut body = String::new();
    response
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_string(&mut body)
        .map_err(|_| "Cannot read API test response; key validity unknown.")?;
    if body.len() as u64 > MAX_RESPONSE_BYTES {
        return Err("API test response too large; key validity unknown.".into());
    }
    let data: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let reason = data
        .pointer("/detail/status")
        .and_then(Value::as_str)
        .unwrap_or("");
    let (state, message) = if code == 200 && data["user_id"].as_str().is_some() {
        ("valid", "Valid: ElevenLabs accepted this key. STT permission and available transcription quota are not verified.")
    } else if matches!(code, 401 | 403)
        && matches!(
            reason,
            "invalid_api_key" | "expired_api_key" | "revoked_api_key"
        )
    {
        (
            "invalid",
            "Invalid: API key is incorrect, expired, or revoked.",
        )
    } else if matches!(code, 401 | 403) {
        ("unknown", "Cannot verify: user-read permission missing or access denied. A restricted STT key may still work.")
    } else if code == 429 {
        (
            "unknown",
            "Cannot verify: ElevenLabs rate limit reached. Retry later.",
        )
    } else {
        ("unknown", "Cannot verify: unexpected ElevenLabs response. Retry later; key is not marked invalid.")
    };
    Ok(KeyTestResult {
        state: state.into(),
        message: message.into(),
    })
}

fn updated_config(
    config: AiConfig,
    model: &str,
    mode: &str,
    inputs: Vec<KeyInput>,
) -> Result<AiConfig, String> {
    if !matches!(mode, "round_robin" | "fallback") {
        return Err("Choose round-robin or fallback.".into());
    }
    if inputs.is_empty() || inputs.len() > 50 {
        return Err("Add between 1 and 50 API keys.".into());
    }
    let old = config.migrated();
    let mut keys: Vec<ApiKey> = Vec::new();
    for (index, input) in inputs.into_iter().enumerate() {
        let name = input.name.trim();
        if name.is_empty() || name.len() > 80 || name.chars().any(char::is_control) {
            return Err("Each key needs a name of 1–80 bytes, without control characters.".into());
        }
        let existing = old
            .keys
            .iter()
            .find(|key| !input.id.is_empty() && key.id == input.id);
        if !input.id.is_empty() && existing.is_none() {
            return Err("Unknown saved key. Reload Settings.".into());
        }
        let secret = if input.api_key.trim().is_empty() {
            existing
                .ok_or("Enter an API key for every new entry.")?
                .api_key
                .clone()
        } else {
            validate_key(&input.api_key)?
        };
        if keys.iter().any(|key| {
            key.name.eq_ignore_ascii_case(name)
                || key.api_key == secret
                || (!input.id.is_empty() && key.id == input.id)
        }) {
            return Err("Key names and API keys must be unique.".into());
        }
        let unchanged = existing.filter(|key| key.api_key == secret);
        keys.push(ApiKey {
            id: existing.map(|key| key.id.clone()).unwrap_or_else(|| {
                format!(
                    "{}-{index}",
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_nanos()
                )
            }),
            name: name.into(),
            api_key: secret,
            cooldown_until: unchanged.map_or(0, |key| key.cooldown_until),
            last_error: unchanged.map_or_else(String::new, |key| key.last_error.clone()),
        });
    }
    Ok(AiConfig {
        provider: "elevenlabs".into(),
        model: validate_model(model)?,
        keys,
        mode: mode.into(),
        next_key: old.next_key,
        ..Default::default()
    })
}

fn validate_key(input: &str) -> Result<String, String> {
    let key = input.trim();
    if key.is_empty() {
        return Err("Enter an API key.".into());
    }
    if key.len() > 4096 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("API key is not valid.".into());
    }
    Ok(key.to_string())
}

fn validate_model(input: &str) -> Result<String, String> {
    let model = if input.trim().is_empty() {
        DEFAULT_MODEL
    } else {
        input.trim()
    };
    if !matches!(
        model,
        "scribe_v1" | "scribe_v2" | "scribe_v3" | "scribe_v2_medical"
    ) {
        return Err("Choose an available ElevenLabs file transcription model.".into());
    }
    Ok(model.into())
}

fn wav_bytes(pcm: &[f32]) -> Vec<u8> {
    let data_len = (pcm.len() * 2) as u32;
    let byte_rate = (SAMPLE_RATE * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE as u32).to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for sample in pcm {
        let value = (sample.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
        out.extend_from_slice(&value.to_le_bytes());
    }
    out
}

struct RequestError {
    message: String,
    cooldown: u64,
}

fn request_chunk(
    client: &reqwest::blocking::Client,
    url: &str,
    key: &str,
    model: &str,
    pcm: &[f32],
    language: &str,
) -> Result<String, RequestError> {
    use reqwest::blocking::multipart::{Form, Part};
    let send = || -> Result<_, String> {
        let file = Part::bytes(wav_bytes(pcm))
            .file_name("audio.wav")
            .mime_str("audio/wav")
            .map_err(|e| e.to_string())?;
        let mut form = Form::new()
            .part("file", file)
            .text("model_id", validate_model(model)?)
            .text("timestamps_granularity", "word")
            .text("tag_audio_events", "false");
        if language != "auto" {
            form = form.text("language_code", language.to_string());
        }
        client
            .post(url)
            .header("xi-api-key", validate_key(key)?)
            .multipart(form)
            .send()
            .map_err(|_| "ElevenLabs connection failed or timed out.".into())
    };
    let response = send().map_err(|message| RequestError {
        message,
        cooldown: 30,
    })?;
    let status = response.status();
    let retry_after = response
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    let mut body = String::new();
    response
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_string(&mut body)
        .map_err(|_| RequestError {
            message: "Cannot read ElevenLabs response.".into(),
            cooldown: 30,
        })?;
    if body.len() as u64 > MAX_RESPONSE_BYTES {
        return Err(RequestError {
            message: "ElevenLabs response is too large.".into(),
            cooldown: 60,
        });
    }
    if !status.is_success() {
        let lower = body.to_ascii_lowercase();
        let quota = [
            "quota_exceeded",
            "insufficient_credits",
            "credit_balance",
            "insufficient_credit",
        ]
        .iter()
        .any(|s| lower.contains(s));
        let seconds = if quota || matches!(status.as_u16(), 401 | 402 | 403) {
            3600
        } else if status.as_u16() == 429 {
            60
        } else {
            30
        };
        // Keep only safe categories; provider errors may echo credentials or request content.
        let message = format!(
            "HTTP {}: {}",
            status.as_u16(),
            if quota {
                "quota exhausted"
            } else if status.as_u16() == 429 {
                "rate limited"
            } else if matches!(status.as_u16(), 401 | 403) {
                "key rejected or permission denied"
            } else {
                "ElevenLabs request failed"
            }
        );
        return Err(RequestError {
            message,
            cooldown: retry_after.unwrap_or(0).max(seconds),
        });
    }
    Ok(body)
}

fn select_key(config: &AiConfig, tried: &[bool], at: u64) -> Option<usize> {
    let len = config.keys.len();
    let start = if config.mode == "fallback" {
        0
    } else {
        config.next_key % len.max(1)
    };
    (0..len)
        .map(|step| (start + step) % len)
        .find(|&i| !tried[i] && config.keys[i].cooldown_until <= at)
}

fn request_with_pool(
    config: &mut AiConfig,
    mut request: impl FnMut(&str) -> Result<String, RequestError>,
    mut persist: impl FnMut(&AiConfig) -> Result<(), String>,
    mut report: impl FnMut(String),
) -> Result<String, String> {
    let mut tried = vec![false; config.keys.len()];
    while let Some(index) = select_key(config, &tried, now()) {
        tried[index] = true;
        config.next_key = (index + 1) % config.keys.len();
        report(format!("Using ElevenLabs key: {}", config.keys[index].name));
        match request(&config.keys[index].api_key) {
            Ok(body) => {
                config.keys[index].cooldown_until = 0;
                config.keys[index].last_error.clear();
                persist(config)?;
                return Ok(body);
            }
            Err(error) => {
                let key = &mut config.keys[index];
                key.cooldown_until = now().saturating_add(error.cooldown.max(1));
                key.last_error = error.message;
                report(format!(
                    "{}: {}. Cooling down; trying next active key.",
                    key.name, key.last_error
                ));
                persist(config)?;
            }
        }
    }
    let wait = config
        .keys
        .iter()
        .map(|key| key.cooldown_until.saturating_sub(now()))
        .min()
        .unwrap_or(0);
    Err(format!("No active ElevenLabs API keys. All keys are cooling down; retry in {wait} seconds. Existing lyrics kept. Check key status in Settings."))
}

fn language_of(value: &Value) -> String {
    for key in ["language", "language_code"] {
        if let Some(language) = value[key].as_str().filter(|text| !text.is_empty()) {
            return language.to_string();
        }
    }
    value["languages"]
        .as_array()
        .and_then(|list| list.first())
        .and_then(|entry| entry["code"].as_str())
        .unwrap_or("")
        .to_string()
}

// ponytail: strip square-bracket annotations and typed events, not sung parentheses.
fn lyric_text(text: &str, in_annotation: &mut bool) -> String {
    let mut clean = String::new();
    for ch in text.chars() {
        match ch {
            '[' => *in_annotation = true,
            ']' => *in_annotation = false,
            _ if !*in_annotation => clean.push(ch),
            _ => {}
        }
    }
    clean.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_lyric(entry: &Value) -> bool {
    entry["type"].as_str().is_none_or(|kind| kind == "word")
}

fn words_with_offset(
    words: Option<&Vec<Value>>,
    offset: f64,
    chunk_duration: f64,
    fallback: f64,
) -> Vec<Value> {
    let mut in_annotation = false;
    words
        .into_iter()
        .flatten()
        .filter_map(|word| {
            if !is_lyric(word) {
                return None;
            }
            let text = lyric_text(
                word["word"].as_str().or_else(|| word["text"].as_str())?,
                &mut in_annotation,
            );
            if text.is_empty() {
                return None;
            }
            let start = word["start"]
                .as_f64()
                .unwrap_or(fallback)
                .clamp(0.0, chunk_duration);
            let end = word["end"]
                .as_f64()
                .unwrap_or(start)
                .clamp(start, chunk_duration);
            Some(json!({
                "word": text,
                "start": start + offset,
                "end": end + offset,
            }))
        })
        .collect()
}

fn segments_from_list(list: &[Value], offset: f64, chunk_duration: f64) -> (Vec<Value>, bool) {
    let mut segments = Vec::new();
    for segment in list {
        if !is_lyric(segment) {
            continue;
        }
        let text = lyric_text(segment["text"].as_str().unwrap_or(""), &mut false);
        if text.is_empty() {
            continue;
        }
        let start = segment["start"]
            .as_f64()
            .unwrap_or(0.0)
            .clamp(0.0, chunk_duration);
        let end = segment["end"]
            .as_f64()
            .unwrap_or(start + 1.0)
            .clamp(start, chunk_duration);
        let words = words_with_offset(segment["words"].as_array(), offset, chunk_duration, start);
        segments.push(json!({
            "start": start + offset,
            "end": end + offset,
            "text": text,
            "words": words,
        }));
    }
    let timed = !segments.is_empty();
    (segments, timed)
}

struct Line {
    text: String,
    start: f64,
    end: f64,
    words: Vec<Value>,
}

impl Line {
    fn new(start: f64) -> Self {
        Self {
            text: String::new(),
            start,
            end: start,
            words: Vec::new(),
        }
    }

    fn push(&mut self, word: &str, start: f64, end: f64, value: Value) {
        if !self.text.is_empty() {
            self.text.push(' ');
        }
        self.text.push_str(word);
        self.start = self.start.min(start);
        self.end = self.end.max(end);
        self.words.push(value);
    }

    fn phrase_ends(&self) -> bool {
        self.text.ends_with(['.', '!', '?', ';', ':'])
    }

    fn into_segment(self, offset: f64) -> Value {
        json!({
            "start": self.start + offset,
            "end": self.end + offset,
            "text": self.text,
            "words": self.words,
        })
    }
}

/// Preserve sung order and word timings; split at phrase pauses, not character counts.
/// ponytail: timing/punctuation heuristics cannot classify verse, chorus, bridge or rhyme.
fn segments_from_words(list: &[Value], offset: f64, chunk_duration: f64) -> Vec<Value> {
    let mut segments = Vec::new();
    let mut line: Option<Line> = None;
    let mut in_annotation = false;
    for entry in list {
        if !is_lyric(entry) {
            continue;
        }
        let word = lyric_text(
            entry["word"]
                .as_str()
                .or_else(|| entry["text"].as_str())
                .unwrap_or(""),
            &mut in_annotation,
        );
        if word.is_empty() {
            continue;
        }
        let start = entry["start"]
            .as_f64()
            .unwrap_or(0.0)
            .clamp(0.0, chunk_duration);
        let end = entry["end"]
            .as_f64()
            .unwrap_or(start)
            .clamp(start, chunk_duration);
        let should_break = line.as_ref().is_some_and(|current| {
            let pause = start - current.end;
            pause >= 0.65
                || (pause >= 0.25 && current.phrase_ends())
                || (pause >= 0.35 && start - current.start >= 8.0)
        });
        if should_break {
            if let Some(done) = line.take() {
                segments.push(done.into_segment(offset));
            }
        }
        let value = json!({ "word": word, "start": start + offset, "end": end + offset });
        line.get_or_insert_with(|| Line::new(start))
            .push(&word, start, end, value);
    }
    if let Some(done) = line.take() {
        segments.push(done.into_segment(offset));
    }
    segments
}

fn parse_chunk(
    body: &str,
    offset: f64,
    chunk_duration: f64,
) -> Result<(Vec<Value>, String, bool), String> {
    let value: Value =
        serde_json::from_str(body).map_err(|e| format!("AI returned an invalid response: {e}"))?;
    let language = language_of(&value);
    if let Some(list) = value["segments"].as_array() {
        let (segments, timed) = segments_from_list(list, offset, chunk_duration);
        if !segments.is_empty() {
            return Ok((segments, language, timed));
        }
    }
    // ElevenLabs Scribe and compatible gateways render segments into
    // `additional_formats[].content` as a JSON string.
    if let Some(formats) = value["additional_formats"].as_array() {
        for format in formats {
            let tag = format["format"]
                .as_str()
                .or_else(|| format["requested_format"].as_str())
                .unwrap_or("");
            if tag != "segmented_json" && tag != "seg_json" {
                continue;
            }
            let Some(content) = format["content"].as_str() else {
                continue;
            };
            let Ok(inner) = serde_json::from_str::<Value>(content) else {
                continue;
            };
            let list = inner
                .as_array()
                .cloned()
                .or_else(|| inner["segments"].as_array().cloned());
            if let Some(list) = list {
                let (segments, timed) = segments_from_list(&list, offset, chunk_duration);
                if !segments.is_empty() {
                    return Ok((segments, language, timed));
                }
            }
            if let Some(list) = inner["words"].as_array() {
                let segments = segments_from_words(list, offset, chunk_duration);
                if !segments.is_empty() {
                    return Ok((segments, language, true));
                }
            }
        }
    }
    if let Some(list) = value["words"].as_array() {
        let segments = segments_from_words(list, offset, chunk_duration);
        if !segments.is_empty() {
            return Ok((segments, language, true));
        }
    }
    if let Some(text) = value["text"]
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    {
        return Ok((
            vec![json!({
                "start": offset,
                "end": offset + chunk_duration,
                "text": text,
                "words": [],
            })],
            language,
            false,
        ));
    }
    Ok((Vec::new(), language, false))
}

pub fn transcribe(
    config: &AiConfig,
    pcm: &[f32],
    language: &str,
    mut report: impl FnMut(String),
    persist: impl FnMut(&AiConfig) -> Result<(), String>,
) -> Result<String, String> {
    if !config.is_configured() {
        return Err("Save ElevenLabs API keys in Settings.".into());
    }
    transcribe_at(config, pcm, language, &mut report, ENDPOINT, persist)
}

fn transcribe_at(
    config: &AiConfig,
    pcm: &[f32],
    language: &str,
    mut report: impl FnMut(String),
    url: &str,
    mut persist: impl FnMut(&AiConfig) -> Result<(), String>,
) -> Result<String, String> {
    let mut config = config.clone().migrated();
    if !config.is_configured() {
        return Err(
            "Save ElevenLabs API keys in Settings. Local transcription is not available.".into(),
        );
    }
    let duration = pcm.len() as f64 / SAMPLE_RATE as f64;
    if pcm.is_empty() || duration > MAX_SECONDS {
        return Err("Audio must be nonempty and at most 2 hours long.".into());
    }
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| format!("Cannot create AI client: {e}"))?;
    let chunk_samples = CHUNK_SECONDS * SAMPLE_RATE;
    let total_chunks = pcm.len().div_ceil(chunk_samples);
    let mut segments = Vec::new();
    let mut detected_language = String::new();
    let mut timed_chunks = 0usize;
    for (index, chunk) in pcm.chunks(chunk_samples).enumerate() {
        report(format!(
            "Sending audio to AI ({}/{})...",
            index + 1,
            total_chunks
        ));
        let chunk_duration = chunk.len() as f64 / SAMPLE_RATE as f64;
        let offset = index as f64 * CHUNK_SECONDS as f64;
        let model = config.model.clone();
        let response = request_with_pool(
            &mut config,
            |key| {
                let body = request_chunk(&client, url, key, &model, chunk, language)?;
                match parse_chunk(&body, offset, chunk_duration) {
                    Ok((_, _, true)) => Ok(body),
                    _ => Err(RequestError {
                        message: "Response missing valid timestamps.".into(),
                        cooldown: 60,
                    }),
                }
            },
            &mut persist,
            &mut report,
        )?;
        let (chunk_segments, chunk_language, timed) =
            parse_chunk(&response, offset, chunk_duration)?;
        if timed {
            timed_chunks += 1;
        }
        if detected_language.is_empty() && !chunk_language.is_empty() {
            detected_language = chunk_language;
        }
        segments.extend(chunk_segments);
    }
    if segments.is_empty() {
        return Err(
            "No lyrics detected. Existing lyrics kept. Try another model or language.".into(),
        );
    }
    if timed_chunks != total_chunks {
        return Err(
            "AI returned text without timestamps. Existing lyrics kept. Retry with a Scribe model."
                .into(),
        );
    }
    let language = if detected_language.is_empty() {
        "unknown"
    } else {
        detected_language.as_str()
    };
    serde_json::to_string(&json!({
        "language": language,
        "duration": duration,
        "device": "ai",
        "model": config.model.clone(),
        "segments": segments,
    }))
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_annotations_and_audio_events_but_keeps_sung_words() {
        let body = json!({"words": [
            {"text":"[jeda]", "start":0, "end":1},
            {"text":"[instrument", "start":1, "end":2},
            {"text":"music]", "start":2, "end":3},
            {"text":"laughter", "type":"audio_event", "start":3, "end":4},
            {"text":"Aku", "type":"word", "start":5, "end":6},
            {"text":"(oh)", "type":"word", "start":6, "end":7}
        ]})
        .to_string();
        let (segments, _, timed) = parse_chunk(&body, 0.0, 10.0).unwrap();
        assert!(timed);
        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0]["text"], "Aku (oh)");
        assert_eq!(segments[0]["start"], 5.0);
        assert_eq!(segments[0]["words"].as_array().unwrap().len(), 2);
        let (segments, _, _) = parse_chunk(
            &json!({"segments":[
                {"text":"[instrumental]", "start":0, "end":2},
                {"text":"Halo [jeda] dunia", "start":3, "end":5}
            ]})
            .to_string(),
            0.0,
            10.0,
        )
        .unwrap();
        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0]["text"], "Halo dunia");
    }

    #[test]
    fn phrase_boundaries_preserve_order_and_do_not_cut_at_character_limit() {
        let words = json!([
            {"text":"Kalimat panjang yang masih dinyanyikan", "start":0.0, "end":1.0},
            {"text":"dalam satu frasa tanpa dipotong", "start":1.1, "end":2.0},
            {"text":"Chorus dimulai", "start":2.7, "end":3.5},
            {"text":"tetap di urutan aslinya.", "start":3.6, "end":4.5},
            {"text":"Bridge berikutnya", "start":4.8, "end":5.5}
        ]);
        let segments = segments_from_words(words.as_array().unwrap(), 10.0, 20.0);
        assert_eq!(segments.len(), 3);
        assert_eq!(
            segments[0]["text"],
            "Kalimat panjang yang masih dinyanyikan dalam satu frasa tanpa dipotong"
        );
        assert_eq!(
            segments[1]["text"],
            "Chorus dimulai tetap di urutan aslinya."
        );
        assert_eq!(segments[2]["text"], "Bridge berikutnya");
        let output_words: Vec<_> = segments
            .iter()
            .flat_map(|s| s["words"].as_array().unwrap())
            .map(|w| {
                (
                    w["word"].as_str().unwrap().to_string(),
                    w["start"].as_f64().unwrap(),
                )
            })
            .collect();
        let original_words: Vec<_> = words
            .as_array()
            .unwrap()
            .iter()
            .map(|w| {
                (
                    w["text"].as_str().unwrap().to_string(),
                    w["start"].as_f64().unwrap() + 10.0,
                )
            })
            .collect();
        assert_eq!(output_words, original_words);
    }

    #[test]
    fn validates_keys_and_models() {
        assert_eq!(validate_key("  sk-test  ").unwrap(), "sk-test");
        assert!(validate_key("").is_err());
        assert!(validate_key("bad key").is_err());
        assert_eq!(validate_model("").unwrap(), DEFAULT_MODEL);
        for model in ["scribe_v1", "scribe_v2", "scribe_v3", "scribe_v2_medical"] {
            assert_eq!(validate_model(model).unwrap(), model);
        }
        assert!(validate_model("whisper-1").is_err());
        assert!(validate_model("scribe_v2_realtime").is_err());
        assert!(!AiConfig {
            provider: "openai".into(),
            api_key: "old-key".into(),
            ..Default::default()
        }
        .is_configured());
    }

    #[test]
    fn requires_elevenlabs_key_and_never_returns_it() {
        let config = AiConfig::default();
        assert!(transcribe(&config, &[0.0], "auto", |_| {}, |_| Ok(()))
            .unwrap_err()
            .contains("API key"));
        let config = AiConfig {
            provider: "elevenlabs".into(),
            api_key: "secret-test-key".into(),
            model: DEFAULT_MODEL.into(),
            ..Default::default()
        };
        let status = serde_json::to_string(&status_of(&config)).unwrap();
        assert!(!status.contains("secret-test-key"));
        assert!(!status.contains("old-gateway"));
        assert!(status.contains("Main"));
    }

    #[test]
    fn writes_pcm_as_16_bit_wav() {
        let wav = wav_bytes(&[0.0, 1.0, -1.0]);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 16000);
        assert_eq!(u16::from_le_bytes(wav[22..24].try_into().unwrap()), 1);
        assert_eq!(wav.len(), 44 + 6);
    }

    #[test]
    fn parses_segments_with_offsets_and_words() {
        let body = r#"{"text":"Hello world","language":"english","segments":[{"start":0.2,"end":1.2,"text":" Hello world ","words":[{"word":" Hello","start":0.2,"end":0.6},{"word":" world","start":0.6,"end":1.2}]}]}"#;
        let (segments, language, timed) = parse_chunk(body, 480.0, 5.0).unwrap();
        assert!(timed);
        assert_eq!(language, "english");
        assert_eq!(segments.len(), 1);
        assert!((segments[0]["start"].as_f64().unwrap() - 480.2).abs() < 1e-6);
        assert!((segments[0]["end"].as_f64().unwrap() - 481.2).abs() < 1e-6);
        assert_eq!(segments[0]["text"], "Hello world");
        assert_eq!(segments[0]["words"][0]["word"], "Hello");
        assert!((segments[0]["words"][1]["start"].as_f64().unwrap() - 480.6).abs() < 1e-6);
    }

    #[test]
    fn falls_back_to_text_without_segments() {
        let (segments, _, timed) = parse_chunk(r#"{"text":"Only text"}"#, 0.0, 3.0).unwrap();
        assert!(!timed);
        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0]["text"], "Only text");
        assert_eq!(segments[0]["end"], 3.0);
    }

    #[test]
    fn clamps_out_of_range_timestamps() {
        let body = r#"{"segments":[{"start":-2,"end":99,"text":"Hi","words":[{"word":"Hi","start":-1,"end":50}]}]}"#;
        let (segments, _, timed) = parse_chunk(body, 0.0, 4.0).unwrap();
        assert!(timed);
        assert_eq!(segments[0]["start"], 0.0);
        assert_eq!(segments[0]["end"], 4.0);
        assert_eq!(segments[0]["words"][0]["end"], 4.0);
    }

    #[test]
    fn parses_top_level_words_into_lines() {
        let body = r#"{"text":"Hello world. Next line","language_code":"eng","words":[{"text":"Hello","start":0.1,"end":0.4},{"text":"world.","start":0.4,"end":0.9},{"text":"Next","start":2.5,"end":2.8},{"text":"line","start":2.8,"end":3.1}]}"#;
        let (segments, language, timed) = parse_chunk(body, 480.0, 5.0).unwrap();
        assert!(timed);
        assert_eq!(language, "eng");
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0]["text"], "Hello world.");
        assert_eq!(segments[1]["text"], "Next line");
        assert!((segments[1]["start"].as_f64().unwrap() - 482.5).abs() < 1e-6);
        assert_eq!(segments[0]["words"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn parses_segmented_json_additional_formats() {
        let content = r#"[{"text":"Hi there","start":0.2,"end":1.1}]"#;
        let body = serde_json::json!({
            "text": "Hi there",
            "language_code": "eng",
            "additional_formats": [{ "format": "segmented_json", "content": content }],
        })
        .to_string();
        let (segments, language, timed) = parse_chunk(&body, 0.0, 4.0).unwrap();
        assert!(timed);
        assert_eq!(language, "eng");
        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0]["text"], "Hi there");
        assert!((segments[0]["end"].as_f64().unwrap() - 1.1).abs() < 1e-6);
    }

    #[test]
    fn key_test_classifies_auth_without_exposing_response_or_following_redirects() {
        use std::io::Write as _;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/user", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (code, body) in [
                (
                    "200 OK",
                    r#"{"user_id":"id","email":"private@example.com"}"#,
                ),
                (
                    "401 Unauthorized",
                    r#"{"detail":{"status":"invalid_api_key","message":"secret-test"}}"#,
                ),
                (
                    "401 Unauthorized",
                    r#"{"detail":{"status":"missing_permissions"}}"#,
                ),
                ("429 Too Many Requests", "{}"),
                ("302 Found", "{}"),
                ("200 OK", "not json"),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut headers = Vec::new();
                let mut buf = [0; 2048];
                while !headers.windows(4).any(|w| w == b"\r\n\r\n") {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    headers.extend_from_slice(&buf[..n]);
                }
                let request = String::from_utf8_lossy(&headers).to_ascii_lowercase();
                assert!(request.starts_with("get /v1/user "));
                assert!(request.contains("xi-api-key: secret-test"));
                write!(stream, "HTTP/1.1 {code}\r\nLocation: http://127.0.0.1:1/never\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        for expected in [
            "valid", "invalid", "unknown", "unknown", "unknown", "unknown",
        ] {
            let result = test_key_at("secret-test", &url).unwrap();
            assert_eq!(result.state, expected);
            let serialized = serde_json::to_string(&result).unwrap();
            assert!(!serialized.contains("secret-test"));
            assert!(!serialized.contains("private@example.com"));
        }
        server.join().unwrap();
    }

    fn pool() -> AiConfig {
        updated_config(
            AiConfig::default(),
            "scribe_v2",
            "round_robin",
            vec![
                KeyInput {
                    id: "".into(),
                    name: "Main".into(),
                    api_key: "key-one".into(),
                },
                KeyInput {
                    id: "".into(),
                    name: "Backup".into(),
                    api_key: "key-two".into(),
                },
            ],
        )
        .unwrap()
    }

    #[test]
    fn pool_rotates_falls_back_skips_cooldowns_and_persists() {
        let mut config = pool();
        let mut used = Vec::new();
        for _ in 0..3 {
            request_with_pool(
                &mut config,
                |key| {
                    used.push(key.to_string());
                    Ok("ok".into())
                },
                |_| Ok(()),
                |_| {},
            )
            .unwrap();
        }
        assert_eq!(used, ["key-one", "key-two", "key-one"]);
        config.mode = "fallback".into();
        let mut snapshots = Vec::new();
        used.clear();
        request_with_pool(
            &mut config,
            |key| {
                used.push(key.to_string());
                if key == "key-one" {
                    Err(RequestError {
                        message: "HTTP 429: rate limited".into(),
                        cooldown: 120,
                    })
                } else {
                    Ok("ok".into())
                }
            },
            |config| {
                snapshots.push(serde_json::to_string(config).unwrap());
                Ok(())
            },
            |_| {},
        )
        .unwrap();
        assert_eq!(used, ["key-one", "key-two"]);
        assert!(config.keys[0].cooldown_until >= now() + 119);
        let restored: AiConfig = serde_json::from_str(snapshots.last().unwrap()).unwrap();
        assert_eq!(select_key(&restored, &[false, false], now()), Some(1));
        assert_eq!(
            select_key(&restored, &[false, false], restored.keys[0].cooldown_until),
            Some(0)
        );
        assert_eq!(select_key(&restored, &[false, true], now()), None);
        let safe = serde_json::to_string(&status_of(&restored)).unwrap();
        assert!(!safe.contains("key-one") && !safe.contains("key-two"));
        let mut attempts = 0;
        let error = request_with_pool(
            &mut config,
            |_| {
                attempts += 1;
                Err(RequestError {
                    message: "quota exhausted".into(),
                    cooldown: 3600,
                })
            },
            |_| Ok(()),
            |_| {},
        )
        .unwrap_err();
        assert_eq!(attempts, 1);
        assert!(error.contains("No active"));
        request_with_pool(
            &mut config,
            |_| panic!("cooldown key retried"),
            |_| Ok(()),
            |_| {},
        )
        .unwrap_err();
    }

    #[test]
    fn pool_settings_validate_and_migrate_without_leaking_or_resetting_cooldown() {
        let mut old = pool();
        old.keys[0].cooldown_until = now() + 100;
        let inputs = old
            .keys
            .iter()
            .map(|key| KeyInput {
                id: key.id.clone(),
                name: key.name.clone(),
                api_key: "".into(),
            })
            .collect();
        let saved = updated_config(old.clone(), "scribe_v2", "fallback", inputs).unwrap();
        assert_eq!(saved.keys[0].cooldown_until, old.keys[0].cooldown_until);
        assert_eq!(saved.keys[0].api_key, "key-one");
        let replaced = updated_config(
            old,
            "scribe_v2",
            "fallback",
            vec![KeyInput {
                id: saved.keys[0].id.clone(),
                name: "New".into(),
                api_key: "changed-key".into(),
            }],
        )
        .unwrap();
        assert_eq!(replaced.keys[0].cooldown_until, 0);
        assert!(updated_config(pool(), "scribe_v2", "invalid", vec![]).is_err());
        assert!(updated_config(
            pool(),
            "scribe_v2",
            "fallback",
            vec![KeyInput {
                id: "unknown".into(),
                name: "test".into(),
                api_key: "".into()
            }]
        )
        .is_err());
        assert!(updated_config(
            pool(),
            "scribe_v2",
            "fallback",
            vec![
                KeyInput {
                    id: "".into(),
                    name: "One".into(),
                    api_key: "same".into()
                },
                KeyInput {
                    id: "".into(),
                    name: "Two".into(),
                    api_key: "same".into()
                },
            ]
        )
        .is_err());
        let legacy = AiConfig {
            provider: "elevenlabs".into(),
            api_key: "legacy-secret".into(),
            ..Default::default()
        }
        .migrated();
        assert_eq!(legacy.keys[0].api_key, "legacy-secret");
        assert!(legacy.api_key.is_empty());
        let gateway = AiConfig {
            provider: "openai".into(),
            api_key: "gateway-secret".into(),
            ..Default::default()
        }
        .migrated();
        assert!(!gateway.is_configured());
        assert!(gateway.keys.is_empty());
    }

    #[test]
    fn http_errors_and_missing_timestamps_cool_down_then_use_active_key() {
        use std::io::Write as _;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/v1/speech-to-text",
            listener.local_addr().unwrap()
        );
        let server = std::thread::spawn(move || {
            let replies = [
                (
                    "429 Too Many Requests",
                    r#"{"detail":{"status":"rate_limit_exceeded"}}"#,
                ),
                (
                    "402 Payment Required",
                    r#"{"detail":{"status":"quota_exceeded"}}"#,
                ),
                (
                    "401 Unauthorized",
                    r#"{"detail":{"status":"invalid_api_key"}}"#,
                ),
                ("200 OK", r#"{"text":"no sync"}"#),
                (
                    "200 OK",
                    r#"{"words":[{"text":"Halo","start":0.0,"end":0.1}]}"#,
                ),
            ];
            for (index, (status, payload)) in replies.iter().enumerate() {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut data = Vec::new();
                let mut buffer = [0; 8192];
                let header_end = loop {
                    let n = stream.read(&mut buffer).unwrap();
                    assert!(n > 0);
                    data.extend_from_slice(&buffer[..n]);
                    if let Some(i) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        break i + 4;
                    }
                };
                let headers = String::from_utf8_lossy(&data[..header_end]).to_ascii_lowercase();
                assert!(headers.contains(&format!("xi-api-key: secret-{index}")));
                let length: usize = headers
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .unwrap()
                    .trim()
                    .parse()
                    .unwrap();
                while data.len() < header_end + length {
                    let n = stream.read(&mut buffer).unwrap();
                    assert!(n > 0);
                    data.extend_from_slice(&buffer[..n]);
                }
                write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nRetry-After: 120\r\nConnection: close\r\n\r\n{payload}", payload.len()).unwrap();
            }
        });
        let config = updated_config(
            AiConfig::default(),
            "scribe_v2",
            "fallback",
            (0..5)
                .map(|i| KeyInput {
                    id: "".into(),
                    name: format!("Key {i}"),
                    api_key: format!("secret-{i}"),
                })
                .collect(),
        )
        .unwrap();
        let mut saved = config.clone();
        let result = transcribe_at(
            &config,
            &[0.0; 1600],
            "auto",
            |_| {},
            &url,
            |state| {
                saved = state.clone();
                Ok(())
            },
        )
        .unwrap();
        server.join().unwrap();
        assert!(result.contains("Halo"));
        assert!(saved.keys[0].cooldown_until >= now() + 119);
        assert!(saved.keys[1].cooldown_until >= now() + 3599);
        assert!(saved.keys[2].cooldown_until >= now() + 3599);
        assert!(saved.keys[3].cooldown_until >= now() + 59);
        assert_eq!(saved.keys[4].cooldown_until, 0);
        assert_eq!(select_key(&saved, &[false; 5], now()), Some(4));
        let status = serde_json::to_string(&status_of(&saved)).unwrap();
        assert!(!status.contains("secret-"));
    }

    #[test]
    fn transcribes_against_elevenlabs_native_api() {
        use std::io::Write as _;
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut data = Vec::new();
            let mut buffer = [0u8; 8192];
            let header_end = loop {
                let count = stream.read(&mut buffer).unwrap();
                data.extend_from_slice(&buffer[..count]);
                if let Some(position) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                    break position + 4;
                }
            };
            let head = String::from_utf8_lossy(&data[..header_end]).to_string();
            let headers = head.to_ascii_lowercase();
            let length: usize = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length:"))
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            while data.len() < header_end + length {
                let count = stream.read(&mut buffer).unwrap();
                data.extend_from_slice(&buffer[..count]);
            }
            let body = String::from_utf8_lossy(&data[header_end..header_end + length]).to_string();
            let payload = r#"{"text":"Halo dunia","language_code":"ind","words":[{"text":"Halo","start":0.1,"end":0.4},{"text":"dunia","start":0.4,"end":0.9}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                payload.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            (head, body)
        });
        let config = AiConfig {
            provider: "elevenlabs".into(),
            model: "scribe_v2".into(),
            api_key: "el-key".into(),
            ..Default::default()
        };
        let result = transcribe_at(
            &config,
            &vec![0.25f32; SAMPLE_RATE],
            "id",
            |_| {},
            &format!("http://127.0.0.1:{port}/v1/speech-to-text"),
            |_| Ok(()),
        )
        .unwrap();
        let (head, body) = server.join().unwrap();
        assert!(head.starts_with("POST /v1/speech-to-text "), "{head}");
        assert!(head.to_ascii_lowercase().contains("xi-api-key: el-key"));
        assert!(!head.to_ascii_lowercase().contains("authorization:"));
        assert!(body.contains("name=\"model_id\""));
        assert!(body.contains("name=\"timestamps_granularity\""));
        assert!(body.contains("name=\"tag_audio_events\"\r\n\r\nfalse"));
        assert!(body.contains("name=\"language_code\""));
        assert!(!body.contains("name=\"response_format\""));
        assert!(
            !body.contains("name=\"transcript_edit\""),
            "No paid transcript editing"
        );
        let value: Value = serde_json::from_str(&result).unwrap();
        assert_eq!(value["device"], "ai");
        assert_eq!(value["language"], "ind");
        assert_eq!(value["segments"][0]["text"], "Halo dunia");
        assert_eq!(value["segments"][0]["words"].as_array().unwrap().len(), 2);
    }
}
