const mongoose = require("mongoose");

const captureAttemptSchema = new mongoose.Schema(
  {
    attemptNumber: {
      type: Number,
      required: true,
      min: 1,
    },

    trigger: {
      type: String,
      enum: ["INITIAL", "MANUAL_RETRY"],
      required: true,
    },

    status: {
      type: String,
      enum: ["RUNNING", "FAILED", "SUCCEEDED"],
      default: "RUNNING",
      required: true,
    },

    startedAt: {
      type: Date,
      required: true,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    actorFirebaseUid: {
      type: String,
      default: null,
      trim: true,
    },

    actorEmail: {
      type: String,
      default: null,
      trim: true,
    },

    openingPrice: {
      type: Number,
      default: null,
      min: 0,
    },

    error: {
      type: String,
      default: null,
      trim: true,
    },
  },
  { _id: false },
);

const ipoListingRecoverySchema = new mongoose.Schema(
  {
    // One recovery workflow per IPO.
    ipoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ipo",
      required: true,
      immutable: true,
    },

    status: {
      type: String,
      enum: [
        "CAPTURING",
        "RETRY_AVAILABLE",
        "MANUAL_REQUIRED",
        "CAPTURED",
        "MANUALLY_RESOLVED",
      ],
      default: "CAPTURING",
      required: true,
    },

    // BSE code entered by the administrator.
    bseScripCode: {
      type: String,
      required: true,
      trim: true,
      match: /^\d{6}$/,
    },

    codeEnteredAt: {
      type: Date,
      required: true,
    },

    codeEnteredByFirebaseUid: {
      type: String,
      required: true,
      trim: true,
    },

    codeEnteredByEmail: {
      type: String,
      default: null,
      trim: true,
    },

    // Capture attempt tracking.
    manualRetryCount: {
      type: Number,
      default: 0,
      min: 0,
      max: 3,
    },

    captureAttempts: {
      type: [captureAttemptSchema],
      default: [],
    },

    lastCaptureAttemptAt: {
      type: Date,
      default: null,
    },

    lastCaptureError: {
      type: String,
      default: null,
      trim: true,
    },

    // Final resolution information.
    captureMethod: {
      type: String,
      enum: ["BSE_AUTO", "MANUAL_VERIFIED", null],
      default: null,
    },

    captureSource: {
      type: String,
      enum: ["BSE_SCRIP_HEADER", "BSE_UDIFF_BHAVCOPY", null],
      default: null,
    },

    manualVerificationSource: {
      type: String,
      default: null,
      trim: true,
    },

    manualResolutionNote: {
      type: String,
      default: null,
      trim: true,
    },

    resolvedAt: {
      type: Date,
      default: null,
    },

    resolvedByFirebaseUid: {
      type: String,
      default: null,
      trim: true,
    },

    resolvedByEmail: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
  },
);

// One recovery tracker per IPO.
ipoListingRecoverySchema.index({ ipoId: 1 }, { unique: true });

// Efficient tracker queries.
ipoListingRecoverySchema.index({
  status: 1,
  updatedAt: -1,
});

module.exports = mongoose.model("IpoListingRecovery", ipoListingRecoverySchema);
