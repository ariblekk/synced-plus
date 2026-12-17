# Changelog

All notable changes to synced+ will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.3] - 2026-12-17

### Added

- A-B point loop: capture custom start/end points at the current playback position to loop any audio range, independent of lyric regions.
- Automatic workspace snapshot to local storage (throttled, undo/redo stripped) with a "Pulihkan backup otomatis" restore action in the workspace dropdown.
- CI workflow running portable node tests on Ubuntu/Windows, `cargo test` on Windows, and the Playwright UI test (`tests/track-ui.cjs`) on Ubuntu.
- `npm run bump <X.Y.Z>` script syncing the version across `package.json`, `Cargo.toml`, `tauri.conf.json`, and `CURRENT_VERSION` in `index.js`.
- Unit tests for `lyric-core.js`: time formatting/parsing, line model, history, compress round-trip, LRC/SRT/raw parsing, and SRT export.

### Changed

- Extracted pure lyric/time utilities (`formatTime`, `LyricLine`/`LyricWord`, `LyricFormatter`, `addVocalGaps`, line compression, `HistoryManager`) from `index.js` into `src/js/lyric-core.js`; tests now import the module directly instead of slicing source text.
- Extracted `SettingsManager`, `customAlert`, `customConfirm`, `debounce`, and `timeout` into `src/js/app-utils.js`.

## [1.3.2] - 2026-12-16

### Added

- Capitalize-first-letter action for all lyric rows in the active workspace, preserving remaining text and timestamps with undo support.

- Search Audio dialog with track metadata and artwork displayed beside the logo.
- YouTube Music catalog audio fetching with title/artist matching and a five-second duration tolerance when track duration is available; yt-dlp fallback downloads the same approved song ID only.
- ElevenLabs Speech-to-Text lyric generation with word timestamps, language selection, progress reporting, and chunked WAV uploads.
- Up to 50 named ElevenLabs API keys with round-robin or ordered fallback, automatic error/rate-limit/quota cooldowns, and persisted rotation state.
- Add API key dialog and authentication testing for new or saved keys without exposing saved secrets. Authentication tests do not verify STT permission or remaining quota.
- Header artwork/title/artist dropdown for creating, switching, renaming, and deleting lyric workspaces.
- Per-workspace autosave and restoration of lyrics, metadata, artwork, cached audio paths, playback position/anchor, waveform zoom/scroll, and undo/redo history; migration of the previous single draft with its recovery copy retained.
- JSON backup/import for all workspaces, with validation and append-only imports that preserve existing workspaces. Backups exclude audio files/paths, artwork URLs, API keys, and undo history.
- Timestamp issue markers for overlaps, invalid/negative times, reversed start/end times, and times beyond known audio duration; clickable issue links focus the affected row.
- Editable empty timestamped rows for intro, instrumental breaks, and outro gaps of at least five seconds.
- Insert-line-below controls on individual lyric rows.
- A S D F G H J K L Z X C V B N M shortcuts and clickable letter badges for syncing the first sixteen words of a selected expanded row. Captures support undo/redo and ignore held-key repeats, typing, and open dialogs; later words retain clock controls.
- Shift+mouse-wheel waveform panning.

### Fixed

- Apply the five-second minimum gap to automatic empty timestamp rows in Enhanced LRC as well as Standard LRC, preserving word timestamps and optional inline end tags.
- Allow only one expanded word-sync row at a time; opening another row collapses the previous one, with accessible expanded state on its toggle.
- Keep the configured play/pause shortcut working after clicking editor buttons; Space no longer reactivates the focused button. Ignore held-key playback repeats while preserving typing and dialog controls.
- Switched to WebAudio backend to fix audio jumping
- Push succeeding lines' times to be equal to previous line's latest time
- Fixed pixman error in logo animation on Linux
- Aligned Tauri app name to fix missing window icon on Linux
- Preserve existing lyrics when transcription fails or returns no usable timestamps.
- Remove square-bracket audio annotations and non-word events from generated lyrics while retaining sung parentheses.
- Correct LRC formatter arguments; exports omit the offset metadata tag, apply editor offset to timestamps, and avoid duplicate empty gap markers.
- Preserve playback return-to-start/latest waveform-click anchors and normal passed-lyric styling.
- Preserve lyrics and timestamps when attaching audio to an audio-less workspace, including imported backups.
- Capture word-sync timestamps at the current audio position plus editor offset without clamping to stale neighboring word timings.
- Refresh playback highlighting from the latest audio position when multiple updates occur before an animation frame.
- Improve editor/header/settings layouts across desktop and narrow screens.

### Changed

