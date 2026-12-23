require("dotenv").config();

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const operationalIssueService = require("../services/operationalIssueService");

const {
  runFullIpoSync,
  runListingRetries,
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

const isWeekday = (weekday) =>
  ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday);

const shouldRunFullIpoSync = (date = new Date()) => {
  const { weekday, hour, minute } = getIstScheduleParts(date);

  if (!isWeekday(weekday)) return false;

  const currentHour = Number(hour);
  const currentMinute = Number(minute);

  const isScheduledMinute =
    (currentMinute >= 0 && currentMinute < 10) ||
    (currentMinute >= 30 && currentMinute < 40);

  // 09:00 AM to 04:30 PM, plus the final 05:00 PM sync.
  const isWithinRegularHours =
    (currentHour >= 9 && currentHour <= 16) ||
    (currentHour === 17 && currentMinute < 10);

  return isScheduledMinute && isWithinRegularHours;
};

const shouldRunListingRetries = (date = new Date()) => {
  const { weekday, hour, minute } = getIstScheduleParts(date);

  const currentHour = Number(hour);
  const currentMinute = Number(minute);

  const isListingRetryWindow =
    currentHour === 10 || (currentHour === 11 && currentMinute < 10);

  return isWeekday(weekday) && isListingRetryWindow;
};

const shouldRunFinalizationRetries = (date = new Date()) => {
  const { weekday, hour, minute } = getIstScheduleParts(date);

  const currentHour = Number(hour);
  const currentMinute = Number(minute);

  const isFinalizationRetryWindow =
    currentHour === 17 || (currentHour === 18 && currentMinute < 30);

  return isWeekday(weekday) && isFinalizationRetryWindow;
};

// Determine all tasks before connecting to MongoDB.
const getDueCronTasks = (date = new Date()) => {
  const tasks = [];

  if (shouldRunFullIpoSync(date)) {
    tasks.push("regular");
  }

  if (shouldRunListingRetries(date)) {
    tasks.push("listing");
  }

  if (shouldRunFinalizationRetries(date)) {
    tasks.push("finalization");
  }

  return tasks;
};

const runWorker = async () => {
  const now = new Date();
  const tasks = getDueCronTasks(now);

  // No task due: no MongoDB connection or database polling.
  if (tasks.length === 0) {
    console.log(
      "[Cron Worker] No scheduled task due. Skipping MongoDB connection.",
    );
    return;
  }

  let exitCode = 0;
  let dbConnected = false;

  try {
    await connectDB();
    dbConnected = true;

    console.log(
      `[Cron Worker] MongoDB connected. Due tasks: ${tasks.join(", ")}`,
    );

    // Run every due task sequentially using one DB connection.
    for (const task of tasks) {
      try {
        let result;

        if (task === "regular") {
          result = await runFullIpoSync({
            trigger: "render-cron-regular",
          });
        } else if (task === "listing") {
          result = await runListingRetries({
            trigger: "render-cron-listing",
          });
        } else if (task === "finalization") {
          result = await runFinalizationRetries({
            trigger: "render-cron-finalization",
          });
        }

        console.log(`[Cron Worker] ${task} task completed:`, result);
      } catch (error) {
        exitCode = 1;

        console.error(`[Cron Worker] ${task} task failed:`, error.message);
      }
    }
    // Automatically escalate all expired operational issues.
    try {
      const escalationResult =
        await operationalIssueService.escalateExpiredIssues(new Date());

      if (escalationResult.escalated > 0) {
        console.log(
          `[Cron Worker] Escalated ${escalationResult.escalated} expired issue(s) to NEEDS_ADMIN.`,
        );
      }
    } catch (error) {
      exitCode = 1;

      console.error(
        "[Cron Worker] Expired issue escalation failed:",
        error.message,
      );
    }
  } catch (error) {
    exitCode = 1;
    console.error("[Cron Worker] Worker failed:", error.message);
  } finally {
    if (dbConnected) {
      try {
        await mongoose.disconnect();
        console.log("[Cron Worker] MongoDB disconnected.");
      } catch (error) {
        exitCode = 1;
        console.error(
          "[Cron Worker] MongoDB disconnect failed:",
          error.message,
        );
      }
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
  shouldRunListingRetries,
  shouldRunFinalizationRetries,
  getDueCronTasks,
  runWorker,
};
