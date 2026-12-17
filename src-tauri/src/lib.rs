use serde::Serialize;
mod music_source;
mod transcription;
mod transcription_ai;
use transcription::{check_transcription_status, transcribe_audio};
use std::path::PathBuf;
use std::process::Command;
use tauri::Manager;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

#[tauri::command]
async fn search_tracks(query: String) -> Result<serde_json::Value, String> {
    let mut url = reqwest::Url::parse("https://blexsy.blek.my.id/v1/search")
        .map_err(|e| e.to_string())?;
    url.query_pairs_mut()
        .append_pair("q", &query)
        .append_pair("type", "track")
        .append_pair("limit", "10");

    let body = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Search request failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Search failed: {e}"))?
        .text()
        .await
        .map_err(|e| e.to_string())?;

    serde_json::from_str(&body).map_err(|e| format!("Bad search response: {e}"))
}

const YOUTUBE_KEY: &str = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";

#[derive(Serialize)]
struct FetchedAudio {
    path: String,
    title: String,
    video_id: String,
    duration_ms: Option<f64>,
}

fn web_client() -> serde_json::Value {
    serde_json::json!({
        "clientName": "WEB_REMIX",
        "clientVersion": "1.20251201.01.00",
        "hl": "en",
        "gl": "US"
    })
}

fn visionos_client() -> serde_json::Value {
    serde_json::json!({
        "clientName": "VISIONOS",
        "clientVersion": "1.02.01",
        "deviceMake": "Apple",
        "deviceModel": "RealityDevice14,1",
        "osName": "visionOS",
        "osVersion": "2.0.0.0",
        "hl": "en",
        "gl": "US"
    })
}

async fn innertube(
    client: &reqwest::Client,
    endpoint: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let res = client
        .post(format!(
            "https://music.youtube.com/youtubei/v1/{endpoint}?key={YOUTUBE_KEY}&prettyPrint=false"
        ))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("YouTube {endpoint} request failed: {e}"))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!(
            "YouTube {endpoint} failed (HTTP {}): {}",
            status.as_u16(),
            text
        ));
    }
    serde_json::from_str(&text).map_err(|e| format!("Bad YouTube {endpoint} response: {e}"))
}

fn pick_audio_format(player: &serde_json::Value) -> Option<(String, String)> {
    let formats = player
        .pointer("/streamingData/adaptiveFormats")?
        .as_array()?;
    let mut best: Option<(String, String, u64)> = None;
    for format in formats {
        let mime = format
            .get("mimeType")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        if !mime.starts_with("audio/") {
            continue;
        }
        let Some(url) = format.get("url").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let bitrate = format
            .get("bitrate")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0);
        let is_mp4 = mime.starts_with("audio/mp4");
        let is_better = match &best {
            None => true,
            Some((_, best_mime, best_bitrate)) => {
                let best_mp4 = best_mime.starts_with("audio/mp4");
                (is_mp4 && !best_mp4) || (is_mp4 == best_mp4 && bitrate > *best_bitrate)
            }
        };
        if is_better {
            best = Some((url.to_string(), mime.to_string(), bitrate));
        }
    }
    best.map(|(url, mime, _)| (url, mime))
}

