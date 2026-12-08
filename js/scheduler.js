/*
 * scheduler.js
 * The "brain" of Tempo. Contains only pure functions (no DOM access),
 * so every algorithm here can be tested on its own.
 *
 *  1. priorityScore()  - gives every deadline a score from 0 to 100
 *  2. rankTasks()      - orders pending tasks using a Priority Queue (heap)
 *  3. mergeIntervals() - merges overlapping class timings (sort + merge)
 *  4. findFreeSlots()  - finds free gaps in a day between classes
 *  5. buildStudyPlan() - greedily fills free slots with the most urgent tasks
 *  6. getAlerts()      - finds overdue / due-soon tasks for reminders
 */

const PQ = typeof PriorityQueue !== "undefined" ? PriorityQueue : require("./priorityQueue.js").PriorityQueue;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// "09:30" -> 570 (minutes after midnight)
function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// 570 -> "09:30"
function minutesToTime(mins) {
  const h = String(Math.floor(mins / 60)).padStart(2, "0");
  const m = String(mins % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/*
 * Priority score (0 - 100). Three factors are combined:
 *   urgency  (50%) - closer deadline => higher. 100 when due now/overdue,
 *                    50 when 1 day left, ~12 when a week is left.
 *   weight   (30%) - how many marks the work carries (0 - 100 %).
 *   pressure (20%) - estimated hours needed compared to hours left.
 *                    If the work needs all the remaining time, pressure = 100.
 */
function priorityScore(task, now) {
  const hoursLeft = (new Date(task.due).getTime() - now) / HOUR;
  const urgency = hoursLeft <= 0 ? 100 : 100 / (1 + hoursLeft / 24);
  const weight = Math.min(Math.max(Number(task.weight) || 0, 0), 100);
  const effort = Number(task.estHours) || 0;
  const pressure = hoursLeft <= 0 ? 100 : Math.min((effort / hoursLeft) * 100, 100);
  const score = 0.5 * urgency + 0.3 * weight + 0.2 * pressure;
  return Math.round(score * 10) / 10;
}

/*
 * Returns pending (not done) tasks from the highest to the lowest priority.
 * Every task is pushed into a heap ordered by score (ties: earlier due first),
 * then popped one by one.  O(n log n)
 */
function rankTasks(tasks, now) {
  const pq = new PQ((a, b) => b.score - a.score || new Date(a.due) - new Date(b.due));
  for (const task of tasks) {
    if (!task.done) pq.push({ ...task, score: priorityScore(task, now) });
  }
  const ranked = [];
  while (!pq.isEmpty()) ranked.push(pq.pop());
  return ranked;
}

/*
 * Merge overlapping intervals.
 * Input:  [[540, 600], [570, 660], [720, 780]]  (minutes)
 * Output: [[540, 660], [720, 780]]
 * Sort by start time, then extend the last interval while they overlap.  O(n log n)
 */
function mergeIntervals(intervals) {
  const sorted = intervals.map((i) => [...i]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const cur of sorted) {
    const last = merged[merged.length - 1];
    if (last && cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1]);
    else merged.push(cur);
  }
  return merged;
}

/*
 * Free slots of one day.
 * busy      - list of [start, end] class timings in minutes
 * dayStart  - earliest study time, dayEnd - latest study time (minutes)
 * minLength - ignore gaps shorter than this
 */
function findFreeSlots(busy, dayStart, dayEnd, minLength) {
  const merged = mergeIntervals(busy);
  const free = [];
  let cursor = dayStart;
  for (const [start, end] of merged) {
    if (end <= cursor) continue;
    if (start - cursor >= minLength) free.push([cursor, Math.min(start, dayEnd)]);
    cursor = Math.max(cursor, end);
    if (cursor >= dayEnd) break;
  }
  if (dayEnd - cursor >= minLength) free.push([cursor, dayEnd]);
  return free.filter(([s, e]) => e - s >= minLength);
}

/*
 * Greedy study plan for the next `days` days.
 *  - Build the list of free slots (as real timestamps) for each day.
 *  - Take tasks in priority order (from rankTasks).
 *  - Give each task study blocks of at most `maxBlock` minutes in the
 *    earliest free slots that finish before its deadline.
 *  - A short break is left after every block.
 * Tasks that cannot get enough time before their deadline are reported
 * in `unscheduled`, so the student is warned early.
 */
function buildStudyPlan(tasks, classes, now, options = {}) {
  const {
    days = 7,
    dayStart = "08:00",
    dayEnd = "21:00",
    minSlot = 30,
    maxBlock = 120,
    breakMins = 15,
  } = options;

  const startMin = timeToMinutes(dayStart);
  const endMin = timeToMinutes(dayEnd);
  const slots = [];

  for (let d = 0; d < days; d++) {
    const dayMs = startOfDay(now) + d * DAY;
    const weekday = new Date(dayMs).getDay();
    const busy = classes
      .filter((c) => Number(c.day) === weekday)
      .map((c) => [timeToMinutes(c.start), timeToMinutes(c.end)]);

    let from = startMin;
    if (d === 0) {
      const nowMins = Math.ceil((now - dayMs) / MINUTE / 15) * 15;
      from = Math.max(from, nowMins);
    }
    if (from >= endMin) continue;

    for (const [s, e] of findFreeSlots(busy, from, endMin, minSlot)) {
      slots.push({ start: dayMs + s * MINUTE, end: dayMs + e * MINUTE });
    }
  }

  const blocks = [];
  const unscheduled = [];

  for (const task of rankTasks(tasks, now)) {
    const due = new Date(task.due).getTime();
    let remaining = Math.round((Number(task.estHours) || 0) * 60);
    let progress = true;

    while (remaining > 0 && progress) {
      progress = false;
      for (const slot of slots) {
        if (remaining <= 0) break;
        const usableEnd = Math.min(slot.end, due);
        const available = (usableEnd - slot.start) / MINUTE;
        if (available < minSlot && available < remaining) continue;
        if (available <= 0) continue;

        const length = Math.min(available, remaining, maxBlock);
        blocks.push({
          taskId: task.id,
          title: task.title,
          subject: task.subject,
          score: task.score,
          start: slot.start,
          end: slot.start + length * MINUTE,
        });
        remaining -= length;
        slot.start += (length + breakMins) * MINUTE;
        progress = true;
      }
    }

    if (remaining > 0) unscheduled.push({ task, minutesLeft: remaining });
  }

  blocks.sort((a, b) => a.start - b.start);
  return { blocks, unscheduled };
}

/*
 * Reminder groups:
 *   overdue  - deadline already passed
 *   dueSoon  - due within the next 24 hours
 *   upcoming - due within the next 3 days
 */
function getAlerts(tasks, now) {
  const alerts = { overdue: [], dueSoon: [], upcoming: [] };
  for (const task of tasks) {
    if (task.done) continue;
    const left = new Date(task.due).getTime() - now;
    if (left < 0) alerts.overdue.push(task);
    else if (left <= DAY) alerts.dueSoon.push(task);
    else if (left <= 3 * DAY) alerts.upcoming.push(task);
  }
  return alerts;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    timeToMinutes,
    minutesToTime,
    priorityScore,
    rankTasks,
    mergeIntervals,
    findFreeSlots,
    buildStudyPlan,
    getAlerts,
  };
}
