const cron = require("node-cron");

const {
  runFullIpoSync,
  runFinalizationRetries,
} = require("../services/ipoSyncService");
// 09:00, 09:30 ... 17:00, 17:30, plus the final 18:00 run.
const CRON_SCHEDULES = ["0,30 9-17 * * 1-5", "0 18 * * 1-5"];

const FINALIZATION_WORKER_SCHEDULE = "1,11,21,31,41,51 * * * *";

let scheduledTasks = [];

const inFlightJobs = new Set();

const runTrackedJob = (job) => {
  const promise = Promise.resolve().then(job);

  inFlightJobs.add(promise);

  promise.then(
    () => inFlightJobs.delete(promise),
    () => inFlightJobs.delete(promise),
  );

  return promise;
};

const runScheduledSync = async () => {
  console.log("[Cron] Scheduled IPO synchronization triggered.");

  try {
    const result = await runFullIpoSync({
      trigger: "scheduled",
    });

    if (result.skipped) {
      console.log("[Cron] Sync skipped because another instance is running.");

      return;
    }

    console.log("[Cron] Sync completed.", {
      activeSyncedCount: result.activeSyncedCount,
      closedUpdatedCount: result.closedUpdatedCount,
      durationMs: result.durationMs,
    });
  } catch (error) {
    console.error(
      "[Cron] Scheduled IPO synchronization failed:",
      error.message,
    );
  }
};

const runScheduledFinalization = async () => {
  try {
    const result = await runFinalizationRetries({
      trigger: "finalization-worker",
    });

    if (result.skipped) {
      console.log("[Finalization Worker] Skipped: another sync is running.");
      return;
    }

    console.log(`[Finalization Worker] Completed: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error("[Finalization Worker] Failed:", error.message);
  }
};

const runStartupRecovery = async () => {
  try {
    console.log("[IPO Sync] Starting startup recovery...");

    const result = await runFinalizationRetries({
      trigger: "startup-recovery",
    });

    console.log(
      `[IPO Sync] Startup recovery completed: ${JSON.stringify(result)}`,
    );
  } catch (error) {
    console.error("[IPO Sync] Startup recovery failed:", error.message);
  }
};

const initCronJobs = () => {
  // Prevent duplicate cron registration within this process.
  if (scheduledTasks.length > 0) {
    return scheduledTasks;
  }

  scheduledTasks = CRON_SCHEDULES.map((expression) =>
    cron.schedule(expression, () => runTrackedJob(runScheduledSync), {
      timezone: "Asia/Kolkata",
    }),
  );

  scheduledTasks.push(
    cron.schedule(
      FINALIZATION_WORKER_SCHEDULE,
      () => runTrackedJob(runScheduledFinalization),
      {
        timezone: "Asia/Kolkata",
      },
    ),
  );

  console.log(
    `[Cron] Finalization worker scheduled: ${FINALIZATION_WORKER_SCHEDULE}`,
  );

  // Run once after MongoDB connection to recover missed work.
  void runTrackedJob(runStartupRecovery);

  console.log(
    "[Cron] IPO sync scheduled Monday-Friday, every 30 minutes, 09:00-18:00 IST.",
  );

  return scheduledTasks;
};

const stopCronJobs = async () => {
  // Stop future cron executions.
  for (const task of scheduledTasks) {
    task.stop();
  }

  scheduledTasks = [];

  console.log("[Cron] All scheduled jobs stopped.");

  // Wait until every already-running job finishes.
  while (inFlightJobs.size > 0) {
    console.log(
      `[Cron] Waiting for ${inFlightJobs.size} running job(s) to finish...`,
    );

    await Promise.allSettled([...inFlightJobs]);
  }

  console.log("[Cron] All running jobs completed.");
};

module.exports = {
  initCronJobs,
  stopCronJobs,
  CRON_SCHEDULES,
  FINALIZATION_WORKER_SCHEDULE,
};