async fn fetch_youtube_audio_innertube(app: tauri::AppHandle, title: String, artist: String, duration_ms: Option<f64>) -> Result<FetchedAudio, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;

    let search = innertube(
        &client,
        "search",
        serde_json::json!({
            "context": { "client": web_client() },
            "query": format!("{title} {artist}"),
            "params": "EgWKAQIIAWoMEA4QChADEAQQCRAF"
        }),
    )
    .await?;

    let mut songs = Vec::new();
    music_source::collect_songs(&search, &title, &artist, duration_ms, &mut songs);
    if songs.is_empty() {
        return Err("No matching YouTube Music catalog audio (Topic/original) found. Music videos and unverified uploads are not used.".into());
    }

    let mut last_error = String::from("No playable catalog audio found.");
    for song in songs.into_iter().take(5) {
        let video_id = song.id;
        let fallback = || {
            let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("youtube_audio");
            let id = video_id.clone();
            Ok::<_, String>(tauri::async_runtime::spawn_blocking(move || fetch_youtube_audio_yt_dlp(dir, id)))
        };
        let player = match innertube(
            &client,
            "player",
            serde_json::json!({
                "context": { "client": visionos_client() },
                "videoId": video_id,
                "contentCheckOk": true,
                "racyCheckOk": true
            }),
        )
        .await
        {
            Ok(player) => player,
            Err(err) => {
                last_error = err;
                match fallback()?.await.map_err(|e| e.to_string())? {
                    Ok(audio) => return Ok(audio),
                    Err(error) => last_error = format!("{last_error}; {error}"),
                }
                continue;
            }
        };

        if player.pointer("/videoDetails/videoId").and_then(serde_json::Value::as_str).is_some_and(|id| id != video_id) {
            last_error = "YouTube returned a different track; audio rejected.".into();
            continue;
        }
        let Some((url, mime)) = pick_audio_format(&player) else {
            if let Some(reason) = player
                .pointer("/playabilityStatus/reason")
                .and_then(serde_json::Value::as_str)
            {
                last_error = format!("{reason} ({video_id})");
            }
            match fallback()?.await.map_err(|e| e.to_string())? {
                Ok(audio) => return Ok(audio),
                Err(error) => last_error = format!("{last_error}; {error}"),
            }
            continue;
        };

        let bytes = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("Audio download failed: {e}"))?
            .error_for_status()
            .map_err(|e| format!("Audio download failed: {e}"))?
            .bytes()
            .await
            .map_err(|e| format!("Audio download failed: {e}"))?;
        if bytes.is_empty() {
            last_error = "Audio download returned an empty file.".into();
            continue;
        }

        let ext = if mime.starts_with("audio/mp4") {
            "m4a"
        } else if mime.starts_with("audio/webm") {
            "webm"
        } else {
            "audio"
        };
        let dir = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join("youtube_audio");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(format!("{video_id}.{ext}"));
        std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;

        let title = player
            .pointer("/videoDetails/title")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("YouTube audio")
            .to_string();
        let duration_ms = player
            .pointer("/videoDetails/lengthSeconds")
            .and_then(serde_json::Value::as_str)
            .and_then(|seconds| seconds.parse::<f64>().ok())
            .map(|seconds| seconds * 1000.0);

        return Ok(FetchedAudio {
            path: path.to_string_lossy().into_owned(),
            title,
            video_id,
            duration_ms,
        });
    }

    Err(last_error)
}

fn yt_dlp_command() -> Result<Command, String> {
    for (program, args) in [
        ("yt-dlp", vec![]),
        ("python", vec!["-m", "yt_dlp"]),
        ("python3", vec!["-m", "yt_dlp"]),
        ("py", vec!["-3", "-m", "yt_dlp"]),
    ] {
        let mut probe = Command::new(program);
        probe.args(&args).arg("--ignore-config").arg("--version");
        configure_hidden(&mut probe);
        if probe.output().map(|output| output.status.success()).unwrap_or(false) {
            let mut command = Command::new(program);
            command.args(args);
            configure_hidden(&mut command);
            return Ok(command);
        }
    }
    Err("yt-dlp is not installed. Run: python -m pip install --upgrade yt-dlp, then restart synced+.".into())
}

fn parse_yt_dlp_audio(stdout: &[u8], dir: &std::path::Path) -> Result<FetchedAudio, String> {
    let text = String::from_utf8_lossy(stdout);
    let data: serde_json::Value = text.lines().rev()
        .find_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .ok_or("yt-dlp returned no audio metadata.")?;
    let path = PathBuf::from(data["path"].as_str().ok_or("yt-dlp returned no audio path.")?)
        .canonicalize().map_err(|e| format!("Downloaded audio is missing: {e}"))?;
    let cache = dir.canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(cache) || !path.is_file() || path.metadata().map_err(|e| e.to_string())?.len() == 0 {
        return Err("yt-dlp returned an invalid audio file.".into());
    }
    Ok(FetchedAudio {
        path: path.to_string_lossy().into_owned(),
        title: data["title"].as_str().unwrap_or("YouTube audio").into(),
        video_id: data["id"].as_str().unwrap_or("").into(),
        duration_ms: data["duration"].as_f64().map(|seconds| seconds * 1000.0),
    })
}

fn fetch_youtube_audio_yt_dlp(dir: PathBuf, video_id: String) -> Result<FetchedAudio, String> {
    if !music_source::valid_id(&video_id) { return Err("Invalid catalog track ID.".into()); }
    let mut command = yt_dlp_command()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let output = command.args([
        "--ignore-config", "--no-playlist", "--no-progress", "--no-warnings",
        "--no-simulate", "--no-overwrites", "--restrict-filenames",
        "--socket-timeout", "20", "--retries", "1", "--fragment-retries", "1",
        "--format", "bestaudio[ext=m4a]/bestaudio",
        "--print", r#"after_move:{"path":%(filepath)j,"title":%(title)j,"id":%(id)j,"duration":%(duration)j}"#,
    ])
        .arg("--output").arg(dir.join("%(id)s.%(ext)s"))
        .arg("--").arg(format!("https://music.youtube.com/watch?v={video_id}"))
        .output().map_err(|e| format!("Could not run yt-dlp: {e}"))?;
    if !output.status.success() {
        let details = String::from_utf8_lossy(&output.stderr);
        let details: String = details.chars().take(2000).collect();
        return Err(format!("yt-dlp failed: {}. Update with: python -m pip install --upgrade yt-dlp. If YouTube still requests sign-in, retry later. Browser cookies are not accessed.", details.trim()));
    }
    let audio = parse_yt_dlp_audio(&output.stdout, &dir)?;
    if audio.video_id != video_id {
        return Err("yt-dlp returned a different track; audio rejected.".into());
    }
    Ok(audio)
}

