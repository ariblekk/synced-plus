// Pure lyric/time utilities shared by the browser app and assert-based tests.
// No DOM, wavesurfer, or storage access lives here.
(function (root) {
  const TIME_REGEX = /^(\d{2}):(\d{2})\.(\d{2,3})$/;
  const SRT_TIME_REGEX = /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;
  const LINE_FORBIDDEN_CHARS_REGEX = /[<>]/g;
  const METADATA_REGEX = /^\[(ti|ar|al|by|offset):(.*?)]$/;
  const LINE_MATCH_REGEX = /^\[(\d{2}:\d{2}\.\d{2,3})](.*)$/;
  const WORD_SPLIT_REGEX = /<(\d{2}:\d{2}\.\d{2,3})>([^<]*)/g;

  const formatTime = (seconds, precision = 3) => {
    if (isNaN(seconds)) return precision === 3 ? "00:00.000" : "00:00.00";
    const factor = precision === 3 ? 1000 : 100;
    const totalMs = Math.round(seconds * factor);
    const mins = Math.floor(totalMs / (60 * factor));
    const secs = Math.floor((totalMs % (60 * factor)) / factor);
    const ms = totalMs % factor;
    const fMins = String(mins).padStart(2, "0");
    const fSecs = String(secs).padStart(2, "0");
    const fMs = String(ms).padStart(precision, "0");
    return `${fMins}:${fSecs}.${fMs}`;
  };

  const formatSRTTime = (seconds) => {
    if (isNaN(seconds)) return "00:00:00,000";
    const totalMs = Math.round(seconds * 1000);
    const hrs = Math.floor(totalMs / 3600000);
    const mins = Math.floor((totalMs % 3600000) / 60000);
    const secs = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    const fHrs = String(hrs).padStart(2, "0");
    const fMins = String(mins).padStart(2, "0");
    const fSecs = String(secs).padStart(2, "0");
    const fMs = String(ms).padStart(3, "0");
    return `${fHrs}:${fMins}:${fSecs},${fMs}`;
  };

  const parseTime = (timeString) => {
    const match = timeString.match(TIME_REGEX);
    if (!match) return 0;
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    const fracStr = match[3];
    const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
    return mins * 60 + secs + frac;
  };

  const parseSRTTime = (timeString) => {
    const match = timeString.match(SRT_TIME_REGEX);
    if (!match) return 0;
    const hrs = parseInt(match[1], 10);
    const mins = parseInt(match[2], 10);
    const secs = parseInt(match[3], 10);
    const ms = parseInt(match[4], 10);
    return hrs * 3600 + mins * 60 + secs + ms / 1000;
  };

  class LyricWord {
    constructor(text = "", time = null) {
      this.id = crypto.randomUUID();
      this.time = time;
      this.text = text;
    }
  }

  class LyricLine {
    constructor(start = 0, end = 0, text = "") {
      this.id = crypto.randomUUID();
      this._start = start;
      this._end = end;
      this.text = text;
      this.words = [];
      this.isEditing = false;
      this.isWordSyncExpanded = false;
    }

    get start() {
      return this._start;
    }
    set start(val) {
      this._start = Math.max(0, val);
      if (this._end < this._start) this._end = this._start;
    }

    get end() {
      return this._end;
    }
    set end(val) {
      this._end = Math.max(this._start, val);
    }

    setWordsFromText(newText) {
      this.text = newText;
      const trimmedText = newText.trim();
      const wordStrings = trimmedText ? trimmedText.split(/\s+/) : [];
      this.words = wordStrings.map((w, i) => {
        const existing = this.words[i];
        return new LyricWord(
          w,
          existing?.time ?? (i === 0 ? this.start : null),
        );
      });
    }
  }

  const compressLines = (lines) => {
    return lines.map((l) => [
      l.start,
      l.end,
      l.text,
      l.words.map((w) => w.time),
    ]);
  };
  const decompressLines = (compressedLines) => {
    return compressedLines.map((p) => {
      const [start, end, text, wordTimes] = p;
      const line = new LyricLine(start, end, text);
      const timesArray = wordTimes || [];
      const trimmedText = text.trim();
      if (trimmedText) {
        line.words = trimmedText
          .split(/\s+/)
          .map((w, i) => new LyricWord(w, timesArray[i] ?? null));
      }
      return line;
    });
  };

  class HistoryManager {
    constructor(maxHistory = 20) {
      this.undoStack = [];
      this.redoStack = [];
      this.maxHistory = maxHistory;
    }

    save(stateStr) {
      if (
        this.undoStack.length > 0 &&
        this.undoStack[this.undoStack.length - 1] === stateStr
      )
        return false;

      this.undoStack.push(stateStr);
      if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
      this.redoStack = [];
      return true;
    }

    undo() {
      if (this.undoStack.length <= 1) return null;
      this.redoStack.push(this.undoStack.pop());
      return this.undoStack[this.undoStack.length - 1];
    }

    redo() {
      if (this.redoStack.length === 0) return null;
      const state = this.redoStack.pop();
      this.undoStack.push(state);
      return state;
    }

    clear() {
      this.undoStack = [];
      this.redoStack = [];
    }
  }

  const VOCAL_GAP_SECONDS = 5;

  class LyricFormatter {
    static parse(text, parseTimeFunc, parseSRTTimeFunc) {
      const lines = text.split("\n");
      const meta = {};
      const parsedLines = [];

      const isSRT = lines.some((l) => SRT_TIME_REGEX.test(l));
      const isLRC = lines.some(
        (l) => LINE_MATCH_REGEX.test(l.trim()) || METADATA_REGEX.test(l.trim()),
      );
      const isRawText = !isSRT && !isLRC;

      if (isSRT) {
        const blocks = text.trim().split(/\r?\n\r?\n/);
        blocks.forEach((b) => {
          const blockLines = b.split(/\r?\n/);
          if (blockLines.length >= 3) {
            const timeMatch = blockLines[1].match(
              /(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/,
            );
            if (timeMatch) {
              const start = parseSRTTimeFunc(timeMatch[1]);
              const end = parseSRTTimeFunc(timeMatch[2]);
              const content = blockLines.slice(2).join("\\n");
              const newLine = new LyricLine(start, end);
              newLine.setWordsFromText(content);
              parsedLines.push(newLine);
            }
          }
        });
      } else if (isRawText) {
        let lastTime = 0;
        lines.forEach((l) => {
          const trimmed = l.trim();
          if (!trimmed) return;
          const newLine = new LyricLine(lastTime, lastTime);
          newLine.setWordsFromText(trimmed);
          parsedLines.push(newLine);
        });
      } else {
        lines.forEach((l) => {
          l = l.trim();
          if (!l) return;
          const metaMatch = l.match(METADATA_REGEX);
          if (metaMatch) {
            meta[metaMatch[1]] = metaMatch[2];
            return;
          }

          const lineMatch = l.match(LINE_MATCH_REGEX);
          if (lineMatch) {
            const lineTime = parseTimeFunc(lineMatch[1]);
            let content = lineMatch[2];

            if (content.trim() === "") {
              if (parsedLines.length > 0) {
                const lastLine = parsedLines[parsedLines.length - 1];
                if (!lastLine.end || lastLine.end <= lastLine.start) {
                  lastLine.end = lineTime;
                  return;
                }
              }
              parsedLines.push(new LyricLine(lineTime, lineTime));
              return;
            }

            const newLine = new LyricLine(lineTime, lineTime);
            WORD_SPLIT_REGEX.lastIndex = 0;
            let wordMatch;

            if (content.includes("<") && content.includes(">")) {
              while ((wordMatch = WORD_SPLIT_REGEX.exec(content)) !== null)
                newLine.words.push(
                  new LyricWord(
                    wordMatch[2].trim(),
                    parseTimeFunc(wordMatch[1]),
                  ),
                );
              if (newLine.words.length > 0) {
                const lastWord = newLine.words[newLine.words.length - 1];
                if (lastWord.text === "") {
                  newLine.end = lastWord.time;
                  newLine.words.pop();
                }
              }
            }

            if (newLine.words.length > 0)
              newLine.text = newLine.words.map((w) => w.text).join(" ");
            else newLine.setWordsFromText(content);
            parsedLines.push(newLine);
          }
        });
      }
      return { meta, lines: parsedLines };
    }

    static generateELRC(
      lines,
      meta,
      durationStr,
      trailingTag,
      forPreview = false,
      type = "enhanced",
    ) {
      let elrc = "";
      if (meta.title) elrc += `[ti:${meta.title}]\n`;
      if (meta.artist) elrc += `[ar:${meta.artist}]\n`;
      if (meta.album) elrc += `[al:${meta.album}]\n`;
      if (meta.by) elrc += `[by:${meta.by}]\n`;
      elrc += `[length:${durationStr.split(".")[0]}]\n\n`;
      // Offset stays editable; bake it into timestamps instead of emitting a tag.
      const offset = (parseInt(meta.offset, 10) || 0) / 1000;
      const timeAt = (time) => formatTime(Math.max(0, time - offset), 2);

      lines.forEach((l, i) => {
        const startStr = timeAt(l.start);
        const endStr = timeAt(l.end);

        if (forPreview && type === "standard") {
          let lineText =
            l.words.length > 0 ? l.words.map((w) => w.text).join(" ") : l.text;
          elrc += `<span id="prev-l${i}">[${startStr}]${lineText}</span>\n`;
        } else if (l.words.length > 0) {
          let lineStr = `[${startStr}]`;
          l.words.forEach((w, j) => {
            let time =
              w.time !== null && w.time !== "" ? timeAt(w.time) : "";
            if (j === 0 && time === "") time = startStr;
            if (forPreview)
              lineStr += `<span id="prev-l${i}-w${j}">${time ? `&lt;${time}&gt;` : ""}${w.text}</span> `;
            else {
              if (type === "enhanced")
                lineStr += `${time ? `<${time}>` : ""}${w.text} `;
              else lineStr += `${w.text} `;
            }
          });

          if (trailingTag && type === "enhanced" && l.end && l.end > l.start) {
            if (forPreview)
              lineStr += `<span style="color: var(--accent-muted);" title="line end indicator">&lt;${endStr}&gt;</span>`;
            else lineStr += `<${endStr}>`;
          }

          elrc += lineStr.trimEnd() + "\n";
        } else {
          if (forPreview)
            elrc += `<span id="prev-l${i}">[${startStr}]${l.text}</span>\n`;
          else elrc += `[${startStr}]${l.text}\n`;
        }

        const next = lines[i + 1];
        const trackEnd = durationStr.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
        const gapEnd = l.end && l.end > l.start && (next ? next.start : trackEnd) - l.end >= VOCAL_GAP_SECONDS;
        const hasText = l.text.trim() || l.words.some(word => word.text.trim());
        const explicitEnd = next && !next.text.trim() && !next.words.length && Math.abs(next.start - l.end) < 0.01;
        if (hasText && !explicitEnd && gapEnd && (type === "standard" || !trailingTag)) {
          if (forPreview)
            elrc += `<span style="color: var(--accent-muted);" title="line end indicator">[${endStr}]</span>\n`;
          else elrc += `[${endStr}]\n`;
        }
      });
      return elrc;
    }

    static generateSRT(lines, forPreview = false) {
      let srt = "";
      let seq = 1;

      lines.forEach((l, i) => {
        let start = l.start;
        let end = l.end;
        if (!end || end === start) {
          const nextLine = lines[i + 1];
          end = nextLine ? nextLine.start : start + 2;
        }

        const formattedText = l.text.replace(/\\n/g, "\n");
        if (forPreview)
          srt += `<span id="prev-l${i}">${seq}\n${formatSRTTime(start)} --> ${formatSRTTime(end)}\n${formattedText}</span>\n\n`;
        else
          srt += `${seq}\n${formatSRTTime(start)} --> ${formatSRTTime(end)}\n${formattedText}\n\n`;
        seq++;
      });

      return srt.trim();
    }
  }

  // ponytail: infer non-vocal gaps from STT timings; no separate vocal detector.
  const addVocalGaps = (lines, duration) => {
    const result = [];
    let end = 0;
    for (const line of lines) {
      if (line.start - end >= VOCAL_GAP_SECONDS) result.push(new LyricLine(end, line.start));
      result.push(line);
      end = Math.max(end, line.end);
    }
    if (lines.length && duration - end >= VOCAL_GAP_SECONDS) result.push(new LyricLine(end, duration));
    return result;
  };

  const api = {
    TIME_REGEX,
    SRT_TIME_REGEX,
    LINE_FORBIDDEN_CHARS_REGEX,
    METADATA_REGEX,
    LINE_MATCH_REGEX,
    WORD_SPLIT_REGEX,
    formatTime,
    formatSRTTime,
    parseTime,
    parseSRTTime,
    LyricWord,
    LyricLine,
    compressLines,
    decompressLines,
    HistoryManager,
    VOCAL_GAP_SECONDS,
    LyricFormatter,
    addVocalGaps,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LyricCore = api;
})(typeof window === 'undefined' ? globalThis : window);
