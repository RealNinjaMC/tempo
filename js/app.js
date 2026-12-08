/*
 * app.js
 * User interface of Tempo: reads forms, draws every screen,
 * and runs the reminder checker. All calculations are done by scheduler.js.
 */

let data = Storage.load();

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const COLORS = ["#2563eb", "#0891b2", "#0d9488", "#4f46e5", "#0284c7", "#16a34a", "#1e40af", "#ea580c"];

/* ---------------- small helpers ---------------- */

// Create an element safely. Text is always set with textContent, so user
// input can never be run as HTML (prevents script injection).
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "style") node.style.cssText = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function $(id) {
  return document.getElementById(id);
}

// Same subject always gets the same colour (string hash -> palette index).
function subjectColor(subject) {
  let hash = 0;
  for (const ch of subject || "") hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

function fmtTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function fmtDate(ms) {
  return new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

// "in 2d 4h", "in 35m", "overdue by 3h"
function timeLeft(due, now) {
  const diff = new Date(due).getTime() - now;
  const abs = Math.abs(diff);
  const d = Math.floor(abs / 86400000);
  const h = Math.floor((abs % 86400000) / 3600000);
  const m = Math.floor((abs % 3600000) / 60000);
  const text = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  return diff < 0 ? `overdue by ${text}` : `in ${text}`;
}

function dueClass(due, now) {
  const left = new Date(due).getTime() - now;
  if (left < 0) return "bad";
  if (left <= 86400000) return "warn";
  return "ok";
}

function persistAndRender() {
  Storage.save(data);
  render();
}

function toast(message) {
  const t = el("div", { class: "toast" }, message);
  $("toasts").append(t);
  setTimeout(() => t.remove(), 6000);
}

function planOptions() {
  return {
    days: 7,
    dayStart: data.settings.dayStart,
    dayEnd: data.settings.dayEnd,
    maxBlock: Number(data.settings.maxBlock) || 120,
  };
}

/* ---------------- rendering ---------------- */

function render() {
  const now = Date.now();
  renderDashboard(now);
  renderTimetable(now);
  renderTasks(now);
  renderPlan(now);
  renderSubjectList();
}

function renderDashboard(now) {
  const alerts = getAlerts(data.tasks, now);
  $("stat-pending").textContent = data.tasks.filter((t) => !t.done).length;
  $("stat-soon").textContent = alerts.dueSoon.length;
  $("stat-overdue").textContent = alerts.overdue.length;
  $("stat-done").textContent = data.tasks.filter((t) => t.done).length;

  const box = $("alert-box");
  box.replaceChildren();
  if (alerts.overdue.length) {
    box.append(el("div", { class: "alert bad" },
      el("strong", {}, `${alerts.overdue.length} overdue`),
      alerts.overdue.map((t) => t.title).join(", ")));
  }
  if (alerts.dueSoon.length) {
    box.append(el("div", { class: "alert warn" },
      el("strong", {}, `Due in the next 24 hours`),
      alerts.dueSoon.map((t) => `${t.title} (${timeLeft(t.due, now)})`).join(", ")));
  }

  const ranked = rankTasks(data.tasks, now).slice(0, 5);
  const list = $("do-next");
  list.replaceChildren();
  if (!ranked.length) list.append(el("li", { class: "empty" }, "No pending work. Add a deadline to get started."));
  for (const t of ranked) {
    list.append(el("li", {},
      el("div", {},
        el("div", { class: "rank-title" }, t.title),
        el("div", { class: "rank-meta" }, `${t.subject || "General"} · ${t.type} · ${t.weight}% marks · ${timeLeft(t.due, now)}`),
        el("div", { class: "bar" }, el("i", { style: `width:${t.score}%` }))),
      el("div", { class: "score" }, t.score, el("small", {}, "priority")),
    ));
  }

  const today = new Date(now);
  $("today-label").textContent = today.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });

  const items = data.classes
    .filter((c) => Number(c.day) === today.getDay())
    .map((c) => {
      const base = new Date(now).setHours(0, 0, 0, 0);
      return {
        start: base + timeToMinutes(c.start) * 60000,
        end: base + timeToMinutes(c.end) * 60000,
        label: c.subject + (c.room ? ` · ${c.room}` : ""),
        kind: "class",
      };
    });
  const { blocks } = buildStudyPlan(data.tasks, data.classes, now, planOptions());
  const todayKey = today.toDateString();
  for (const b of blocks.filter((x) => new Date(x.start).toDateString() === todayKey)) items.push({ start: b.start, end: b.end, label: `Study: ${b.title}`, kind: "study" });
  items.sort((a, b) => a.start - b.start);

  const tl = $("today-list");
  tl.replaceChildren();
  if (!items.length) tl.append(el("li", { class: "empty" }, "Nothing scheduled for the rest of today."));
  for (const it of items) {
    tl.append(el("li", {},
      el("span", { class: "time" }, `${fmtTime(it.start)} – ${fmtTime(it.end)}`),
      el("span", { class: `tag ${it.kind}` }, it.kind === "class" ? "Class" : "Study"),
      el("span", {}, it.label)));
  }
}

