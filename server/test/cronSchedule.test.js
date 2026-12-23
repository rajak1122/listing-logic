const test = require("node:test");
const assert = require("node:assert/strict");

const cron = require("node-cron");

const {
  CRON_SCHEDULES,
  FINALIZATION_WORKER_SCHEDULE,
} = require("../src/jobs/cronScheduler");

test("Cron: all configured expressions are valid", () => {
  const expressions = [...CRON_SCHEDULES, FINALIZATION_WORKER_SCHEDULE];

  for (const expression of expressions) {
    assert.equal(
      cron.validate(expression),
      true,
      `Invalid cron expression: ${expression}`,
    );
  }
});

test("Cron: regular sync schedule remains unchanged", () => {
  assert.deepEqual(CRON_SCHEDULES, ["0,30 9-17 * * 1-5", "0 18 * * 1-5"]);
});

test("Cron: finalization worker runs every 10 minutes", () => {
  assert.equal(FINALIZATION_WORKER_SCHEDULE, "1,11,21,31,41,51 * * * *");
});
