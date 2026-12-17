use serde_json::Value;

#[derive(Debug, PartialEq)]
pub struct Song {
    pub id: String,
    pub title: String,
}

fn normalized(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn song_id(node: &Value) -> Option<&str> {
    if let Some(watch) = node.get("watchEndpoint") {
        if watch
            .pointer("/watchEndpointMusicSupportedConfigs/watchEndpointMusicConfig/musicVideoType")
            .and_then(Value::as_str)
            == Some("MUSIC_VIDEO_TYPE_ATV")
        {
            return watch["videoId"].as_str().filter(|id| valid_id(id));
        }
    }
    node.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint").and_then(song_id)
}

// Fail closed: require catalog audio-track type, matching title/artist, and known duration.
// ponytail: exact normalized titles may reject alternate catalog spellings; no video fallback.
pub fn collect_songs(
    node: &Value,
    title: &str,
    artist: &str,
    duration_ms: Option<f64>,
    out: &mut Vec<Song>,
) {
    if let Some(item) = node.get("musicResponsiveListItemRenderer") {
        let columns = item["flexColumns"].as_array();
        if let (Some(id), Some(columns)) = (song_id(item), columns) {
            let runs: Vec<&Value> = columns
                .iter()
                .skip(1)
                .filter_map(|col| {
                    col.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs")
                        .and_then(Value::as_array)
                })
                .flatten()
                .collect();
            let name = columns
                .first()
                .and_then(|col| col.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs"))
                .and_then(Value::as_array)
                .map(|runs| {
                    runs.iter()
                        .filter_map(|r| r["text"].as_str())
                        .collect::<String>()
                })
                .unwrap_or_default();
            let artists = normalized(
                &runs
                    .iter()
                    .filter(|run| {
                        run.pointer("/navigationEndpoint/browseEndpoint/browseId")
                            .and_then(Value::as_str)
                            .is_some_and(|id| id.starts_with("UC"))
                    })
                    .filter_map(|run| run["text"].as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
            );
            let artist = normalized(artist);
            let artist_matches = !artist.is_empty()
                && artist
                    .split_whitespace()
                    .all(|token| artists.split_whitespace().any(|word| word == token));
            let duration_matches = duration_ms.is_none_or(|expected| {
                runs.iter()
                    .filter_map(|run| run["text"].as_str())
                    .filter_map(|text| {
                        let parts: Vec<_> = text.split(':').collect();
                        if !(2..=3).contains(&parts.len()) {
                            return None;
                        }
                        parts.into_iter().try_fold(0u32, |seconds, part| {
                            part.parse::<u32>()
                                .ok()
                                .and_then(|n| seconds.checked_mul(60)?.checked_add(n))
                        })
                    })
                    .any(|seconds| (seconds as f64 * 1000.0 - expected).abs() <= 5000.0)
            });
            if normalized(&name) == normalized(title)
                && artist_matches
                && duration_matches
                && !out.iter().any(|s| s.id == id)
            {
                out.push(Song {
                    id: id.into(),
                    title: name,
                });
            }
        }
        return;
    }
    match node {
        Value::Object(map) => {
            for value in map.values() {
                collect_songs(value, title, artist, duration_ms, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_songs(item, title, artist, duration_ms, out);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn result(id: &str, kind: &str, title: &str, artist: &str) -> Value {
        json!({"musicResponsiveListItemRenderer": {
            "overlay": {"musicItemThumbnailOverlayRenderer": {"content": {"musicPlayButtonRenderer": {"playNavigationEndpoint": {"watchEndpoint": {"videoId": id, "watchEndpointMusicSupportedConfigs": {"watchEndpointMusicConfig": {"musicVideoType":kind}}}}}}}},
            "flexColumns": [
                {"musicResponsiveListItemFlexColumnRenderer":{"text":{"runs":[{"text":title}]}}},
                {"musicResponsiveListItemFlexColumnRenderer":{"text":{"runs":[
                    {"text":artist,"navigationEndpoint":{"browseEndpoint":{"browseId":"UC_artist"}}},
                    {"text":"3:32"}
                ]}}}
            ]
        }})
    }
    #[test]
    #[ignore = "live YouTube Music catalog lookup; no audio download"]
    fn live_catalog_search() {
        let body: Value = reqwest::blocking::Client::new()
            .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
            .json(&serde_json::json!({
                "context": {"client": super::super::web_client()},
                "query": "Menua Bersamamu Ari Haryanto",
                "params": "EgWKAQIIAWoMEA4QChADEAQQCRAF"
            }))
            .send()
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .unwrap();
        let mut songs = Vec::new();
        collect_songs(
            &body,
            "Menua Bersamamu (feat. Alma Ghinaya)",
            "Ari Haryanto",
            Some(212000.0),
            &mut songs,
        );
        assert!(!songs.is_empty(), "No matching catalog track returned");
    }

    #[test]
    fn only_matching_catalog_audio_tracks_are_accepted() {
        let good = result(
            "abcdefghijk",
            "MUSIC_VIDEO_TYPE_ATV",
            "Menua Bersamamu",
            "Ari Haryanto",
        );
        let data = json!([
            result(
                "musicvideo1",
                "MUSIC_VIDEO_TYPE_OMV",
                "Menua Bersamamu",
                "Ari Haryanto"
            ),
            result(
                "userupload1",
                "MUSIC_VIDEO_TYPE_UGC",
                "Menua Bersamamu",
                "Ari Haryanto"
            ),
            result(
                "coveraudio1",
                "MUSIC_VIDEO_TYPE_ATV",
                "Menua Bersamamu",
                "Other Artist"
            ),
            result(
                "liveaudio11",
                "MUSIC_VIDEO_TYPE_ATV",
                "Menua Bersamamu (Live)",
                "Ari Haryanto"
            ),
            good.clone(),
            good
        ]);
        let mut songs = Vec::new();
        collect_songs(
            &data,
            "Menua Bersamamu",
            "Ari Haryanto",
            Some(212000.0),
            &mut songs,
        );
        assert_eq!(
            songs,
            vec![Song {
                id: "abcdefghijk".into(),
                title: "Menua Bersamamu".into()
            }]
        );
        songs.clear();
        collect_songs(
            &data,
            "Menua Bersamamu",
            "Ari Haryanto",
            Some(300000.0),
            &mut songs,
        );
        assert!(songs.is_empty());
        assert!(!valid_id("../evil"));
    }
}
