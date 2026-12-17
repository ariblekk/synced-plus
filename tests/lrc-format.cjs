// Run: node tests/lrc-format.cjs
const assert = require('node:assert/strict');
const { LyricFormatter: Formatter, addVocalGaps: addGaps } = require('../src/js/lyric-core.js');
const lines = [
  { start: 20.75, end: 25.5, text: 'Maafkan diriku yang salah', words: [] },
  { start: 25.87, end: 30, text: 'Membuat hatimu lelah', words: [{ text: 'Membuat', time: 25.87 }, { text: 'hatimu lelah', time: 26.5 }] },
  { start: 40, end: 44, text: 'Berikutnya', words: [] },
];
const meta = { title: 'Judul', artist: 'Artis', album: 'Album', offset: '0' };
assert.equal(Formatter.generateELRC(lines, meta, '03:32.00', false, false, 'standard'),
  '[ti:Judul]\n[ar:Artis]\n[al:Album]\n[length:03:32]\n\n[00:20.75]Maafkan diriku yang salah\n[00:25.87]Membuat hatimu lelah\n[00:30.00]\n[00:40.00]Berikutnya\n[00:44.00]\n');
for (const offset of ['0', '500', '-500']) {
  const output = Formatter.generateELRC(lines, { ...meta, offset }, '03:32.00', false, false, 'standard');
  assert.ok(!output.includes('[offset:'));
  assert.ok(!output.includes('<'));
}
assert.ok(Formatter.generateELRC(lines, { ...meta, offset: '500' }, '03:32.00', true, false, 'enhanced').includes('<00:25.37>'));
assert.ok(Formatter.generateELRC([{ start: 0.1, end: 0.2, text: 'Awal', words: [] }], { offset: '500' }, '00:01.00', false, false, 'standard').includes('[00:00.00]Awal'));
const vocals = [
  { start: 5, end: 7, text: 'Halo', words: [] },
  { start: 12, end: 13, text: 'Dunia', words: [] },
];
const withGaps = addGaps(vocals, 18);
assert.deepEqual(withGaps.map(l => [l.start, l.end, l.text]), [[0, 5, ''], [5, 7, 'Halo'], [7, 12, ''], [12, 13, 'Dunia'], [13, 18, '']]);
assert.equal(addGaps([], 12).length, 0);
assert.equal(addGaps([{ start: 1, end: 11 }], 12).length, 1, 'one-second pauses ignored');
const gapOutput = Formatter.generateELRC(withGaps, {}, '00:18.00', false, false, 'standard');
assert.equal(gapOutput, '[length:00:18]\n\n[00:00.00]\n[00:05.00]Halo\n[00:07.00]\n[00:12.00]Dunia\n[00:13.00]\n');
const shortGaps = [{ start: 4.9, end: 6, text: 'Verse', words: [] }, { start: 10.9, end: 12, text: 'Chorus', words: [] }];
assert.equal(addGaps(shortGaps, 16.9).length, 2, 'gaps under five seconds add no rows');
assert.equal(Formatter.generateELRC(shortGaps, {}, '00:16.90', false, false, 'standard'), '[length:00:16]\n\n[00:04.90]Verse\n[00:10.90]Chorus\n');
// Enhanced must not manufacture blank rows for short pauses between sung lines.
const enhancedLines = [
  { start: 28.04, end: 30.76, text: 'Denganmu, kuhabiskan waktu', words: [{ text: 'Denganmu,', time: 28.04 }, { text: 'kuhabiskan', time: 29.24 }, { text: 'waktu', time: 30.38 }] },
  { start: 31, end: 35.2, text: 'Bersamamu terasa cepat berlalu.', words: [{ text: 'Bersamamu', time: 30.98 }] },
  { start: 36.01, end: 38.06, text: 'Cepat berlalu.', words: [{ text: 'Cepat', time: 36.32 }] },
  { start: 40.66, end: 42.38, text: 'Kata', words: [{ text: 'Kata', time: 40.66 }] },
];
for (const preview of [false, true]) {
  const output = Formatter.generateELRC(enhancedLines, {}, '00:44.00', false, preview, 'enhanced');
  for (const marker of ['[00:30.76]', '[00:35.20]', '[00:38.06]', '[00:42.38]']) assert.ok(!output.includes(marker), `no short-gap marker ${marker}`);
  assert.ok(output.includes(preview ? '&lt;00:29.24&gt;' : '<00:29.24>'), 'word timing unchanged');
}
assert.ok(Formatter.generateELRC(lines, {}, '03:32.00', false, false, 'enhanced').includes('\n[00:30.00]\n'), 'long gaps still marked');
assert.ok(!Formatter.generateELRC(lines, {}, '03:32.00', false, false, 'enhanced').includes('\n[00:25.50]\n'));
assert.equal(Formatter.generateELRC(withGaps, {}, '00:18.00', false, false, 'enhanced'), gapOutput, 'explicit long gaps never duplicated');
const trailing = Formatter.generateELRC(enhancedLines, {}, '00:44.00', true, false, 'enhanced');
assert.ok(trailing.includes('<00:30.76>'), 'optional inline end tag remains');
assert.ok(!trailing.includes('\n[00:30.76]\n'));
console.log('PASS: Standard/Enhanced LRC, offsets, five-second gap threshold, word/end tags, no duplicate gap timestamps');