#[tauri::command]
async fn fetch_youtube_audio(app: tauri::AppHandle, title: String, artist: String, duration_ms: Option<f64>) -> Result<FetchedAudio, String> {
    let title = title.trim();
    let artist = artist.trim();
    if title.is_empty() || artist.is_empty() || title.len() + artist.len() > 500 {
        return Err("Track title and artist are required (at most 500 bytes combined).".into());
    }
    if duration_ms.is_some_and(|duration| !duration.is_finite() || duration <= 0.0 || duration > 7200000.0) {
        return Err("Invalid track duration.".into());
    }
    fetch_youtube_audio_innertube(app, title.into(), artist.into(), duration_ms).await
}

#[tauri::command]
fn write_content_uri(_app: tauri::AppHandle, uri: String, data: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use jni::objects::JObject;

        let ctx = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(ctx.vm() as *mut _) }
            .map_err(|e| e.to_string())?;
        let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;
        let activity = unsafe { JObject::from_raw(ctx.context() as *mut _) };

        let resolver = env
            .call_method(&activity, "getContentResolver", "()Landroid/content/ContentResolver;", &[])
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;

        let uri_str = env.new_string(&uri).map_err(|e| e.to_string())?;
        let parsed_uri = env
            .call_static_method(
                "android/net/Uri",
                "parse",
                "(Ljava/lang/String;)Landroid/net/Uri;",
                &[(&uri_str).into()],
            )
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;

        let mode_str = env.new_string("wt").map_err(|e| e.to_string())?;
        let stream = env
            .call_method(
                &resolver,
                "openOutputStream",
                "(Landroid/net/Uri;Ljava/lang/String;)Ljava/io/OutputStream;",
                &[(&parsed_uri).into(), (&mode_str).into()],
            )
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;

        if stream.is_null() {
            return Err("Unable to open output stream for URI".into());
        }

        let byte_array = env.byte_array_from_slice(data.as_bytes()).map_err(|e| e.to_string())?;
        env.call_method(&stream, "write", "([B)V", &[(&byte_array).into()])
            .map_err(|e| e.to_string())?;
        let _ = env.call_method(&stream, "close", "()V", &[]);

        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        std::fs::write(&uri, data).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_yt_dlp_output_and_rejects_paths_outside_cache() {
        let dir = std::env::temp_dir().join(format!("synced-yt-dlp-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.m4a");
        std::fs::write(&path, b"audio").unwrap();
        let data = serde_json::json!({"path": path, "title": "Test", "id": "test", "duration": 12.5});
        let output = format!("download log\n{data}\n");
        let audio = parse_yt_dlp_audio(output.as_bytes(), &dir).unwrap();
        assert_eq!(audio.title, "Test");
        assert_eq!(audio.duration_ms, Some(12500.0));
        assert!(parse_yt_dlp_audio(output.as_bytes(), &dir.join("missing")).is_err());
        std::fs::create_dir_all(dir.join("other")).unwrap();
        assert!(parse_yt_dlp_audio(output.as_bytes(), &dir.join("other")).is_err());
        assert!(parse_yt_dlp_audio(b"not json", &dir).is_err());
        std::fs::write(&path, b"").unwrap();
        assert!(parse_yt_dlp_audio(output.as_bytes(), &dir).is_err());
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(dir.join("other")).unwrap();
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn prefers_mp4_audio_over_webm() {
        let json: serde_json::Value = serde_json::from_str(
            r#"{"streamingData":{"adaptiveFormats":[{"mimeType":"audio/webm; codecs=\"opus\"","url":"webm","bitrate":999},{"mimeType":"video/mp4","url":"video","bitrate":9999},{"mimeType":"audio/mp4; codecs=\"mp4a.40.2\"","url":"mp4","bitrate":128}]}}"#,
        )
        .unwrap();
        assert_eq!(pick_audio_format(&json).unwrap().0, "mp4");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
  tauri::Builder::default()
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      write_content_uri,
      search_tracks,
      fetch_youtube_audio,
      check_transcription_status,
      transcribe_audio,
      transcription_ai::get_transcription_ai_config,
      transcription_ai::save_transcription_ai_config,
      transcription_ai::clear_transcription_ai_config,
      transcription_ai::test_transcription_api_key
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
