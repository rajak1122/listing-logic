const mongoose = require("mongoose");

const Ipo = require("../../models/Ipo");
const IpoListingRecovery = require("../../models/IpoListingRecovery");
const IpoOperationalIssue = require("../../models/IpoOperationalIssue");

const {
  captureListingPrice: defaultCaptureListingPrice,
} = require("./listingPriceCaptureService");

const { getIstDeadline } = require("./listingLifecycle");

const MAX_MANUAL_RETRIES = 3;

const createListingRecoveryService = ({
  IpoModel = Ipo,
  RecoveryModel = IpoListingRecovery,
  IssueModel = IpoOperationalIssue,
  captureListingPrice = defaultCaptureListingPrice,
  nowProvider = () => new Date(),
} = {}) => {
  // ----------------------------------------
  // DATABASE TRANSACTION HELPER
  // ----------------------------------------

  const withTransaction = async (callback) => {
    const session = await mongoose.startSession();

    try {
      let result;

      await session.withTransaction(async () => {
        result = await callback(session);
      });

      return result;
    } finally {
      await session.endSession();
    }
  };

  // ----------------------------------------
  // 1. CLAIM A MANUAL RETRY
  // ----------------------------------------

  const claimManualRetry = async ({
    recoveryId,
    actorFirebaseUid,
    actorEmail = null,
  }) => {
    const recovery = await RecoveryModel.findById(recoveryId).lean();

    if (!recovery) {
      throw new Error("Listing recovery record was not found.");
    }

    if (recovery.status !== "RETRY_AVAILABLE") {
      throw new Error("A manual retry is not available for this IPO.");
    }

    if (recovery.manualRetryCount >= MAX_MANUAL_RETRIES) {
      throw new Error("Maximum manual retry limit has been reached.");
    }

    const now = nowProvider();
    const attemptNumber = recovery.captureAttempts.length + 1;

    // Atomic claim: only one admin request can claim this retry.
    const claimedRecovery = await RecoveryModel.findOneAndUpdate(
      {
        _id: recoveryId,
        status: "RETRY_AVAILABLE",
        manualRetryCount: recovery.manualRetryCount,
      },
      {
        $inc: {
          manualRetryCount: 1,
        },
        $set: {
          status: "CAPTURING",
          lastCaptureAttemptAt: now,
        },
        $push: {
          captureAttempts: {
            attemptNumber,
            trigger: "MANUAL_RETRY",
            status: "RUNNING",
            startedAt: now,
            actorFirebaseUid,
            actorEmail,
          },
        },
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!claimedRecovery) {
      throw new Error(
        "Another request has already claimed this retry. Please refresh.",
      );
    }

    return {
      recovery: claimedRecovery,
      attemptNumber,
    };
  };

  // ----------------------------------------
  // 2. SAVE A FAILED CAPTURE ATTEMPT
  // ----------------------------------------

  const recordCaptureFailure = async ({
    recoveryId,
    attemptNumber,
    ipo,
    error,
  }) => {
    const now = nowProvider();

    const errorMessage = String(
      error?.message || "BSE listing price capture failed.",
    ).slice(0, 2000);

    const updatedRecovery = await withTransaction(async (session) => {
      const recovery =
        await RecoveryModel.findById(recoveryId).session(session);

      if (!recovery || recovery.status !== "CAPTURING") {
        throw new Error("Recovery state changed before failure was saved.");
      }

      const attempt = recovery.captureAttempts.find(
        (item) => item.attemptNumber === attemptNumber,
      );

      if (!attempt || attempt.status !== "RUNNING") {
        throw new Error("Running capture attempt was not found.");
      }

      attempt.status = "FAILED";
      attempt.completedAt = now;
      attempt.error = errorMessage;

      recovery.status =
        recovery.manualRetryCount >= MAX_MANUAL_RETRIES
          ? "MANUAL_REQUIRED"
          : "RETRY_AVAILABLE";

      recovery.lastCaptureAttemptAt = now;
      recovery.lastCaptureError = errorMessage;

      await recovery.save({ session });

      const retryWindowEndsAt =
        getIstDeadline(ipo.tentativeListingDate, 11) || now;

      // Persist the operational issue for the admin queue.
      await IssueModel.findOneAndUpdate(
        {
          ipoId: ipo._id,
          issueType: "LISTING_PRICE",
        },
        {
          $set: {
            status: "NEEDS_ADMIN",
            lastAttemptAt: now,
            nextRetryAt: null,
            retryWindowEndsAt,
            lastError: errorMessage,
            escalatedAt: now,
          },
          $setOnInsert: {
            firstFailedAt: now,
          },
          $inc: {
            attemptCount: 1,
          },
          $unset: {
            resolvedAt: "",
            resolvedBy: "",
            resolutionNote: "",
          },
        },
        {
          upsert: true,
          new: true,
          runValidators: true,
          session,
        },
      );

      return recovery;
    });

    return {
      success: false,
      status: updatedRecovery.status,
      attemptNumber,
      error: errorMessage,
    };
  };

  // ----------------------------------------
  // 3. SAVE A SUCCESSFUL CAPTURE
  // ----------------------------------------

  const recordCaptureSuccess = async ({
    recoveryId,
    attemptNumber,
    ipo,
    captureResult,
    actorFirebaseUid,
    actorEmail,
  }) => {
    const now = captureResult.capturedAt || nowProvider();

    return withTransaction(async (session) => {
      const recovery =
        await RecoveryModel.findById(recoveryId).session(session);

      if (!recovery || recovery.status !== "CAPTURING") {
        throw new Error("Recovery state changed before capture was saved.");
      }

      const attempt = recovery.captureAttempts.find(
        (item) => item.attemptNumber === attemptNumber,
      );

      if (!attempt || attempt.status !== "RUNNING") {
        throw new Error("Running capture attempt was not found.");
      }

      // Do not overwrite a listing result from another process.
      const updatedIpo = await IpoModel.findOneAndUpdate(
        {
          _id: ipo._id,
          status: { $ne: "LISTED" },
        },
        {
          $set: {
            bseScripCode: captureResult.bseScripCode,
            actualListingPrice: captureResult.actualListingPrice,
            actualListingGain: captureResult.actualListingGain,
            status: "LISTED",
            lastSynced: now,
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updatedIpo) {
        throw new Error(
          "IPO was already marked LISTED or was changed by another process.",
        );
      }

      attempt.status = "SUCCEEDED";
      attempt.completedAt = now;
      attempt.openingPrice = captureResult.actualListingPrice;
      attempt.error = null;

      recovery.status = "CAPTURED";
      recovery.captureMethod = "BSE_AUTO";
      recovery.captureSource = captureResult.captureSource;
      recovery.lastCaptureAttemptAt = now;
      recovery.lastCaptureError = null;
      recovery.resolvedAt = now;
      recovery.resolvedByFirebaseUid = actorFirebaseUid || null;
      recovery.resolvedByEmail = actorEmail || null;

      await recovery.save({ session });

      // Resolve any existing listing-price operational issue.
      await IssueModel.updateOne(
        {
          ipoId: ipo._id,
          issueType: "LISTING_PRICE",
          status: { $in: ["RETRYING", "NEEDS_ADMIN"] },
        },
        {
          $set: {
            status: "RESOLVED",
            nextRetryAt: null,
            resolvedAt: now,
            resolvedBy: actorFirebaseUid || "SYSTEM",
            resolutionNote: "BSE opening price captured successfully.",
          },
        },
        {
          runValidators: true,
          session,
        },
      );

      return {
        recovery,
        ipo: updatedIpo,
      };
    });
  };

  // ----------------------------------------
  // 4. EXECUTE A CAPTURE ATTEMPT
  // ----------------------------------------

  const executeCaptureAttempt = async ({
    recoveryId,
    attemptNumber,
    actorFirebaseUid = null,
    actorEmail = null,
  }) => {
    const recovery = await RecoveryModel.findById(recoveryId).lean();

    if (!recovery) {
      throw new Error("Listing recovery record was not found.");
    }

    if (recovery.status !== "CAPTURING") {
      throw new Error("Listing recovery is not in CAPTURING state.");
    }

    const runningAttempt = recovery.captureAttempts.find(
      (item) =>
        item.attemptNumber === attemptNumber && item.status === "RUNNING",
    );

    if (!runningAttempt) {
      throw new Error("Running capture attempt was not found.");
    }

    const ipo = await IpoModel.findById(recovery.ipoId).lean();

    if (!ipo) {
      throw new Error("IPO record was not found.");
    }

    // External BSE API call happens outside the DB transaction.
    let captureResult;

    try {
      captureResult = await captureListingPrice({
        bseScripCode: recovery.bseScripCode,
        tentativeListingDate: ipo.tentativeListingDate,
        upperPriceBand: ipo.upperPriceBand,
        symbol: ipo.symbol,
        isin: ipo.isin,
      });
    } catch (error) {
      return recordCaptureFailure({
        recoveryId,
        attemptNumber,
        ipo,
        error,
      });
    }

    // Database errors are intentionally not treated as BSE fetch failures.
    const result = await recordCaptureSuccess({
      recoveryId,
      attemptNumber,
      ipo,
      captureResult,
      actorFirebaseUid,
      actorEmail,
    });

    return {
      success: true,
      status: "CAPTURED",
      attemptNumber,
      actualListingPrice: result.ipo.actualListingPrice,
      actualListingGain: result.ipo.actualListingGain,
      captureMethod: "BSE_AUTO",
      captureSource: captureResult.captureSource,
    };
  };

  return {
    claimManualRetry,
    executeCaptureAttempt,
  };
};

const listingRecoveryService = createListingRecoveryService();

module.exports = {
  createListingRecoveryService,
  ...listingRecoveryService,
};
