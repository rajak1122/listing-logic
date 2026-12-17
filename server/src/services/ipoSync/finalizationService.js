const Ipo = require("../../models/Ipo");

const { fetchBseFinalSubscription } = require("../scraperService");

const { parseSourceDate } = require("./dateUtils");

const { getIpoClosingAt } = require("./activeSync");

const operationalIssueService = require("../operationalIssueService");

const CHECKPOINT_INTERVAL_MS = 30 * 60 * 1000;
const MONITORING_LEAD_MS = 90 * 60 * 1000;
const FINALIZATION_RETRY_MS = 10 * 60 * 1000;

const isFinalizationRetryWindowOpen = (date) => {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );

  return hour >= 17;
};

const hasCompleteFinalSnapshot = (subscription) =>
  subscription &&
  ["qib", "nii", "retail", "total"].every((key) =>
    Number.isFinite(subscription[key]),
  );

const buildSubscriptionSnapshot = (subscription, capturedAt) => {
  const sourceUpdatedAt = parseSourceDate(subscription.updatedAt);

  return {
    qib: subscription.qib,
    nii: subscription.nii,
    retail: subscription.retail,
    overallSubscriptionRate: subscription.total,
    updatedAt: sourceUpdatedAt || capturedAt,
  };
};

// Returns the latest scheduled checkpoint that is due.
// Checkpoints: closing time -90m, -60m, -30m and closing time.
const getLatestDueCheckpoint = (now, closingAt) => {
  const monitoringStartsAt = new Date(closingAt.getTime() - MONITORING_LEAD_MS);

  if (now < monitoringStartsAt) return null;

  const elapsed = Math.floor(
    (now.getTime() - monitoringStartsAt.getTime()) / CHECKPOINT_INTERVAL_MS,
  );

  const checkpointIndex = Math.min(elapsed, 3);

  return {
    scheduledAt: new Date(
      monitoringStartsAt.getTime() + checkpointIndex * CHECKPOINT_INTERVAL_MS,
    ),
    isFinalCheckpoint: checkpointIndex === 3,
  };
};

const getFinalizationRetryDeadline = (closeDate) => {
  return getIpoClosingAt(closeDate, "18:00");
};

