<div align="center">

# <img src="src/img/synced-plus-logo-full.png" style="height: 3rem"></img>

A minimal, completely local, cross-platform, and browser-compatible Enhanced LRC creator. Import your audio and optional LRC/TXT/SRT and start syncing lyrics line-by-line or word-by-word.

> synced+ is currently undergoing a design and code overhaul. Workflow should remain very similar.

<br>

<table>
  <tr>
    <td><img src="https://github.com/user-attachments/assets/6b0518de-0422-40f3-bb2a-b36cffece5b4" height="400"/></td>
    <td><img src="https://github.com/user-attachments/assets/70b2726f-f9a8-451d-b50b-e2d6c06409c1" height="400"/></td>
  </tr>
  <tr align="center">
    <td>Desktop</td>
    <td>Mobile</td>
  </tr>
</table>

</div>

<br>

## Features

- ### **Specifically for ELRC**
  Designed to create Enhanced LRC, handling line-by-line, word-by-word timestamping.

- ### **Support for Other Formats**
  Supports Standard LRC, Enhanced LRC, plain text, and SubRip subtitle files (SRT).

- ### **Completely Offline**
  Works completely within your system, does not send any data to a server. Uses localStorage to store draft and settings.

- ### **Interactive Waveform**
  synced+ uses wavesurfer.js to draw a waveform that acts as the audio timeline. It also uses the hover and zoom plugins for more precise timestamping, and regions for visual representation of lyric lines.

- ### **Smart File Import**
  Use **Search Audio** to find a track and fetch its audio. Selected artwork, artist, and title appear beside the logo. You can still import lyric files or paste lyrics from the clipboard; local audio import is no longer offered.

- ### **Smart Time Field Setting**
  Prevents time fields from being set to illegal values that will return errors by adjusting other fields accordingly.

- ### **Live Preview**
  Watch your lyric file compile in realtime in a preview sidebar.

- ### **Themes !!!!**
  Choose from a selection of colour palettes I totally don't use in my IDEs.

<br>

## Installation

synced+ can be run as a website, desktop/mobile application, or run locally from source code.

