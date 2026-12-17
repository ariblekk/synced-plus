// App-level utilities: settings persistence and shared UI helpers.
// DOM helpers resolve their elements at call time so this module is safe to load early.
(function (root) {
  class SettingsManager {
    constructor() {
      this.defaults = {
        seekStep: 1,
        autoScroll: true,
        regionLoop: false,
        trailingTag: false,
        theme: "default",
        previewFormat: "standard",
        hotkeys: {
          playPause: "Space",
          rewind: "ArrowLeft",
          fastForward: "ArrowRight",
          slowDown: "<",
          speedUp: ">",
        },
      };
      this.data = this.load();
    }

    load() {
      if (typeof localStorage === "undefined") return { ...this.defaults };
      const saved = localStorage.getItem("syncedplus:settings");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          return {
            ...this.defaults,
            ...parsed,
            hotkeys: { ...this.defaults.hotkeys, ...(parsed.hotkeys || {}) },
          };
        } catch (err) {
          console.warn(
            "failed to load settings, falling back to defaults:",
            err,
          );
          return { ...this.defaults };
        }
      }
      return { ...this.defaults };
    }

    save() {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem("syncedplus:settings", JSON.stringify(this.data));
    }

    get seekStep() {
      return this.data.seekStep;
    }
    set seekStep(val) {
      this.data.seekStep = val;
      this.save();
    }

    get autoScroll() {
      return this.data.autoScroll;
    }
    set autoScroll(val) {
      this.data.autoScroll = val;
      this.save();
    }

    get regionLoop() {
      return this.data.regionLoop;
    }
    set regionLoop(val) {
      this.data.regionLoop = val;
      this.save();
    }

    get trailingTag() {
      return this.data.trailingTag;
    }
    set trailingTag(val) {
      this.data.trailingTag = val;
      this.save();
    }

    get theme() {
      return this.data.theme;
    }
    set theme(val) {
      this.data.theme = val;
      this.save();
    }

    get previewFormat() {
      return this.data.previewFormat;
    }
    set previewFormat(val) {
      this.data.previewFormat = val;
      this.save();
    }

    get hotkeys() {
      return this.data.hotkeys;
    }

    updateHotkey(action, keys) {
      this.data.hotkeys[action] = keys;
      this.save();
    }

    resetHotkeys() {
      this.data.hotkeys = { ...this.defaults.hotkeys };
      this.save();
    }
  }

  const customAlert = (msg) => {
    return new Promise((resolve) => {
      const dialogue = document.getElementById("alertDialogue");
      document.getElementById("alertMsg").textContent = msg;
      const okBtn = document.getElementById("alertOkBtn");
      const closeAlert = () => {
        dialogue.close();
        okBtn.removeEventListener("click", closeAlert);
        resolve();
      };
      okBtn.addEventListener("click", closeAlert);
      dialogue.showModal();
    });
  };

  const customConfirm = (msg) => {
    return new Promise((resolve) => {
      const dialogue = document.getElementById("confirmDialogue");
      document.getElementById("confirmMsg").innerHTML = msg;
      const yesBtn = document.getElementById("confirmYesBtn");
      const noBtn = document.getElementById("confirmNoBtn");
      const closeConfirm = () => {
        dialogue.close();
        yesBtn.removeEventListener("click", yes);
        noBtn.removeEventListener("click", no);
      };

      const yes = () => {
        closeConfirm();
        resolve(true);
      };
      const no = () => {
        closeConfirm();
        resolve(false);
      };

      yesBtn.addEventListener("click", yes);
      noBtn.addEventListener("click", no);
      dialogue.showModal();
    });
  };

  const debounce = (func, wait) => {
    let timeout;
    const debounced = (...args) => {
      clearTimeout(timeout);
      timeout = setTimeout(() => func(...args), wait);
    };
    debounced.cancel = () => clearTimeout(timeout);
    return debounced;
  };

  const timeout = (ms) =>
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), ms),
    );

  const api = { SettingsManager, customAlert, customConfirm, debounce, timeout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AppUtils = api;
})(typeof window === 'undefined' ? globalThis : window);
