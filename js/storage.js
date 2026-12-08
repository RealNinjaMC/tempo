/*
 * storage.js
 * Saves and loads all Tempo data in the browser's localStorage,
 * so the timetable and deadlines are kept even after the page is closed.
 *
 * Data shape:
 *   classes : [{ id, subject, day (0=Sun..6=Sat), start "HH:MM", end "HH:MM", room }]
 *   tasks   : [{ id, title, subject, type, due "YYYY-MM-DDTHH:MM", weight, estHours, done }]
 *   settings: { dayStart, dayEnd, maxBlock }
 *   notified: { "<taskId>:<level>": true }  - reminders already shown
 */
const Storage = {
  KEY: "tempo-data-v1",

  defaults() {
    return {
      classes: [],
      tasks: [],
      settings: { dayStart: "08:00", dayEnd: "21:00", maxBlock: 120 },
      notified: {},
    };
  },

  load() {
    try {
      const raw = localStorage.getItem(this.KEY);
      if (!raw) return this.defaults();
      return this.normalize(JSON.parse(raw));
    } catch (err) {
      console.error("Could not read saved data, starting fresh.", err);
      return this.defaults();
    }
  },

  save(data) {
    try {
      localStorage.setItem(this.KEY, JSON.stringify(data));
    } catch (err) {
      alert("Could not save your data (storage may be full or blocked).");
      console.error(err);
    }
  },

  // Make sure imported / old data always has every field the app expects.
  normalize(data) {
    const base = this.defaults();
    if (!data || typeof data !== "object") return base;
    return {
      classes: Array.isArray(data.classes) ? data.classes : [],
      tasks: Array.isArray(data.tasks) ? data.tasks : [],
      settings: { ...base.settings, ...(data.settings || {}) },
      notified: data.notified && typeof data.notified === "object" ? data.notified : {},
    };
  },

  newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  },
};