- Display API keys as a compact name/status list with icon-only edit/delete actions on the right; reuse the Add dialog for edits and saved-key testing without exposing stored secrets.
- UI overhaul
- Complete code rewrite
- Extended audio loading timeout to 60 seconds
- Implemented custom error classes
- Replace local audio import with Search Audio while retaining lyric imports and compatibility with older cached-audio drafts.
- Use ElevenLabs direct transcription only; remove local Whisper and OpenAI-compatible/9router support. API keys remain in native app storage and are never returned to the frontend.
- Disable redirects for ElevenLabs requests and preserve native-only API key routing and cooldown state across restarts.
- Use phrase pauses and punctuation instead of a fixed character limit when grouping flat word timestamps; this does not detect rhyme or verse/chorus/bridge structure.
- Default generated lyric previews to Standard LRC with line timestamps, length metadata, and a blank line after metadata; enhanced export remains available.
- Remove local transcription model downloads and native Whisper/CMake/libclang build requirements; use native TLS for HTTP requests.

## [1.3.1] - 2026-10-13

### Fixed

- Exported file on Android shouldn't be empty now (#5)
- Removed startViewTransition for Linux, should now launch

### Changed

- Removed obsolete JS functions

## [1.3.0] - 2026-08-22

### Added

- Settings panel
- Region loop toggle
- Workspace autoscroll toggle
- Hotkey editor
- Rewind/fast-forward step editor

### Fixed

- Fields in the metadata/settings panel should now reflect immediately
- Set volume not immediately applying after loading new audio
- URLs not opening on Tauri versions
- Copy function not working on Tauri versions

### Changed

- Use what I learned from Dart (transition to OOP)
- Moved global offset and end line toggles into the settings panel
- Moved help & about into the settings panel
- Unified localStorage settings
- Disabled being able to press play with no audio loaded
- Copied import button disabled behaviour to export button
- Hover effect for toggle cards
- Clear metadata fields on reload

## [1.2.1] - 2026-07-22

### Added

- SRT import/export
- Toggle to disable adding blank lines as line end times
- Blank line edge casing (for stuff like instrumental breaks/between verses)

### Fixed

- Made it impossible to overlap regions
- Undo/redo should now work after dragging region start/end

## [1.2.0] - 2026-07-18

### Added

- APK version (massive headache)
- Paste import
- Update checker
- Autosave debounce
- Show file name on draft load
- Animation for word highlight and modal pop-in
- Audio loading toast
- Cute logo  animation

### Fixed

- Preview highlight not showing after undo/redo on pause
- [length:] only updating after editing a new line

### Improved

- Used float for time logic instead of converting strings
- Transitioned to O(1) lookups for the most part
- Significantly lowered draft size
- Even less DOM dependency
- Implemented error handling on some functions
- Removed autoplay when clicking on regions
- Removed fugly blue tap highlights on mobile

## [1.1.0] - 2026-07-02

### Added

- Wavesurfer regions plugin
- Undo/redo and lyric draft saving
- Replaced native alert and confirm dialogues with custom ones
- Help & About modal
- Transition when changing themes

### Fixed

- RangeError in console
- Audio file endless loading for Tauri app

### Changed

- JS code clean-up
- Added back [offset:] field (functional this time)
- Show audio file name for draft to load

## [1.0.1] - 2026-06-24

### Fixed

- Delete line not working

## [1.0.0] - 2026-06-24

### Added

- Responsive layout

## [0.9.4] - 2026-06-23

### Changed

- Moved more functions away from DOM dependency
- Clear audio from memory on new file

## [0.9.3] - 2026-06-23

### Added

- Standard LRC export

## [0.9.2] - 2026-06-23

### Added

- Playback speed controls

## [0.9.1] - 2026-06-22

### Fixed

- Fixed JS reference

## [0.9.0] - 2026-06-21

This a list of the changes since the initial commit on 2026-06-16.

### Added

- Tauri integration
- Localise fonts, wavesurfer, and jsmediatags
- Preview panel
- Offset field (placeholder)
- Various deletion/replacement prompts
- Use jsmediatags to read audio metadata and write to corresponding fields
- Keyboard controls
- Themes
- TXT import
- Ability to add blank lines by /nl
- Added a theme dedicated to the bestest friend I could ask for

### Fixed

- Word and active line highlighting
- Word edge-casing
- Removed duplicate for loop
- Lyric lines not showing on LRC import
- Line text disappearing when typing /nl
- File import dialogue for Tauri app

### Changed

- Transition from DOM lookups to state-based archi
- Hardened time validations
- Disable adding lines without audio loaded
- Removed end input
- Reimplement end input after 3 days LMAO
- Clear fields first on new audio load
- Load wavesurfer hover only on audio load
- Customised scrollbar