function renderTimetable(now) {
  const grid = $("week-grid");
  grid.replaceChildren();

  // Visible hours: 08:00 - 18:00, stretched if a class is earlier or later.
  let first = 8 * 60;
  let last = 18 * 60;
  for (const c of data.classes) {
    first = Math.min(first, Math.floor(timeToMinutes(c.start) / 60) * 60);
    last = Math.max(last, Math.ceil(timeToMinutes(c.end) / 60) * 60);
  }
  const PX = 0.9;
  const height = (last - first) * PX;

  grid.append(el("div"));
  const todayIdx = new Date(now).getDay();
  for (const d of WEEK_ORDER) {
    grid.append(el("div", { class: "wg-head" + (d === todayIdx ? " today" : "") }, DAY_NAMES[d].slice(0, 3)));
  }

  const times = el("div", { class: "wg-times", style: `height:${height}px` });
  for (let m = first; m <= last; m += 60) {
    times.append(el("div", { class: "wg-time", style: `top:${(m - first) * PX}px` }, minutesToTime(m)));
  }
  grid.append(times);

  for (const d of WEEK_ORDER) {
    const col = el("div", { class: "wg-col", style: `height:${height}px` });
    for (let m = first + 60; m < last; m += 60) {
      col.append(el("div", { class: "wg-line", style: `top:${(m - first) * PX}px` }));
    }
    for (const c of data.classes.filter((x) => Number(x.day) === d)) {
      const top = (timeToMinutes(c.start) - first) * PX;
      const h = (timeToMinutes(c.end) - timeToMinutes(c.start)) * PX;
      col.append(el("div", {
        class: "wg-class",
        style: `top:${top}px;height:${h}px;background:${subjectColor(c.subject)}`,
        title: `${c.subject} ${c.start}-${c.end} ${c.room || ""}`,
      },
        el("b", {}, c.subject),
        `${c.start}–${c.end}${c.room ? " · " + c.room : ""}`,
        el("button", { onclick: () => deleteClass(c.id), title: "Remove class" }, "×")));
    }
    grid.append(col);
  }
}

function renderTasks(now) {
  const filter = $("task-filter").value;
  const list = $("task-list");
  list.replaceChildren();

  const scored = data.tasks.map((t) => ({ ...t, score: priorityScore(t, now) }));
  let shown = scored.filter((t) => (filter === "all" ? true : filter === "done" ? t.done : !t.done));
  shown.sort((a, b) => a.done - b.done || b.score - a.score);

  if (!shown.length) list.append(el("li", { class: "empty" }, "No deadlines here."));
  for (const t of shown) {
    list.append(el("li", { class: "task" + (t.done ? " done" : "") },
      el("div", {},
        el("div", { class: "task-title" }, t.title),
        el("div", { class: "task-meta" },
          `${t.subject || "General"} · ${t.type} · ${t.weight}% marks · ~${t.estHours}h work · due ${fmtDate(new Date(t.due))} ${fmtTime(new Date(t.due))}`)),
      el("div", { class: "due " + (t.done ? "ok" : dueClass(t.due, now)) },
        t.done ? "Completed" : timeLeft(t.due, now),
        t.done ? null : el("div", { class: "rank-meta" }, `priority ${t.score}`)),
      el("div", { class: "task-btns" },
        el("button", { class: "btn small light", onclick: () => toggleTask(t.id) }, t.done ? "Undo" : "Done"),
        el("button", { class: "btn small red", onclick: () => deleteTask(t.id) }, "Delete"))));
  }
}

