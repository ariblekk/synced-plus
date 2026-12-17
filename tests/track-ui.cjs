// Run: node tests/track-ui.cjs (requires Playwright available locally).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../src');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const file = path.resolve(root, '.' + (req.url === '/' ? '/index.html' : new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [width, height] of [[1440, 900], [1280, 720], [1366, 600], [1024, 768], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('https://blexsy.blek.my.id/**', route => route.fulfill({
        json: { tracks: Array.from({ length: 10 }, (_, i) => ({ name: `Track ${i}`, artists: ['Artist'], album: 'Album', image: `http://127.0.0.1:${server.address().port}/img/synced-plus-logo.png`, duration_ms: 180000 })) },
      }));
      if (width === 1440) await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const create = WaveSurfer.create;
          WaveSurfer.create = (...args) => (window.testWaveSurfer = create(...args));
          if (localStorage.getItem('syncedplus:workspaces')) window.__TAURI_INTERNALS__ = {
            convertFileSrc: () => `${location.origin}/test.wav`,
            invoke: async command => {
              if (command === 'check_transcription_status') return { available: true, message: 'ElevenLabs ready' };
              if (command === 'get_transcription_ai_config') return { configured: false, provider: 'elevenlabs', has_key: false };
              throw new Error(`Unexpected command: ${command}`);
            },
          };
        });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      assert.equal(await page.locator('#audioFile, #importAudio, .track-info, .track-source-tab').count(), 0);
      assert.equal(await page.locator('#selectedTrack').isVisible(), true);
      await page.locator('#selectedTrack').click();
      assert.equal(await page.locator('#workspaceDropdown').evaluate(el => el.matches(':popover-open')), true);
      assert.equal(await page.locator('#workspaceDropdown').evaluate(el => { const rect = el.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth + 1; }), true, `${width}: workspace dropdown fits`);
      await page.keyboard.press('Escape');
      if (width <= 1024) await page.locator('.sidebar-btn').click();
      if (errors.length) throw new Error(errors.join('\n'));
      await page.getByRole('button', { name: 'Search Audio', exact: true }).press('Enter');
      assert.equal(await page.locator('#trackSearchDialog').evaluate(dialog => dialog.matches(':modal')), true);
      await page.locator('#trackSearchInput').fill('test');
      await page.locator('#trackSearchSubmitBtn').click();
      await page.locator('.track-search-item').first().waitFor();
      assert.equal(await page.locator('.track-search-item').count(), 10);
      await page.locator('#trackSearchDialog').evaluate(dialog => Promise.all(dialog.getAnimations().map(animation => animation.finished)));
      assert.equal(await page.locator('#trackSearchDialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), true);
      await page.locator('.track-select-btn').first().press('Enter');
      await page.getByRole('button', { name: 'Close track search' }).click();
      assert.equal(await page.locator('#selectedTrackTitle').textContent(), 'Track 0');
      assert.equal(await page.locator('#selectedTrackArtist').textContent(), 'Artist');
      assert.equal(await page.locator('#selectedTrackArtwork').isVisible(), true);
      assert.ok((await page.locator('.preview').textContent()).includes('Track 0'));
      if (width <= 1024) await page.locator('.sidebar-btn').click();
      await page.locator('#searchAudio').press('Enter');
      assert.equal(await page.locator('#trackSearchInput').inputValue(), 'test');
      assert.equal(await page.locator('.track-search-item').count(), 10);
      await page.locator('.track-fetch-btn').first().press('Enter');
      await page.locator('#trackSearchStatus').filter({ hasText: 'desktop app' }).waitFor();
      await page.keyboard.press('Escape');
      const layout = await page.evaluate(() => {
        const header = document.querySelector('header').getBoundingClientRect();
        const track = document.querySelector('#selectedTrack').getBoundingClientRect();
        const logo = document.querySelector('.title').getBoundingClientRect();
        const workspace = document.querySelector('.workspace').getBoundingClientRect();
        return { overflow: document.documentElement.scrollWidth > innerWidth, headerBottom: header.bottom, workspaceTop: workspace.top, workspaceBottom: workspace.bottom, workspaceHeight: workspace.height, trackLeft: track.left, logoRight: logo.right, trackRight: track.right, headerRight: header.right };
      });
      assert.equal(layout.overflow, false, `${width}: horizontal overflow`);
      assert.ok(Math.abs(layout.headerBottom - layout.workspaceTop) <= 1, `${width}: editor directly below header`);
      assert.ok(layout.workspaceBottom <= height + 1, `${width}: editor exceeds window`);
      assert.ok(layout.workspaceHeight >= height * 0.6, `${width}: editor too short`);
      assert.ok(layout.trackLeft >= layout.logoRight && layout.trackRight <= layout.headerRight, `${width}: metadata fits beside logo`);
      assert.equal(await page.locator('.waveform-wrapper').evaluate(el => el.getBoundingClientRect().height), 140, 'compact waveform leaves editor room');
      const activeSizing = await page.evaluate(() => {
        const card = document.querySelector('#lineCardTemplate').content.firstElementChild.cloneNode(true);
        card.querySelector('.lyric-input').value = 'Same size lyric';
        card.querySelector('.lyric-display').textContent = 'Same size lyric';
        document.querySelector('#lines').append(card);
        const inputSize = getComputedStyle(card.querySelector('.lyric-input')).fontSize;
        const borderBefore = getComputedStyle(card).borderTopWidth;
        card.classList.add('current-line');
        const displaySize = getComputedStyle(card.querySelector('.lyric-display')).fontSize;
        const borderAfter = getComputedStyle(card).borderTopWidth;
        const word = document.createElement('div');
        word.className = 'active-word-card';
        card.append(word);
        const animation = getComputedStyle(word).animationName;
        card.remove();
        return { inputSize, displaySize, borderBefore, borderAfter, animation };
      });
      assert.equal(activeSizing.displaySize, activeSizing.inputSize, `${width}: active lyrics must not grow`);
      assert.equal(activeSizing.borderAfter, activeSizing.borderBefore, 'active border must not change card size');
      assert.equal(activeSizing.animation, 'none', 'active word must not pop larger');
      assert.equal(await page.locator('#whisperGenerateBtn').isDisabled(), true);
      const generateVisible = await page.locator('#whisperGenerateBtn').evaluate(button => {
        const rect = button.getBoundingClientRect();
        const panel = document.querySelector('.playback-controls-wrapper').getBoundingClientRect();
        return rect.top >= panel.top && rect.bottom <= panel.bottom + 1 && rect.right <= innerWidth;
      });
      assert.ok(generateVisible, `${width}: Generate Lyrics must stay visible`);
      assert.equal(await page.locator('#trackTabWhisper').count(), 0);
      assert.equal(await page.locator('#whisperGenerateBtn').evaluate(button => button.previousElementSibling.className), 'volume-wrapper');
      if (width <= 1024) await page.locator('.sidebar-btn').click();
      await page.locator('#settingsBtn').click();
      assert.equal(await page.locator('#settingsDialog').evaluate(dialog => dialog.matches(':modal')), true);
      assert.equal(await page.locator('#whisperModel, #whisperVadFilter, #whisperCancelBtn, #aiProvider, #aiBaseUrl, #aiModel').count(), 0);
      await page.locator('#aiSettings summary').click();
      await page.locator('#aiAddKeyBtn').click();
      assert.equal(await page.locator('#aiKeyDialog').evaluate(el => el.matches(':modal')), true);
      assert.equal(await page.locator('#aiKeySecret').getAttribute('type'), 'password');
      await page.locator('#aiKeyName').fill('Backup');
      await page.locator('#aiKeySecret').fill('temporary-key');
      await page.locator('#aiKeyTestBtn').click();
      await page.locator('#aiKeyTestStatus').filter({ hasText: 'desktop app' }).waitFor();
      assert.equal(await page.locator('#aiKeyDialog').evaluate(el => el.scrollWidth <= el.clientWidth), true, `${width}: key dialog must fit`);
      await page.locator('#aiKeyAddConfirmBtn').click();
      assert.equal(await page.locator('.ai-key-row').count(), 1);
      assert.equal(await page.locator('.ai-key-row').evaluate(row => {
        const info = row.querySelector('.ai-key-info').getBoundingClientRect();
        const actions = row.querySelector('.ai-key-actions').getBoundingClientRect();
        return info.right <= actions.left && actions.right <= innerWidth;
      }), true, `${width}: icon actions fit on the right`);
      assert.equal(await page.locator('#aiKeySecret').inputValue(), '', 'dialog clears secret on close');
      await page.getByRole('button', { name: 'Edit key Backup', exact: true }).click();
      assert.equal(await page.locator('#aiKeySecret').inputValue(), 'temporary-key', 'unsaved key can be edited');
      await page.locator('#aiKeySecret').fill('updated-temporary-key');
      await page.locator('#aiKeyAddConfirmBtn').click();
      assert.equal(await page.locator('.ai-key-row').count(), 1, 'edit never adds a duplicate row');
      assert.equal(await page.locator('#settingsDialog').evaluate(el => el.scrollWidth <= el.clientWidth), true, `${width}: key settings must fit`);
      await page.locator('.ai-key-row').last().getByRole('button', { name: 'Remove key Backup', exact: true }).click();
      assert.equal(await page.locator('.ai-key-row').count(), 0);
      await page.locator('#aiSettings summary').click();
      await page.locator('#whisperLanguage').selectOption('id');
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      if (width <= 1024) await page.locator('.sidebar-btn').click();
      await page.locator('#settingsBtn').click();
      assert.equal(await page.locator('#whisperLanguage').inputValue(), 'id');
      assert.equal(await page.locator('.preview').evaluate(el => el.style.display), '');
      assert.equal(await page.locator('#settingsDialog').evaluate(dialog => dialog.parentElement.tagName), 'BODY');
      await page.locator('#settingsDialog').evaluate(dialog => Promise.all(dialog.getAnimations().map(animation => animation.finished)));
      const settingsFits = await page.locator('#settingsDialog').evaluate(dialog => {
        const rect = dialog.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight + 1 && dialog.scrollWidth <= dialog.clientWidth;
      });
      assert.ok(settingsFits, `${width}: settings must fit window`);
      await page.locator('#aiSettings summary').click();
      assert.equal(await page.locator('#aiElevenlabsModel').isVisible(), true);
      assert.equal(await page.locator('#settingsDialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), true, `${width}: ElevenLabs form must not overflow`);
      await page.locator('#aiElevenlabsModel').focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.locator('#aiElevenlabsModel').inputValue(), 'scribe_v3');
      await page.locator('#aiSettings summary').click();
      if (process.env.UI_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, `${width}-settings-dialog.png`) });
      }
      await page.keyboard.press('Escape');
      if (process.env.UI_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.UI_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, `${width}-whisper.png`) });
        await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, `${width}-manual.png`) });
      }
      if (width === 1440) {
        // Real Web Audio decoding/downmix/resampling; only native inference mocked.
        const wav = Buffer.alloc(44 + 48000 * 2 * 2 * 10);
        wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
        wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
        wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(192000, 28);
        wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
        wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
        for (let i = 44; i < wav.length; i += 4) {
          wav.writeInt16LE(8192, i); wav.writeInt16LE(8192, i + 2);
        }
        await page.route('**/test.wav', route => route.fulfill({ body: wav, contentType: 'audio/wav' }));
        await page.evaluate(() => {
          window.__TAURI_INTERNALS__ = {
            convertFileSrc: () => `${location.origin}/test.wav`,
            invoke: async (command, body) => {
              if (command === 'fetch_youtube_audio') {
                window.audioFetchRequest = body;
                return { path: 'C:\\cache\\test.wav', title: 'Track 0' };
              }
              if (command === 'check_transcription_status') return { available: true, message: 'ElevenLabs ready' };
              if (command === 'get_transcription_ai_config') return { configured: false, provider: 'elevenlabs', has_key: false };
              throw new Error(`Unexpected command: ${command}`);
            },
          };
        });
        await page.locator('#searchAudio').click();
        await page.locator('.track-fetch-btn').first().click();
        await page.locator('#trackSearchStatus').filter({ hasText: 'Loaded' }).waitFor();
        assert.deepEqual(await page.evaluate(() => window.audioFetchRequest), { title: 'Track 0', artist: 'Artist', durationMs: 180000 });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('#loadingToast').classList.contains('is-visible'));
        // Space/button pause returns to this playback's start, not always zero.
        await page.evaluate(() => window.testWaveSurfer.setTime(2));
        await page.locator('#playPauseBtn').focus();
        await page.keyboard.press('Space');
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() > 2.2);
        await page.keyboard.press('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false);
        assert.ok(Math.abs(await page.evaluate(() => window.testWaveSurfer.getCurrentTime()) - 2) < 0.05);
        await page.keyboard.press('Space');
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() > 2.2);
        await page.locator('#playPauseBtn').click();
        assert.ok(Math.abs(await page.evaluate(() => window.testWaveSurfer.getCurrentTime()) - 2) < 0.05, 'replay keeps original start');
        await page.evaluate(() => window.testWaveSurfer.setTime(4));
        await page.locator('#playPauseBtn').click();
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() > 4.2);
        await page.keyboard.press('Space');
        assert.ok(Math.abs(await page.evaluate(() => window.testWaveSurfer.getCurrentTime()) - 4) < 0.05, 'new play captures new start');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false);
        // Clicking a toolbar button must not steal Space from playback.
        await page.locator('#speedUpBtn').click();
        const clickedRate = await page.evaluate(() => window.testWaveSurfer.getPlaybackRate());
        assert.equal(await page.evaluate(() => document.activeElement.id), 'speedUpBtn');
        await page.keyboard.down('Space');
        await page.waitForFunction(() => window.testWaveSurfer.isPlaying());
        await page.keyboard.down('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), true, 'held Space never toggles repeatedly');
        await page.keyboard.up('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.getPlaybackRate()), clickedRate, 'Space never reactivates focused speed button');
        await page.keyboard.press('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false);
        assert.equal(await page.evaluate(() => window.testWaveSurfer.getPlaybackRate()), clickedRate);
        await page.locator('#slowDownBtn').click();
        await page.locator('#searchAudio').click();
        await page.locator('#trackSearchInput').focus();
        await page.keyboard.press('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false, 'typing space does not play');
        await page.getByRole('button', { name: 'Close track search' }).focus();
        await page.keyboard.press('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false, 'dialog buttons retain native Space activation');
        assert.equal(await page.locator('#trackSearchDialog').evaluate(el => el.open), false);
        const scroll = page.locator('#waveform [part="scroll"]');
        const wrapper = page.locator('#waveform [part="wrapper"]');
        await page.evaluate(() => {
          window.testWaveSurfer.once('interaction', time => { window.lastWaveformClick = time; });
        });
        await page.locator('#playPauseBtn').click();
        await wrapper.click({ position: { x: 200, y: 50 } });
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() > window.lastWaveformClick + 0.2);
        await page.evaluate(() => {
          window.testWaveSurfer.once('interaction', time => { window.lastWaveformClick = time; });
        });
        await wrapper.click({ position: { x: 350, y: 50 } });
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() > window.lastWaveformClick + 0.2);
        await page.keyboard.press('Space');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false);
        assert.ok(await page.evaluate(() => Math.abs(window.testWaveSurfer.getCurrentTime() - window.lastWaveformClick) < 0.05), 'pause returns to latest mouse seek during playback');
        await page.keyboard.press('Space');
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() > window.lastWaveformClick + 0.2);
        await page.keyboard.press('Space');
        assert.ok(await page.evaluate(() => Math.abs(window.testWaveSurfer.getCurrentTime() - window.lastWaveformClick) < 0.05), 'replay preserves latest mouse seek');
        const wheel = (deltaY, shiftKey = false, deltaX = 0, deltaMode = 0) => wrapper.dispatchEvent('wheel', { deltaY, deltaX, deltaMode, shiftKey, bubbles: true, composed: true, cancelable: true, clientX: 400 });
        const initialWidth = await wrapper.evaluate(el => el.scrollWidth);
        // Zoom far enough to leave room for panning in both directions.
        for (let i = 0; i < 60; i++) await wheel(-120);
        const zoomedWidth = await wrapper.evaluate(el => el.scrollWidth);
        assert.ok(zoomedWidth > initialWidth, 'plain up still zooms in');
        await scroll.evaluate(el => { el.scrollLeft = 200; });
        await wheel(-80, true);
        assert.equal(await scroll.evaluate(el => el.scrollLeft), 120, 'Shift+up pans left');
        await wheel(80, true);
        assert.equal(await scroll.evaluate(el => el.scrollLeft), 200, 'Shift+down pans right');
        await wheel(0, true, 40);
        assert.equal(await scroll.evaluate(el => el.scrollLeft), 240, 'horizontal wheel fallback');
        await wheel(-2, true, 0, 1);
        assert.equal(await scroll.evaluate(el => el.scrollLeft), 208, 'line deltas scaled');
        await wheel(-10000, true);
        assert.equal(await scroll.evaluate(el => el.scrollLeft), 0, 'left edge clamps');
        await wheel(10000, true);
        assert.equal(await scroll.evaluate(el => el.scrollLeft), await scroll.evaluate(el => el.scrollWidth - el.clientWidth), 'right edge clamps');
        assert.equal(await wrapper.evaluate(el => el.scrollWidth), zoomedWidth, 'Shift+wheel must not zoom');
        await wheel(120);
        assert.ok(await wrapper.evaluate(el => el.scrollWidth) < zoomedWidth, 'plain down still zooms out');
        await page.evaluate(() => { 
          window.__TAURI_INTERNALS__ = { invoke: async (command, body, options) => {
            if (command === 'check_transcription_status') return { available: true, message: 'ElevenLabs ready' };
            if (command === 'get_transcription_ai_config') return { configured: false, provider: 'elevenlabs', base_url: '', model: 'scribe_v2', has_key: false };
            if (command === 'save_transcription_ai_config') {
              window.aiSaved = body;
              return { configured: true, model: body.model, mode: body.mode, keys: body.keys.map((key, i) => ({ id: key.id || `key-${i}`, name: key.name, cooldown_until: 0, last_error: '' })), has_key: true };
            }
            if (command === 'test_transcription_api_key') {
              window.keyTestRequest = body;
              return body.apiKey === 'bad-key' ? { state: 'invalid', message: 'Invalid: key rejected.' } : { state: 'valid', message: 'Valid: ElevenLabs accepted this key.' };
            }
            if (command === 'clear_transcription_ai_config') return { configured: false, provider: 'elevenlabs', base_url: '', model: '', has_key: false };
            if (command !== 'transcribe_audio') throw new Error(`Unexpected command: ${command}`);
            const pcm = new DataView(body.buffer, body.byteOffset, body.byteLength);
            window.whisperInvocation = { length: body.byteLength, middle: pcm.getFloat32(8000 * 4, true), headers: options.headers };
            return JSON.stringify({ language: 'en', device: 'ai', segments: [{ start: 0, end: 1, text: 'Hello world', words: [{ word: 'Hello', start: 0, end: 0.5 }, { word: 'world', start: 0.5, end: 1 }] }] });
          } };
        });
        await page.locator('#settingsBtn').click();
        await page.locator('#aiSettings summary').click();
        assert.equal(await page.locator('#aiElevenlabsModel').isVisible(), true);
        assert.deepEqual(await page.locator('#aiElevenlabsModel option').evaluateAll(options => options.map(option => option.value)), ['scribe_v2', 'scribe_v3', 'scribe_v2_medical', 'scribe_v1']);
        await page.locator('#aiElevenlabsModel').selectOption('scribe_v3');
        await page.locator('#aiAddKeyBtn').click();
        await page.locator('#aiKeyName').fill('Main');
        await page.locator('#aiKeySecret').fill('bad-key');
        await page.locator('#aiKeyTestBtn').click();
        await page.locator('#aiKeyTestStatus').filter({ hasText: 'Invalid:' }).waitFor();
        await page.locator('#aiKeyAddConfirmBtn').click();
        assert.equal(await page.locator('#aiKeyDialog').evaluate(el => el.open), true, 'known invalid key cannot be added');
        await page.locator('#aiKeySecret').fill('el-test');
        await page.locator('#aiKeyTestBtn').click();
        await page.locator('#aiKeyTestStatus').filter({ hasText: 'Valid:' }).waitFor();
        assert.deepEqual(await page.evaluate(() => window.keyTestRequest), { apiKey: 'el-test', id: '' });
        await page.locator('#aiKeyAddConfirmBtn').click();
        await page.locator('#aiAddKeyBtn').click();
        await page.locator('#aiKeyName').fill('Backup');
        await page.locator('#aiKeySecret').fill('el-backup');
        await page.locator('#aiKeyAddConfirmBtn').click();
        await page.locator('#aiKeyMode').selectOption('round_robin');
        await page.locator('#aiSaveBtn').click();
        await page.waitForFunction(() => document.querySelector('#aiConfigStatus').textContent.includes('ElevenLabs active'));
        assert.deepEqual(await page.evaluate(() => window.aiSaved), { model: 'scribe_v3', mode: 'round_robin', keys: [
          { id: '', name: 'Main', api_key: 'el-test' }, { id: '', name: 'Backup', api_key: 'el-backup' },
        ] });
        assert.equal(await page.locator('.ai-key-row input').count(), 0, 'list contains no editable fields or secrets');
        assert.equal(await page.locator('.ai-key-name').nth(1).textContent(), 'Backup');
        assert.deepEqual(await page.locator('.ai-key-row').first().locator('button').allTextContents(), ['', ''], 'actions use icons only');
        await page.getByRole('button', { name: 'Edit key Main', exact: true }).click();
        assert.equal(await page.locator('#aiKeySecret').inputValue(), '', 'saved secret is never fetched');
        await page.locator('#aiKeyTestBtn').click();
        await page.locator('#aiKeyTestStatus').filter({ hasText: 'Valid:' }).waitFor();
        assert.deepEqual(await page.evaluate(() => window.keyTestRequest), { apiKey: '', id: 'key-0' }, 'saved secret stays native');
        await page.locator('#aiKeyName').fill('Backup');
        await page.locator('#aiKeyAddConfirmBtn').click();
        assert.equal(await page.locator('#aiKeyDialog').evaluate(el => el.open), true, 'edit rejects duplicate names');
        await page.locator('#aiKeyName').fill('Main renamed');
        await page.locator('#aiKeyAddConfirmBtn').click();
        assert.equal(await page.locator('.ai-key-name').first().textContent(), 'Main renamed');
        assert.equal(await page.locator('.ai-key-row').count(), 2, 'editing replaces row without adding or reordering');
        await page.locator('#aiKeyMode').selectOption('fallback');
        await page.locator('#aiSaveBtn').click();
        await page.waitForFunction(() => window.aiSaved.mode === 'fallback');
        assert.deepEqual(await page.evaluate(() => window.aiSaved.keys), [
          { id: 'key-0', name: 'Main renamed', api_key: '' }, { id: 'key-1', name: 'Backup', api_key: '' },
        ]);
        assert.equal(await page.locator('#aiElevenlabsModel').inputValue(), 'scribe_v3');
        await page.getByRole('button', { name: 'Close settings', exact: true }).click();
        await page.locator('#whisperGenerateBtn').click();
        await page.locator('#alertDialogue[open]').waitFor();
        const invocation = await page.evaluate(() => window.whisperInvocation);
        assert.equal(invocation.length, 16000 * 4 * 10);
        assert.ok(Math.abs(invocation.middle - 0.25) < 0.01, `PCM amplitude: ${invocation.middle}`);
        assert.equal(invocation.headers['x-transcription-language'], 'id');
        assert.ok((await page.locator('.preview').textContent()).includes('Hello'));
        assert.equal(await page.locator('#lines .line-card').count(), 2);
        const gap = page.locator('#lines .line-card').last();
        assert.equal(await gap.locator('.lyric-input').inputValue(), '');
        assert.equal(await gap.locator('.line-start').inputValue(), '00:01.000');
        assert.equal(await gap.locator('.line-end').inputValue(), '00:10.000');
        await page.locator('#alertOkBtn').click();
        await page.evaluate(() => {
          const invoke = window.__TAURI_INTERNALS__.invoke;
          window.__TAURI_INTERNALS__.invoke = (command, ...args) => command === 'transcribe_audio'
            ? Promise.resolve(JSON.stringify({ segments: [] })) : invoke(command, ...args);
        });
        await page.locator('#whisperGenerateBtn').click();
        await page.locator('#confirmYesBtn').click();
        await page.locator('#alertDialogue[open]').waitFor();
        assert.ok((await page.locator('#alertMsg').textContent()).includes('Existing lyrics kept'));
        assert.ok((await page.locator('.preview').textContent()).includes('Hello'));
        await page.locator('#alertOkBtn').click();
        assert.equal(await page.locator('#whisperDevice').count(), 0);
        // Missing key disables generation; HTTP failures preserve current lyrics.
        await page.evaluate(() => {
          const invoke = window.__TAURI_INTERNALS__.invoke;
          window.__TAURI_INTERNALS__.invoke = (command, ...args) => {
            if (command === 'check_transcription_status' && window.missingElevenlabsKey) {
              return Promise.resolve({ available: false, message: 'Save an ElevenLabs API key in Settings.' });
            }
            if (command === 'transcribe_audio') throw new Error('ElevenLabs transcription failed (HTTP 401)');
            return invoke(command, ...args);
          };
        });
        await page.locator('#whisperGenerateBtn').click();
        await page.locator('#confirmYesBtn').click();
        await page.locator('#alertDialogue[open]').waitFor();
        assert.ok((await page.locator('#alertMsg').textContent()).includes('HTTP 401'));
        assert.equal(await page.locator('#lines .lyric-input').first().inputValue(), 'Hello world');
        await page.locator('#alertOkBtn').click();
        await page.evaluate(() => { window.missingElevenlabsKey = true; });
        await page.locator('#settingsBtn').click();
        await page.waitForFunction(() => document.querySelector('#whisperStatusBanner').textContent.includes('API key'));
        assert.equal(await page.locator('#whisperGenerateBtn').isDisabled(), true);
        await page.getByRole('button', { name: 'Close settings', exact: true }).click();

        // Passed lyrics retain normal color; seeking back restores future dimming.
        await page.evaluate(() => {
          document.activeElement.blur();
          window.testWaveSurfer.setTime(2);
        });
        await page.waitForFunction(() => document.querySelector('#lines .line-card').classList.contains('passed-line'));
        assert.equal(await page.locator('#lines .line-card').first().evaluate(el => getComputedStyle(el).opacity), '1');
        assert.equal(await page.locator('#lines .lyric-input').first().evaluate(el => getComputedStyle(el).opacity), '1');
        await page.evaluate(() => window.testWaveSurfer.setTime(0));
        await page.waitForFunction(() => !document.querySelector('#lines .line-card').classList.contains('passed-line'));

        const cards = page.locator('#lines .line-card');
        const originalId = await cards.first().getAttribute('data-id');
        const originalEnd = await cards.first().locator('.line-end').inputValue();
        await cards.first().getByRole('button', { name: 'Add line below', exact: true }).click();
        assert.equal(await cards.count(), 3);
        const tailId = await cards.nth(1).getAttribute('data-id');
        assert.equal(await cards.nth(1).locator('.lyric-input').evaluate(el => document.activeElement === el), true);
        assert.equal(await cards.nth(1).locator('.line-start').inputValue(), originalEnd);
        assert.equal(await cards.nth(1).locator('.line-end').inputValue(), originalEnd);
        await cards.first().getByRole('button', { name: 'Add line below', exact: true }).press('Enter');
        assert.equal(await cards.count(), 4, 'keyboard inserts once');
        assert.equal(await cards.first().getAttribute('data-id'), originalId);
        assert.equal(await cards.nth(2).getAttribute('data-id'), tailId, 'middle insertion appears below clicked card, not at bottom');
        assert.equal(await cards.nth(1).locator('.lyric-input').evaluate(el => document.activeElement === el), true);
        assert.equal(await page.evaluate(() => (() => { const store = JSON.parse(localStorage.getItem('syncedplus:workspaces')); return store.items.find(item => item.id === store.activeId).draft.lines.length; })()), 4);
        await cards.first().getByRole('button', { name: 'Add line below', exact: true }).focus();
        await page.keyboard.press('Control+z');
        assert.equal(await cards.count(), 3);
        await page.keyboard.press('Control+y');
        assert.equal(await cards.count(), 4);
        await cards.nth(1).locator('.lyric-input').fill('Inserted line');
        await cards.first().getByRole('button', { name: 'Add line below', exact: true }).focus();
        assert.ok((await page.locator('.preview').textContent()).includes('Inserted line'));
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), 'Hello world');
        await page.keyboard.press('Control+z'); // Undo text edit.
        await page.keyboard.press('Control+z'); // Undo middle insertion.
        await page.keyboard.press('Control+z'); // Undo tail insertion.
        assert.equal(await cards.count(), 2);
        assert.equal(await page.evaluate(() => (() => { const store = JSON.parse(localStorage.getItem('syncedplus:workspaces')); return store.items.find(item => item.id === store.activeId).draft.lines.length; })()), 2, 'undo updates saved draft');

        // Tauri v2 fs expects raw UTF-8 bytes and an encoded path header.
        await page.locator('#trackTitle').evaluate(el => { el.value = '日本語 café'; el.dispatchEvent(new Event('input', { bubbles: true })); });
        await page.evaluate(() => {
          const invoke = window.__TAURI_INTERNALS__.invoke;
          window.exportPath = 'C:\\Lyrics\\日本語 café.lrc';
          window.exportWrites = [];
          window.__TAURI_INTERNALS__.invoke = async (command, body, options) => {
            if (command === 'plugin:dialog|save') return window.exportPath;
            if (command === 'plugin:fs|write_text_file') {
              if (window.exportError) throw window.exportError;
              if (!(body instanceof Uint8Array)) throw new Error('Expected binary UTF-8');
              if (!options?.headers?.path) throw new Error('missing file path');
              window.exportWrites.push({ path: decodeURIComponent(options.headers.path), text: new TextDecoder('utf-8', { fatal: true }).decode(body) });
              return;
            }
            if (command === 'write_content_uri') {
              window.exportWrites.push(body);
              return;
            }
            return invoke(command, body, options);
          };
        });
        await page.locator('#exportELRC').click();
        await page.locator('#exportStandard').click();
        await page.locator('#alertDialogue[open]').waitFor();
        assert.equal(await page.locator('#alertMsg').textContent(), 'File saved!');
        const saved = await page.evaluate(() => window.exportWrites[0]);
        assert.equal(saved.path, 'C:\\Lyrics\\日本語 café.lrc');
        assert.ok(saved.text.includes('日本語 café'));
        assert.ok(saved.text.includes('Hello'));
        assert.ok(saved.text.includes('[length:00:10]\n\n'));
        assert.ok(saved.text.includes('[00:00.00]Hello world\n[00:01.00]\n'));
        assert.equal(saved.text.match(/\[00:01\.00\]/g)?.length, 1, 'no duplicate gap marker');
        assert.ok(!saved.text.includes('[offset:'));
        assert.ok(!saved.text.includes('<'), 'Standard LRC has no word timestamps');
        await page.locator('#alertOkBtn').click();

        await page.evaluate(() => { window.exportPath = null; });
        await page.locator('#exportELRC').click();
        await page.locator('#exportStandard').click();
        await page.waitForFunction(() => !document.querySelector('.export-overlay').classList.contains('is-active'));
        assert.equal(await page.evaluate(() => window.exportWrites.length), 1, 'cancel must not write');
        assert.equal(await page.locator('#alertDialogue').isVisible(), false);

        await page.evaluate(() => { window.exportPath = 'content://documents/lyrics'; });
        await page.locator('#exportELRC').click();
        await page.locator('#exportSRT').click();
        await page.locator('#alertDialogue[open]').waitFor();
        const uriSaved = await page.evaluate(() => window.exportWrites[1]);
        assert.equal(uriSaved.uri, 'content://documents/lyrics');
        assert.ok(uriSaved.data.includes('-->'));
        await page.locator('#alertOkBtn').click();

        for (const errorKind of ['string', 'Error']) {
          await page.evaluate(kind => {
            window.exportPath = 'C:\\Lyrics\\test.lrc';
            window.exportError = kind === 'string' ? 'Access denied' : new Error('Access denied');
          }, errorKind);
          await page.locator('#exportELRC').click();
          await page.locator('#exportStandard').click();
          await page.locator('#alertDialogue[open]').waitFor();
          assert.equal(await page.locator('#alertMsg').textContent(), 'Download failed: Access denied');
          assert.ok((await page.locator('.preview').textContent()).includes('Hello'), 'failed export keeps lyrics');
          await page.locator('#alertOkBtn').click();
        }

        // Close/reopen must restore lyrics, metadata, audio and cursor without a prompt.
        await page.locator('#trackTitle').evaluate(el => { el.value = 'Restored title'; });
        await page.locator('#trackArtist').evaluate(el => { el.value = 'Restored artist'; });
        await page.evaluate(() => {
          document.querySelector('#author').value = 'Restored author';
          document.querySelector('#offset').value = '125';
          window.testWaveSurfer.setTime(3);
          document.querySelector('#volume').value = '0.4';
          document.querySelector('#volume').dispatchEvent(new Event('input', { bubbles: true }));
        });
        // Capitalize only the first letter; preserve all timing and support undo.
        await cards.first().locator('.lyric-input').fill('“aku MENCINTAIMU”');
        await page.locator('#playPauseBtn').focus();
        const capitalTimes = await cards.first().locator('.time-input').evaluateAll(inputs => inputs.map(input => input.value));
        await page.locator('#selectedTrack').click();
        await page.locator('#capitalizeLinesBtn').click();
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), '“Aku MENCINTAIMU”');
        assert.deepEqual(await cards.first().locator('.time-input').evaluateAll(inputs => inputs.map(input => input.value)), capitalTimes);
        await page.keyboard.press('Escape');
        await page.locator('#playPauseBtn').focus();
        await page.keyboard.press('Control+z');
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), '“aku MENCINTAIMU”');
        // Selected word cards use A S D F G H J K L Z X C V B N M; exact capture, no repeat, safe typing/dialogs.
        await page.evaluate(() => { document.querySelector('#offset').value = '0'; });
        await cards.first().locator('.lyric-input').fill('One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen');
        await page.locator('#playPauseBtn').focus();
        await cards.first().locator('.expand-btn').click();
        assert.equal(await cards.first().locator('.expand-btn').getAttribute('aria-expanded'), 'true');
        await cards.nth(1).locator('.expand-btn').click();
        assert.equal(await cards.first().locator('.word-sync-container').isVisible(), false, 'opening another sync row collapses the previous row');
        assert.equal(await cards.nth(1).locator('.expand-btn').getAttribute('aria-expanded'), 'true');
        assert.equal(await page.locator('.word-sync-selected').count(), 1);
        await cards.nth(1).locator('.expand-btn').press('Enter');
        assert.equal(await cards.nth(1).locator('.expand-btn').getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('.word-sync-selected').count(), 0, 'active row can be collapsed');
        await cards.first().locator('.expand-btn').press('Enter');
        assert.equal(await page.locator('.expand-btn[aria-expanded="true"]').count(), 1);
        assert.deepEqual(await cards.first().locator('.word-sync-key:visible').allTextContents(), ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Z', 'X', 'C', 'V', 'B', 'N', 'M']);
        await page.evaluate(() => { document.activeElement.blur(); window.testWaveSurfer.setTime(0.4); });
        await page.keyboard.press('a');
        assert.equal(await cards.first().locator('.word-start').nth(0).inputValue(), '00:00.400');
        const beforeXSync = await cards.first().locator('.word-start').nth(1).inputValue();
        await page.evaluate(() => window.testWaveSurfer.setTime(0.8));
        await page.keyboard.press('s');
        assert.equal(await cards.first().locator('.word-start').nth(1).inputValue(), '00:00.800');
        await page.keyboard.press('Control+z');
        assert.equal(await cards.first().locator('.word-start').nth(1).inputValue(), beforeXSync);
        await page.keyboard.press('Control+y');
        await cards.first().locator('.expand-btn').click();
        await page.evaluate(() => { document.activeElement.blur(); window.testWaveSurfer.setTime(1); });
        await page.keyboard.down('s');
        await page.evaluate(() => window.testWaveSurfer.setTime(1.5));
        await page.keyboard.down('s');
        await page.keyboard.up('s');
        assert.equal(await cards.first().locator('.word-start').nth(1).inputValue(), '00:01.000');
        await page.locator('#volume').focus();
        assert.equal(await page.evaluate(() => document.activeElement.tagName), 'INPUT');
        await page.keyboard.press('s');
        assert.equal(await cards.first().locator('.word-start').nth(1).inputValue(), '00:01.000', 'typing never syncs');
        await page.locator('#playPauseBtn').focus();
        await page.locator('#settingsBtn').click();
        await page.keyboard.press('d');
        assert.equal(await cards.first().locator('.word-start').nth(2).inputValue(), '', 'dialog never syncs');
        await page.getByRole('button', { name: 'Close settings', exact: true }).click();
        await page.evaluate(() => window.testWaveSurfer.setTime(2));
        await cards.first().locator('.word-sync-key').nth(2).click();
        assert.equal(await cards.first().locator('.word-start').nth(2).inputValue(), '00:02.000');
        await page.evaluate(() => { document.activeElement.blur(); window.testWaveSurfer.setTime(2.5); });
        await page.keyboard.press('m');
        assert.equal(await cards.first().locator('.word-start').nth(15).inputValue(), '00:02.500');
        assert.equal(await cards.first().locator('.word-sync-key').nth(16).isVisible(), false);
        await page.evaluate(() => { document.querySelector('#offset').value = '125'; window.testWaveSurfer.setTime(3); });
        // No debounce wait: immediate close must keep final keystrokes.
        await cards.first().locator('.lyric-input').fill('Last edit before close');
        const savedTimes = await cards.first().locator('.time-input').evaluateAll(inputs => inputs.map(input => input.value));
        await page.reload();
        await page.waitForFunction(() => window.testWaveSurfer?.getDuration() === 10);
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() >= 3);
        assert.equal(await cards.count(), 2);
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), 'Last edit before close');
        assert.deepEqual(await cards.first().locator('.time-input').evaluateAll(inputs => inputs.map(input => input.value)), savedTimes);
        assert.equal(await page.locator('#trackTitle').inputValue(), 'Restored title');
        assert.equal(await page.locator('#trackArtist').inputValue(), 'Restored artist');
        assert.equal(await page.locator('#selectedTrackTitle').textContent(), 'Restored title');
        assert.equal(await page.locator('#selectedTrackArtist').textContent(), 'Restored artist');
        assert.equal(await page.locator('#selectedTrackArtwork').isVisible(), true);
        assert.equal(await page.locator('#author').inputValue(), 'Restored author');
        assert.equal(await page.locator('#offset').inputValue(), '125');
        assert.equal(await page.locator('#volume').inputValue(), '0.4');
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false);
        assert.equal(await page.locator('#confirmDialogue').isVisible(), false);
        assert.equal(await page.locator('#addLineBtn').isDisabled(), false);
        // Header dropdown switches independent drafts, audio, history and cursor.
        await page.locator('#selectedTrack').click();
        await page.locator('#workspaceNewBtn').click();
        await page.waitForFunction(() => document.querySelector('#trackTitle').value === '');
        assert.equal(await cards.count(), 0);
        assert.equal(await page.evaluate(() => window.testWaveSurfer.isPlaying()), false);
        await page.locator('#trackTitle').evaluate(el => { el.value = 'Second song'; el.dispatchEvent(new Event('input', { bubbles: true })); });
        await page.locator('#selectedTrack').click();
        assert.equal(await page.locator('.workspace-option').count(), 2);
        await page.locator('.workspace-option').filter({ hasText: 'Restored title' }).click();
        await page.waitForFunction(() => document.querySelector('#trackTitle').value === 'Restored title' && window.testWaveSurfer.getDuration() === 10);
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), 'Last edit before close');
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() >= 3);
        await page.locator('#selectedTrack').click();
        await page.locator('.workspace-option').filter({ hasText: 'Second song' }).click();
        await page.waitForFunction(() => document.querySelector('#trackTitle').value === 'Second song');
        assert.equal(await cards.count(), 0, 'lyrics never leak to second workspace');
        await page.locator('#selectedTrack').click();
        await page.locator('#workspaceRenameBtn').click();
        await page.locator('#workspaceNameInput').fill('Second workspace');
        await page.locator('#workspaceNameForm').getByRole('button', { name: 'Simpan nama' }).click();
        assert.equal(await page.locator('#selectedTrackTitle').textContent(), 'Second workspace');
        await page.reload();
        await page.waitForFunction(() => document.querySelector('#selectedTrackTitle').textContent === 'Second workspace');
        assert.equal(await cards.count(), 0, 'active workspace survives reload');
        await page.locator('#selectedTrack').click();
        await page.locator('#workspaceDeleteBtn').click();
        await page.locator('#confirmYesBtn').click();
        await page.waitForFunction(() => document.querySelector('#trackTitle').value === 'Restored title' && window.testWaveSurfer.getDuration() === 10);
        await page.waitForFunction(() => window.testWaveSurfer.getCurrentTime() >= 3);
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), 'Last edit before close');
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('syncedplus:workspaces')).items.length), 1);
        // Restore itself must not overwrite saved position or metadata.
        assert.equal(await page.evaluate(() => (() => { const store = JSON.parse(localStorage.getItem('syncedplus:workspaces')); return store.items.find(item => item.id === store.activeId).draft.currentTime; })()), 3);
        const retainedDraft = await page.evaluate(() => localStorage.getItem('syncedplus:workspaces'));
        await page.route('**/test.wav', route => route.abort());
        await page.reload();
        await page.locator('#alertDialogue[open]').waitFor();
        assert.equal(await cards.first().locator('.lyric-input').inputValue(), 'Last edit before close', 'missing audio keeps lyrics');
        assert.equal(await page.evaluate(() => localStorage.getItem('syncedplus:workspaces')), retainedDraft, 'failed restore does not erase saved draft');
        await page.locator('#alertOkBtn').click();
        // Legacy draft migrates once and remains as an untouched recovery copy.
        const legacyDraft = JSON.stringify({ metadata: { title: 'Legacy song', artist: 'Legacy artist' }, lines: [], audioPath: null });
        await page.evaluate(legacy => {
          localStorage.setItem('syncedplus:draft', legacy);
          localStorage.removeItem('syncedplus:workspaces');
          const setItem = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) { if (key !== 'syncedplus:workspaces') return setItem.call(this, key, value); };
        }, legacyDraft);
        await page.reload();
        await page.waitForFunction(() => document.querySelector('#trackTitle').value === 'Legacy song');
        assert.equal(await page.evaluate(() => localStorage.getItem('syncedplus:draft')), legacyDraft);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('syncedplus:workspaces')).items.length), 1);
        // Backup export is JSON, excludes secrets/paths, import merges and flags timing issues.
        await page.evaluate(() => {
          window.__TAURI_INTERNALS__ ||= { invoke: async () => ({ available: false }) };
          const invoke = window.__TAURI_INTERNALS__.invoke;
          window.__TAURI_INTERNALS__.invoke = async (command, body, options) => {
            if (command === 'plugin:dialog|save') { window.backupOptions = body; return 'C:\\backup.json'; }
            if (command === 'plugin:fs|write_text_file') { window.backupContent = new TextDecoder().decode(body); return; }
            return invoke(command, body, options);
          };
        });
        await page.locator('#selectedTrack').click();
        await page.locator('#workspaceBackupBtn').click();
        await page.locator('#alertDialogue[open]').waitFor();
        assert.deepEqual(await page.evaluate(() => window.backupOptions.options.filters[0].extensions), ['json', 'txt']);
        const backup = JSON.parse(await page.evaluate(() => window.backupContent));
        assert.equal(backup.format, 'syncedplus-workspaces');
        assert.equal(backup.items[0].draft.metadata.title, 'Legacy song');
        assert.equal(backup.items[0].draft.audioPath, null);
        await page.locator('#alertOkBtn').click();
        const file = { name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'syncedplus-workspaces', version: 1, items: [{ name: 'Imported', draft: { duration: 10, metadata: { title: 'Imported song' }, lines: [[0, 5, 'First', []], [4, 3, 'Bad end', []], [6, 12, 'Past end', []]] } }] })) };
        await page.locator('#workspaceBackupFile').setInputFiles(file);
        await page.locator('#confirmYesBtn').click();
        await page.locator('#alertDialogue[open]').waitFor();
        await page.locator('#alertOkBtn').click();
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('syncedplus:workspaces')).items.length), 2, 'import appends without replacing');
        assert.equal(await page.locator('#trackTitle').inputValue(), 'Legacy song');
        await page.locator('#selectedTrack').click();
        await page.locator('.workspace-option').filter({ hasText: 'Imported' }).click();
        await page.waitForFunction(() => document.querySelector('#trackTitle').value === 'Imported song');
        assert.equal(await page.locator('#timestampIssues').isVisible(), true);
        assert.equal(await page.locator('.timestamp-warning').count(), 2);
        await page.locator('#timestampIssueSummary').click();
        await page.locator('.timestamp-issue-link').last().click();
        assert.equal(await cards.last().locator('.line-start').evaluate(el => document.activeElement === el), true);
        assert.equal(await cards.last().locator('.line-end').inputValue(), '00:12.000', 'validation does not silently rewrite imported times');
        await page.locator('#workspaceBackupFile').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{broken') });
        await page.locator('#alertDialogue[open]').waitFor();
        assert.ok((await page.locator('#alertMsg').textContent()).includes('Impor backup gagal'));
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('syncedplus:workspaces')).items.length), 2);
        await page.locator('#alertOkBtn').click();
      }
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}x${height}: header, metadata, search, keyboard, layout`);
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