- ### **Web Version**
  Head over to [synced+'s GitHub Pages site](https://mono-o-o.github.io/synced-plus/).

- ### **Desktop / Mobile Application**
  Head over to the [releases](https://github.com/mono-o-o/synced-plus/releases) page to download the latest Tauri-based app.

- ### **Self-Hosted (requires [Node.js](https://nodejs.org/))**
  Clone the repository, open a terminal in `/synced-plus-master/src/`, and run `npx serve .` to start a local server.

### YouTube audio fetch (desktop)

`Search Audio` → `Fetch Audio` searches **YouTube Music Songs** only. Sources must have catalog audio-track type (`MUSIC_VIDEO_TYPE_ATV`, used for Topic/art tracks), matching normalized title and artist, and duration within 5 seconds when metadata provides one. Music videos (`OMV`), ordinary uploads (`UGC`), mismatched cover artists, and mismatched live/remix titles are rejected. Catalog metadata is used for validation, not proof of ownership; alternate spellings can fail rather than select an uncertain source.

InnerTube downloads the approved song ID first. An installed yt-dlp executable or Python module is a download fallback **for that exact ID only**, never a new general YouTube search. If no matching catalog source exists, fetching stops. Install/update the fallback with:

```sh
python -m pip install --upgrade yt-dlp
```

Restart the app after installation. No Rust dependency or bundled downloader is added. The fallback ignores yt-dlp configuration and does not read browser cookies. YouTube can still require sign-in; if fetching fails, try another track or retry later. Only download audio you are authorized to use.

Use **Kapital awal baris** in the workspace dropdown to uppercase the first Unicode letter of each lyric row in the active workspace, skipping leading punctuation/spaces and leaving the rest unchanged. Line/word timestamps stay intact; Ctrl+Z undoes the action. Empty rows remain empty.

### Word-sync shortcuts

Expand a lyric row with its word-sync button to select it (outlined). The first sixteen word cards show **A S D F G H J K L Z X C V B N M**. Press the matching letter, or click its letter badge, to capture the current audio position plus editor offset for that exact word. Selection stays fixed during playback; expand/click another row to switch. Later words retain the clock controls. Capture does not clamp against older neighboring timestamps. **Ctrl+Z/Ctrl+Y** undo/redo captures. Held-key repeats, modified letter shortcuts, text/select/contenteditable focus, and open dialogs do not record word sync.

### Workspaces

Click the header's artwork/title/artist to open the **workspace dropdown**. Switch songs, create a workspace, rename it, or delete its draft (with confirmation; audio files remain untouched). Each workspace saves lyrics, metadata, artwork, audio path, playback cursor/anchor, waveform zoom/scroll, and separate undo/redo. Switching pauses playback and saves the current editor first; a failed save blocks switching. Fetching/transcribing blocks switching to prevent cross-workspace results. API keys, cooldowns and app preferences remain global.

Use **Backup semua workspace** / **Impor backup workspace** in the header dropdown for portable JSON backups. Backup includes lyric/word timings, metadata and known duration; excludes audio files/paths, artwork URLs, API keys, and undo history. Imports append with new IDs, never overwrite existing workspaces, and leave the current workspace selected. Files are validated before saving (version 1, at most 20 MB, 100 workspaces and 50,000 total lyric rows). Invalid files and storage failures preserve existing data. Attach audio again via Search Audio → Fetch Audio; when a workspace has lyrics but no loaded audio, confirmation attaches the recording without clearing lyrics. Select the same recording/version to keep sync accurate.

**Masalah timestamp** appears above lyric rows when there are overlaps, negative/invalid times, ends before starts, or timestamps beyond the known audio duration. The check accounts for editor offset; click an issue to focus its row and seek when audio exists. Checks only flag issues, not auto-repair them (existing time-input normalization still applies when editing). Duration checks require loaded audio or a duration saved in the backup.

Workspace drafts are stored in `localStorage` under `syncedplus:workspaces`. The former `syncedplus:draft` migrates to the first workspace and remains untouched as a recovery copy. Missing cached audio keeps lyrics and metadata available. Storage is local to this app installation, not cloud sync.

A throttled automatic snapshot of all workspaces is kept under `syncedplus:workspaces-autobackup` (undo/redo history excluded). Use **Pulihkan backup otomatis** in the header dropdown to append the snapshot's workspaces as new entries; existing workspaces are never overwritten.

**A-B point loop** (Settings → Editor) captures custom loop points at the current playback position — set A, set B, and playback restarts at A whenever it reaches B. Points reset when switching workspaces. This is independent of region looping, which loops a clicked waveform region.

### Transcription (desktop)

**Generate Lyrics** (beside volume controls) uses **ElevenLabs only** in **Settings → AI transcription → AI API settings**. Use **Add API key** to open a dialog with **name + API key**, then **Add to list** and **Save AI settings**. Add up to 50 entries with unique names and keys, and choose a Scribe model. Added keys appear as a compact name/status list with icon-only **Edit** and **Remove** actions on the right. Edit opens the same dialog; leave the saved secret blank to keep it. **Test API** is available in both Add and Edit dialogs; saved secrets remain native. Add/edit/remove changes take effect after **Save AI settings**. Testing uses the official `GET /v1/user` endpoint without uploading audio or running transcription. It reports valid authentication, explicitly invalid/expired/revoked credentials, or unknown (restricted permissions, rate limit, network/server error). A successful test does not guarantee STT permission or available quota and does not reset cooldown. A key explicitly rejected by the dialog test must be edited before adding. No OpenAI-compatible/9router, local Whisper, model download, or offline transcription.

**Round-robin + fallback** rotates keys per upload chunk, including across jobs/restarts. **Fallback** uses list order, skipping cooling-down keys. Any failed key enters cooldown and the same chunk immediately tries the next active key, at most once per key. Quota exhaustion and HTTP 401/402/403: at least **1 hour**; HTTP 429: at least **60 seconds**; connection/other HTTP errors: **30 seconds**; malformed or missing-timestamp responses: **60 seconds**. A numeric `Retry-After` header extends cooldown when longer. Cooldown expiry permits retry; it does not prove quota has reset. If all keys cool down, transcription stops with a wait time and preserves existing lyrics. Settings displays each key's status when opened. Cooldowns and rotation position persist natively; changing a key's name or saving settings does not reset cooldown. Replacing its secret does.

Audio is sent only to official `https://api.elevenlabs.io/v1/speech-to-text` with `xi-api-key`, `model_id`, and `timestamps_granularity=word`. Redirects are disabled. Internet is required; usage and retried requests may incur charges, especially when a connection fails after an upload was accepted. Keys are stored in the native app data folder and never returned to the frontend. Leave an existing key field blank to retain its secret; remove an entry and save to delete it. The previous direct ElevenLabs key migrates to `Main`; legacy gateway credentials are never reused. Key edits are blocked during transcription to avoid overwriting newer settings.

The WebView decodes/resamples audio to mono 16 kHz; uploads use ~8-minute WAV chunks. Word timestamps are assembled into lyric lines. Audio-event tagging is disabled, and square-bracket annotations such as `[jeda]` and `[instrumental]` plus typed audio events are removed before adding lyrics. Missing timestamps or API errors leave existing lyrics unchanged.

Generated lyrics include editable empty timestamped rows only for intro, instrumental/lead breaks, and outro gaps of **at least five seconds**, inferred from provider segment timings and track duration (not a separate vocal detector). Short breathing/phrase gaps add no empty rows; exports use the same threshold and avoid duplicate markers. Flat word lists are split on phrase pauses/punctuation rather than a fixed character limit, without reordering or rewriting words. This is a timing heuristic, not verse/chorus/bridge or rhyme detection. No paid `transcript_edit` prompt is sent.

Generated lyrics open in **Standard LRC** preview. Export **Standard LRC** for `[mm:ss.xx]lyrics`, `[length:mm:ss]`, a blank line after metadata, and empty timestamp markers only for gaps of at least five seconds, including the outro. No `[offset:]` tag is emitted: any editor offset is baked into line/word timestamps. Enhanced LRC remains available for word-level timestamps. Available file models are `scribe_v2` (default), `scribe_v3`, `scribe_v2_medical`, and legacy `scribe_v1`; availability depends on ElevenLabs/account support.

Builds require the normal Tauri toolchain (Rust 1.88+, MSVC C++ Build Tools and Windows SDK on Windows). **CMake and libclang are no longer required by this app's transcription feature.** WebView2 remains a normal runtime requirement handled by the installer.

```sh
npm run tauri build -- --bundles nsis
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

Legacy Python scripts are not bundled or invoked. YouTube fetching still has its optional yt-dlp fallback described above.

## How to Use

1. **Load Audio**: Click **Search Audio**, search for a track, then choose **Fetch Audio**. Track metadata and artwork appear in the header.

2. **Load Lyrics / Add Lines**: Click on the **Import** button to load a lyric file or paste from the clipboard.

3. **Sync Lines / Words**: Use the timestamp button inside a time field to set its value to the current playback time.<br><br>To sync words, click on the Expand button to see the word container. When a time has been set for a word, clicking on the word jumps audio playback to its time.<br><br>By default, line end timestamps create a new, empty line in the LRC file, a common practice in LRC creation. This can be changed in the settings.

4. **Export**: Click on the **Export** button to select your desired format and download it.

<br>

<table align="center">
   <thead>
       <tr><th colspan="2"><strong>Hotkeys</strong></th></tr>
   </thead>
   <tbody>
       <tr>
          <td><strong>Space</strong></td>
          <td>Play/Pause</td>
       </tr>
       <tr>
          <td><strong>Left/Right Arrow</strong></td>
          <td>Jump 1 second forward/backward</td>
       </tr>
       <tr>
          <td><strong>Ctrl + Z</strong></td>
          <td>Undo</td>
       </tr>
       <tr>
          <td><strong>Ctrl + Shift + Z / Ctrl + Y</strong></td>
          <td>Redo</td>
       </tr>
       <tr>
          <td><strong>&lt;</strong></td>
          <td>Slow Down +0.25x</td>
       </tr>
       <tr>
          <td><strong>&gt;</strong></td>
          <td>Speed Up +0.25x</td>
       </tr>
   </tbody>
</table>

<p align="center">Note: Hotkeys can be customised in the settings panel.</p>

<br>

## Built With

synced+ is written in vanilla HTML/CSS/JS, but it does use two crucial libraries:

* <a href="https://wavesurfer.xyz">wavesurfer.js</a> – Waveform rendering, playback controls, current playback time fetching.
* <a href="https://github.com/aadsm/jsmediatags">jsmediatags</a> – Reading and writing of audio metadata tags for files supported by the library.

Additionally, it uses <a href="https://v2.tauri.app">Tauri</a> to work as a desktop and mobile application.

<br>

## AI Transparency

AI has been used to generate the GitHub workflows, colour palettes for the themes (except for Default and Evil Calamity), rough draft for LICENSES.md, and to guide with Tauri integration.

<br>

## License

synced+ is licensed under Mozilla Public License 2.0. See the [LICENSE](LICENSE) file for details.

For full legal notices, copyright, disclosures, and open-source attributions regarding the assets used, see [LICENSES.md](LICENSES.md).