function renderPlan(now) {
  const form = $("form-settings");
  form.dayStart.value = data.settings.dayStart;
  form.dayEnd.value = data.settings.dayEnd;
  form.maxBlock.value = data.settings.maxBlock;

  const { blocks, unscheduled } = buildStudyPlan(data.tasks, data.classes, now, planOptions());

  const warn = $("plan-warnings");
  warn.replaceChildren();
  for (const u of unscheduled) {
    const hrs = Math.round((u.minutesLeft / 60) * 10) / 10;
    warn.append(el("div", { class: "alert bad" },
      el("strong", {}, `Not enough free time for "${u.task.title}"`),
      `About ${hrs}h of work could not be fitted before the deadline. Start now or reduce other plans.`));
  }

  const days = $("plan-days");
  days.replaceChildren();
  const byDay = new Map();
  for (const b of blocks) {
    const key = new Date(b.start).toDateString();
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(b);
  }
  if (!byDay.size) days.append(el("p", { class: "empty" }, "No study sessions needed. Add deadlines to generate a plan."));
  for (const [, list] of byDay) {
    const card = el("div", { class: "card plan-day" }, el("h3", {}, fmtDate(list[0].start)));
    for (const b of list) {
      card.append(el("div", { class: "block", style: `border-left-color:${subjectColor(b.subject)}` },
        el("div", { class: "t" }, `${fmtTime(b.start)} – ${fmtTime(b.end)}`),
        el("b", {}, b.title),
        el("div", { class: "t" }, b.subject || "General")));
    }
    days.append(card);
  }
}

function renderSubjectList() {
  const subjects = new Set(data.classes.map((c) => c.subject));
  $("subject-list").replaceChildren(...[...subjects].map((s) => el("option", { value: s })));
}

/* ---------------- actions ---------------- */

function deleteClass(id) {
  data.classes = data.classes.filter((c) => c.id !== id);
  persistAndRender();
}

function toggleTask(id) {
  const t = data.tasks.find((x) => x.id === id);
  if (t) t.done = !t.done;
  persistAndRender();
}

function deleteTask(id) {
  if (!confirm("Delete this deadline?")) return;
  data.tasks = data.tasks.filter((t) => t.id !== id);
  persistAndRender();
}

$("form-class").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const start = f.start.value;
  const end = f.end.value;
  const err = $("class-error");
  if (timeToMinutes(end) <= timeToMinutes(start)) {
    err.textContent = "End time must be after start time.";
    return;
  }
  const clash = data.classes.find((c) =>
    Number(c.day) === Number(f.day.value) &&
    timeToMinutes(start) < timeToMinutes(c.end) &&
    timeToMinutes(c.start) < timeToMinutes(end));
  if (clash) {
    err.textContent = `This clashes with ${clash.subject} (${clash.start}–${clash.end}).`;
    return;
  }
  err.textContent = "";
  data.classes.push({
    id: Storage.newId(),
    subject: f.subject.value.trim(),
    day: Number(f.day.value),
    start,
    end,
    room: f.room.value.trim(),
  });
  f.subject.value = "";
  f.room.value = "";
  persistAndRender();
});

$("form-task").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  data.tasks.push({
    id: Storage.newId(),
    title: f.title.value.trim(),
    subject: f.subject.value.trim(),
    type: f.type.value,
    due: f.due.value,
    weight: Math.min(Math.max(Number(f.weight.value), 0), 100),
    estHours: Math.max(Number(f.estHours.value), 0.5),
    done: false,
  });
  f.title.value = "";
  persistAndRender();
  toast(`Added "${data.tasks[data.tasks.length - 1].title}"`);
});

$("form-settings").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  if (timeToMinutes(f.dayEnd.value) <= timeToMinutes(f.dayStart.value)) {
    toast("'Study until' must be later than 'Study from'.");
    return;
  }
  data.settings = { dayStart: f.dayStart.value, dayEnd: f.dayEnd.value, maxBlock: Number(f.maxBlock.value) };
  persistAndRender();
  toast("Study plan updated.");
});

$("task-filter").addEventListener("change", () => renderTasks(Date.now()));

document.querySelectorAll(".tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    document.querySelectorAll(".view").forEach((v) =>
      v.classList.toggle("active", v.id === `view-${tab.dataset.view}`));
  }));

$("btn-export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: "tempo-backup.json" });
  a.click();
  URL.revokeObjectURL(a.href);
});

$("file-import").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    data = Storage.normalize(JSON.parse(await file.text()));
    persistAndRender();
    toast("Data imported.");
  } catch {
    toast("That file is not a valid Tempo backup.");
  }
  e.target.value = "";
});

