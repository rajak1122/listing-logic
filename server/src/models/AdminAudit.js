const mongoose = require("mongoose");

const adminAuditSchema = new mongoose.Schema(
  {
    actorFirebaseUid: {
      type: String,
      required: true,
      trim: true,
    },

    actorEmail: {
      type: String,
      default: null,
      trim: true,
    },

    action: {
      type: String,
      enum: [
        "ADMIN_GRANTED",
        "ADMIN_REVOKED",
        "ADMIN_RESTORED",
        "OPERATIONAL_ISSUE_RESOLVED",
      ],
      required: true,
    },

    targetFirebaseUid: {
      type: String,
      default: null,
      trim: true,
    },

    targetEmail: {
      type: String,
      default: null,
      trim: true,
    },

    targetDisplayName: {
      type: String,
      default: null,
      trim: true,
    },
    targetEntityType: {
      type: String,
      enum: ["ADMIN", "IPO_OPERATIONAL_ISSUE"],
      default: "ADMIN",
    },

    targetEntityId: {
      type: String,
      default: null,
      trim: true,
    },

    targetLabel: {
      type: String,
      default: null,
      trim: true,
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

adminAuditSchema.index({ createdAt: -1 });
adminAuditSchema.index({ targetFirebaseUid: 1, createdAt: -1 });
adminAuditSchema.index({
  targetEntityType: 1,
  targetEntityId: 1,
  createdAt: -1,
});

module.exports = mongoose.model("AdminAudit", adminAuditSchema);
