const IpoOperationalIssue = require("../models/IpoOperationalIssue");

const VALID_ISSUE_TYPES = [
  "BSE_SECURITY_CODE",
  "LISTING_PRICE",
  "FINAL_SUBSCRIPTION",
];

const createOperationalIssueService = ({
  IssueModel = IpoOperationalIssue,
  nowProvider = () => new Date(),
} = {}) => {
  // --------------------------------------
  // 1. Record a failed attempt
  // --------------------------------------
  const recordFailure = async ({
    ipoId,
    issueType,
    error,
    nextRetryAt = null,
    retryWindowEndsAt,
  }) => {
    if (!ipoId || !VALID_ISSUE_TYPES.includes(issueType)) {
      throw new Error("Invalid IPO operational issue details.");
    }

    if (!retryWindowEndsAt) {
      throw new Error("Retry window deadline is required.");
    }

    const now = nowProvider();

    const shouldEscalate =
      now >= retryWindowEndsAt ||
      !nextRetryAt ||
      nextRetryAt > retryWindowEndsAt;

    const issueStatus = shouldEscalate ? "NEEDS_ADMIN" : "RETRYING";

    const lastError =
      typeof error === "string"
        ? error
        : error?.message || "Unknown operational failure";

    return IssueModel.findOneAndUpdate(
      { ipoId, issueType },
      {
        $set: {
          status: issueStatus,
          lastAttemptAt: now,
          nextRetryAt: shouldEscalate ? null : nextRetryAt,
          retryWindowEndsAt,
          lastError: lastError.slice(0, 2000),
          escalatedAt: shouldEscalate ? now : null,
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
      },
    );
  };

  // --------------------------------------
  // 2. Mark an issue resolved
  // --------------------------------------
  const markResolved = async ({
    ipoId,
    issueType,
    resolvedBy = "SYSTEM",
    resolutionNote = null,
  }) => {
    return IssueModel.updateOne(
      {
        ipoId,
        issueType,
        status: { $in: ["RETRYING", "NEEDS_ADMIN"] },
      },
      {
        $set: {
          status: "RESOLVED",
          nextRetryAt: null,
          resolvedAt: nowProvider(),
          resolvedBy,
          resolutionNote,
        },
      },
      { runValidators: true },
    );
  };

  // --------------------------------------
  // 3. Escalate expired retry windows
  // --------------------------------------
  const escalateExpiredIssues = async (now = nowProvider()) => {
    const result = await IssueModel.updateMany(
      {
        status: "RETRYING",
        retryWindowEndsAt: { $lte: now },
      },
      {
        $set: {
          status: "NEEDS_ADMIN",
          nextRetryAt: null,
          escalatedAt: now,
        },
      },
    );

    return {
      escalated: result.modifiedCount || 0,
    };
  };

  // --------------------------------------
  // Find the current issue for an IPO
  // --------------------------------------
  const findIssue = async ({ ipoId, issueType }) => {
    if (!ipoId || !VALID_ISSUE_TYPES.includes(issueType)) {
      throw new Error("Invalid operational issue lookup.");
    }

    return IssueModel.findOne({
      ipoId,
      issueType,
    }).lean();
  };

  // --------------------------------------
  // 4. Find due retry issues
  // --------------------------------------
  const findDueIssues = async ({ issueType, now = nowProvider() } = {}) => {
    if (issueType && !VALID_ISSUE_TYPES.includes(issueType)) {
      throw new Error("Invalid operational issue type.");
    }

    const filter = {
      status: "RETRYING",
      nextRetryAt: { $lte: now },
      retryWindowEndsAt: { $gte: now },
    };

    if (issueType) {
      filter.issueType = issueType;
    }

    return IssueModel.find(filter).sort({ nextRetryAt: 1 }).lean();
  };

  // --------------------------------------
  // 5. Admin manually resolves an issue
  // --------------------------------------
  const resolveByAdmin = async ({
    ipoId,
    issueType,
    adminUid,
    resolutionNote,
    session = null,
  }) => {
    if (!adminUid || !resolutionNote?.trim()) {
      throw new Error("Admin UID and resolution note are required.");
    }

    const options = { runValidators: true };

    if (session) {
      options.session = session;
    }

    return IssueModel.updateOne(
      {
        ipoId,
        issueType,
        status: "NEEDS_ADMIN",
      },
      {
        $set: {
          status: "RESOLVED",
          nextRetryAt: null,
          resolvedAt: nowProvider(),
          resolvedBy: adminUid,
          resolutionNote: resolutionNote.trim(),
        },
      },
      {
        runValidators: true,
        ...(session ? { session } : {}),
      },
    );
  };

  return {
    recordFailure,
    markResolved,
    escalateExpiredIssues,
    findIssue,
    findDueIssues,
    resolveByAdmin,
  };
};

const operationalIssueService = createOperationalIssueService();

module.exports = {
  createOperationalIssueService,
  ...operationalIssueService,
};