$("btn-clear").addEventListener("click", () => {
  if (!confirm("Delete ALL classes and deadlines?")) return;
  data = Storage.defaults();
  persistAndRender();
});

$("btn-sample").addEventListener("click", () => {
  if ((data.classes.length || data.tasks.length) && !confirm("Replace your current data with sample data?")) return;
  data = sampleData();
  persistAndRender();
  toast("Sample timetable and deadlines loaded.");
});

/* ---------------- reminders ---------------- */

$("btn-notify").addEventListener("click", async () => {
  if (!("Notification" in window)) {
    toast("This browser does not support notifications. In-app reminders will still appear.");
    return;
  }
  const result = await Notification.requestPermission();
  toast(result === "granted" ? "Reminders enabled" : "Notifications blocked. In-app reminders will still appear.");
  checkReminders();
});

// Runs every minute. Each task is reminded once when it is due within
// 24 hours and once when it becomes overdue.
function checkReminders() {
  const now = Date.now();
  const alerts = getAlerts(data.tasks, now);
  const pending = [
    ...alerts.dueSoon.map((t) => ({ t, level: "24h", msg: `"${t.title}" is due ${timeLeft(t.due, now)}` })),
    ...alerts.overdue.map((t) => ({ t, level: "overdue", msg: `"${t.title}" is ${timeLeft(t.due, now)}` })),
  ];
  let changed = false;
  for (const { t, level, msg } of pending) {
    const key = `${t.id}:${level}`;
    if (data.notified[key]) continue;
    data.notified[key] = true;
    changed = true;
    toast(msg);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("Tempo reminder", { body: msg });
    }
  }
  if (changed) Storage.save(data);
}

/* ---------------- sample data ---------------- */

function sampleData() {
  const now = Date.now();
  const at = (days, hour) => {
    const d = new Date(now + days * 86400000);
    d.setHours(hour, 0, 0, 0);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const c = (subject, day, start, end, room) => ({ id: Storage.newId(), subject, day, start, end, room });
  const t = (title, subject, type, due, weight, estHours) =>
    ({ id: Storage.newId(), title, subject, type, due, weight, estHours, done: false });

  return {
    ...Storage.defaults(),
    classes: [
      c("Data Structures", 1, "09:00", "10:00", "C-201"), c("DBMS", 1, "10:00", "11:00", "C-201"),
      c("OOP with Java", 1, "11:15", "12:15", "C-105"), c("DS Lab", 1, "14:00", "16:00", "Lab 3"),
      c("Discrete Maths", 2, "09:00", "10:00", "C-201"), c("COA", 2, "10:00", "11:00", "C-201"),
      c("Design Thinking", 2, "11:15", "13:15", "D-002"),
      c("Data Structures", 3, "09:00", "10:00", "C-201"), c("OOP with Java", 3, "10:00", "11:00", "C-105"),
      c("Java Lab", 3, "14:00", "16:00", "Lab 1"),
      c("DBMS", 4, "09:00", "10:00", "C-201"), c("Discrete Maths", 4, "10:00", "11:00", "C-201"),
      c("COA", 4, "11:15", "12:15", "C-201"), c("DBMS Lab", 4, "14:00", "16:00", "Lab 2"),
      c("Data Structures", 5, "09:00", "10:00", "C-201"), c("COA", 5, "10:00", "11:00", "C-201"),
      c("Design Thinking", 5, "11:15", "12:15", "D-002"),
      c("Discrete Maths", 6, "09:00", "11:00", "C-201"),
    ],
    tasks: [
      t("DBMS Assignment 2 – ER diagrams", "DBMS", "Assignment", at(1, 23), 10, 3),
      t("Data Structures Internal Test 2", "Data Structures", "Exam", at(4, 9), 25, 8),
      t("Java Lab Record submission", "Java Lab", "Lab Record", at(2, 14), 5, 2),
      t("Design Thinking mini project", "Design Thinking", "Project", at(9, 17), 30, 12),
      t("Discrete Maths Quiz 3", "Discrete Maths", "Quiz", at(3, 10), 5, 1.5),
      t("COA Assignment – pipelining", "COA", "Assignment", at(6, 23), 10, 4),
    ],
  };
}

/* ---------------- start ---------------- */

render();
checkReminders();
setInterval(() => {
  render();
  checkReminders();
}, 60000);
