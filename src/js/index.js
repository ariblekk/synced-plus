document.addEventListener("DOMContentLoaded", () => {
  const CURRENT_VERSION = "1.3.3";
  let loadedAudio = null;
  let currTrackName = "";
  let currAudioFilePath = null;
  let audioStorageId = null; // Retain older drafts that cached imported audio.
  let trackArtwork = "";
  let restoringDraft = true;
  let restoringSession = false;
  let draftSaveWarningShown = false;
  let workspaceStore = null;
  let workspaceSwitching = false;
  let audioFetching = false;
  // ponytail: 16 direct shortcuts per row; later words keep clock controls, add explicit paging if needed.
  const WORD_SYNC_KEYS = ["a", "s", "d", "f", "g", "h", "j", "k", "l", "z", "x", "c", "v", "b", "n", "m"];
  let wordSyncLineId = null;

  const metaName = document.getElementById("trackTitle");
  const metaArtist = document.getElementById("trackArtist");
  const metaAlbum = document.getElementById("trackAlbum");
  if (!loadedAudio) {
    metaName.value = "";
    metaArtist.value = "";
    metaAlbum.value = "";
  }

  const accentPrimary = getComputedStyle(
    document.documentElement,
  ).getPropertyValue("--accent-primary");
  const accentSecondary = getComputedStyle(
    document.documentElement,
  ).getPropertyValue("--accent-secondary");
  const accentSurface = getComputedStyle(
    document.documentElement,
  ).getPropertyValue("--accent-srf");
  const accentText = getComputedStyle(
    document.documentElement,
  ).getPropertyValue("--accent-txt");

  const toast = document.getElementById("loadingToast");

  const currTime = document.getElementById("currentTime");
  const duration = document.getElementById("duration");

  const {
    LINE_FORBIDDEN_CHARS_REGEX,
    formatTime,
    parseTime,
    parseSRTTime,
    LyricWord,
    LyricLine,
    compressLines,
    decompressLines,
    HistoryManager,
    LyricFormatter,
    addVocalGaps,
  } = window.LyricCore;
  const {
    SettingsManager,
    customAlert,
    customConfirm,
    debounce,
    timeout,
  } = window.AppUtils;
  const appSettings = new SettingsManager();

  const hotkeysModal = document.getElementById("hotkeysModal");
  if (hotkeysModal) {
    hotkeysModal.addEventListener("click", (e) => {
      if (e.target === hotkeysModal) {
        const rect = e.target.getBoundingClientRect();
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
          hotkeysModal.close();
      }
    });
  }

  const closeHotkeysBtn = document.getElementById("closeHotkeysBtn");
  if (closeHotkeysBtn)
    closeHotkeysBtn.addEventListener("click", () => {
      if (hotkeysModal) hotkeysModal.close();
    });

  const seekStepInput = document.getElementById("seekStep");
  const seekStepDec = document.getElementById("seekStepDec");
  const seekStepInc = document.getElementById("seekStepInc");

  if (seekStepInput) {
    seekStepInput.value = appSettings.seekStep;
    const updSeekStep = (val) => {
      let parsed = parseFloat(val);
      if (isNaN(parsed) || parsed <= 0) parsed = 0.1;
      parsed = Math.round(parsed * 100) / 100;
      appSettings.seekStep = parsed;
      seekStepInput.value = parsed;
      renderHotkeys();
    };
    seekStepInput.addEventListener("input", (e) => updSeekStep(e.target.value));
    seekStepDec.addEventListener("click", () =>
      updSeekStep(
        appSettings.seekStep - 1 > 0 ? appSettings.seekStep - 1 : 0.1,
      ),
    );
    seekStepInc.addEventListener("click", () =>
      updSeekStep(appSettings.seekStep + 1),
    );
  }

  const resetHotkeysBtn = document.getElementById("resetHotkeysBtn");
  if (resetHotkeysBtn) {
    resetHotkeysBtn.addEventListener("click", () => {
      appSettings.resetHotkeys();
      renderHotkeys();
    });
  }

  const renderHotkeys = () => {
    const settingsTable = document.getElementById("hotkeysTable");
    const aboutTable = document.querySelector("#about-hotkeys table");
    const hotkeyLabels = {
      playPause: "Play/Pause",
      rewind: "Rewind",
      fastForward: "Fast Forward",
      slowDown: "Slow Down (-0.25x)",
      speedUp: "Speed Up (+0.25x)",
    };
    const formatKey = (key) => (key === " " ? "Space" : key);

    if (settingsTable) {
      settingsTable.innerHTML = "";
      Object.keys(appSettings.hotkeys).forEach((k) => {
        const tr = document.createElement("tr");
        const labelTd = document.createElement("td");
        labelTd.textContent = hotkeyLabels[k];
        const valTd = document.createElement("td");
        const btn = document.createElement("button");
        btn.className = "hotkey-btn";
        btn.textContent = formatKey(appSettings.hotkeys[k]);

        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          btn.textContent = "Press any key...";
          btn.classList.add("listening");
          const controller = new AbortController();
          const cleanup = () => {
            controller.abort();
            renderHotkeys();
          };

          document.addEventListener(
            "keydown",
            (event) => {
              event.preventDefault();
              if (["Control", "Shift", "Alt", "Meta"].includes(event.key))
                return;
              let combo = [];
              if (event.ctrlKey) combo.push("Ctrl");
              if (event.altKey) combo.push("Alt");
              if (event.metaKey) combo.push("Meta");
              if (event.shiftKey && (combo.length > 0 || event.key.length > 1))
                combo.push("Shift");
              let mainKey =
                event.code === "Space"
                  ? "Space"
                  : event.key.length === 1
                    ? event.key.toUpperCase()
                    : event.key;
              combo.push(mainKey);
              appSettings.updateHotkey(k, combo.join("+"));
              cleanup();
            },
            { signal: controller.signal },
          );

          document.addEventListener(
            "click",
            (event) => {
              if (event.target !== btn) cleanup();
            },
            { signal: controller.signal },
          );
        });
        valTd.appendChild(btn);
        tr.appendChild(labelTd);
        tr.appendChild(valTd);
        settingsTable.appendChild(tr);
      });
    }
    if (aboutTable) {
      aboutTable.innerHTML = `
                <tr><td>${formatKey(appSettings.hotkeys.playPause)}</td><td>Play/Pause</td></tr>
                <tr><td>${formatKey(appSettings.hotkeys.rewind)}<br>${formatKey(appSettings.hotkeys.fastForward)}</td><td>Jump ${appSettings.seekStep}s backward/forward</td></tr>
                <tr><td>Ctrl + Z</td><td>Undo</td></tr>
                <tr><td>Ctrl + Shift + Z<br>Ctrl + Y</td><td>Redo</td></tr>
                <tr><td>${formatKey(appSettings.hotkeys.slowDown)}</td><td>Slow Down -0.25x</td></tr>
                <tr><td>${formatKey(appSettings.hotkeys.speedUp)}</td><td>Speed Up +0.25x</td></tr>
            `;
    }
  };

  renderHotkeys();

  const autoScrollToggle = document.getElementById("autoScrollToggle");
  const autoScrollToggleCard = document.getElementById("autoScrollToggleCard");
  if (autoScrollToggle) {
    autoScrollToggle.checked = appSettings.autoScroll;
    autoScrollToggle.addEventListener("change", (e) => {
      appSettings.autoScroll = e.target.checked;
      if (!appSettings.autoScroll) autoScrollSuspended = false;
      if (resumeScrollingBtn) resumeScrollingBtn.classList.remove("is-visible");
    });
  }
  if (autoScrollToggleCard && autoScrollToggle) {
    autoScrollToggleCard.addEventListener("click", (e) => {
      if (e.target !== autoScrollToggle) {
        autoScrollToggle.checked = !autoScrollToggle.checked;
        autoScrollToggle.dispatchEvent(new Event("change"));
      }
    });
  }

  let autoScrollSuspended = false;
  const resumeScrollingBtn = document.getElementById("resumeScrollingBtn");
  const mainWorkspace = document.querySelector(".main-workspace");

  const suspendAutoScroll = () => {
    if (appSettings.autoScroll && !autoScrollSuspended) {
      autoScrollSuspended = true;
      if (resumeScrollingBtn && lineArray.length !== 0)
        resumeScrollingBtn.classList.add("is-visible");
    }
  };

  if (mainWorkspace) {
    mainWorkspace.addEventListener("wheel", suspendAutoScroll, {
      passive: true,
    });
    mainWorkspace.addEventListener("touchmove", suspendAutoScroll, {
      passive: true,
    });
    mainWorkspace.addEventListener("mousedown", (e) => {
      if (e.offsetX > mainWorkspace.clientWidth - 20) suspendAutoScroll();
    });
  }

  if (resumeScrollingBtn) {
    resumeScrollingBtn.addEventListener("click", () => {
      autoScrollSuspended = false;
      resumeScrollingBtn.classList.remove("is-visible");
      if (activeLineEl)
        activeLineEl.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  window.openExtLink = async function (url) {
    if (window.__TAURI_INTERNALS__?.invoke) {
      try {
        await window.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", {
          url: url,
        });
      } catch (err) {
        console.error("Tauri opener failed, falling back to new tab:", err);
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const githubBtn = document.getElementById("githubBtn");
  if (githubBtn)
    githubBtn.addEventListener("click", () =>
      window.openExtLink("https://github.com/mono-o-o/synced-plus"),
    );

  const creditLink = document.querySelectorAll(".credit-link");
  if (creditLink)
    creditLink.forEach((l) =>
      l.addEventListener("click", (e) => window.openExtLink(l.dataset.url)),
    );

  currTime.textContent = formatTime(0);
  duration.textContent = formatTime(0);

  const checkUpdateBtn = document.getElementById("checkUpdateBtn");
  const versionDisp = document.getElementById("versionDisp");
  versionDisp.textContent = `v${CURRENT_VERSION}`;

  const checkUpdates = async (manualCheck = false) => {
    if (checkUpdateBtn) {
      checkUpdateBtn.disabled = true;
      checkUpdateBtn.textContent = "Checking for updates...";
    }
    try {
      const response = await Promise.race([
        fetch(
          "https://api.github.com/repos/mono-o-o/synced-plus/releases/latest",
        ),
        timeout(10000),
      ]);
      if (!response.ok) throw new Error("failed to fetch latest release");
      const relData = await response.json();
      const latestVer = relData.tag_name.replace(/^v/, "");
      const compareVer = (oldVer, newVer) => {
        const partsOld = oldVer.split(".").map(Number);
        const partsNew = newVer.split(".").map(Number);
        for (let i = 0; i < 3; i++) {
          if (partsOld[i] < partsNew[i]) return -1;
          if (partsOld[i] > partsNew[i]) return 1;
        }
        return 0;
      };
      if (compareVer(latestVer, CURRENT_VERSION) > 0) {
        const apk = relData.assets.find((a) => a.name.endsWith(".apk"));
        const dlUrl = apk ? apk.browser_download_url : relData.html_url;
        const confirmed = await customConfirm(`
                    <p style="margin: 0">A new version is available!</p><br>
                    <strong>Current:</strong> <code>v${CURRENT_VERSION}</code><br>
                    <strong class="accent">Latest:</strong> <code>v${latestVer}</code><br><br>
                    <p style="margin: 0">Download the latest version?</p>
                `);
        if (confirmed) {
          if (window.__TAURI_INTERNALS__)
            await window.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", {
              url: dlUrl,
            });
          else window.open(dlUrl, "_blank");
        }
      } else if (manualCheck)
        await customAlert("You are already on the latest version!");
    } catch (err) {
      console.error("failed to check for updates: ", err);
      if (manualCheck)
        await customAlert(
          "Unable to check for updates. Please check your internet connection.",
        );
    } finally {
      if (checkUpdateBtn) {
        checkUpdateBtn.disabled = false;
        checkUpdateBtn.textContent = "Check for updates";
      }
    }
  };

  if (checkUpdateBtn)
    checkUpdateBtn.addEventListener("click", () => checkUpdates(true));

  let wsRegions;
  const wavesurfer = WaveSurfer.create({
    container: "#waveform",
    backend: "MediaElement",
    waveColor: accentSecondary,
    progressColor: accentPrimary,
    backgroundColor: accentSurface,
    cursorColor: accentText,
    height: 120,
    cursorWidth: 2,
    barHeight: 0.5,
    barWidth: 4,
    barGap: 3,
    barRadius: 4,
    minPxPerSec: 30,
    autoCenter: true,
    fillParent: true,

    plugins: [
      WaveSurfer.Zoom.create({
        exponentialZooming: true,
        maxZoom: 500,
      }),
      (wsRegions = WaveSurfer.Regions.create()),
    ],
  });

  document.getElementById("waveform").addEventListener("wheel", (event) => {
    if (!event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation(); // Keep Shift+wheel out of the Zoom plugin.
    const delta = event.deltaY || event.deltaX;
    const unit = event.deltaMode === 1 ? 16
      : event.deltaMode === 2 ? wavesurfer.getWidth() : 1;
    wavesurfer.setScroll(wavesurfer.getScroll() + delta * unit);
  }, { capture: true, passive: false });

  const loopToggle = document.getElementById("loopToggle");
  const loopToggleCard = document.getElementById("loopToggleCard");
  let activeLoopRegion = null;

  if (loopToggle) {
    loopToggle.checked = appSettings.regionLoop;
    loopToggle.addEventListener("change", (e) => {
      appSettings.regionLoop = e.target.checked;
      activeLoopRegion = null;
    });
  }

  if (loopToggleCard && loopToggle) {
    loopToggleCard.addEventListener("click", (e) => {
      if (e.target !== loopToggle) {
        loopToggle.checked = !loopToggle.checked;
        loopToggle.dispatchEvent(new Event("change"));
      }
    });
  }

  const abLoopToggle = document.getElementById("abLoopToggle");
  const abSetABtn = document.getElementById("abSetA");
  const abSetBBtn = document.getElementById("abSetB");
  const abLoopStatus = document.getElementById("abLoopStatus");
  let abLoopA = null;
  let abLoopB = null;

  const updateAbLoopStatus = () => {
    if (!abLoopStatus) return;
    const a = abLoopA === null ? "--" : formatTime(abLoopA);
    const b = abLoopB === null ? "--" : formatTime(abLoopB);
    abLoopStatus.textContent = `A: ${a}  B: ${b}`;
  };

  const resetAbLoop = () => {
    abLoopA = null;
    abLoopB = null;
    if (abLoopToggle) abLoopToggle.checked = false;
    updateAbLoopStatus();
  };

  if (abSetABtn)
    abSetABtn.addEventListener("click", () => {
      if (!loadedAudio || wavesurfer.getDuration() <= 0) return;
      abLoopA = wavesurfer.getCurrentTime();
      if (abLoopB !== null && abLoopB <= abLoopA) abLoopB = null;
      updateAbLoopStatus();
      if (abLoopToggle && abLoopA !== null && abLoopB !== null) abLoopToggle.checked = true;
    });

  if (abSetBBtn)
    abSetBBtn.addEventListener("click", () => {
      if (!loadedAudio || wavesurfer.getDuration() <= 0) return;
      abLoopB = wavesurfer.getCurrentTime();
      if (abLoopA === null) abLoopA = 0;
      if (abLoopToggle && abLoopB > abLoopA) abLoopToggle.checked = true;
      updateAbLoopStatus();
    });

  if (abLoopToggle)
    abLoopToggle.addEventListener("change", (e) => {
      if (e.target.checked && (abLoopA === null || abLoopB === null || abLoopB <= abLoopA)) {
        e.target.checked = false;
        if (abLoopStatus) abLoopStatus.textContent = "Set A and B first (B must be after A).";
      }
    });

  wsRegions.on("region-clicked", (r, e) => {
    if (!appSettings.regionLoop) return;
    e.stopPropagation();
    activeLoopRegion = r.id;
    r.play();
  });

  wsRegions.on("region-out", (r) => {
    if (appSettings.regionLoop && activeLoopRegion === r.id) r.play();
  });

  document.querySelectorAll(".about-tab").forEach((t) => {
    t.addEventListener("click", (e) => {
      document
        .querySelectorAll(".about-tab")
        .forEach((t) => t.classList.remove("active"));
      document
        .querySelectorAll(".about-content")
        .forEach((c) => c.classList.remove("active"));
      e.target.classList.add("active");
      document.getElementById(e.target.dataset.target).classList.add("active");
    });
  });

  const aboutModal = document.getElementById("aboutModal");
  if (aboutModal) {
    aboutModal.addEventListener("click", (e) => {
      if (e.target === aboutModal) {
        const rect = e.target.getBoundingClientRect();
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
          aboutModal.close();
      }
    });
  }

  window.copyToClipboard = function (btn, text) {
    navigator.clipboard.writeText(text);
    const copyNotif = btn.querySelector(".copied-text");
    copyNotif.classList.add("show-copied");
    setTimeout(() => copyNotif.classList.remove("show-copied"), 1000);
  };

  const copyDiscordBtn = document.getElementById("copyDiscordBtn");
  if (copyDiscordBtn) {
    copyDiscordBtn.addEventListener("click", function (e) {
      e.preventDefault();
      const txt = copyDiscordBtn.dataset.copytxt;
      copyToClipboard(this, txt);
    });
  }

  const history = new HistoryManager();

  // Read cached audio only for drafts saved before local import was removed.
  const storedAudio = () => new Promise((resolve, reject) => {
    const request = indexedDB.open("syncedplus", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("audio");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("audio", "readonly");
      const operation = transaction.objectStore("audio").get("current");
      transaction.oncomplete = () => { db.close(); resolve(operation.result); };
      transaction.onabort = transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  });

  const persistDraft = () => {
    if (restoringDraft) return;
    const draftData = {
      duration: (loadedAudio ? wavesurfer.getDuration() : 0) || workspaceStore?.items.find(item => item.id === workspaceStore.activeId)?.draft?.duration || 0,
      audioName: currTrackName,
      audioPath: currAudioFilePath,
      audioStorageId,
      artwork: trackArtwork,
      lines: compressLines(lineArray),
      metadata: getMetadata(),
      currentTime: wavesurfer.getCurrentTime(),
      playbackStartTime,
      volume: wavesurfer.getVolume(),
      playbackRate: wavesurfer.getPlaybackRate(),
      zoom: wavesurfer.options.minPxPerSec,
      scroll: wavesurfer.getScroll(),
      undo: history.undoStack,
      redo: history.redoStack,
    };
    try {
      if (!workspaceStore) throw new Error("Workspace storage unavailable");
      const candidate = { ...workspaceStore, items: workspaceStore.items.map(item => item.id === workspaceStore.activeId ? { ...item, draft: draftData } : item) };
      localStorage.setItem("syncedplus:workspaces", JSON.stringify(candidate));
      workspaceStore = candidate;
      scheduleAutoBackup();
      // Keep the old single-draft key untouched as migration recovery.
      draftSaveWarningShown = false;
      return true;
    } catch (err) {
      console.warn("unable to save draft: ", err);
      if (!draftSaveWarningShown) {
        draftSaveWarningShown = true;
        customAlert("Draft could not be saved. Export your lyrics before closing the app.");
      }
      return false;
    }
  };

  const saveProgress = () => {
    history.save(JSON.stringify(compressLines(lineArray)));
    persistDraft();
  };

  const saveWithDebounce = debounce(saveProgress, 300);
  const saveImmediately = () => saveProgress();

  const AUTO_BACKUP_KEY = "syncedplus:workspaces-autobackup";
  const AUTO_BACKUP_MAX_CHARS = 4_000_000;
  let lastAutoBackupAt = 0;

  const autoBackup = () => {
    if (!workspaceStore) return;
    try {
      const items = workspaceStore.items.map(item => {
        if (!item.draft) return item;
        const { undo, redo, ...draft } = item.draft;
        return { ...item, draft };
      });
      const payload = JSON.stringify({ savedAt: new Date().toISOString(), items });
      if (payload.length > AUTO_BACKUP_MAX_CHARS) return;
      localStorage.setItem(AUTO_BACKUP_KEY, payload);
      lastAutoBackupAt = Date.now();
    } catch (_) { /* quota or unavailable storage: the primary save already succeeded */ }
  };

  const scheduleAutoBackup = () => {
    if (Date.now() - lastAutoBackupAt < 30000) return;
    autoBackup();
  };

  const undo = () => {
    const prevStateStr = history.undo();
    if (!prevStateStr) return;
    lineArray = decompressLines(JSON.parse(prevStateStr));
    currentPlaybackIndex = -1;
    lastActiveLineId = null;
    activeLineEl = null;
    renderWorkspace();
    updatePreview();
    persistDraft();
  };

  const redo = () => {
    const nextStateStr = history.redo();
    if (!nextStateStr) return;
    lineArray = decompressLines(JSON.parse(nextStateStr));
    currentPlaybackIndex = -1;
    lastActiveLineId = null;
    activeLineEl = null;
    renderWorkspace();
    updatePreview();
    persistDraft();
  };

  let animFrameId = null;
  let lastActiveLineId = null;
  let currentPlaybackIndex = -1;
  let activeLineEl = null;
  let activeWordEl = [];
  let lineArray = [];

  const getMetadata = () => ({
    title: document.getElementById("trackTitle").value.trim(),
    artist: document.getElementById("trackArtist").value.trim(),
    album: document.getElementById("trackAlbum").value.trim(),
    by: document.getElementById("author").value.trim(),
    offset: document.getElementById("offset").value.trim(),
  });

  const lineMap = new Map();
  const rebuildLineMap = () => {
    lineMap.clear();
    lineArray.forEach((l) => lineMap.set(l.id, l));
  };

  const syncRegions = () => {
    wsRegions.clearRegions();
    lineArray.forEach((l) => {
      if (l.end > l.start) {
        const region = wsRegions.addRegion({
          id: l.id,
          start: l.start,
          end: l.end,
          color: `rgb(from var(--accent-txt) r g b / 0.2)`,
          drag: false,
          resize: true,
        });
        region.element.title = l.text;
      }
    });
  };

  let isValidatingRegion = false;
  let preDragState = null;
  wsRegions.on("region-update", (r) => {
    if (isValidatingRegion) return;
    if (!preDragState) preDragState = JSON.stringify(compressLines(lineArray));
    const index = lineArray.findIndex((l) => l.id === r.id);
    if (index !== -1) {
      const line = lineArray[index];
      const prevLine = lineArray[index - 1];
      const nextLine = lineArray[index + 1];
      let newStart = r.start;
      let newEnd = r.end;
      const oldDuration = line.end - line.start;
      const newDuration = newEnd - newStart;
      const isMoving = Math.abs(oldDuration - newDuration) < 0.05;

      const minStart = prevLine ? prevLine.end : 0;
      const maxEnd = nextLine
        ? nextLine.start
        : wavesurfer.getDuration() || Infinity;

      if (isMoving) {
        if (newStart < minStart) {
          newStart = minStart;
          newEnd = newStart + oldDuration;
        } else if (newEnd > maxEnd) {
          newEnd = maxEnd;
          newStart = newEnd - oldDuration;
        }
      } else {
        if (newStart < minStart) newStart = minStart;
        if (newEnd > maxEnd) newEnd = maxEnd;
        if (newEnd < newStart) newEnd = newStart;
      }

      lineArray[index].start = newStart;
      lineArray[index].end = newEnd;
      validateTimes(index);
      isValidatingRegion = true;
      r.setOptions({
        start: lineArray[index].start,
        end: lineArray[index].end,
      });
      const lineCard = document.querySelector(
        `.line-card[data-id="${lineArray[index].id}"]`,
      );
      if (lineCard) {
        lineCard.querySelector(".line-start").value = formatTime(
          lineArray[index].start,
        );
        lineCard.querySelector(".line-end").value = formatTime(
          lineArray[index].end,
        );
      }
      isValidatingRegion = false;
    }
  });

  wsRegions.on("region-updated", (r) => {
    const lineData = lineMap.get(r.id);
    if (lineData) {
      validateTimes(lineArray.findIndex((l) => l.id === r.id));

      if (preDragState) {
        const currState = JSON.stringify(compressLines(lineArray));
        if (currState !== preDragState) history.save(preDragState);
        preDragState = null;
      }

      renderWorkspace();
      updatePreview();
      saveImmediately();
    }
  });

  const renderTimestampIssues = () => {
    const details = document.getElementById("timestampIssues");
    const list = document.getElementById("timestampIssueList");
    const trackDuration = (loadedAudio ? wavesurfer.getDuration() : 0) || workspaceStore?.items.find(item => item.id === workspaceStore.activeId)?.draft?.duration || 0;
    const issues = WorkspaceTools.timestampIssues(lineArray, trackDuration, getOffset());
    list.replaceChildren();
    let count = 0;
    issues.forEach((messages, index) => {
      const line = lineArray[index];
      const card = document.querySelector(`#lines .line-card[data-id="${line.id}"]`);
      card?.classList.toggle("timestamp-warning", messages.length > 0);
      let note = card?.querySelector(".timestamp-warning-note");
      if (messages.length) {
        count++;
        if (card && !note) { note = document.createElement("p"); note.className = "timestamp-warning-note"; card.prepend(note); }
        if (note) note.textContent = messages.join("; ");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "timestamp-issue-link";
        button.textContent = `Baris ${index + 1}: ${messages.join("; ")}`;
        button.addEventListener("click", () => {
          card?.scrollIntoView({ block: "center", behavior: "smooth" });
          card?.querySelector(".line-start")?.focus({ preventScroll: true });
          if (loadedAudio && Number.isFinite(line.start)) wavesurfer.setTime(Math.max(0, line.start - getOffset()));
        });
        list.append(button);
      } else note?.remove();
    });
    details.hidden = count === 0;
    document.getElementById("timestampIssueSummary").textContent = `${count} baris bermasalah — periksa timestamp`;
  };

  const renderWorkspace = () => {
    rebuildLineMap();
    const linesContainer = document.getElementById("lines");
    const lineCardTemplate = document.getElementById("lineCardTemplate");
    const wordCardTemplate = document.getElementById("wordCardTemplate");
    const existingCards = Array.from(
      linesContainer.querySelectorAll(".line-card"),
    );
    existingCards.forEach((c) => {
      if (!lineMap.has(c.dataset.id)) c.remove();
    });

    lineArray.forEach((line, index) => {
      let lineCard = linesContainer.querySelector(
        `.line-card[data-id="${line.id}"]`,
      );
      if (!lineCard) {
        const clone = lineCardTemplate.content.cloneNode(true);
        lineCard = clone.querySelector(".line-card");
        lineCard.dataset.id = line.id;
        linesContainer.appendChild(clone);
      }
      // Insertions and redo must follow lyric order, not card creation order.
      if (linesContainer.children[index] !== lineCard) {
        linesContainer.insertBefore(lineCard, linesContainer.children[index] || null);
      }

      const startInput = lineCard.querySelector(".line-start");
      if (startInput.value !== formatTime(line.start))
        startInput.value = formatTime(line.start);

      const endInput = lineCard.querySelector(".line-end");
      if (endInput.value !== formatTime(line.end))
        endInput.value = formatTime(line.end);

      const lyricInput = lineCard.querySelector(".lyric-input");
      if (lyricInput.value !== line.text) lyricInput.value = line.text;

      if (line.isEditing) lineCard.classList.add("is-editing");
      else lineCard.classList.remove("is-editing");

      const displayContainer = lineCard.querySelector(".lyric-display");
      displayContainer.innerHTML = "";
      line.words.forEach((w) => {
        const span = document.createElement("span");
        span.textContent = w.text;
        displayContainer.appendChild(span);
      });

      lineCard.classList.toggle("word-sync-selected", line.id === wordSyncLineId && line.isWordSyncExpanded);
      const wordContainer = lineCard.querySelector(".word-sync-container");
      wordContainer.style.display = line.isWordSyncExpanded ? "flex" : "none";
      lineCard.querySelector(".expand-btn").setAttribute("aria-expanded", String(line.isWordSyncExpanded));
      if (line.words.length === 0) wordContainer.innerHTML = "";
      else {
        const existingWords = Array.from(
          wordContainer.querySelectorAll(".word-card"),
        );
        existingWords.forEach((wn) => {
          if (!line.words.find((word) => word.id === wn.dataset.id))
            wn.remove();
        });
        line.words.forEach((wordData, wordIndex) => {
          let wordCard = wordContainer.querySelector(
            `.word-card[data-id="${wordData.id}"]`,
          );
          if (!wordCard) {
            const clone = wordCardTemplate.content.cloneNode(true);
            wordCard = clone.querySelector(".word-card");
            wordCard.dataset.id = wordData.id;
            wordContainer.appendChild(clone);
          }
          const keyButton = wordCard.querySelector(".word-sync-key");
          const key = WORD_SYNC_KEYS[wordIndex];
          keyButton.hidden = !key || line.id !== wordSyncLineId;
          keyButton.textContent = key?.toUpperCase() || "";
          keyButton.setAttribute("aria-label", `Sync ${wordData.text}${key ? ` (${key.toUpperCase()})` : ""}`);
          if (key && line.id === wordSyncLineId) keyButton.setAttribute("aria-keyshortcuts", key.toUpperCase());
          else keyButton.removeAttribute("aria-keyshortcuts");
          const wordInput = wordCard.querySelector(".word-start");
          const formattedWordTime =
            wordData.time !== null && wordData.time !== ""
              ? formatTime(wordData.time)
              : "";
          if (wordInput.value !== formattedWordTime)
            wordInput.value = formattedWordTime;
          const wordText = wordCard.querySelector(".word-text");
          if (wordText.textContent !== wordData.text)
            wordText.textContent = wordData.text;
        });
      }
    });
    syncRegions();
    renderTimestampIssues();
  };

  const linesContainer = document.getElementById("lines");
  linesContainer.addEventListener("click", (event) => {
    const button = event.target.closest(".add-line-below-btn");
    if (!button) return;
    const card = button.closest(".line-card");
    const index = lineArray.findIndex(line => line.id === card.dataset.id);
    if (index === -1) return;
    const time = lineArray[index].end;
    const line = new LyricLine(time, time);
    line.isEditing = true;
    lineArray.splice(index + 1, 0, line);
    renderWorkspace();
    updatePreview();
    saveImmediately();
    linesContainer.querySelector(`.line-card[data-id="${line.id}"] .lyric-input`).focus();
  });

  linesContainer.addEventListener("input", (e) => {
    const card = e.target.closest(".line-card");
    if (!card) return;

    const lineData = lineMap.get(card.dataset.id);

    if (e.target.classList.contains("lyric-input")) {
      if (LINE_FORBIDDEN_CHARS_REGEX.test(e.target.value))
        e.target.value = e.target.value.replace(LINE_FORBIDDEN_CHARS_REGEX, "");
      lineData.setWordsFromText(e.target.value);
      renderWorkspace();
      saveWithDebounce();
    }

    if (e.target.classList.contains("time-input")) {
      let digits = e.target.value.replace(/\D/g, "");
      digits = digits.substring(0, 7);
      let formatted = "";
      for (let i = 0; i < digits.length; i++) {
        if (i === 2) {
          formatted += ":";
          if (parseInt(digits[i]) > 5)
            digits = digits.substring(0, i) + "5" + digits.substring(i + 1);
        }
        if (i === 4) formatted += ".";
        formatted += digits[i];
      }
      e.target.value = formatted;

      if (e.target.classList.contains("line-start"))
        lineData.start = parseTime(formatted);
      if (e.target.classList.contains("line-end"))
        lineData.end = parseTime(formatted);
      if (e.target.classList.contains("word-start")) {
        const wCard = e.target.closest(".word-card");
        lineData.words.find((w) => w.id === wCard.dataset.id).time =
          parseTime(formatted);
      }
      renderTimestampIssues();
      saveWithDebounce();
    }
  });

  linesContainer.addEventListener("focusin", (e) => {
    if (e.target.classList.contains("lyric-input")) {
      const card = e.target.closest(".line-card");
      lineMap.get(card.dataset.id).isEditing = true;
      renderWorkspace();
    }
  });

  const validateTimes = (startIndex) => {
    const maxDuration = wavesurfer.getDuration() || Infinity;
    for (let i = startIndex; i < lineArray.length; i++) {
      const currentLine = lineArray[i];
      const prevLine = lineArray[i - 1];
      const nextLine = lineArray[i + 1];

      let startSec = Math.min(currentLine.start, maxDuration);
      startSec = Math.max(startSec, prevLine?.end ?? 0);

      let endSec = Math.min(currentLine.end, maxDuration);
      endSec = Math.min(endSec, nextLine?.start ?? maxDuration);

      currentLine.start = startSec;
      currentLine.end = endSec;

      if (currentLine.words.length > 0) {
        if (
          currentLine.words[0].time !== null &&
          currentLine.words[0].time < currentLine.start
        )
          currentLine.words[0].time = currentLine.start;

        currentLine.words.forEach((w, index) => {
          if (w.time === null || w.time === "") return;

          let wordSec = Math.min(w.time, maxDuration);
          const prevWord = currentLine.words[index - 1];
          const nextWord = currentLine.words[index + 1];
          wordSec = Math.max(wordSec, prevWord?.time ?? currentLine.start);
          wordSec = Math.min(wordSec, nextWord?.time ?? currentLine.end);
          w.time = wordSec;
        });
      }
    }
  };

  linesContainer.addEventListener("focusout", (e) => {
    if (e.target.classList.contains("lyric-input")) {
      const card = e.target.closest(".line-card");
      lineMap.get(card.dataset.id).isEditing = false;
      renderWorkspace();
      saveImmediately();
    }

    if (e.target.classList.contains("time-input")) {
      const card = e.target.closest(".line-card");
      const lineIndex = lineArray.findIndex((l) => l.id === card.dataset.id);
      if (lineIndex !== -1) {
        validateTimes(lineIndex);
        renderWorkspace();
        updatePreview();
      }
    }
  });

  const syncWordTime = (line, word) => {
    if (!word || !loadedAudio || restoringDraft || workspaceSwitching || whisperRunning || audioFetching) return;
    saveWithDebounce.cancel();
    history.save(JSON.stringify(compressLines(lineArray)));
    // Capture exact audible position, including editor offset; never clamp to stale neighboring words.
    word.time = wavesurfer.getCurrentTime() + getOffset();
    renderWorkspace();
    updatePreview();
    saveImmediately();
  };
  linesContainer.addEventListener("click", event => {
    const expand = event.target.closest(".expand-btn");
    if (expand) {
      const line = lineMap.get(expand.closest(".line-card").dataset.id);
      const open = !line.isWordSyncExpanded;
      lineArray.forEach(item => { item.isWordSyncExpanded = open && item.id === line.id; });
      wordSyncLineId = open ? line.id : null;
      renderWorkspace();
      return;
    }
    const button = event.target.closest(".word-sync-key");
    if (!button) return;
    const line = lineMap.get(button.closest(".line-card").dataset.id);
    wordSyncLineId = line.id;
    syncWordTime(line, line.words.find(word => word.id === button.closest(".word-card").dataset.id));
  });

  linesContainer.addEventListener("mousedown", async (e) => {
    const card = e.target.closest(".line-card");
    if (!card) return;
    const lineData = lineMap.get(card.dataset.id);
    if (lineData.isWordSyncExpanded && wordSyncLineId !== lineData.id) {
      wordSyncLineId = lineData.id;
      renderWorkspace();
    }

    if (e.target.closest(".lyric-display")) {
      e.preventDefault();
      lineData.isEditing = true;
      renderWorkspace();
      card.querySelector(".lyric-input").focus();
    }

    if (e.target.closest(".get-start-btn")) {
      lineData.start = wavesurfer.getCurrentTime();
      validateTimes(lineArray.findIndex((l) => l.id === card.dataset.id));
      renderWorkspace();
      updatePreview();
      saveImmediately();
    }

    if (e.target.closest(".get-end-btn")) {
      lineData.end = wavesurfer.getCurrentTime();
      validateTimes(lineArray.findIndex((l) => l.id === card.dataset.id));
      renderWorkspace();
      updatePreview();
      saveImmediately();
    }

    if (e.target.closest(".delete-btn")) {
      if (await customConfirm("Are you sure you want to delete this line?")) {
        lineArray = lineArray.filter((l) => l.id !== card.dataset.id);
        renderWorkspace();
        updatePreview();
        saveImmediately();
      }
    }

    if (e.target.closest(".play-line-btn")) {
      if (wavesurfer.getDuration() > 0) {
        const calcedTime = Math.max(0, lineData.start - getOffset());
        wavesurfer.setTime(calcedTime);
        wavesurfer.play();
      }
    }

    if (e.target.closest(".get-word-btn")) {
      const wordCard = e.target.closest(".word-card");
      syncWordTime(lineData, lineData.words.find((w) => w.id === wordCard.dataset.id));
      return;
    }

    const wordCardClick = e.target.closest(".word-card");
    if (wordCardClick && !e.target.closest("input, button")) {
      const word = lineData.words.find(
        (w) => w.id === wordCardClick.dataset.id,
      );
      const timeNum =
        word.time === null || word.time === "" ? lineData.start : word.time;
      if (wavesurfer.getDuration() > 0) {
        const calcedTime = Math.max(0, timeNum - getOffset());
        wavesurfer.setTime(calcedTime);
        wavesurfer.play();
      }
    }
  });

  const resetWorkspace = () => {
    restoringDraft = true;
    audioStorageId = null;
    toast.classList.add("is-visible");
    lineArray = [];
    currentPlaybackIndex = -1;
    history.clear();
    renderWorkspace();

    if (wavesurfer.getDuration() > 0) wavesurfer.setTime(0);
    document.dispatchEvent(new Event("input", { bubbles: true }));

    if (loadedAudio && loadedAudio.startsWith("blob:"))
      URL.revokeObjectURL(loadedAudio);

    const titleInput = document.getElementById("trackTitle");
    const artistInput = document.getElementById("trackArtist");
    const albumInput = document.getElementById("trackAlbum");

    titleInput.value = "";
    artistInput.value = "";
    albumInput.value = "";
    titleInput.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const importBtn = document.getElementById("importBtn");
  importBtn.classList.add("disabled");
  importBtn.title = "Search and fetch audio first!";
  importBtn.addEventListener("click", (e) => {
    if (e.currentTarget.classList.contains("disabled")) return;
    togglePanel("import");
  });

  let hoverPlugin;
  wavesurfer.on("ready", async () => {
    if (!loadedAudio) return;
    toast.classList.remove("is-visible");
    duration.textContent = formatTime(wavesurfer.getDuration());
    currTime.textContent = formatTime(0);
    addLineBtn.disabled = false;
    addLineBtn.removeAttribute("title");
    importBtn.classList.remove("disabled");
    importBtn.removeAttribute("title");
    exportBtn.classList.remove("disabled");
    exportBtn.removeAttribute("title");
    updatePreview();

    const volSlider = document.getElementById("volume");
    if (volSlider) wavesurfer.setVolume(parseFloat(volSlider.value));

    if (!hoverPlugin) {
      hoverPlugin = wavesurfer.registerPlugin(
        WaveSurfer.Hover.create({
          lineColor: "var(--accent-txt)",
          lineWidth: 1,
          labelColor: "var(--accent-primary)",
          labelFontSize: 12,
          formatTimeCallback: (seconds) => formatTime(seconds),
        }),
      );
    }

    if (!restoringSession) {
      restoringDraft = false;
      saveImmediately();
    }
  });

  const getOffset = () => {
    const offsetMs = parseInt(document.getElementById("offset").value) || 0;
    return offsetMs / 1000;
  };

  wavesurfer.on("timeupdate", (currentTime) => {
    if (animFrameId) return;
    animFrameId = requestAnimationFrame(() => {
      animFrameId = null;
      currentTime = wavesurfer.getCurrentTime();
      if (
        abLoopToggle && abLoopToggle.checked &&
        abLoopA !== null && abLoopB !== null && abLoopB > abLoopA &&
        currentTime >= abLoopB
      ) {
        wavesurfer.setTime(abLoopA);
        return;
      }
      currTime.textContent = formatTime(currentTime);

      const calcedTime = currentTime + getOffset();
      linesContainer.querySelectorAll(".line-card").forEach(card => {
        const line = lineMap.get(card.dataset.id);
        card.classList.toggle("passed-line", !!line && calcedTime > (line.end || wavesurfer.getDuration()));
      });
      let activeIndex = -1;

      if (
        currentPlaybackIndex >= 0 &&
        currentPlaybackIndex < lineArray.length
      ) {
        const currentLine = lineArray[currentPlaybackIndex];
        const start = currentLine.start;
        const end = currentLine.end || wavesurfer.getDuration();

        if (calcedTime >= start && calcedTime <= end)
          activeIndex = currentPlaybackIndex;
        else if (currentPlaybackIndex + 1 < lineArray.length) {
          const nextLine = lineArray[currentPlaybackIndex + 1];
          const nextStart = nextLine.start;
          const nextEnd = nextLine.end || wavesurfer.getDuration();
          if (calcedTime >= nextStart && calcedTime <= nextEnd)
            activeIndex = currentPlaybackIndex + 1;
        }
      }

      if (activeIndex === -1) {
        activeIndex = lineArray.findIndex((l) => {
          const start = l.start;
          const end = l.end || wavesurfer.getDuration();
          return calcedTime >= start && calcedTime <= end;
        });
      }

      currentPlaybackIndex = activeIndex;

      const activeLine = activeIndex !== -1 ? lineArray[activeIndex] : null;

      if (lastActiveLineId !== (activeLine ? activeLine.id : null)) {
        if (activeLineEl) {
          activeLineEl.classList.remove("current-line");
          activeLineEl = null;
        }
        activeWordEl.forEach((el) =>
          el.classList.remove(
            "active-word",
            "active-word-card",
            "active-preview-word",
          ),
        );
        activeWordEl = [];
        lastActiveLineId = activeLine ? activeLine.id : null;

        if (activeLine) {
          const newLineCard = document.querySelector(
            `.line-card[data-id="${activeLine.id}"]`,
          );
          if (newLineCard) {
            const activeTag = document.activeElement
              ? document.activeElement.tagName.toLowerCase()
              : "";
            const isTyping = activeTag === "input" || activeTag === "textarea";
            if (appSettings.autoScroll && !autoScrollSuspended && !isTyping) {
              newLineCard.scrollIntoView({
                behavior: "smooth",
                block: "center",
              });
            }
          }
        }
      }

      if (!activeLine) return;
      const lineCard = document.querySelector(
        `.line-card[data-id="${activeLine.id}"]`,
      );
      if (!lineCard) return;
      lineCard.classList.add("current-line");
      activeLineEl = lineCard;

      const wordCards = lineCard.querySelectorAll(".word-card");
      const dispSpans = lineCard.querySelectorAll(".lyric-display span");
      const prevLineSpan = document.getElementById(`prev-l${activeIndex}`);
      const format = appSettings.previewFormat || "enhanced";

      if (
        prevLineSpan &&
        (format !== "enhanced" || activeLine.words.length === 0)
      ) {
        if (!prevLineSpan.classList.contains("active-preview-word")) {
          prevLineSpan.classList.add("active-preview-word");
          activeWordEl.push(prevLineSpan);
        }
      }

      let hasWordTime = activeLine.words.some(
        (w) => w.time !== null && w.time !== "",
      );
      let activeTime = -1;

      for (let index = activeLine.words.length - 1; index >= 0; index--) {
        if (
          activeLine.words[index].time !== null &&
          activeLine.words[index].time !== ""
        ) {
          const ws = activeLine.words[index].time;
          if (calcedTime >= ws) {
            activeTime = ws;
            break;
          }
        }
      }

      activeLine.words.forEach((wordData, index) => {
        const wsNum = wordData.time;
        const highlight =
          !hasWordTime ||
          (wsNum !== null && wsNum !== "" && wsNum === activeTime);

        const elements = [
          { el: wordCards[index], cls: "active-word-card", track: true },
          { el: dispSpans[index], cls: "active-word", track: true },
        ];

        if (format === "enhanced")
          elements.push({
            el: document.getElementById(`prev-l${activeIndex}-w${index}`),
            cls: "active-preview-word",
            track: true,
          });

        elements.forEach(({ el, cls }) => {
          if (!el) return;
          if (highlight) {
            if (!el.classList.contains(cls)) {
              el.classList.add(cls);
              activeWordEl.push(el);
            }
          } else el.classList.remove(cls);
        });
      });
    });
  });

  wavesurfer.on("seeking", (currentTime) => {
    currTime.textContent = formatTime(currentTime);
    currentPlaybackIndex = -1;
  });

  const playPauseBtn = document.getElementById("playPauseBtn");
  let playbackStartTime = 0;
  wavesurfer.on("interaction", (currentTime) => {
    playbackStartTime = currentTime;
  });
  if (playPauseBtn) {
    playPauseBtn.addEventListener("click", () => {
      if (!loadedAudio) return;
      if (wavesurfer.isPlaying()) {
        wavesurfer.pause();
        wavesurfer.setTime(playbackStartTime);
      } else {
        wavesurfer.play();
      }
    });
  }
  wavesurfer.on("play", () => {
    playbackStartTime = wavesurfer.getCurrentTime();
    playPauseBtn.classList.add("playing");
  });
  wavesurfer.on("pause", () => {
    playPauseBtn.classList.remove("playing");
  });

  const rewindBtn = document.getElementById("rewindBtn");
  const fastFwdBtn = document.getElementById("fastForwardBtn");
  rewindBtn.addEventListener("click", () => {
    if (wavesurfer.decodedData)
      wavesurfer.setTime(
        Math.max(0, wavesurfer.getCurrentTime() - appSettings.seekStep),
      );
  });
  fastFwdBtn.addEventListener("click", () => {
    if (wavesurfer.decodedData)
      wavesurfer.setTime(
        Math.max(0, wavesurfer.getCurrentTime() + appSettings.seekStep),
      );
  });

  const slowDownBtn = document.getElementById("slowDownBtn");
  const speedUpBtn = document.getElementById("speedUpBtn");
  const speedDisplay = document.getElementById("speedDisplay");
  speedDisplay.textContent = `${wavesurfer.getPlaybackRate().toFixed(2)}x`;
  slowDownBtn.addEventListener("click", () => {
    wavesurfer.setPlaybackRate(wavesurfer.getPlaybackRate() - 0.25);
    speedDisplay.textContent = `${wavesurfer.getPlaybackRate().toFixed(2)}x`;
  });
  speedUpBtn.addEventListener("click", () => {
    wavesurfer.setPlaybackRate(wavesurfer.getPlaybackRate() + 0.25);
    speedDisplay.textContent = `${wavesurfer.getPlaybackRate().toFixed(2)}x`;
  });

  const volumeSlider = document.getElementById("volume");
  const muteBtn = document.getElementById("muteBtn");
  if (muteBtn) {
    muteBtn.classList.add("vol-full");
  }

  document.addEventListener("keydown", (e) => {
    const focused = document.activeElement;
    const activeInput = focused.tagName.toLowerCase();
    if (e.isComposing || focused.isContentEditable || ["input", "textarea", "select"].includes(activeInput) || document.querySelector("dialog[open]")) return;
    const syncIndex = WORD_SYNC_KEYS.indexOf(e.key.toLowerCase());
    if (syncIndex !== -1 && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      const line = lineMap.get(wordSyncLineId);
      if (line?.isWordSyncExpanded && line.words[syncIndex]) {
        e.preventDefault();
        if (!e.repeat) syncWordTime(line, line.words[syncIndex]);
        return;
      }
    }
    if (["PageUp", "PageDown", "ArrowUp", "ArrowDown"].includes(e.key))
      suspendAutoScroll();

    let combo = [];
    if (e.ctrlKey) combo.push("Ctrl");
    if (e.altKey) combo.push("Alt");
    if (e.metaKey) combo.push("Meta");
    if (e.shiftKey && (combo.length > 0 || e.key.length > 1))
      combo.push("Shift");

    let mainKey =
      e.code === "Space"
        ? "Space"
        : e.key.length === 1
          ? e.key.toUpperCase()
          : e.key;
    if (!["Control", "Alt", "Shift", "Meta"].includes(e.key))
      combo.push(mainKey);
    const pressedKey = combo.join(" + ");

    if (pressedKey === appSettings.hotkeys.playPause) {
      e.preventDefault();
      if (!e.repeat) document.getElementById("playPauseBtn").click();
    } else if (pressedKey === appSettings.hotkeys.rewind) {
      e.preventDefault();
      document.getElementById("rewindBtn").click();
    } else if (pressedKey === appSettings.hotkeys.fastForward) {
      e.preventDefault();
      document.getElementById("fastForwardBtn").click();
    } else if (pressedKey === appSettings.hotkeys.slowDown) {
      e.preventDefault();
      document.getElementById("slowDownBtn").click();
    } else if (pressedKey === appSettings.hotkeys.speedUp) {
      e.preventDefault();
      document.getElementById("speedUpBtn").click();
    } else if (
      (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "z") ||
      (e.ctrlKey && e.key.toLowerCase() === "y")
    ) {
      e.preventDefault();
      redo();
    } else if (e.ctrlKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
    }
  });

  const updSliderFill = (el, val) => {
    const min = el.min || 0;
    const max = el.max || 1;
    const percent = ((val - min) / (max - min)) * 100;
    el.style.background = `linear-gradient(to right, var(--accent-primary) ${percent}%, var(--accent-srf) ${percent}%)`;
  };

  const switchVolIcon = (vol) => {
    if (!muteBtn) return;
    muteBtn.classList.remove("vol-full", "vol-half", "vol-muted");
    if (vol <= 0.01) muteBtn.classList.add("vol-muted");
    else if (vol > 0.01 && vol <= 0.5) muteBtn.classList.add("vol-half");
    else muteBtn.classList.add("vol-full");
  };

  updSliderFill(volumeSlider, volumeSlider.value);
  volumeSlider.addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    wavesurfer.setVolume(val);
    switchVolIcon(val);
    updSliderFill(volumeSlider, volumeSlider.value);
  });

  let savedVol = 1;
  muteBtn.addEventListener("click", () => {
    const currVol = parseFloat(volumeSlider.value);
    if (currVol > 0) {
      savedVol = currVol;
      volumeSlider.value = 0;
      wavesurfer.setVolume(0);
      switchVolIcon(0);
      updSliderFill(volumeSlider, 0);
    } else {
      volumeSlider.value = savedVol;
      wavesurfer.setVolume(savedVol);
      switchVolIcon(savedVol);
      updSliderFill(volumeSlider, savedVol);
    }
  });

  const addLineBtn = document.getElementById("addLineBtn");
  addLineBtn.disabled = true;
  addLineBtn.title = "Search and fetch audio first!";
  addLineBtn.addEventListener("click", () => {
    let defaultTime = 0;
    if (lineArray.length > 0) {
      const lastLine = lineArray[lineArray.length - 1];
      if (lastLine.end > lastLine.start) defaultTime = lastLine.end;
      else if (
        lastLine.words.length > 0 &&
        lastLine.words[lastLine.words.length - 1].time !== null &&
        lastLine.words[lastLine.words.length - 1].time !== ""
      )
        defaultTime = lastLine.words[lastLine.words.length - 1].time;
      else defaultTime = lastLine.start || 0;
    }
    lineArray.push(new LyricLine(defaultTime, defaultTime));
    renderWorkspace();
    updatePreview();
    saveImmediately();
  });

  const previewContainer = document.querySelector(".preview");

  const updatePreview = () => {
    if (appSettings.previewFormat === "srt")
      previewContainer.innerHTML = generateSRT(true);
    else {
      const meta = getMetadata();
      const duration = formatTime(
        wavesurfer.getDuration() > 0 ? wavesurfer.getDuration() : 0,
        2,
      );
      previewContainer.innerHTML = LyricFormatter.generateELRC(
        lineArray,
        meta,
        duration,
        appSettings.trailingTag,
        true,
        appSettings.previewFormat,
      );
    }
    renderTimestampIssues();
    const currentWorkspace = workspaceStore?.items.find(item => item.id === workspaceStore.activeId);
    document.getElementById("selectedTrackTitle").textContent = currentWorkspace?.name || metaName.value || "Workspace baru";
    document.getElementById("selectedTrackArtist").textContent = metaArtist.value || "Workspace";
    const artwork = document.getElementById("selectedTrackArtwork");
    if (trackArtwork && artwork.getAttribute("src") !== trackArtwork) artwork.src = trackArtwork;
    if (!trackArtwork) artwork.removeAttribute("src");
    artwork.hidden = !trackArtwork;
    lastActiveLineId = null;
    if (wavesurfer) wavesurfer.emit("timeupdate", wavesurfer.getCurrentTime());
  };

  document.addEventListener("input", (e) => {
    if (!e.target || typeof e.target.closest !== "function") return;
    if (
      e.target.closest("#lines") ||
      e.target.matches("#trackTitle, #trackArtist, #trackAlbum") ||
      e.target.closest(".meta-overlay") ||
      e.target.closest("#settingsDialog")
    )
      updatePreview();
    if (e.target.matches("#trackTitle, #trackArtist, #trackAlbum") || e.target.closest(".meta-overlay")) persistDraft();
  });

  const saveFile = async (lyricData, filename, ext = "lrc") => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const filePath = await window.__TAURI_INTERNALS__.invoke(
          "plugin:dialog|save",
          {
            options: {
              defaultPath: `${filename}.${ext}`,
              filters: [
                {
                  name: ext === "json" ? "Workspace backup (.json)" : ext === "srt" ? "SubRip Text (.srt)" : "LRC (.lrc)",
                  extensions: [ext, "txt"],
                },
              ],
            },
          },
        );

        if (!filePath) return;
        const isContentUri =
          typeof filePath === "string" && filePath.startsWith("content://");
        if (isContentUri) {
          await window.__TAURI_INTERNALS__.invoke("write_content_uri", {
            uri: filePath,
            data: lyricData,
          });
        } else {
          await window.__TAURI_INTERNALS__.invoke(
            "plugin:fs|write_text_file",
            new TextEncoder().encode(lyricData),
            { headers: { path: encodeURIComponent(filePath) } },
          );
        }
        await customAlert("File saved!");
      } catch (err) {
        console.error("Download failed: ", err);
        await customAlert("Download failed: " + (err?.message || String(err)));
      }
    } else {
      try {
        const blob = new Blob([lyricData], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${filename}.${ext}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        await customAlert("Downloading now!");
      } catch (err) {
        console.error("Downloading failed: ", err);
      }
    }
  };

  const themeOverlay = document.querySelector(".theme-overlay");
  const previewHeader = document.querySelector(".preview-header");
  const previewHeaderText = previewHeader.querySelector("p");
  const previewHeaderIcon = previewHeader.querySelector("svg");

  let originalHeaderText = previewHeaderText.textContent;
  const originalHeaderIcon = previewHeaderIcon.innerHTML;

  let activePanel = null;

  const updatePreviewTitle = () => {
    const formatNames = {
      standard: "LRC Preview",
      enhanced: "ELRC Preview",
      srt: "SRT Preview",
    };
    originalHeaderText =
      formatNames[appSettings.previewFormat] || "ELRC Preview";
    if (!activePanel) previewHeaderText.textContent = originalHeaderText;
  };
  updatePreviewTitle();

  const applyTheme = (theme) => {
    const update = () => {
      Object.entries(theme.colors).forEach(([prop, val]) =>
        document.documentElement.style.setProperty(prop, val),
      );
      const root = document.documentElement;
      wavesurfer.setOptions({
        waveColor:
          getComputedStyle(root).getPropertyValue("--accent-secondary"),
        progressColor:
          getComputedStyle(root).getPropertyValue("--accent-primary"),
        backgroundColor:
          getComputedStyle(root).getPropertyValue("--accent-srf"),
        cursorColor: getComputedStyle(root).getPropertyValue("--accent-txt"),
      });
      appSettings.theme = theme.id;
    };

    const isLinux = navigator.userAgent.includes("Linux");
    if (document.startViewTransition && !isLinux)
      document.startViewTransition(update);
    else update();
  };

  const getIcon = (el) => {
    const path = document.querySelector(el).querySelector("path").cloneNode();
    path.removeAttribute("fill");
    path.style.fill = "var(--accent-primary)";
    return path.outerHTML;
  };

  const panels = {
    theme: {
      el: document.querySelector(".theme-overlay"),
      title: "Theme Selection",
      icon: getIcon("#themeSwitch"),
    },
    import: {
      el: document.querySelector(".import-overlay"),
      title: "Import Options",
      icon: getIcon("#importBtn"),
    },
    export: {
      el: document.querySelector(".export-overlay"),
      title: "Export Options",
      icon: getIcon("#exportELRC"),
    },
    meta: {
      el: document.querySelector(".meta-overlay"),
      title: "Metadata",
      icon: getIcon("#metaBtn"),
    },
    view: {
      el: document.querySelector(".view-overlay"),
      title: "Switch View",
      icon: '<path d="M12.075 15.475q-.725.025-1.387-.237t-1.163-.763t-.763-1.125t-.262-1.325q0-.25.025-.487t.1-.463q.1-.3-.012-.6t-.388-.425q-.3-.125-.587 0t-.388.425q-.125.375-.187.75T7 12q0 1 .388 1.913t1.087 1.612q.675.7 1.588 1.075t1.887.4l-.425.425q-.225.225-.225.525t.225.525t.525.225t.525-.225l1.6-1.6q.3-.3.3-.7t-.3-.7l-1.6-1.6q-.225-.225-.525-.225t-.525.225t-.225.525t.225.525zM11.9 8.5q.725 0 1.4.263t1.175.762t.763 1.125t.262 1.325q0 .25-.025.487t-.1.463q-.1.3.013.612t.387.438q.3.125.588 0t.387-.425q.125-.375.188-.763T17 12q0-1-.363-1.912T15.55 8.45q-.7-.7-1.612-1.062t-1.888-.363l.45-.45q.2-.225.2-.525t-.225-.525t-.525-.225t-.525.225l-1.6 1.6q-.3.3-.3.7t.3.7l1.6 1.6q.225.225.525.225t.525-.225t.225-.525t-.225-.525zM12 22q-2.075 0-3.9-.788t-3.175-2.137T2.788 15.9T2 12t.788-3.9t2.137-3.175T8.1 2.788T12 2t3.9.788t3.175 2.137T21.213 8.1T22 12t-.788 3.9t-2.137 3.175t-3.175 2.138T12 22m0-2q3.35 0 5.675-2.325T20 12t-2.325-5.675T12 4T6.325 6.325T4 12t2.325 5.675T12 20m0-8" style="fill: var(--accent-primary);"></path>',
    },
  };

  const togglePanel = (p) => {
    Object.values(panels).forEach((p) => p.el.classList.remove("is-active"));
    if (activePanel === p || !p) {
      activePanel = null;
      previewHeaderText.textContent = originalHeaderText;
      previewHeaderIcon.innerHTML = originalHeaderIcon;
      document.querySelector(".preview").style.display = "";
    } else {
      activePanel = p;
      const selectedPanel = panels[p];
      selectedPanel.el.classList.add("is-active");
      previewHeaderText.textContent = selectedPanel.title;
      previewHeaderIcon.innerHTML = selectedPanel.icon;
      document.querySelector(".preview").style.display = "none";
    }
  };

  document
    .getElementById("themeSwitch")
    .addEventListener("click", () => togglePanel("theme"));
  const exportBtn = document.getElementById("exportELRC");
  exportBtn.classList.add("disabled");
  exportBtn.title = "Search and fetch audio first!";
  exportBtn.addEventListener("click", (e) => {
    if (e.currentTarget.classList.contains("disabled")) return;
    togglePanel("export");
  });
  document
    .getElementById("metaBtn")
    .addEventListener("click", () => togglePanel("meta"));
  const settingsDialog = document.getElementById("settingsDialog");
  const openSettings = () => {
    document.body.classList.remove("menu-open");
    if (!settingsDialog.open) settingsDialog.showModal();
    setupWhisperTab();
    loadAiConfig();
  };
  document.getElementById("settingsBtn").addEventListener("click", openSettings);
  document
    .getElementById("previewFormatBtn")
    .addEventListener("click", () => togglePanel("view"));
  document.querySelectorAll(".view-select-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      appSettings.previewFormat = e.currentTarget.dataset.view;
      updatePreviewTitle();
      updatePreview();
      togglePanel(null);
    });
  });

  const lineEndToggle = document.getElementById("lineEndToggle");
  const lineEndToggleCard = document.getElementById("lineEndToggleCard");

  if (lineEndToggle) {
    lineEndToggle.checked = appSettings.trailingTag;
    lineEndToggle.addEventListener("change", (e) => {
      appSettings.trailingTag = e.target.checked;
      updatePreview();
    });
  }

  if (lineEndToggleCard && lineEndToggle) {
    lineEndToggleCard.addEventListener("click", (e) => {
      if (e.target !== lineEndToggle) {
        lineEndToggle.checked = !lineEndToggle.checked;
        lineEndToggle.dispatchEvent(new Event("change"));
      }
    });
  }

  const exportHandler = async (type) => {
    if (lineArray.length === 0) {
      await customAlert(
        "Empty workspace. Add at least one lyric line first before exporting.",
      );
      return;
    }

    let data = "";
    let ext = "lrc";
    if (type === "srt") {
      data = LyricFormatter.generateSRT(lineArray, false);
      ext = "srt";
    } else {
      const meta = getMetadata();
      const duration = formatTime(
        wavesurfer.getDuration() > 0 ? wavesurfer.getDuration() : 0,
        2,
      );
      data = LyricFormatter.generateELRC(
        lineArray,
        meta,
        duration,
        appSettings.trailingTag,
        false,
        type,
      );
    }

    if (!data) return;
    let title = currTrackName
      ? currTrackName.replace(/\.[^/.]+$/, "")
      : getMetadata().title || "untitled_synced_lyrics";

    await saveFile(data, title, ext);
    togglePanel(null);
  };

  document
    .getElementById("exportStandard")
    .addEventListener("click", () => exportHandler("standard"));
  document
    .getElementById("exportEnhanced")
    .addEventListener("click", () => exportHandler("enhanced"));
  document
    .getElementById("exportSRT")
    .addEventListener("click", () => exportHandler("srt"));

  fetch("themes.json")
    .then((res) => res.json())
    .then((themes) => {
      themes.forEach((t) => {
        const card = document.createElement("div");
        card.className = "theme-card";
        for (const [prop, value] of Object.entries(t.colors))
          card.style.setProperty(prop, value);
        card.innerHTML = `
                    <div class="theme-circle"></div>
                    <span class="theme-name">${t.name}</span>
                `;
        card.addEventListener("click", () => {
          applyTheme(t);
          togglePanel(null);
        });
        themeOverlay.appendChild(card);
      });
      if (appSettings.theme) {
        const found = themes.find((t) => t.id === appSettings.theme);
        if (found) applyTheme(found);
      }
    })
    .catch((err) => console.error("Error fetching themes.jSON :sob: :", err));

  const processImport = (text, format) => {
    const result = LyricFormatter.parse(text, parseTime, parseSRTTime);
    lineArray = result.lines;
    const metaMapping = {
      ti: "trackTitle",
      ar: "trackArtist",
      al: "trackAlbum",
      by: "author",
      offset: "offset",
    };
    Object.entries(result.meta).forEach(([key, val]) => {
      const input = document.getElementById(metaMapping[key]);
      if (input) input.value = val;
    });
    document
      .getElementById("trackTitle")
      .dispatchEvent(new Event("input", { bubbles: true }));
    currentPlaybackIndex = -1;
    history.clear();
    renderWorkspace();
    updatePreview();
    saveImmediately();
  };

  const handleFileImport = async (e, format) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      processImport(text, format);
      togglePanel(null);
    } catch (err) {
      console.error("failed to read file: ", err);
      await customAlert("Failed to read file.");
    } finally {
      e.target.value = "";
    }
  };

  document
    .getElementById("lrcFileInput")
    .addEventListener("change", (e) => handleFileImport(e, "lrc"));
  document
    .getElementById("txtFileInput")
    .addEventListener("change", (e) => handleFileImport(e, "txt"));
  document
    .getElementById("srtFileInput")
    .addEventListener("change", (e) => handleFileImport(e, "srt"));

  document
    .getElementById("importLRCCard")
    .addEventListener("click", () =>
      document.getElementById("lrcFileInput").click(),
    );
  document
    .getElementById("importTXTCard")
    .addEventListener("click", () =>
      document.getElementById("txtFileInput").click(),
    );
  document
    .getElementById("importSRTCard")
    .addEventListener("click", () =>
      document.getElementById("srtFileInput").click(),
    );

  const pasteDialogue = document.getElementById("pasteDialogue");
  const pasteInput = document.getElementById("pasteInput");

  document.getElementById("importPasteCard").addEventListener("click", () => {
    pasteInput.value = "";
    pasteDialogue.showModal();
  });

  document
    .getElementById("pasteCancelBtn")
    .addEventListener("click", () => pasteDialogue.close());
  document.getElementById("pasteImportBtn").addEventListener("click", () => {
    const text = pasteInput.value.trim();
    if (!text) {
      pasteDialogue.close();
      return;
    }
    processImport(text, "paste");
    pasteDialogue.close();
    togglePanel(null);
  });

  const whisperStatusBanner = document.getElementById("whisperStatusBanner");
  const whisperLanguage = document.getElementById("whisperLanguage");
  const whisperProgressText = document.getElementById("whisperProgressText");
  const whisperGenerateBtn = document.getElementById("whisperGenerateBtn");
  const aiKeyList = document.getElementById("aiKeyList");
  const aiKeyMode = document.getElementById("aiKeyMode");
  const addAiKeyRow = (key = {}) => {
    const row = document.createElement("div");
    row.className = "ai-key-row";
    row.dataset.id = key.id || "";
    row.key = { ...key, api_key: key.api_key || "" };
    const info = document.createElement("div");
    info.className = "ai-key-info";
    const name = document.createElement("strong");
    name.className = "ai-key-name";
    name.textContent = key.name || "";
    const status = document.createElement("span");
    status.className = "ai-key-status";
    const remaining = Math.max(0, Math.ceil((key.cooldown_until || 0) - Date.now() / 1000));
    status.textContent = key.id ? (remaining ? `Cooldown ${remaining}s: ${key.last_error || "request failed"}` : "Ready") : "New key";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "ai-key-action";
    edit.title = `Edit key ${key.name || "entry"}`;
    edit.setAttribute("aria-label", edit.title);
    edit.innerHTML = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="m16.9 3.9 3.2 3.2L9 18.2 4 20l1.8-5L16.9 3.9ZM3 22l7-2.5L22 7.5 16.5 2 4.5 14 2 21l1 1Z"/></svg>';
    edit.addEventListener("click", () => openAiKeyDialog(row));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ai-key-action";
    remove.title = `Remove key ${key.name || "entry"}`;
    remove.setAttribute("aria-label", remove.title);
    remove.innerHTML = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M7 4h3V2h4v2h3v2H7V4ZM5 7h14l-1 15H6L5 7Zm4 2v10h2V9H9Zm4 0v10h2V9h-2Z"/></svg>';
    remove.addEventListener("click", () => row.remove());
    info.append(name, status);
    const actions = document.createElement("div");
    actions.className = "ai-key-actions";
    actions.append(edit, remove);
    row.append(info, actions);
    aiKeyList.append(row);
    return row;
  };
  const testAiKey = (apiKey, id = "") => {
    if (!window.__TAURI_INTERNALS__?.invoke) throw new Error("API test requires the synced+ desktop app.");
    return window.__TAURI_INTERNALS__.invoke("test_transcription_api_key", { apiKey: apiKey.trim(), id });
  };
  const aiKeyDialog = document.getElementById("aiKeyDialog");
  const aiKeyForm = document.getElementById("aiKeyForm");
  const aiKeyName = document.getElementById("aiKeyName");
  const aiKeySecret = document.getElementById("aiKeySecret");
  const aiKeyTestStatus = document.getElementById("aiKeyTestStatus");
  const aiKeyTestBtn = document.getElementById("aiKeyTestBtn");
  const aiKeyAddConfirmBtn = document.getElementById("aiKeyAddConfirmBtn");
  let keyTestVersion = 0;
  const clearKeyTest = () => { keyTestVersion++; aiKeyTestStatus.textContent = ""; aiKeySecret.setCustomValidity(""); };
  aiKeySecret.addEventListener("input", clearKeyTest);
  aiKeyName.addEventListener("input", () => aiKeyName.setCustomValidity(""));
  let editingKeyRow = null;
  aiKeyDialog.addEventListener("close", () => { clearKeyTest(); aiKeyForm.reset(); editingKeyRow = null; });
  const openAiKeyDialog = (row = null) => {
    if (!row && aiKeyList.children.length >= 50) return;
    aiKeyForm.reset();
    clearKeyTest();
    editingKeyRow = row;
    aiKeyName.value = row?.key.name || "";
    aiKeySecret.value = row?.key.api_key || "";
    aiKeySecret.required = !row?.dataset.id;
    aiKeySecret.placeholder = row?.dataset.id ? "Saved — leave blank to keep" : "ElevenLabs API key";
    document.getElementById("aiKeyDialogTitle").textContent = row ? "Edit API key" : "Add API key";
    aiKeyAddConfirmBtn.textContent = row ? "Update list" : "Add to list";
    aiKeyDialog.showModal();
    aiKeyName.focus();
  };
  document.getElementById("aiAddKeyBtn").addEventListener("click", () => openAiKeyDialog());
  aiKeyTestBtn.addEventListener("click", async () => {
    if (!aiKeySecret.reportValidity()) return;
    const version = ++keyTestVersion;
    aiKeyTestBtn.disabled = true;
    aiKeyAddConfirmBtn.disabled = true;
    aiKeyTestStatus.textContent = "Testing API key...";
    try {
      const result = await testAiKey(aiKeySecret.value, editingKeyRow?.dataset.id || "");
      if (version === keyTestVersion && aiKeyDialog.open) {
        aiKeyTestStatus.textContent = result.message;
        aiKeySecret.setCustomValidity(result.state === "invalid" ? result.message : "");
      }
    } catch (err) {
      if (version === keyTestVersion && aiKeyDialog.open) aiKeyTestStatus.textContent = String(err);
    } finally { aiKeyTestBtn.disabled = false; aiKeyAddConfirmBtn.disabled = false; }
  });
  aiKeyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = aiKeyName.value.trim();
    const secret = aiKeySecret.value.trim();
    const names = Array.from(aiKeyList.children).filter(row => row !== editingKeyRow).map(row => row.key.name.toLowerCase());
    aiKeyName.setCustomValidity(!name ? "Enter a name." : names.includes(name.toLowerCase()) ? "Key name must be unique." : "");
    if (!aiKeyForm.reportValidity() || (!editingKeyRow && aiKeyList.children.length >= 50)) return;
    if ((!secret && !editingKeyRow?.dataset.id) || /\s/.test(secret) || secret.length > 4096) {
      aiKeySecret.setCustomValidity("Enter a valid API key without whitespace (at most 4096 characters).");
      aiKeySecret.reportValidity();
      return;
    }
    const previous = editingKeyRow;
    const row = addAiKeyRow({ ...previous?.key, name, api_key: secret });
    if (previous) previous.replaceWith(row);
    aiKeyForm.reset();
    aiKeyDialog.close();
    row.querySelector("button").focus();
  });
  const aiElevenlabsModel = document.getElementById("aiElevenlabsModel");
  const aiSaveBtn = document.getElementById("aiSaveBtn");
  const aiClearBtn = document.getElementById("aiClearBtn");
  const aiConfigStatus = document.getElementById("aiConfigStatus");
  const importWhisperCard = document.getElementById("importWhisperCard");
  let whisperRunning = false;
  let whisperProgressUnlisten = null;
  let aiConfigured = false;

  const setWhisperStatus = (message, state = "") => {
    whisperStatusBanner.textContent = message;
    whisperStatusBanner.classList.remove("is-ready", "is-error");
    if (state === "ready") whisperStatusBanner.classList.add("is-ready");
    if (state === "error") whisperStatusBanner.classList.add("is-error");
  };

  const renderAiConfig = (config) => {
    aiConfigured = Boolean(config?.configured);
    aiKeyMode.value = config?.mode === "fallback" ? "fallback" : "round_robin";
    aiElevenlabsModel.value = Array.from(aiElevenlabsModel.options).some(option => option.value === config?.model)
      ? config.model : "scribe_v2";
    aiKeyList.replaceChildren();
    if (config?.keys?.length) config.keys.forEach(addAiKeyRow);
    aiConfigStatus.textContent = aiConfigured
      ? `ElevenLabs active: ${config.model} — ${config.keys?.length || 0} keys`
      : "Save ElevenLabs API keys to generate lyrics. No local transcription.";
    aiConfigStatus.classList.toggle("is-error", false);
    aiClearBtn.disabled = !config?.has_key;
  };

  const loadAiConfig = async () => {
    if (!window.__TAURI_INTERNALS__?.invoke) return;
    try {
      renderAiConfig(await window.__TAURI_INTERNALS__.invoke("get_transcription_ai_config"));
    } catch (err) {
      aiConfigStatus.textContent = `Cannot read AI settings: ${err}`;
      aiConfigStatus.classList.add("is-error");
    }
  };

  loadAiConfig();

  aiSaveBtn.addEventListener("click", async () => {
    if (!window.__TAURI_INTERNALS__?.invoke) return;
    aiSaveBtn.disabled = true;
    try {
      const config = await window.__TAURI_INTERNALS__.invoke(
        "save_transcription_ai_config",
        {
          model: aiElevenlabsModel.value,
          mode: aiKeyMode.value,
          keys: Array.from(aiKeyList.children, row => ({
            id: row.dataset.id,
            name: row.key.name,
            api_key: row.key.api_key,
          })),
        },
      );
      renderAiConfig(config);
      setWhisperStatus(
        `AI transcription saved. Generate Lyrics now uses ${config.model}.`,
        "ready",
      );
      setupWhisperTab();
    } catch (err) {
      aiConfigStatus.textContent = `Cannot save AI settings: ${err}`;
      aiConfigStatus.classList.add("is-error");
    } finally {
      aiSaveBtn.disabled = false;
    }
  });

  aiClearBtn.addEventListener("click", async () => {
    if (!window.__TAURI_INTERNALS__?.invoke) return;
    if (!await customConfirm("Remove all saved ElevenLabs API keys?")) return;
    aiClearBtn.disabled = true;
    try {
      renderAiConfig(
        await window.__TAURI_INTERNALS__.invoke("clear_transcription_ai_config"),
      );
      setWhisperStatus("All ElevenLabs API keys removed.");
      setupWhisperTab();
    } catch (err) {
      aiConfigStatus.textContent = `Cannot remove AI key: ${err}`;
      aiConfigStatus.classList.add("is-error");
    } finally {
      aiClearBtn.disabled = !aiConfigured;
    }
  });

  const ensureWhisperProgressListener = async () => {
    if (
      whisperProgressUnlisten ||
      !window.__TAURI_INTERNALS__?.transformCallback
    )
      return;
    try {
      const handlerId = window.__TAURI_INTERNALS__.transformCallback(
        (event) => {
          const payload = event?.payload;
          if (!payload || !whisperRunning) return;
          whisperProgressText.textContent = payload.message || "";
          const toastLabel = toast.querySelector("span");
          if (toastLabel && payload.message)
            toastLabel.textContent = payload.message;
        },
      );
      const eventId = await window.__TAURI_INTERNALS__.invoke(
        "plugin:event|listen",
        {
          event: "transcription-progress",
          target: { kind: "Any" },
          handler: handlerId,
        },
      );
      whisperProgressUnlisten = async () => {
        try {
          await window.__TAURI_INTERNALS__.invoke("plugin:event|unlisten", {
            event: "transcription-progress",
            eventId,
          });
        } catch (_) {
          /* ignore */
        }
        whisperProgressUnlisten = null;
      };
    } catch (err) {
      console.warn("Could not attach transcription-progress listener:", err);
    }
  };

  const applyWhisperResult = (data) => {
    const segments = Array.isArray(data?.segments) ? data.segments : [];
    const newLines = [];

    segments.forEach((seg) => {
      const text = (seg.text || "").trim();
      if (!text) return;
      const start = Number.isFinite(seg.start) ? seg.start : 0;
      const end =
        Number.isFinite(seg.end) && seg.end >= start ? seg.end : start;
      const line = new LyricLine(start, end);

      if (Array.isArray(seg.words) && seg.words.length > 0) {
        line.words = seg.words
          .map(
            (w) =>
              new LyricWord(
                String(w.word || "").trim(),
                Number.isFinite(w.start) ? w.start : start,
              ),
          )
          .filter((w) => w.text.length > 0);
        line.text = line.words.map((w) => w.text).join(" ");
      } else {
        line.setWordsFromText(text);
      }
      newLines.push(line);
    });

    lineArray = addVocalGaps(newLines, wavesurfer.getDuration());
    appSettings.previewFormat = "standard";
    updatePreviewTitle();
    currentPlaybackIndex = -1;
    history.clear();
    renderWorkspace();
    updatePreview();
    saveImmediately();
  };

  const setupWhisperTab = async () => {
    if (whisperRunning) return;
    if (!window.__TAURI_INTERNALS__?.invoke) {
      setWhisperStatus(
        "AI transcription requires the synced+ desktop app.",
        "error",
      );
      whisperGenerateBtn.disabled = true;
      return;
    }
    if (!loadedAudio || !wavesurfer.getDuration()) {
      setWhisperStatus(
        "Use Search Audio to find and fetch a track first.",
        "error",
      );
      whisperGenerateBtn.disabled = true;
      return;
    }

    whisperProgressText.textContent = "";
    setWhisperStatus("Checking transcription setup...");
    whisperGenerateBtn.disabled = true;

    try {
      const status = await window.__TAURI_INTERNALS__.invoke(
        "check_transcription_status",
      );
      if (status?.available) {
        setWhisperStatus(`${status.message}`, "ready");
        whisperGenerateBtn.disabled = false;
      } else {
        setWhisperStatus(status?.message || "AI transcription is not ready.", "error");
        whisperGenerateBtn.disabled = true;
      }
    } catch (err) {
      setWhisperStatus(`Error checking AI: ${err}`, "error");
      whisperGenerateBtn.disabled = true;
    }
  };

  if (importWhisperCard) {
    importWhisperCard.addEventListener("click", () => {
      togglePanel(null);
      document.body.classList.remove("menu-open");
      whisperGenerateBtn.click();
    });
  }

  wavesurfer.on("ready", setupWhisperTab);
  setupWhisperTab();

  if (whisperGenerateBtn) {
    whisperGenerateBtn.addEventListener("click", async () => {
      if (
        whisperRunning ||
        workspaceSwitching ||
        restoringDraft ||
        audioFetching ||
        !loadedAudio ||
        !wavesurfer.getDuration() ||
        !window.__TAURI_INTERNALS__?.invoke
      )
        return;
      whisperGenerateBtn.disabled = true;
      if (
        lineArray.length > 0 &&
        !(await customConfirm(
          "Workspace is not empty. Replace existing lyrics with the transcription result?",
        ))
      ) {
        whisperGenerateBtn.disabled = false;
        return;
      }

      const transcriptionAudio = loadedAudio;
      whisperRunning = true;
      whisperGenerateBtn.disabled = true;
      whisperProgressText.textContent = "Starting AI transcription...";

      const toastLabel = toast.querySelector("span");
      const prevToastText = toastLabel
        ? toastLabel.textContent
        : "loading audio...";
      if (toastLabel) toastLabel.textContent = "transcribing audio...";
      toast.classList.add("is-visible");

      await ensureWhisperProgressListener();

      try {
        const status = await window.__TAURI_INTERNALS__.invoke("check_transcription_status");
        if (!status.available) throw new Error(status.message || "Save ElevenLabs API keys in Settings.");
        const language = whisperLanguage.value;
        whisperProgressText.textContent = "Preparing 16 kHz audio...";
        const response = await fetch(transcriptionAudio);
        if (!response.ok) throw new Error(`Cannot read audio: HTTP ${response.status}`);
        const audioContext = new AudioContext();
        let decoded;
        try {
          decoded = await audioContext.decodeAudioData(await response.arrayBuffer());
        } finally {
          await audioContext.close();
        }
        if (!decoded.length || decoded.duration > 7200) {
          throw new Error("Audio must be nonempty and at most 2 hours long.");
        }
        const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        const mono = (await offline.startRendering()).getChannelData(0);
        // Web Audio downmix may exceed 1.0; clamp before sending validated PCM.
        const bytes = new Uint8Array(mono.length * 4);
        const view = new DataView(bytes.buffer);
        for (let i = 0; i < mono.length; i++) {
          view.setFloat32(i * 4, Math.max(-1, Math.min(1, mono[i])), true);
        }
        const rawJson = await window.__TAURI_INTERNALS__.invoke(
          "transcribe_audio", bytes,
          { headers: {
            "x-transcription-language": language,
          } },
        );

        const result = JSON.parse(rawJson);
        if (loadedAudio !== transcriptionAudio) {
          throw new Error("Audio changed during transcription. Result not applied; generate again for current audio.");
        }
        if (!Array.isArray(result.segments) || !result.segments.length) {
          throw new Error("No lyrics detected. Existing lyrics kept. Try another Scribe model or language.");
        }
        applyWhisperResult(result);

        setWhisperStatus(`Transcription complete (${result.device || "unknown"}).`, "ready");
        whisperProgressText.textContent = "";
        const count = Array.isArray(result?.segments)
          ? result.segments.length
          : 0;
        const lang = result?.language || "unknown";
        const dev = result?.device || "unknown";
        await customAlert(
          `Generated ${count} lyric line${count === 1 ? "" : "s"} (${lang}, ${dev}).`,
        );
      } catch (err) {
        whisperProgressText.textContent = "";
        setWhisperStatus(`Error: ${err}`, "error");
        await customAlert(`Transcription failed:\n${err}`);
      } finally {
        whisperRunning = false;
        whisperGenerateBtn.disabled = false;
        if (toastLabel) toastLabel.textContent = prevToastText;
        toast.classList.remove("is-visible");
      }
    });
  }

  const SPOTIFREE_API_BASE = "https://blexsy.blek.my.id";
  const trackSearchForm = document.getElementById("trackSearchForm");
  const trackSearchInput = document.getElementById("trackSearchInput");
  const trackSearchDialog = document.getElementById("trackSearchDialog");
  document.getElementById("selectedTrackArtwork").addEventListener("error", event => { event.target.hidden = true; });
  const openTrackSearch = () => {
    document.body.classList.remove("menu-open");
    if (!trackSearchInput.value) trackSearchInput.value = metaName.value;
    if (!trackSearchDialog.open) trackSearchDialog.showModal();
    trackSearchInput.focus();
  };
  document.getElementById("searchAudio").addEventListener("click", openTrackSearch);
  const trackSearchSubmitBtn = document.getElementById("trackSearchSubmitBtn");
  const trackSearchStatus = document.getElementById("trackSearchStatus");
  const trackSearchResults = document.getElementById("trackSearchResults");
  const formatDurationMs = (ms) => {
    if (!ms || ms < 0) return "";
    const totalSec = Math.round(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = String(totalSec % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  };

  const applyMeta = (name, artist, album, image) => {
    try {
      const url = new URL(image);
      trackArtwork = ["https:", "http:"].includes(url.protocol) ? url.href : "";
    } catch (_) {
      trackArtwork = "";
    }
    metaName.value = name || "";
    metaArtist.value = artist || "";
    metaAlbum.value = album || "";
    metaName.dispatchEvent(new Event("input", { bubbles: true }));
    updatePreview();
    saveImmediately();
  };

  const fetchTrackAudio = async (btn, track, artistsText) => {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) {
      trackSearchStatus.textContent =
        "Audio fetch needs the desktop app (InnerTube runs natively).";
      return;
    }

    const query = [track.name, artistsText].filter(Boolean).join(" ");
    if (workspaceSwitching || audioFetching) return;
    audioFetching = true;
    btn.disabled = true;
    trackSearchStatus.textContent = `Finding YouTube Music catalog audio (Topic/original) for "${query}"...`;

    try {
      const audio = await invoke("fetch_youtube_audio", {
        title: track.name,
        artist: artistsText,
        durationMs: Number.isFinite(track.duration_ms) && track.duration_ms > 0 ? track.duration_ms : null,
      });
      const attachAudio = !loadedAudio && lineArray.length > 0;
      if (
        lineArray.length > 0 &&
        !(await customConfirm(attachAudio
          ? "Pasang audio ini ke lirik yang ada? Lirik dan timestamp tetap disimpan. Pastikan versi lagunya cocok."
          : "Workspace is not empty. Overwrite?"))
      ) {
        trackSearchStatus.textContent = "Audio fetch canceled.";
        return;
      }

      if (!attachAudio) {
        resetWorkspace();
        applyMeta(track.name, artistsText, track.album, track.image);
      }
      currAudioFilePath = audio.path;
      currTrackName = `${audio.title || audio.video_id}.${audio.path.split(".").pop()}`;
      loadedAudio = window.__TAURI_INTERNALS__.convertFileSrc
        ? window.__TAURI_INTERNALS__.convertFileSrc(audio.path)
        : `http://asset.localhost/${audio.path}`;
      await Promise.race([wavesurfer.load(loadedAudio), timeout(20000)]);
      trackSearchStatus.textContent = `Loaded "${audio.title}". Generate Lyrics to transcribe it.`;
    } catch (err) {
      console.error("Audio fetch failed:", err);
      restoringDraft = false;
      toast.classList.remove("is-visible");
      trackSearchStatus.textContent = `Audio fetch failed: ${err?.message || err}`;
    } finally {
      audioFetching = false;
      btn.disabled = false;
    }
  };

  const runTrackSearch = async (query) => {
    const q = query.trim();
    if (!q) return;

    trackSearchSubmitBtn.disabled = true;
    trackSearchStatus.textContent = "Searching tracks...";
    trackSearchResults.innerHTML = "";

    try {
      const data = window.__TAURI_INTERNALS__?.invoke
        ? await window.__TAURI_INTERNALS__.invoke("search_tracks", { query: q })
        : await (async () => {
            const url = `${SPOTIFREE_API_BASE}/v1/search?q=${encodeURIComponent(q)}&type=track&limit=10`;
            const res = await fetch(url);
            const body = await res.json().catch(() => null);
            if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
            return body;
          })();

      const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
      if (tracks.length === 0) {
        trackSearchStatus.textContent = "No tracks found.";
        return;
      }

      trackSearchStatus.textContent = `Found ${tracks.length} track${tracks.length === 1 ? "" : "s"}. Click one to fill metadata.`;

      tracks.forEach((track) => {
        const item = document.createElement("div");
        item.className = "track-search-item";
        const selectBtn = document.createElement("button");
        selectBtn.type = "button";
        selectBtn.className = "track-select-btn";
        selectBtn.title = "Use track metadata";
        selectBtn.setAttribute(
          "aria-label",
          `Use metadata for ${track.name || "Untitled"}`,
        );

        if (track.image) {
          const img = document.createElement("img");
          img.src = track.image;
          img.alt = track.album || track.name || "cover";
          img.loading = "lazy";
          selectBtn.appendChild(img);
        }

        const metaWrap = document.createElement("div");
        metaWrap.className = "track-search-meta";

        const titleEl = document.createElement("span");
        titleEl.className = "track-search-title";
        titleEl.textContent = track.name || "Untitled";
        metaWrap.appendChild(titleEl);

        const artistsText = Array.isArray(track.artists)
          ? track.artists.join(", ")
          : track.artists || "";
        const subText = [artistsText, track.album].filter(Boolean).join(" • ");
        const subEl = document.createElement("span");
        subEl.className = "track-search-sub";
        subEl.textContent = subText;
        metaWrap.appendChild(subEl);

        selectBtn.appendChild(metaWrap);

        const dur = formatDurationMs(track.duration_ms);
        if (dur) {
          const durEl = document.createElement("span");
          durEl.className = "track-search-duration";
          durEl.textContent = dur;
          selectBtn.appendChild(durEl);
        }
        item.appendChild(selectBtn);

        const fetchBtn = document.createElement("button");
        fetchBtn.type = "button";
        fetchBtn.className = "track-fetch-btn";
        fetchBtn.textContent = "Fetch Audio";
        fetchBtn.title = "Fetch audio from YouTube (InnerTube)";
        fetchBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          fetchTrackAudio(fetchBtn, track, artistsText);
        });
        item.appendChild(fetchBtn);

        selectBtn.addEventListener("click", () => {
          applyMeta(track.name, artistsText, track.album, track.image);
          trackSearchStatus.textContent = `Metadata applied: ${track.name || "Untitled"}. Fetch Audio to load it, then Generate Lyrics to transcribe it.`;
        });

        trackSearchResults.appendChild(item);
      });
    } catch (err) {
      console.error("Track search failed:", err);
      trackSearchStatus.textContent = `Search failed: ${err.message || err}`;
    } finally {
      trackSearchSubmitBtn.disabled = false;
    }
  };

  if (trackSearchForm) {
    trackSearchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      runTrackSearch(trackSearchInput.value);
    });
  }

  const sidebarHandler = () => {
    const mobileQuery = window.matchMedia("(max-width: 1024px)");
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.appendChild(sidebar);
    const overlay = document.createElement("div");
    overlay.className = "sidebar-overlay";
    sidebar.appendChild(overlay);

    const menuBtn = document.createElement("button");
    menuBtn.className = "sidebar-btn";
    menuBtn.title = "Menu";
    menuBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="1.5em" height="1.5em" viewBox="0 0 24 24"><path fill="currentColor" d="M4 18q-.425 0-.712-.288T3 17t.288-.712T4 16h16q.425 0 .713.288T21 17t-.288.713T20 18zm0-5q-.425 0-.712-.288T3 12t.288-.712T4 11h16q.425 0 .713.288T21 12t-.288.713T20 13zm0-5q-.425 0-.712-.288T3 7t.288-.712T4 6h16q.425 0 .713.288T21 7t-.288.713T20 8z"/></svg>`;

    const header = document.querySelector("header");
    header.insertBefore(menuBtn, header.firstChild);

    const panels = [
      ".header-btn-wrapper",
      ".preview-header",
      ".preview",
      ".theme-overlay",
      ".import-overlay",
      ".export-overlay",
      ".meta-overlay",
      ".view-overlay",
    ];
    const nodes = panels.map((p) => document.querySelector(p));
    const placeholders = nodes.map((n, i) => {
      const comment = document.createComment(`placeholder-${i}`);
      n.after(comment);
      return comment;
    });

    const mobileHandler = (e) => {
      nodes.forEach((n, i) => {
        if (e.matches) sidebar.appendChild(n);
        else placeholders[i].before(n);
      });
      if (!e.matches) document.body.classList.remove("menu-open");
    };

    mobileQuery.addEventListener("change", mobileHandler);
    mobileHandler(mobileQuery);

    menuBtn.addEventListener("click", () =>
      document.body.classList.add("menu-open"),
    );
    overlay.addEventListener("click", () =>
      document.body.classList.remove("menu-open"),
    );
  };

  sidebarHandler();

  const persistDraftAndBackup = () => {
    persistDraft();
    autoBackup();
  };
  window.addEventListener("pagehide", persistDraftAndBackup);
  window.addEventListener("beforeunload", persistDraftAndBackup);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistDraftAndBackup();
  });
  ["pause", "seeking", "interaction", "volume", "ratechange"].forEach(event =>
    wavesurfer.on(event, persistDraft),
  );

  const restoreDraft = async () => {
    try {
      const saved = localStorage.getItem("syncedplus:workspaces");
      if (saved) {
        workspaceStore = JSON.parse(saved);
        if (workspaceStore?.version !== 1 || !Array.isArray(workspaceStore.items) || !workspaceStore.items.length ||
            !workspaceStore.items.every(item => typeof item.id === "string" && item.id && typeof item.name === "string") ||
            new Set(workspaceStore.items.map(item => item.id)).size !== workspaceStore.items.length ||
            !workspaceStore.items.some(item => item.id === workspaceStore.activeId)) {
          workspaceStore = null;
          throw new Error("Invalid workspace storage");
        }
      } else {
        const oldDraft = localStorage.getItem("syncedplus:draft");
        const id = crypto.randomUUID();
        workspaceStore = { version: 1, activeId: id, items: [{ id, name: "", draft: oldDraft ? JSON.parse(oldDraft) : null }] };
        localStorage.setItem("syncedplus:workspaces", JSON.stringify(workspaceStore));
      }
      const draft = workspaceStore.items.find(item => item.id === workspaceStore.activeId).draft;
      updatePreview();
      if (!draft) return;
      if (!Array.isArray(draft.lines) || !draft.lines.every(line =>
        Array.isArray(line) && Number.isFinite(line[0]) && Number.isFinite(line[1]) &&
        typeof line[2] === "string" && Array.isArray(line[3]) &&
        line[3].every(time => time === null || time === "" || Number.isFinite(time)),
      )) throw new Error("Invalid saved lyrics");
      lineArray = decompressLines(draft.lines);
      history.clear();
      const validHistory = stack => Array.isArray(stack) && stack.length <= 20 && stack.every(state => {
        try { return typeof state === "string" && Array.isArray(JSON.parse(state)) && JSON.parse(state).every(line => Array.isArray(line) && line.length === 4 && Number.isFinite(line[0]) && Number.isFinite(line[1]) && typeof line[2] === "string" && Array.isArray(line[3]) && line[3].every(time => time === null || time === "" || Number.isFinite(time))); }
        catch (_) { return false; }
      });
      if (validHistory(draft.undo) && validHistory(draft.redo)) {
        history.undoStack = draft.undo;
        history.redoStack = draft.redo;
      } else history.save(JSON.stringify(draft.lines));
      try {
        const url = new URL(draft.artwork);
        trackArtwork = ["https:", "http:"].includes(url.protocol) ? url.href : "";
      } catch (_) { trackArtwork = ""; }
      currTrackName = typeof draft.audioName === "string" ? draft.audioName : "";
      currAudioFilePath = typeof draft.audioPath === "string" ? draft.audioPath : null;
      audioStorageId = typeof draft.audioStorageId === "string" ? draft.audioStorageId : null;
      for (const [key, id] of Object.entries({ title: "trackTitle", artist: "trackArtist", album: "trackAlbum", by: "author", offset: "offset" })) {
        if (typeof draft.metadata?.[key] === "string") document.getElementById(id).value = draft.metadata[key];
      }
      renderWorkspace();
      updatePreview();
      if (lineArray.length) {
        exportBtn.classList.remove("disabled");
        exportBtn.removeAttribute("title");
      }
      if (currAudioFilePath && window.__TAURI_INTERNALS__) {
        loadedAudio = window.__TAURI_INTERNALS__.convertFileSrc
          ? window.__TAURI_INTERNALS__.convertFileSrc(currAudioFilePath)
          : `http://asset.localhost/${currAudioFilePath}`;
      } else if (audioStorageId) {
        const audio = await storedAudio();
        if (audio?.id !== audioStorageId || !(audio.file instanceof Blob)) throw new Error("Saved audio unavailable");
        loadedAudio = URL.createObjectURL(audio.file);
      }
      if (loadedAudio) {
        restoringSession = true;
        toast.classList.add("is-visible");
        await Promise.race([wavesurfer.load(loadedAudio), timeout(20000)]);
        if (Number.isFinite(draft.currentTime)) wavesurfer.setTime(Math.max(0, draft.currentTime));
        if (Number.isFinite(draft.playbackStartTime)) playbackStartTime = Math.max(0, draft.playbackStartTime);
        if (Number.isFinite(draft.zoom) && draft.zoom >= 0 && draft.zoom <= 5000) wavesurfer.zoom(draft.zoom);
        if (Number.isFinite(draft.scroll) && draft.scroll >= 0) wavesurfer.setScroll(draft.scroll);
      }
      if (Number.isFinite(draft.volume) && draft.volume >= 0 && draft.volume <= 1) {
        volumeSlider.value = draft.volume;
        volumeSlider.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (Number.isFinite(draft.playbackRate) && draft.playbackRate > 0 && draft.playbackRate <= 16) {
        wavesurfer.setPlaybackRate(draft.playbackRate);
        speedDisplay.textContent = `${draft.playbackRate.toFixed(2)}x`;
      }
    } catch (err) {
      console.warn("unable to restore draft: ", err);
      toast.classList.remove("is-visible");
      await customAlert("Draft could not be fully restored. Saved lyrics were kept; reopen the audio if needed.");
    } finally {
      restoringSession = false;
      restoringDraft = false;
    }
  };
  const workspaceDropdown = document.getElementById("workspaceDropdown");
  const workspaceStatus = document.getElementById("workspaceStatus");
  const workspaceLabel = item => item.name || item.draft?.metadata?.title || "Workspace baru";
  const renderWorkspaceMenu = () => {
    const list = document.getElementById("workspaceList");
    list.replaceChildren();
    for (const item of workspaceStore?.items || []) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "workspace-option";
      button.textContent = [workspaceLabel(item), item.draft?.metadata?.artist].filter(Boolean).join(" — ");
      button.setAttribute("aria-current", String(item.id === workspaceStore.activeId));
      button.addEventListener("click", () => changeWorkspace(item.id));
      list.append(button);
    }
  };
  workspaceDropdown.addEventListener("beforetoggle", event => {
    if (event.newState === "open") { workspaceStatus.textContent = ""; renderWorkspaceMenu(); }
  });
  const changeWorkspace = async (id, create = false, remove = false) => {
    if (!workspaceStore || restoringDraft || workspaceSwitching || whisperRunning || audioFetching) {
      workspaceStatus.textContent = "Tunggu proses audio/editor selesai.";
      return;
    }
    if (!create && !remove && id === workspaceStore.activeId) { workspaceDropdown.hidePopover(); return; }
    // Flush current editor synchronously before any queued debounce can target another workspace.
    saveWithDebounce.cancel();
    history.save(JSON.stringify(compressLines(lineArray)));
    if (!persistDraft()) return;
    let items = workspaceStore.items;
    if (create) {
      id = crypto.randomUUID();
      items = [...items, { id, name: "", draft: null }];
    }
    if (remove) {
      items = items.filter(item => item.id !== workspaceStore.activeId);
      if (!items.length) { id = crypto.randomUUID(); items = [{ id, name: "", draft: null }]; }
      else id = items[0].id;
    }
    if (!items.some(item => item.id === id)) return;
    const candidate = { ...workspaceStore, activeId: id, items };
    try { localStorage.setItem("syncedplus:workspaces", JSON.stringify(candidate)); }
    catch (_) { workspaceStatus.textContent = "Workspace gagal disimpan. Editor tidak dipindah."; return; }
    workspaceSwitching = true;
    restoringDraft = true;
    restoringSession = true;
    workspaceDropdown.hidePopover();
    wavesurfer.pause();
    if (loadedAudio?.startsWith("blob:")) URL.revokeObjectURL(loadedAudio);
    loadedAudio = null;
    currTrackName = "";
    currAudioFilePath = null;
    audioStorageId = null;
    trackArtwork = "";
    lineArray = [];
    wordSyncLineId = null;
    history.clear();
    activeLoopRegion = null;
    resetAbLoop();
    currentPlaybackIndex = -1;
    lastActiveLineId = null;
    activeLineEl = null;
    playbackStartTime = 0;
    wsRegions.clearRegions();
    wavesurfer.empty();
    for (const key of ["trackTitle", "trackArtist", "trackAlbum", "author", "offset"]) document.getElementById(key).value = key === "offset" ? "0" : "";
    duration.textContent = formatTime(0);
    currTime.textContent = formatTime(0);
    addLineBtn.disabled = true;
    importBtn.classList.add("disabled");
    exportBtn.classList.add("disabled");
    renderWorkspace();
    await restoreDraft();
    workspaceSwitching = false;
    setupWhisperTab();
    renderWorkspaceMenu();
    updatePreview();
  };
  const workspaceBusy = () => !workspaceStore || restoringDraft || workspaceSwitching || whisperRunning || audioFetching;
  document.getElementById("capitalizeLinesBtn").addEventListener("click", () => {
    if (workspaceBusy()) { workspaceStatus.textContent = "Tunggu proses editor selesai."; return; }
    saveWithDebounce.cancel();
    history.save(JSON.stringify(compressLines(lineArray)));
    let changed = 0;
    for (const line of lineArray) {
      const text = WorkspaceTools.capitalizeLine(line.text);
      if (text === line.text) continue;
      line.text = text;
      const words = text.trim().split(/\s+/);
      line.words.forEach((word, index) => { word.text = words[index]; });
      changed++;
    }
    renderWorkspace();
    updatePreview();
    saveImmediately();
    workspaceStatus.textContent = `${changed} baris dikapitalisasi. Ctrl+Z untuk batal.`;
  });
  document.getElementById("workspaceBackupBtn").addEventListener("click", async () => {
    if (workspaceBusy()) { workspaceStatus.textContent = "Tunggu proses editor selesai."; return; }
    saveWithDebounce.cancel();
    history.save(JSON.stringify(compressLines(lineArray)));
    if (!persistDraft()) return;
    try {
      const backup = WorkspaceTools.exportBackup(workspaceStore.items);
      workspaceDropdown.hidePopover();
      await saveFile(backup, `syncedplus-backup-${new Date().toISOString().slice(0, 10)}`, "json");
    } catch (err) { workspaceStatus.textContent = String(err?.message || err); }
  });
  const backupFile = document.getElementById("workspaceBackupFile");
  document.getElementById("workspaceImportBtn").addEventListener("click", () => {
    if (workspaceBusy()) { workspaceStatus.textContent = "Tunggu proses editor selesai."; return; }
    backupFile.value = "";
    backupFile.click();
  });
  backupFile.addEventListener("change", async () => {
    const file = backupFile.files?.[0];
    if (!file) return;
    try {
      if (file.size > WorkspaceTools.MAX_BACKUP_BYTES) throw new Error("Backup melebihi 20 MB.");
      const items = WorkspaceTools.importBackup(await file.text());
      if (workspaceBusy()) throw new Error("Tunggu proses editor selesai, lalu impor ulang.");
      workspaceDropdown.hidePopover();
      if (!await customConfirm(`Tambahkan ${items.length} workspace dari backup? Draft lama tetap disimpan. Audio tidak disertakan; fetch ulang audio bila dibutuhkan.`)) return;
      if (workspaceBusy()) throw new Error("Editor sedang sibuk. Impor ulang setelah selesai.");
      saveWithDebounce.cancel();
      history.save(JSON.stringify(compressLines(lineArray)));
      if (!persistDraft()) return;
      const imported = items.map(item => ({ id: crypto.randomUUID(), name: item.name, draft: item.draft }));
      const candidate = { ...workspaceStore, items: [...workspaceStore.items, ...imported] };
      // One atomic storage write; quota/error leaves all existing workspaces untouched.
      localStorage.setItem("syncedplus:workspaces", JSON.stringify(candidate));
      workspaceStore = candidate;
      renderWorkspaceMenu();
      await customAlert(`${imported.length} workspace berhasil diimpor. Pilih lewat dropdown header. Audio perlu di-fetch ulang; lirik tidak ditimpa.`);
    } catch (err) { await customAlert(`Impor backup gagal: ${err?.message || String(err)}. Workspace lama tetap aman.`); }
    finally { backupFile.value = ""; }
  });
  document.getElementById("workspaceRestoreAutoBtn").addEventListener("click", async () => {
    if (workspaceBusy()) { workspaceStatus.textContent = "Tunggu proses editor selesai."; return; }
    try {
      const raw = localStorage.getItem(AUTO_BACKUP_KEY);
      if (!raw) { workspaceStatus.textContent = "Belum ada backup otomatis."; return; }
      const data = JSON.parse(raw);
      const items = data?.items;
      if (!Array.isArray(items) || !items.length ||
          !items.every(item => item && typeof item.id === "string" && typeof item.name === "string" &&
            (item.draft === null || (typeof item.draft === "object" && !Array.isArray(item.draft))))) {
        throw new Error("Format backup otomatis tidak valid.");
      }
      const when = data.savedAt ? new Date(data.savedAt).toLocaleString() : "waktu tidak diketahui";
      if (!await customConfirm(`Pulihkan ${items.length} workspace dari backup otomatis (${when})? Workspace saat ini tetap disimpan; item dipulihkan sebagai workspace baru.`)) return;
      if (workspaceBusy()) throw new Error("Editor sedang sibuk. Coba lagi setelah selesai.");
      workspaceDropdown.hidePopover();
      saveWithDebounce.cancel();
      history.save(JSON.stringify(compressLines(lineArray)));
      if (!persistDraft()) return;
      const restored = items.map(item => ({ id: crypto.randomUUID(), name: item.name, draft: item.draft }));
      const candidate = { ...workspaceStore, items: [...workspaceStore.items, ...restored] };
      localStorage.setItem("syncedplus:workspaces", JSON.stringify(candidate));
      workspaceStore = candidate;
      renderWorkspaceMenu();
      await customAlert(`${restored.length} workspace dipulihkan dari backup otomatis. Pilih lewat dropdown header.`);
    } catch (err) { await customAlert(`Pemulihan backup otomatis gagal: ${err?.message || String(err)}.`); }
  });
  document.getElementById("workspaceNewBtn").addEventListener("click", () => changeWorkspace(null, true));
  document.getElementById("workspaceDeleteBtn").addEventListener("click", async () => {
    if (!workspaceStore || workspaceSwitching || whisperRunning || audioFetching) { workspaceStatus.textContent = "Tunggu proses selesai."; return; }
    const item = workspaceStore.items.find(item => item.id === workspaceStore.activeId);
    workspaceDropdown.hidePopover();
    if (await customConfirm(`Hapus workspace "${workspaceLabel(item)}" beserta draft liriknya? File audio tidak dihapus. Tindakan ini tidak dapat dibatalkan.`)) changeWorkspace(null, false, true);
  });
  const nameDialog = document.getElementById("workspaceNameDialog");
  const nameInput = document.getElementById("workspaceNameInput");
  document.getElementById("workspaceRenameBtn").addEventListener("click", () => {
    if (!workspaceStore || restoringDraft || workspaceSwitching) return;
    nameInput.value = workspaceLabel(workspaceStore.items.find(item => item.id === workspaceStore.activeId));
    workspaceDropdown.hidePopover();
    nameDialog.showModal();
    nameInput.select();
  });
  document.getElementById("workspaceNameForm").addEventListener("submit", event => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name || new TextEncoder().encode(name).length > 80 || /[\u0000-\u001f]/.test(name)) return;
    const candidate = { ...workspaceStore, items: workspaceStore.items.map(item => item.id === workspaceStore.activeId ? { ...item, name } : item) };
    try { localStorage.setItem("syncedplus:workspaces", JSON.stringify(candidate)); }
    catch (_) { customAlert("Nama workspace gagal disimpan."); return; }
    workspaceStore = candidate;
    nameDialog.close();
    updatePreview();
  });
  restoreDraft();
});
