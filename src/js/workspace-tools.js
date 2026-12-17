// Shared by browser and assert-based tests; no secrets or audio paths enter backups.
(function (root) {
  const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
  const text = (value, max) => typeof value === 'string' && value.length <= max;
  const time = value => Number.isFinite(value) && Math.abs(value) <= 604800;
  function cleanDraft(draft) {
    if (draft === null) return null;
    if (!draft || !Array.isArray(draft.lines) || draft.lines.length > 20000 || !draft.lines.every(line =>
      Array.isArray(line) && line.length === 4 && time(line[0]) && time(line[1]) && text(line[2], 10000) &&
      Array.isArray(line[3]) && line[3].length <= 10000 && line[3].every(t => t === null || t === '' || time(t)))) {
      throw new Error('Data lirik backup tidak valid.');
    }
    const metadata = {};
    for (const key of ['title', 'artist', 'album', 'by', 'offset']) {
      const value = draft.metadata?.[key] ?? '';
      if (!text(value, 2000)) throw new Error('Metadata backup tidak valid.');
      metadata[key] = value;
    }
    return {
      lines: draft.lines.map(line => [line[0], line[1], line[2], [...line[3]]]), metadata,
      duration: time(draft.duration) && draft.duration >= 0 ? draft.duration : 0,
      currentTime: time(draft.currentTime) && draft.currentTime >= 0 ? draft.currentTime : 0,
      playbackStartTime: time(draft.playbackStartTime) && draft.playbackStartTime >= 0 ? draft.playbackStartTime : 0,
      volume: Number.isFinite(draft.volume) && draft.volume >= 0 && draft.volume <= 1 ? draft.volume : 1,
      playbackRate: Number.isFinite(draft.playbackRate) && draft.playbackRate > 0 && draft.playbackRate <= 16 ? draft.playbackRate : 1,
      audioName: '', audioPath: null, audioStorageId: null, artwork: '',
    };
  }
  function cleanItems(items) {
    if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('Backup harus berisi 1–100 workspace.');
    let count = 0;
    return items.map(item => {
      if (!item || !text(item.name, 80)) throw new Error('Nama workspace backup tidak valid.');
      const draft = cleanDraft(item.draft);
      count += draft?.lines.length || 0;
      if (count > 50000) throw new Error('Backup terlalu besar: maksimal 50.000 baris total.');
      return { name: item.name, draft };
    });
  }
  function exportBackup(items) {
    const content = JSON.stringify({ format: 'syncedplus-workspaces', version: 1, items: cleanItems(items) }, null, 2);
    if (new TextEncoder().encode(content).length > MAX_BACKUP_BYTES) throw new Error('Backup melebihi 20 MB.');
    return content;
  }
  function importBackup(content) {
    if (typeof content !== 'string' || new TextEncoder().encode(content).length > MAX_BACKUP_BYTES) throw new Error('Backup melebihi 20 MB.');
    let data;
    try { data = JSON.parse(content); } catch (_) { throw new Error('File bukan JSON backup yang valid.'); }
    if (data?.format !== 'syncedplus-workspaces' || data.version !== 1) throw new Error('Format atau versi backup tidak didukung.');
    return cleanItems(data.items);
  }
  function timestampIssues(lines, duration, offset = 0) {
    let furthestEnd = -Infinity;
    return lines.map(line => {
      const messages = [];
      const start = line.start - offset;
      const end = line.end - offset;
      if (!Number.isFinite(start) || !Number.isFinite(end)) messages.push('Timestamp tidak valid');
      else {
        if (start < 0 || end < 0) messages.push('Timestamp sebelum awal audio');
        if (end < start) messages.push('Waktu akhir sebelum awal');
        if (duration > 0 && (start > duration + 0.001 || end > duration + 0.001)) messages.push('Melewati durasi audio');
        if (start < furthestEnd - 0.001) messages.push('Tumpang tindih dengan baris sebelumnya');
        furthestEnd = Math.max(furthestEnd, end);
      }
      return messages;
    });
  }
  const capitalizeLine = text => text.replace(/\p{L}/u, letter => letter.toUpperCase());
  const api = { MAX_BACKUP_BYTES, exportBackup, importBackup, timestampIssues, capitalizeLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkspaceTools = api;
})(typeof window === 'undefined' ? globalThis : window);
