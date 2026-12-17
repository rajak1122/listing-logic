require("dotenv").config();

const mongoose = require("mongoose");

const connectDB = require("../config/db");

const Ipo = require("../models/Ipo");
const IpoOperationalIssue = require("../models/IpoOperationalIssue");

const TIME_ZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60 * 1000;

const getIstDeadline = (sourceDate, hour) => {
  if (!sourceDate) return null;

  const date = new Date(sourceDate);

  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  const utcTimestamp = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    hour,
  );

  return new Date(utcTimestamp - IST_OFFSET_MS);
};

const isValidDate = (value) =>
  value instanceof Date && !Number.isNaN(value.getTime());

const buildIssueRecord = ({
  ipo,
  issueType,
  retryAt,
  retryWindowEndsAt,
  lastAttemptAt = null,
  lastError,
  now,
}) => {
  const expired = retryWindowEndsAt <= now;

  let nextRetryAt = retryAt || now;

  // If the old retry time is beyond the new deadline,
  // allow an immediate attempt while the window is still open.
  if (!expired && nextRetryAt > retryWindowEndsAt) {
    nextRetryAt = now;
  }

  return {
    ipoId: ipo._id,
    issueType,

    status: expired ? "NEEDS_ADMIN" : "RETRYING",

    // Legacy records do not contain an exact attempt counter.
    // One failed attempt is known because a retry was scheduled.
    attemptCount: 1,

    firstFailedAt: null,
    lastAttemptAt,

    nextRetryAt: expired ? null : nextRetryAt,
    retryWindowEndsAt,

    lastError:
      lastError ||
      "Migrated from legacy retry data. Original error was not stored.",

    escalatedAt: expired ? now : null,
  };
};

const migrateOperationalIssues = async ({ apply = false } = {}) => {
  const now = new Date();

  const report = {
    mode: apply ? "APPLY" : "DRY_RUN",
    scanned: 0,
    wouldCreate: 0,
    created: 0,
    alreadyExists: 0,
    skippedMissingDeadline: 0,
    issues: [],
  };

  const ipos = await Ipo.collection
    .find(
      {},
      {
        projection: {
          _id: 1,
          companyName: 1,
          status: 1,
          tentativeListingDate: 1,
          closeDate: 1,
          bseScripCode: 1,
          actualListingPrice: 1,
          nextBseSecurityRetryAt: 1,
          nextListingRetryAt: 1,
          finalizationStatus: 1,
          nextFinalizationRetryAt: 1,
          finalizationLastAttemptAt: 1,
          finalizationLastError: 1,
        },
      },
    )
    .toArray();

  report.scanned = ipos.length;

  for (const ipo of ipos) {
    const candidates = [];

    // --------------------------------
    // 1. BSE security-code retry
    // --------------------------------

    const hasValidBseCode = /^\d{6}$/.test(String(ipo.bseScripCode || ""));

    if (
      ipo.status !== "LISTED" &&
      !hasValidBseCode &&
      isValidDate(ipo.nextBseSecurityRetryAt)
    ) {
      const deadline = getIstDeadline(ipo.tentativeListingDate, 11);

      if (deadline) {
        candidates.push(
          buildIssueRecord({
            ipo,
            issueType: "BSE_SECURITY_CODE",
            retryAt: ipo.nextBseSecurityRetryAt,
            retryWindowEndsAt: deadline,
            now,
          }),
        );
      } else {
        report.skippedMissingDeadline++;
      }
    }

    // --------------------------------
    // 2. Listing-price retry
    // --------------------------------

    const hasValidListingPrice =
      Number.isFinite(Number(ipo.actualListingPrice)) &&
      Number(ipo.actualListingPrice) > 0;

    if (
      ipo.status !== "LISTED" &&
      !hasValidListingPrice &&
      isValidDate(ipo.nextListingRetryAt)
    ) {
      const deadline = getIstDeadline(ipo.tentativeListingDate, 11);

      if (deadline) {
        candidates.push(
          buildIssueRecord({
            ipo,
            issueType: "LISTING_PRICE",
            retryAt: ipo.nextListingRetryAt,
            retryWindowEndsAt: deadline,
            now,
          }),
        );
      } else {
        report.skippedMissingDeadline++;
      }
    }

    // --------------------------------
    // 3. Final subscription retry
    // --------------------------------

    if (
      ipo.finalizationStatus === "PENDING" &&
      ipo.finalizationStatus !== "COMPLETED"
    ) {
      const deadline = getIstDeadline(ipo.closeDate, 18);

      if (deadline) {
        candidates.push(
          buildIssueRecord({
            ipo,
            issueType: "FINAL_SUBSCRIPTION",
            retryAt: ipo.nextFinalizationRetryAt,
            retryWindowEndsAt: deadline,
            lastAttemptAt: ipo.finalizationLastAttemptAt,
            lastError: ipo.finalizationLastError,
            now,
          }),
        );
      } else {
        report.skippedMissingDeadline++;
      }
    }

    for (const issue of candidates) {
      if (!apply) {
        const existingIssue = await IpoOperationalIssue.exists({
          ipoId: issue.ipoId,
          issueType: issue.issueType,
        });

        const alreadyExists = Boolean(existingIssue);

        if (alreadyExists) {
          report.alreadyExists++;
        } else {
          report.wouldCreate++;
        }

        report.issues.push({
          companyName: ipo.companyName,
          issueType: issue.issueType,
          status: issue.status,
          nextRetryAt: issue.nextRetryAt,
          retryWindowEndsAt: issue.retryWindowEndsAt,
          action: alreadyExists ? "ALREADY_EXISTS" : "WOULD_CREATE",
        });

        continue;
      }

      report.wouldCreate++;

      const result = await IpoOperationalIssue.updateOne(
        {
          ipoId: issue.ipoId,
          issueType: issue.issueType,
        },
        {
          $setOnInsert: issue,
        },
        {
          upsert: true,
          runValidators: true,
        },
      );

      if (result.upsertedCount === 1) {
        report.created++;
      } else {
        report.alreadyExists++;
      }
    }
  }

  console.log("[Operational Issue Migration]", report);

  return report;
};

// Default execution is READ-ONLY.
// Writes happen only with the explicit --apply argument.
if (require.main === module) {
  const apply = process.argv.includes("--apply");

  (async () => {
    try {
      await connectDB();

      console.log(`[Migration] Starting ${apply ? "APPLY" : "DRY RUN"} mode.`);

      await migrateOperationalIssues({ apply });
    } catch (error) {
      console.error("[Migration] Failed:", error);
      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  })();
}

module.exports = {
  getIstDeadline,
  buildIssueRecord,
  migrateOperationalIssues,
};
