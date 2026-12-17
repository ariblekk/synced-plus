// Run: node tests/lyric-core.cjs
const assert = require('node:assert/strict');
const {
  formatTime, formatSRTTime, parseTime, parseSRTTime,
  LyricWord, LyricLine, compressLines, decompressLines,
  HistoryManager, LyricFormatter,
} = require('../src/js/lyric-core.js');

// --- time formatting/parsing ---
assert.equal(formatTime(0), '00:00.000');
assert.equal(formatTime(65.5), '01:05.500');
assert.equal(formatTime(3661.25, 2), '61:01.25');
assert.equal(formatTime(NaN), '00:00.000');
assert.equal(formatSRTTime(3661.5), '01:01:01,500');
assert.equal(parseTime('01:05.50'), 65.5);
assert.equal(parseTime('01:05.505'), 65.505);
assert.equal(parseTime('bad'), 0);
assert.equal(parseSRTTime('01:02:03,456'), 3723.456);
assert.equal(parseSRTTime('bad'), 0);
assert.ok(Math.abs(parseTime(formatTime(123.456, 3)) - 123.456) < 0.001);

// --- LyricLine / LyricWord ---
const line = new LyricLine(1, 2, 'halo dunia');
line.setWordsFromText('halo dunia');
assert.equal(line.words.length, 2);
assert.equal(line.words[0].text, 'halo');
assert.equal(line.words[0].time, 1, 'first word inherits line start');
assert.equal(line.words[1].time, null);
line.start = 5;
assert.equal(line.end, 5, 'end clamps to start');
line.end = 3;
assert.equal(line.end, 5, 'end cannot precede start');
line.start = -2;
assert.equal(line.start, 0, 'start clamps to zero');

// setWordsFromText preserves existing word times
const timed = new LyricLine(0, 0);
timed.words = [new LyricWord('satu', 1.5), new LyricWord('dua', 2.5)];
timed.setWordsFromText('satu dua tiga');
assert.deepEqual(timed.words.map(w => w.time), [1.5, 2.5, null]);

// --- compress/decompress round-trip ---
const original = [
  Object.assign(new LyricLine(1.25, 4.5, 'first line'), { words: [new LyricWord('first', 1.25), new LyricWord('line', 2.0)] }),
  new LyricLine(5, 0, ''),
];
const restored = decompressLines(compressLines(original));
assert.equal(restored.length, 2);
assert.equal(restored[0].start, 1.25);
assert.equal(restored[0].end, 4.5);
assert.equal(restored[0].text, 'first line');
assert.equal(restored[0].words.length, 2);
assert.equal(restored[0].words[0].text, 'first');
assert.equal(restored[0].words[0].time, 1.25);
assert.equal(restored[0].words[1].time, 2.0);
assert.equal(restored[1].text, '');
assert.deepEqual(restored[1].words, []);

// --- HistoryManager ---
const history = new HistoryManager(3);
history.save('a');
history.save('b');
history.save('c');
history.save('d');
assert.equal(history.undoStack.length, 3, 'max history enforced');
assert.equal(history.undo(), 'c');
assert.equal(history.undo(), 'b');
assert.equal(history.undo(), null, 'oldest state shifted out by max history');
assert.equal(history.redo(), 'c');
history.save('x');
assert.equal(history.redoStack.length, 0, 'new save clears redo');
history.clear();
assert.equal(history.undoStack.length, 0);

// --- LyricFormatter.parse: LRC ---
const lrc = '[ti:Song]\n[ar:Artist]\n[offset:500]\n\n[00:01.00]first line\n[00:05.00]<00:05.50>second <00:06.00>line\n[00:10.00]\n';
const parsed = LyricFormatter.parse(lrc, parseTime, parseSRTTime);
assert.equal(parsed.meta.ti, 'Song');
assert.equal(parsed.meta.ar, 'Artist');
assert.equal(parsed.meta.offset, '500');
assert.equal(parsed.lines.length, 2, 'empty timestamp closes previous line instead of adding a row');
assert.equal(parsed.lines[0].text, 'first line');
assert.equal(parsed.lines[1].words.length, 2);
assert.equal(parsed.lines[1].words[0].time, 5.5);
assert.equal(parsed.lines[1].words[1].time, 6.0);
assert.equal(parsed.lines[1].end, 10, 'trailing empty timestamp becomes line end');

// --- LyricFormatter.parse: SRT ---
const srt = '1\n00:00:01,000 --> 00:00:04,000\nHello world\n\n2\n00:00:05,000 --> 00:00:08,000\nSecond line\n';
const srtParsed = LyricFormatter.parse(srt, parseTime, parseSRTTime);
assert.equal(srtParsed.lines.length, 2);
assert.equal(srtParsed.lines[0].start, 1);
assert.equal(srtParsed.lines[0].end, 4);
assert.equal(srtParsed.lines[0].text, 'Hello world');

// --- LyricFormatter.parse: raw text ---
const rawParsed = LyricFormatter.parse('just\nsome\ntext\n', parseTime, parseSRTTime);
assert.equal(rawParsed.lines.length, 3);
assert.ok(rawParsed.lines.every(l => l.start === 0));

// --- generateSRT ---
const srtOut = LyricFormatter.generateSRT([
  Object.assign(new LyricLine(1, 3, 'one\ntwo'), {}),
  new LyricLine(4, 0, 'three'),
]);
assert.ok(srtOut.startsWith('1\n00:00:01,000 --> 00:00:03,000\none\ntwo'));
assert.ok(srtOut.includes('2\n00:00:04,000 --> 00:00:06,000\nthree'), 'missing end falls back to start+2');

console.log('PASS: lyric-core time utils, line model, history, compress round-trip, LRC/SRT/raw parse, SRT export');
