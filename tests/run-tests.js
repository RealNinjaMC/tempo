/*
 * Unit tests for the Tempo algorithms.
 * Run with:  node tests/run-tests.js
 */
const assert = require("node:assert/strict");
const { PriorityQueue } = require("../js/priorityQueue.js");
const S = require("../js/scheduler.js");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    console.log("  FAIL  " + name);
    console.log(err);
    process.exitCode = 1;
  }
}

const HOUR = 3600000;
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const iso = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

console.log("PriorityQueue");
test("pops numbers in sorted order", () => {
  const pq = new PriorityQueue((a, b) => a - b);
  [5, 1, 9, 3, 7, 2, 8].forEach((n) => pq.push(n));
  const out = [];
  while (!pq.isEmpty()) out.push(pq.pop());
  assert.deepEqual(out, [1, 2, 3, 5, 7, 8, 9]);
});
test("pop on empty queue returns undefined", () => {
  assert.equal(new PriorityQueue((a, b) => a - b).pop(), undefined);
});

console.log("Time helpers");
test("timeToMinutes / minutesToTime round trip", () => {
  assert.equal(S.timeToMinutes("09:30"), 570);
  assert.equal(S.minutesToTime(570), "09:30");
});

console.log("priorityScore");
const now = local(2026, 12, 7, 8, 0); // Monday 08:00
test("closer deadline scores higher than far deadline (same marks)", () => {
  const near = { due: iso(now + 12 * HOUR), weight: 10, estHours: 2 };
  const far = { due: iso(now + 7 * 24 * HOUR), weight: 10, estHours: 2 };
  assert.ok(S.priorityScore(near, now) > S.priorityScore(far, now));
});
test("higher weightage scores higher (same deadline)", () => {
  const big = { due: iso(now + 48 * HOUR), weight: 40, estHours: 2 };
  const small = { due: iso(now + 48 * HOUR), weight: 5, estHours: 2 };
  assert.ok(S.priorityScore(big, now) > S.priorityScore(small, now));
});
test("overdue task has maximum urgency and pressure", () => {
  assert.equal(S.priorityScore({ due: iso(now - HOUR), weight: 0, estHours: 1 }, now), 70);
});

console.log("rankTasks");
test("orders pending tasks and skips completed ones", () => {
  const tasks = [
    { id: "a", due: iso(now + 6 * 24 * HOUR), weight: 5, estHours: 1 },
    { id: "b", due: iso(now + 10 * HOUR), weight: 20, estHours: 3 },
    { id: "c", due: iso(now + 2 * HOUR), weight: 30, estHours: 1, done: true },
    { id: "d", due: iso(now + 3 * 24 * HOUR), weight: 30, estHours: 6 },
  ];
  assert.deepEqual(S.rankTasks(tasks, now).map((t) => t.id), ["b", "d", "a"]);
});

console.log("mergeIntervals / findFreeSlots");
test("merges overlapping and touching intervals", () => {
  assert.deepEqual(S.mergeIntervals([[600, 660], [540, 600], [720, 780], [770, 800]]),
    [[540, 660], [720, 800]]);
});
test("finds gaps between classes inside the study window", () => {
  const busy = [[540, 600], [600, 660], [675, 735], [840, 960]];
  assert.deepEqual(S.findFreeSlots(busy, 480, 1260, 30), [[480, 540], [735, 840], [960, 1260]]);
});
test("drops gaps shorter than the minimum length", () => {
  assert.deepEqual(S.findFreeSlots([[540, 600], [615, 700]], 540, 700, 30), []);
});
test("whole window is free when there are no classes", () => {
  assert.deepEqual(S.findFreeSlots([], 480, 1260, 30), [[480, 1260]]);
});

console.log("buildStudyPlan");
test("never overlaps a class and finishes before the deadline", () => {
  const classes = [{ day: 1, start: "09:00", end: "12:00" }, { day: 1, start: "14:00", end: "16:00" }];
  const tasks = [{ id: "x", title: "X", due: iso(local(2026, 12, 7, 20, 0)), weight: 10, estHours: 3 }];
  const { blocks, unscheduled } = S.buildStudyPlan(tasks, classes, now, { days: 1, dayStart: "08:00", dayEnd: "21:00" });
  assert.equal(unscheduled.length, 0);
  const total = blocks.reduce((sum, b) => sum + (b.end - b.start), 0);
  assert.equal(total, 3 * HOUR);
  for (const b of blocks) {
    assert.ok(b.end <= local(2026, 12, 7, 20, 0));
    for (const [s, e] of [[9, 12], [14, 16]]) {
      assert.ok(b.end <= local(2026, 12, 7, s) || b.start >= local(2026, 12, 7, e), "block overlaps a class");
    }
  }
});
test("higher priority task gets the earliest slot", () => {
  const tasks = [
    { id: "low", title: "Low", due: iso(now + 5 * 24 * HOUR), weight: 5, estHours: 1 },
    { id: "high", title: "High", due: iso(now + 10 * HOUR), weight: 30, estHours: 1 },
  ];
  const { blocks } = S.buildStudyPlan(tasks, [], now, { days: 2 });
  assert.equal(blocks[0].taskId, "high");
});
test("reports work that cannot fit before the deadline", () => {
  const tasks = [{ id: "big", title: "Big", due: iso(now + 3 * HOUR), weight: 50, estHours: 10 }];
  const { unscheduled } = S.buildStudyPlan(tasks, [], now, { days: 1 });
  assert.equal(unscheduled.length, 1);
  assert.ok(unscheduled[0].minutesLeft > 0);
});

console.log("getAlerts");
test("groups tasks into overdue, due soon and upcoming", () => {
  const tasks = [
    { id: 1, due: iso(now - HOUR) },
    { id: 2, due: iso(now + 5 * HOUR) },
    { id: 3, due: iso(now + 48 * HOUR) },
    { id: 4, due: iso(now + 10 * 24 * HOUR) },
    { id: 5, due: iso(now - HOUR), done: true },
  ];
  const a = S.getAlerts(tasks, now);
  assert.deepEqual([a.overdue.map((t) => t.id), a.dueSoon.map((t) => t.id), a.upcoming.map((t) => t.id)], [[1], [2], [3]]);
});

console.log(`\n${passed} tests passed`);
