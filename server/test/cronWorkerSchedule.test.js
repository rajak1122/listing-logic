const test = require("node:test");
const assert = require("node:assert/strict");

const {
  shouldRunFullIpoSync,
  shouldRunListingRetries,
  shouldRunFinalizationRetries,
  getDueCronTasks,
} = require("../src/jobs/cronWorker");

// Monday, 14 December 2026.
// All timestamps are UTC equivalents of IST.

test("Cron Worker: listing retries include the final 11 AM attempt", () => {
  assert.equal(
    shouldRunListingRetries(new Date("2026-12-14T04:30:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunListingRetries(new Date("2026-12-14T05:20:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunListingRetries(new Date("2026-12-14T05:30:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunListingRetries(new Date("2026-12-14T05:40:00.000Z")),
    false,
  );
});

test("Cron Worker: listing retries do not run on weekends", () => {
  assert.equal(
    shouldRunListingRetries(new Date("2026-12-13T04:30:00.000Z")),
    false,
  );
});

test("Cron Worker: finalization retries continue through 6:20 PM", () => {
  assert.equal(
    shouldRunFinalizationRetries(new Date("2026-12-14T11:30:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunFinalizationRetries(new Date("2026-12-14T12:30:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunFinalizationRetries(new Date("2026-12-14T12:40:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunFinalizationRetries(new Date("2026-12-14T12:50:00.000Z")),
    true,
  );

  assert.equal(
    shouldRunFinalizationRetries(new Date("2026-12-14T13:00:00.000Z")),
    false,
  );
});

test("Cron Worker: finalization retries do not run on weekends", () => {
  assert.equal(
    shouldRunFinalizationRetries(new Date("2026-12-13T12:30:00.000Z")),
    false,
  );
});

test("Cron Worker: 5 PM runs regular sync and finalization together", () => {
  assert.deepEqual(getDueCronTasks(new Date("2026-12-14T11:30:00.000Z")), [
    "regular",
    "finalization",
  ]);
});

test("Cron Worker: 6 PM runs only finalization", () => {
  assert.deepEqual(getDueCronTasks(new Date("2026-12-14T12:30:00.000Z")), [
    "finalization",
  ]);
});

test("Cron Worker: 6:30 PM does not run any task", () => {
  assert.deepEqual(getDueCronTasks(new Date("2026-12-14T13:00:00.000Z")), []);
});

test("Cron Worker: finalization runs at 6:10 and 6:20 PM", () => {
  assert.deepEqual(getDueCronTasks(new Date("2026-12-14T12:40:00.000Z")), [
    "finalization",
  ]);

  assert.deepEqual(getDueCronTasks(new Date("2026-12-14T12:50:00.000Z")), [
    "finalization",
  ]);
});
