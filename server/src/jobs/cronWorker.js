require("dotenv").config();

const mongoose = require("mongoose");

const connectDB = require("../config/db");

const {
  runFullIpoSync,
  runFinalizationRetries,
} = require("../services/ipoSyncService");

const TIME_ZONE = "Asia/Kolkata";

const getIstScheduleParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: TIME_ZONE,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  return Object.fromEntries(
    parts
      .filter((part) => ["weekday", "hour", "minute"].includes(part.type))
      .map((part) => [part.type, part.value]),
  );
};

const shouldRunFullIpoSync = (date = new Date()) => {
  const { weekday, hour, minute } = getIstScheduleParts(date);

  const isWeekday = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday);

  const currentHour = Number(hour);
  const currentMinute = Number(minute);

  // Allow the worker to start within 10 minutes of each scheduled slot.
  const isScheduledMinute =
    (currentMinute >= 0 && currentMinute < 10) ||
    (currentMinute >= 30 && currentMinute < 40);

  // Existing schedule: 09:00–17:30, plus the final 18:00 run.
  const isScheduledHour =
    (currentHour >= 9 && currentHour <= 17) ||
    (currentHour === 18 && currentMinute < 10);

  return isWeekday && isScheduledMinute && isScheduledHour;
};

const runWorker = async () => {
  let exitCode = 0;

  try {
    await connectDB();

    console.log("[Cron Worker] MongoDB connected.");

    // Phase 1: Regular IPO sync at scheduled IST half-hour slots.
    if (shouldRunFullIpoSync()) {
      console.log("[Cron Worker] Regular IPO sync triggered.");

      try {
        const result = await runFullIpoSync({
          trigger: "render-cron",
        });

        if (result.skipped) {
          console.log("[Cron Worker] Regular sync skipped:", result.reason);
        } else {
          console.log("[Cron Worker] Regular sync completed.", {
            activeSyncedCount: result.activeSyncedCount,
            closedUpdatedCount: result.closedUpdatedCount,
            durationMs: result.durationMs,
          });
        }
      } catch (error) {
        exitCode = 1;
        console.error("[Cron Worker] Regular sync failed:", error.message);
      }
    }

    // Phase 2: Check due checkpoints and pending finalization retries
    // on every worker invocation.
    try {
      const result = await runFinalizationRetries({
        trigger: "render-cron-finalization",
      });

      if (result.skipped) {
        console.log("[Cron Worker] Finalization skipped:", result.reason);
      } else {
        console.log("[Cron Worker] Finalization processing completed:", result);
      }
    } catch (error) {
      exitCode = 1;
      console.error(
        "[Cron Worker] Finalization processing failed:",
        error.message,
      );
    }
  } catch (error) {
    exitCode = 1;
    console.error("[Cron Worker] Worker execution failed:", error.message);
  } finally {
    try {
      await mongoose.disconnect();
      console.log("[Cron Worker] MongoDB disconnected.");
    } catch (error) {
      exitCode = 1;
      console.error("[Cron Worker] MongoDB disconnect failed:", error.message);
    }
  }

  process.exitCode = exitCode;
};

if (require.main === module) {
  runWorker();
}

module.exports = {
  getIstScheduleParts,
  shouldRunFullIpoSync,
  runWorker,
};
