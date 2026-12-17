use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Emitter;

static RUNNING: AtomicBool = AtomicBool::new(false);
pub(super) struct RunningGuard;
pub(super) fn acquire() -> Result<RunningGuard, String> {
    RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Relaxed)
        .map(|_| RunningGuard)
        .map_err(|_| "Transcription or settings update is running. Wait for it to finish.".into())
}
impl Drop for RunningGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::Release);
    }
}

pub fn parse_pcm(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.is_empty() || bytes.len() % 4 != 0 || bytes.len() > 16000 * 4 * 7200 {
        return Err("Audio must be nonempty mono float32 PCM at 16 kHz, at most 2 hours.".into());
    }
    let pcm: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    if pcm.iter().any(|s| !s.is_finite() || s.abs() > 1.01) {
        return Err("Audio contains invalid PCM samples.".into());
    }
    Ok(pcm)
}

#[tauri::command]
pub async fn check_transcription_status(
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let config = super::transcription_ai::load(&app)?;
        Ok(serde_json::json!({
            "available": config.is_configured(),
            "message": if config.is_configured() {
                format!("AI ready ({}: {}).", config.provider, config.model)
            } else {
                "Save ElevenLabs API keys in Settings to generate lyrics.".into()
            }
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn transcribe_audio(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let language = request
        .headers()
        .get("x-transcription-language")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("auto")
        .to_string();
    if language != "auto" && !(language.len() == 2 || language.len() == 3) {
        return Err("Use an ISO-639 language code or auto.".into());
    }
    if !language.bytes().all(|b| b.is_ascii_lowercase()) {
        return Err("Invalid transcription language.".into());
    }
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        _ => return Err("Expected binary PCM audio.".into()),
    };
    let pcm = parse_pcm(bytes)?;
    let guard = acquire()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let config = super::transcription_ai::load(&app)?;
        super::transcription_ai::transcribe(
            &config,
            &pcm,
            &language,
            |message| {
                let _ = app.emit(
                    "transcription-progress",
                    serde_json::json!({ "message": message }),
                );
            },
            |config| super::transcription_ai::store(&app, config),
        )
    })
    .await
    .map_err(|e| format!("Transcription task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_pcm() {
        for bytes in [
            vec![],
            vec![0],
            f32::NAN.to_le_bytes().to_vec(),
            2f32.to_le_bytes().to_vec(),
        ] {
            assert!(parse_pcm(&bytes).is_err());
        }
        assert_eq!(parse_pcm(&0.5f32.to_le_bytes()).unwrap(), vec![0.5]);
    }
}