const createFinalizationService = ({
  IpoModel = Ipo,
  issueService = operationalIssueService,
  fetchFinalSubscription = fetchBseFinalSubscription,
  nowProvider = () => new Date(),
} = {}) => {
  const processScheduledCheckpoints = async () => {
    const now = nowProvider();

    const candidates = await IpoModel.find({
      status: {
        $in: ["ACTIVE", "CLOSED", "LISTED"],
      },
      closeDate: { $ne: null },
      finalizationStatus: {
        $nin: ["PENDING", "COMPLETED"],
      },
    }).lean();

    let checked = 0;
    let succeeded = 0;
    let failed = 0;

    for (const ipo of candidates) {
      const closingAt = getIpoClosingAt(
        ipo.closeDate,
        ipo.closingTime || "17:00",
      );

      if (!closingAt) continue;

      const checkpoint = getLatestDueCheckpoint(now, closingAt);

      if (!checkpoint) continue;

      const previousAttempt = ipo.finalizationLastAttemptAt
        ? new Date(ipo.finalizationLastAttemptAt)
        : null;

      // Do not repeat a checkpoint that has already been attempted.
      if (
        previousAttempt &&
        previousAttempt.getTime() >= checkpoint.scheduledAt.getTime()
      ) {
        continue;
      }

      checked++;

      let subscription = null;
      let errorMessage = null;

      try {
        subscription = await fetchFinalSubscription(ipo.bseIpoNumber);

        if (!hasCompleteFinalSnapshot(subscription)) {
          errorMessage = "BSE did not return a complete subscription snapshot.";
        }
      } catch (error) {
        errorMessage = error.message;
      }

      const attemptedAt = nowProvider();

      const snapshotComplete = hasCompleteFinalSnapshot(subscription);

      const update = {
        finalizationLastAttemptAt: checkpoint.scheduledAt,
      };

      if (snapshotComplete) {
        update.subscriptionDemand = buildSubscriptionSnapshot(
          subscription,
          attemptedAt,
        );
      }

      if (checkpoint.isFinalCheckpoint) {
        if (snapshotComplete) {
          update.finalizationStatus = "COMPLETED";
          update.finalSubscriptionCapturedAt = attemptedAt;
          update.status = ipo.status === "LISTED" ? "LISTED" : "CLOSED";
        } else {
          update.finalizationStatus = "PENDING";
        }
      }

      const result = await IpoModel.findOneAndUpdate(
        {
          _id: ipo._id,
          status: ipo.status,
          finalizationStatus: {
            $nin: ["PENDING", "COMPLETED"],
          },
          $or: [
            {
              finalizationLastAttemptAt: {
                $lt: checkpoint.scheduledAt,
              },
            },
            { finalizationLastAttemptAt: null },
            { finalizationLastAttemptAt: { $exists: false } },
          ],
        },
        { $set: update },
        {
          returnDocument: "after",
          runValidators: true,
        },
      );

      if (!result) continue;

      if (snapshotComplete) {
        succeeded++;

        if (checkpoint.isFinalCheckpoint) {
          await issueService.markResolved({
            ipoId: ipo._id,
            issueType: "FINAL_SUBSCRIPTION",
            resolutionNote:
              "Final subscription snapshot captured successfully.",
          });
        }

        console.log(`[Finalization] ${ipo.companyName}: snapshot saved`);
      } else {
        failed++;

        if (checkpoint.isFinalCheckpoint) {
          await issueService.recordFailure({
            ipoId: ipo._id,
            issueType: "FINAL_SUBSCRIPTION",
            error: errorMessage,
            nextRetryAt: new Date(
              attemptedAt.getTime() + FINALIZATION_RETRY_MS,
            ),
            retryWindowEndsAt: getFinalizationRetryDeadline(ipo.closeDate),
          });
        }

        console.warn(`[Finalization] ${ipo.companyName}: ${errorMessage}`);
      }
    }

    return { checked, succeeded, failed };
  };

  const processDueFinalizationRetries = async () => {
    const now = nowProvider();

    if (!isFinalizationRetryWindowOpen(now)) {
      return {
        checked: 0,
        succeeded: 0,
        failed: 0,
      };
    }

    const dueIssues = await issueService.findDueIssues({
      issueType: "FINAL_SUBSCRIPTION",
      now,
    });

    let checked = 0;
    let succeeded = 0;
    let failed = 0;

    if (!dueIssues.length) {
      return { checked, succeeded, failed };
    }

    const ipoIds = dueIssues.map((issue) => issue.ipoId);

    const pendingIpos = await IpoModel.find({
      _id: { $in: ipoIds },
      finalizationStatus: "PENDING",
    }).lean();

    const ipoMap = new Map(pendingIpos.map((ipo) => [String(ipo._id), ipo]));

    for (const issue of dueIssues) {
      const ipo = ipoMap.get(String(issue.ipoId));

      if (!ipo) continue;

      checked++;

      let subscription = null;
      let errorMessage = null;

      try {
        subscription = await fetchFinalSubscription(ipo.bseIpoNumber);

        if (!hasCompleteFinalSnapshot(subscription)) {
          errorMessage = "BSE did not return a complete subscription snapshot.";
        }
      } catch (error) {
        errorMessage = error.message;
      }

      const attemptedAt = nowProvider();

      if (hasCompleteFinalSnapshot(subscription)) {
        const updateResult = await IpoModel.findOneAndUpdate(
          {
            _id: ipo._id,
            status: ipo.status,
            finalizationStatus: "PENDING",
          },
          {
            $set: {
              subscriptionDemand: buildSubscriptionSnapshot(
                subscription,
                attemptedAt,
              ),
              finalizationStatus: "COMPLETED",
              finalSubscriptionCapturedAt: attemptedAt,
              status: ipo.status === "LISTED" ? "LISTED" : "CLOSED",
            },
          },
          {
            returnDocument: "after",
            runValidators: true,
          },
        );

        if (!updateResult) continue;

        await issueService.markResolved({
          ipoId: ipo._id,
          issueType: "FINAL_SUBSCRIPTION",
          resolutionNote: "Final subscription snapshot captured successfully.",
        });

        succeeded++;

        console.log(`[Finalization Retry] ${ipo.companyName}: completed`);
      } else {
        await issueService.recordFailure({
          ipoId: ipo._id,
          issueType: "FINAL_SUBSCRIPTION",
          error: errorMessage,
          nextRetryAt: new Date(attemptedAt.getTime() + FINALIZATION_RETRY_MS),
          retryWindowEndsAt: issue.retryWindowEndsAt,
        });

        failed++;

        console.warn(
          `[Finalization Retry] ${ipo.companyName}: ${errorMessage}`,
        );
      }
    }

    return { checked, succeeded, failed };
  };

  return {
    processScheduledCheckpoints,
    processDueFinalizationRetries,
  };
};

module.exports = {
  createFinalizationService,
  getLatestDueCheckpoint,
  hasCompleteFinalSnapshot,
  buildSubscriptionSnapshot,
};
