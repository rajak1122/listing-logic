const mongoose = require("mongoose");

const ipoOperationalIssueSchema = new mongoose.Schema(
  {
    // Reference to the original IPO document.
    ipoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ipo",
      required: true,
      immutable: true,
    },

    // Type of operational issue.
    issueType: {
      type: String,
      enum: ["BSE_SECURITY_CODE", "LISTING_PRICE", "FINAL_SUBSCRIPTION"],
      required: true,
    },

    // Current operational status.
    status: {
      type: String,
      enum: ["RETRYING", "NEEDS_ADMIN", "RESOLVED"],
      default: "RETRYING",
      required: true,
    },

    // Retry tracking.
    attemptCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    firstFailedAt: {
      type: Date,
      default: null,
    },

    lastAttemptAt: {
      type: Date,
      default: null,
    },

    nextRetryAt: {
      type: Date,
      default: null,
    },

    // Automatic retry deadline: 11 AM or 6 PM IST.
    retryWindowEndsAt: {
      type: Date,
      default: null,
    },

    // Latest failure information.
    lastError: {
      type: String,
      default: null,
    },

    // Admin escalation information.
    escalatedAt: {
      type: Date,
      default: null,
    },

    // Resolution information.
    resolvedAt: {
      type: Date,
      default: null,
    },

    resolvedBy: {
      type: String,
      default: null,
      trim: true,
    },

    resolutionNote: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
  },
);

// One current operational issue per IPO and issue type.
ipoOperationalIssueSchema.index({ ipoId: 1, issueType: 1 }, { unique: true });

// Efficient lookup of retryable issues.
ipoOperationalIssueSchema.index({
  status: 1,
  nextRetryAt: 1,
});

// Efficient lookup of issues awaiting deadline escalation.
ipoOperationalIssueSchema.index({
  status: 1,
  retryWindowEndsAt: 1,
});

module.exports = mongoose.model(
  "IpoOperationalIssue",
  ipoOperationalIssueSchema,
);
