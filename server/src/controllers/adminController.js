const mongoose = require("mongoose");

const Admin = require("../models/Admin");
const AdminAudit = require("../models/AdminAudit");
const IpoOperationalIssue = require("../models/IpoOperationalIssue");
const operationalIssueService = require("../services/operationalIssueService");
const Ipo = require("../models/Ipo");
const IpoListingRecovery = require("../models/IpoListingRecovery");
const listingRecoveryService = require("../services/ipoSync/listingRecoveryService");

const { getFirebaseAdminAuth } = require("../config/firebaseAdmin");

// ==========================================
// HELPERS
// ==========================================

const createHttpError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const getValidatedUid = (value) => {
  if (typeof value !== "string") {
    throw createHttpError(400, "Firebase UID is required.");
  }

  const uid = value.trim();

  if (!uid || uid.length > 128 || /\s/.test(uid)) {
    throw createHttpError(400, "Invalid Firebase UID.");
  }

  return uid;
};

const getFirebaseUser = async (uid) => {
  try {
    const firebaseUser = await getFirebaseAdminAuth().getUser(uid);

    if (firebaseUser.disabled) {
      throw createHttpError(409, "This Firebase account is disabled.");
    }

    return firebaseUser;
  } catch (error) {
    if (error.status) throw error;

    if (error.code === "auth/user-not-found") {
      throw createHttpError(404, "Firebase user was not found.");
    }

    console.error("[Firebase User Lookup]", error.message);

    throw createHttpError(
      503,
      "Unable to verify the Firebase account right now.",
    );
  }
};

const createAuditEntry = async ({
  session,
  actor,
  action,
  targetUid,
  targetEmail,
  targetDisplayName,
}) => {
  await AdminAudit.create(
    [
      {
        actorFirebaseUid: actor.firebaseUid,
        actorEmail: actor.email,
        action,
        targetFirebaseUid: targetUid,
        targetEmail,
        targetDisplayName,
      },
    ],
    { session },
  );
};

const handleControllerError = (res, error, operation) => {
  console.error(`[${operation}]`, error.message);

  return res.status(error.status || 500).json({
    success: false,
    message:
      error.status && error.status < 500
        ? error.message
        : "Unable to complete the admin management operation.",
  });
};

// ==========================================
// 1. LIST ADMINS
// GET /api/admins
// ==========================================

const getAdmins = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 50),
    );

    const { status, role, q } = req.query;

    const filter = {};

    if (status) {
      if (!["ACTIVE", "REVOKED"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status filter.",
        });
      }

      filter.status = status;
    }

    if (role) {
      if (!["ADMIN", "SUPER_ADMIN"].includes(role)) {
        return res.status(400).json({
          success: false,
          message: "Invalid role filter.",
        });
      }

      filter.role = role;
    }

    if (q && String(q).trim()) {
      const escapedQuery = String(q)
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      const searchRegex = new RegExp(escapedQuery, "i");

      filter.$or = [
        { email: searchRegex },
        { displayName: searchRegex },
        { firebaseUid: searchRegex },
      ];
    }

    const [admins, total] = await Promise.all([
      Admin.find(filter)
        .select(
          "firebaseUid email displayName role status createdByFirebaseUid createdAt updatedAt revokedAt revokedByFirebaseUid lastLoginAt",
        )
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      Admin.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      data: admins,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Get Admins");
  }
};

// ==========================================
// OPERATIONAL ISSUE QUEUE
// GET /api/admins/operational-issues
// ==========================================

const getOperationalIssues = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 50),
    );

    const allowedStatuses = ["RETRYING", "NEEDS_ADMIN", "RESOLVED"];

    const allowedIssueTypes = [
      "BSE_SECURITY_CODE",
      "LISTING_PRICE",
      "FINAL_SUBSCRIPTION",
    ];

    const filter = {
      status: { $in: ["RETRYING", "NEEDS_ADMIN"] },
    };

    if (req.query.status) {
      if (!allowedStatuses.includes(req.query.status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid operational issue status.",
        });
      }

      filter.status = req.query.status;
    }

    if (req.query.issueType) {
      if (!allowedIssueTypes.includes(req.query.issueType)) {
        return res.status(400).json({
          success: false,
          message: "Invalid operational issue type.",
        });
      }

      filter.issueType = req.query.issueType;
    }

    const [issues, total] = await Promise.all([
      IpoOperationalIssue.find(filter)
        .populate({
          path: "ipoId",
          select:
            "companyName symbol isin status tentativeListingDate closeDate bseScripCode bseIpoNumber actualListingPrice actualListingGain",
        })
        .sort({ retryWindowEndsAt: 1, updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      IpoOperationalIssue.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      data: issues,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Get Operational Issues");
  }
};

// ==========================================
// OPERATIONAL ISSUE DETAILS
// GET /api/admins/operational-issues/:issueId
// ==========================================

const getOperationalIssueById = async (req, res) => {
  try {
    const { issueId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(issueId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid operational issue ID.",
      });
    }

    const issue = await IpoOperationalIssue.findById(issueId)
      .populate({
        path: "ipoId",
        select:
          "companyName symbol status tentativeListingDate closeDate bseScripCode bseIpoNumber actualListingPrice actualListingGain subscriptionDemand finalizationStatus finalSubscriptionCapturedAt",
      })
      .lean();

    if (!issue) {
      return res.status(404).json({
        success: false,
        message: "Operational issue was not found.",
      });
    }

    return res.status(200).json({
      success: true,
      data: issue,
    });
  } catch (error) {
    return handleControllerError(res, error, "Get Operational Issue Details");
  }
};

// ==========================================
// LIST IPO LISTING RECOVERY TRACKERS
// GET /api/admins/listing-recoveries
// ==========================================

const getListingRecoveries = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 50),
    );

    const allowedStatuses = [
      "CAPTURING",
      "RETRY_AVAILABLE",
      "MANUAL_REQUIRED",
      "CAPTURED",
      "MANUALLY_RESOLVED",
    ];

    const filter = {};

    if (req.query.status) {
      if (!allowedStatuses.includes(req.query.status)) {
        throw createHttpError(400, "Invalid listing recovery status.");
      }

      filter.status = req.query.status;
    }

    const [recoveries, total] = await Promise.all([
      IpoListingRecovery.find(filter)
        .populate({
          path: "ipoId",
          select:
            "companyName symbol status tentativeListingDate bseScripCode upperPriceBand actualListingPrice actualListingGain",
        })
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      IpoListingRecovery.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      data: recoveries,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Get Listing Recovery Trackers");
  }
};

// ==========================================
// RETRY LISTING PRICE CAPTURE
// POST /api/admins/listing-recoveries/:recoveryId/retry
// ==========================================

const retryListingPriceCapture = async (req, res) => {
  try {
    const { recoveryId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(recoveryId)) {
      throw createHttpError(400, "Invalid listing recovery ID.");
    }

    const recoveryExists = await IpoListingRecovery.exists({
      _id: recoveryId,
    });

    if (!recoveryExists) {
      throw createHttpError(404, "Listing recovery record was not found.");
    }

    // The service performs an atomic claim and enforces the 3-retry limit.
    let claimedAttempt;

    try {
      claimedAttempt = await listingRecoveryService.claimManualRetry({
        recoveryId,
        actorFirebaseUid: req.admin.firebaseUid,
        actorEmail: req.admin.email || null,
      });
    } catch (error) {
      throw createHttpError(409, error.message);
    }

    const captureResult = await listingRecoveryService.executeCaptureAttempt({
      recoveryId,
      attemptNumber: claimedAttempt.attemptNumber,
      actorFirebaseUid: req.admin.firebaseUid,
      actorEmail: req.admin.email || null,
    });

    return res.status(200).json({
      success: true,
      message: captureResult.success
        ? "Manual retry captured the listing price successfully."
        : "Manual retry completed, but BSE listing price is still unavailable.",
      data: captureResult,
    });
  } catch (error) {
    return handleControllerError(res, error, "Retry Listing Price Capture");
  }
};

// ==========================================
// RESOLVE OPERATIONAL ISSUE
// PATCH /api/admins/operational-issues/:issueId/resolve
// ==========================================

const saveBseCodeAndStartCapture = async (req, res) => {
  let session;

  try {
    const { issueId } = req.params;

    const bseScripCode = String(req.body?.bseScripCode || "").trim();
    const isin = String(req.body?.isin || "")
      .trim()
      .toUpperCase();
    const resolutionNote = req.body?.resolutionNote;

    if (!mongoose.Types.ObjectId.isValid(issueId)) {
      throw createHttpError(400, "Invalid operational issue ID.");
    }

    if (!/^\d{6}$/.test(bseScripCode)) {
      throw createHttpError(
        400,
        "BSE Security Code must contain exactly 6 digits.",
      );
    }

    if (!/^IN[A-Z0-9]{10}$/.test(isin)) {
      throw createHttpError(400, "Enter a valid 12-character Indian ISIN.");
    }

    if (
      typeof resolutionNote !== "string" ||
      !resolutionNote.trim() ||
      resolutionNote.trim().length > 2000
    ) {
      throw createHttpError(
        400,
        "A resolution note is required (maximum 2000 characters).",
      );
    }

    let captureStart = null;

    // ----------------------------------------
    // 1. SAVE BSE CODE + CREATE RECOVERY TRACKER
    // ----------------------------------------

    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      const issue =
        await IpoOperationalIssue.findById(issueId).session(session);

      if (!issue) {
        throw createHttpError(404, "Operational issue was not found.");
      }

      if (issue.issueType !== "BSE_SECURITY_CODE") {
        throw createHttpError(
          409,
          "This action is only available for BSE Security Code issues.",
        );
      }

      if (issue.status !== "NEEDS_ADMIN") {
        throw createHttpError(
          409,
          "This issue is no longer awaiting admin correction.",
        );
      }

      const ipo = await Ipo.findById(issue.ipoId).session(session);

      if (!ipo) {
        throw createHttpError(404, "Related IPO record was not found.");
      }

      if (ipo.status === "LISTED") {
        throw createHttpError(409, "This IPO is already marked as LISTED.");
      }

      const existingRecovery = await IpoListingRecovery.findOne({
        ipoId: ipo._id,
      }).session(session);

      if (existingRecovery) {
        throw createHttpError(
          409,
          "A listing recovery tracker already exists for this IPO.",
        );
      }

      const now = new Date();
      const previousBseScripCode = ipo.bseScripCode || null;
      const previousIsin = ipo.isin || null;

      // Save the admin-verified security identifiers.
      ipo.bseScripCode = bseScripCode;
      ipo.isin = isin;

      await ipo.save({ session });

      // Create the first capture attempt.
      const [recovery] = await IpoListingRecovery.create(
        [
          {
            ipoId: ipo._id,
            status: "CAPTURING",
            bseScripCode,

            codeEnteredAt: now,
            codeEnteredByFirebaseUid: req.admin.firebaseUid,
            codeEnteredByEmail: req.admin.email || null,

            manualRetryCount: 0,

            captureAttempts: [
              {
                attemptNumber: 1,
                trigger: "INITIAL",
                status: "RUNNING",
                startedAt: now,
                actorFirebaseUid: req.admin.firebaseUid,
                actorEmail: req.admin.email || null,
              },
            ],
          },
        ],
        { session },
      );

      // Resolve the original BSE code issue atomically.
      const issueUpdate = await IpoOperationalIssue.updateOne(
        {
          _id: issue._id,
          status: "NEEDS_ADMIN",
        },
        {
          $set: {
            status: "RESOLVED",
            nextRetryAt: null,
            resolvedAt: now,
            resolvedBy: req.admin.firebaseUid,
            resolutionNote: resolutionNote.trim(),
          },
        },
        {
          session,
          runValidators: true,
        },
      );

      if (issueUpdate.modifiedCount !== 1) {
        throw createHttpError(
          409,
          "The BSE issue changed while saving. Please refresh and try again.",
        );
      }

      // Record who corrected the code and what changed.
      await AdminAudit.create(
        [
          {
            actorFirebaseUid: req.admin.firebaseUid,
            actorEmail: req.admin.email || null,
            action: "OPERATIONAL_ISSUE_RESOLVED",
            targetFirebaseUid: null,
            targetEntityType: "IPO_OPERATIONAL_ISSUE",
            targetEntityId: String(issue._id),
            targetLabel: `${ipo.companyName} - BSE_SECURITY_CODE`,
            metadata: {
              ipoId: String(ipo._id),
              issueType: "BSE_SECURITY_CODE",
              previousBseScripCode,
              newBseScripCode: bseScripCode,
              previousIsin,
              newIsin: isin,
              resolutionNote: resolutionNote.trim(),
              recoveryId: String(recovery._id),
            },
          },
        ],
        { session },
      );

      captureStart = {
        recoveryId: String(recovery._id),
        ipoId: String(ipo._id),
        companyName: ipo.companyName,
        attemptNumber: 1,
      };
    });

    // End the DB session before making the external BSE request.
    await session.endSession();
    session = null;

    // ----------------------------------------
    // 2. INITIAL BSE LISTING PRICE CAPTURE
    // ----------------------------------------

    const captureResult = await listingRecoveryService.executeCaptureAttempt({
      recoveryId: captureStart.recoveryId,
      attemptNumber: 1,
      actorFirebaseUid: req.admin.firebaseUid,
      actorEmail: req.admin.email || null,
    });

    const message = captureResult.success
      ? "BSE code saved and listing price captured successfully."
      : "BSE code saved. Automatic price capture failed; recovery tracker updated.";

    return res.status(200).json({
      success: true,
      message,
      data: {
        ...captureStart,
        capture: captureResult,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A listing recovery tracker already exists for this IPO.",
      });
    }

    return handleControllerError(
      res,
      error,
      "Save BSE Code and Capture Listing Price",
    );
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};

const resolveOperationalIssueByAdmin = async (req, res) => {
  let session;

  try {
    const { issueId } = req.params;
    const resolutionNote = req.body?.resolutionNote;

    if (!mongoose.Types.ObjectId.isValid(issueId)) {
      throw createHttpError(400, "Invalid operational issue ID.");
    }

    if (
      typeof resolutionNote !== "string" ||
      !resolutionNote.trim() ||
      resolutionNote.trim().length > 2000
    ) {
      throw createHttpError(
        400,
        "A resolution note is required (maximum 2000 characters).",
      );
    }

    session = await mongoose.startSession();

    let resolvedIssue = null;

    await session.withTransaction(async () => {
      const issue = await IpoOperationalIssue.findById(issueId)
        .populate({ path: "ipoId", select: "companyName" })
        .session(session);

      if (!issue) {
        throw createHttpError(404, "Operational issue was not found.");
      }

      if (issue.status !== "NEEDS_ADMIN") {
        throw createHttpError(
          409,
          "Only issues requiring admin attention can be resolved manually.",
        );
      }

      const ipoId = issue.ipoId?._id || issue.ipoId;
      const ipoName = issue.ipoId?.companyName || "Unknown IPO";
      const now = new Date();

      let auditMetadata = {
        ipoId: String(ipoId),
        issueType: issue.issueType,
        resolutionNote: resolutionNote.trim(),
      };

      // ----------------------------------------
      // MANUAL FINAL SUBSCRIPTION RESOLUTION
      // ----------------------------------------

      if (issue.issueType === "FINAL_SUBSCRIPTION") {
        const readSubscriptionValue = (field, label) => {
          const rawValue = req.body?.[field];

          if (
            rawValue === undefined ||
            rawValue === null ||
            (typeof rawValue === "string" && !rawValue.trim())
          ) {
            throw createHttpError(
              400,
              `${label} subscription value is required.`,
            );
          }

          const value = Number(rawValue);

          if (!Number.isFinite(value) || value < 0) {
            throw createHttpError(
              400,
              `${label} subscription must be a valid non-negative number.`,
            );
          }

          return value;
        };

        const qib = readSubscriptionValue("qib", "QIB");
        const nii = readSubscriptionValue("nii", "NII");
        const rii = readSubscriptionValue("rii", "RII");
        const overallSubscriptionRate = readSubscriptionValue(
          "overallSubscriptionRate",
          "Overall",
        );

        const ipo = await Ipo.findById(ipoId).session(session);

        if (!ipo) {
          throw createHttpError(404, "Related IPO record was not found.");
        }

        const subscriptionDemand = {
          qib,
          nii,
          retail: rii,
          overallSubscriptionRate,
          updatedAt: now,
        };

        // Save the actual IPO subscription snapshot.
        ipo.subscriptionDemand = subscriptionDemand;
        ipo.finalizationStatus = "COMPLETED";
        ipo.finalSubscriptionCapturedAt = now;
        ipo.finalizationLastAttemptAt = now;

        // Mirror the automatic finalization lifecycle transition.
        if (ipo.status !== "LISTED") {
          ipo.status = "CLOSED";
        }

        await ipo.save({ session });

        // Resolve the corresponding operational issue atomically.
        const updateResult = await IpoOperationalIssue.updateOne(
          {
            _id: issue._id,
            issueType: "FINAL_SUBSCRIPTION",
            status: "NEEDS_ADMIN",
          },
          {
            $set: {
              status: "RESOLVED",
              nextRetryAt: null,
              resolvedAt: now,
              resolvedBy: req.admin.firebaseUid,
              resolutionNote: resolutionNote.trim(),
            },
          },
          {
            session,
            runValidators: true,
          },
        );

        if (updateResult.modifiedCount !== 1) {
          throw createHttpError(
            409,
            "The subscription issue could not be resolved. Please refresh and try again.",
          );
        }

        auditMetadata = {
          ...auditMetadata,
          resolutionSource: "ADMIN_MANUAL",
          subscriptionDemand: {
            qib,
            nii,
            rii,
            overallSubscriptionRate,
          },
        };

        resolvedIssue = {
          issueId: String(issue._id),
          ipoId: String(ipoId),
          issueType: issue.issueType,
          status: "RESOLVED",
          subscriptionDemand,
        };
      } else {
        // Preserve existing manual resolution behaviour
        // for the other operational issue types.

        const result = await operationalIssueService.resolveByAdmin({
          ipoId,
          issueType: issue.issueType,
          adminUid: req.admin.firebaseUid,
          resolutionNote: resolutionNote.trim(),
          session,
        });

        if (result.modifiedCount !== 1) {
          throw createHttpError(
            409,
            "The operational issue could not be resolved. Please refresh and try again.",
          );
        }

        resolvedIssue = {
          issueId: String(issue._id),
          ipoId: String(ipoId),
          issueType: issue.issueType,
          status: "RESOLVED",
        };
      }

      // ----------------------------------------
      // ADMIN AUDIT
      // ----------------------------------------

      await AdminAudit.create(
        [
          {
            actorFirebaseUid: req.admin.firebaseUid,
            actorEmail: req.admin.email || null,
            action: "OPERATIONAL_ISSUE_RESOLVED",
            targetFirebaseUid: null,
            targetEntityType: "IPO_OPERATIONAL_ISSUE",
            targetEntityId: String(issue._id),
            targetLabel: `${ipoName} - ${issue.issueType}`,
            metadata: auditMetadata,
          },
        ],
        { session },
      );
    });

    return res.status(200).json({
      success: true,
      message:
        resolvedIssue?.issueType === "FINAL_SUBSCRIPTION"
          ? "Final subscription snapshot manually saved and issue resolved successfully."
          : "Operational issue resolved successfully.",
      data: resolvedIssue,
    });
  } catch (error) {
    return handleControllerError(res, error, "Resolve Operational Issue");
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};
// ==========================================
// 2. LOOKUP FIREBASE USER
// POST /api/admins/lookup
// ==========================================

const lookupFirebaseUser = async (req, res) => {
  try {
    const firebaseUid = getValidatedUid(req.body?.firebaseUid);

    const firebaseUser = await getFirebaseUser(firebaseUid);

    const existingAdmin = await Admin.findOne({ firebaseUid })
      .select("firebaseUid email displayName role status")
      .lean();

    return res.status(200).json({
      success: true,
      message: "Firebase account verified.",
      data: {
        firebaseUid: firebaseUser.uid,
        email: firebaseUser.email || null,
        displayName: firebaseUser.displayName || null,
        photoURL: firebaseUser.photoURL || null,
        emailVerified: Boolean(firebaseUser.emailVerified),
        existingAdmin: existingAdmin
          ? {
              role: existingAdmin.role,
              status: existingAdmin.status,
            }
          : null,
        canGrantAdmin:
          !existingAdmin ||
          (existingAdmin.role === "ADMIN" &&
            existingAdmin.status === "REVOKED"),
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Firebase User Lookup");
  }
};

// ==========================================
// 3. GRANT ADMIN ACCESS
// POST /api/admins
// ==========================================

const grantAdminAccess = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const firebaseUid = getValidatedUid(req.body?.firebaseUid);

    // Never accept role, email or status from the request body.
    const firebaseUser = await getFirebaseUser(firebaseUid);

    let grantedAdmin = null;
    let action = "ADMIN_GRANTED";

    await session.withTransaction(async () => {
      const existingAdmin = await Admin.findOne({ firebaseUid }).session(
        session,
      );

      if (existingAdmin) {
        if (existingAdmin.role === "SUPER_ADMIN") {
          throw createHttpError(
            409,
            "This account already has protected Super Admin access.",
          );
        }

        if (existingAdmin.status === "ACTIVE") {
          throw createHttpError(
            409,
            "This user already has active admin access.",
          );
        }

        // Restore a revoked ADMIN instead of creating a duplicate.
        existingAdmin.email = firebaseUser.email || null;
        existingAdmin.displayName = firebaseUser.displayName || null;
        existingAdmin.status = "ACTIVE";
        existingAdmin.revokedAt = null;
        existingAdmin.revokedByFirebaseUid = null;

        await existingAdmin.save({ session });

        grantedAdmin = existingAdmin;
        action = "ADMIN_RESTORED";
      } else {
        const [newAdmin] = await Admin.create(
          [
            {
              firebaseUid: firebaseUser.uid,
              email: firebaseUser.email || null,
              displayName: firebaseUser.displayName || null,
              role: "ADMIN",
              status: "ACTIVE",
              createdByFirebaseUid: req.admin.firebaseUid,
            },
          ],
          { session },
        );

        grantedAdmin = newAdmin;
      }

      await createAuditEntry({
        session,
        actor: req.admin,
        action,
        targetUid: firebaseUser.uid,
        targetEmail: firebaseUser.email || null,
        targetDisplayName: firebaseUser.displayName || null,
      });
    });

    return res.status(action === "ADMIN_GRANTED" ? 201 : 200).json({
      success: true,
      message:
        action === "ADMIN_GRANTED"
          ? "Admin access granted successfully."
          : "Admin access restored successfully.",
      data: {
        firebaseUid: grantedAdmin.firebaseUid,
        email: grantedAdmin.email,
        displayName: grantedAdmin.displayName,
        role: grantedAdmin.role,
        status: grantedAdmin.status,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "An admin record already exists for this Firebase UID.",
      });
    }

    return handleControllerError(res, error, "Grant Admin Access");
  } finally {
    await session.endSession();
  }
};

// ==========================================
// 4. REVOKE ADMIN ACCESS
// PATCH /api/admins/:firebaseUid/revoke
// ==========================================

const revokeAdminAccess = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const targetUid = getValidatedUid(req.params.firebaseUid);

    if (targetUid === req.admin.firebaseUid) {
      throw createHttpError(
        409,
        "You cannot revoke your own Super Admin session.",
      );
    }

    let revokedAdmin = null;

    await session.withTransaction(async () => {
      const admin = await Admin.findOne({ firebaseUid: targetUid }).session(
        session,
      );

      if (!admin) {
        throw createHttpError(404, "Admin account was not found.");
      }

      if (admin.role === "SUPER_ADMIN") {
        throw createHttpError(
          403,
          "Super Admin access cannot be revoked through this portal.",
        );
      }

      if (admin.status === "REVOKED") {
        throw createHttpError(409, "This admin account is already revoked.");
      }

      admin.status = "REVOKED";
      admin.revokedAt = new Date();
      admin.revokedByFirebaseUid = req.admin.firebaseUid;

      await admin.save({ session });

      revokedAdmin = admin;

      await createAuditEntry({
        session,
        actor: req.admin,
        action: "ADMIN_REVOKED",
        targetUid: admin.firebaseUid,
        targetEmail: admin.email,
        targetDisplayName: admin.displayName,
      });
    });

    return res.status(200).json({
      success: true,
      message: "Admin access revoked successfully.",
      data: {
        firebaseUid: revokedAdmin.firebaseUid,
        role: revokedAdmin.role,
        status: revokedAdmin.status,
        revokedAt: revokedAdmin.revokedAt,
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Revoke Admin Access");
  } finally {
    await session.endSession();
  }
};

// ==========================================
// 5. RESTORE ADMIN ACCESS
// PATCH /api/admins/:firebaseUid/restore
// ==========================================

const restoreAdminAccess = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    const targetUid = getValidatedUid(req.params.firebaseUid);

    const firebaseUser = await getFirebaseUser(targetUid);

    let restoredAdmin = null;

    await session.withTransaction(async () => {
      const admin = await Admin.findOne({ firebaseUid: targetUid }).session(
        session,
      );

      if (!admin) {
        throw createHttpError(404, "Admin account was not found.");
      }

      if (admin.role === "SUPER_ADMIN") {
        throw createHttpError(
          403,
          "Super Admin accounts cannot be changed through this portal.",
        );
      }

      if (admin.status === "ACTIVE") {
        throw createHttpError(409, "This admin account is already active.");
      }

      admin.email = firebaseUser.email || null;
      admin.displayName = firebaseUser.displayName || null;
      admin.status = "ACTIVE";
      admin.revokedAt = null;
      admin.revokedByFirebaseUid = null;

      await admin.save({ session });

      restoredAdmin = admin;

      await createAuditEntry({
        session,
        actor: req.admin,
        action: "ADMIN_RESTORED",
        targetUid: admin.firebaseUid,
        targetEmail: admin.email,
        targetDisplayName: admin.displayName,
      });
    });

    return res.status(200).json({
      success: true,
      message: "Admin access restored successfully.",
      data: {
        firebaseUid: restoredAdmin.firebaseUid,
        email: restoredAdmin.email,
        role: restoredAdmin.role,
        status: restoredAdmin.status,
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Restore Admin Access");
  } finally {
    await session.endSession();
  }
};

// ==========================================
// 6. ADMIN AUDIT LOGS
// GET /api/admins/audit-logs
// ==========================================

const getAdminAuditLogs = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 50),
    );

    const filter = {};

    if (req.query.targetUid) {
      filter.targetFirebaseUid = String(req.query.targetUid).trim();
    }

    if (req.query.action) {
      const allowedActions = [
        "ADMIN_GRANTED",
        "ADMIN_REVOKED",
        "ADMIN_RESTORED",
        "OPERATIONAL_ISSUE_RESOLVED",
      ];

      if (!allowedActions.includes(req.query.action)) {
        return res.status(400).json({
          success: false,
          message: "Invalid audit action filter.",
        });
      }

      filter.action = req.query.action;
    }

    const [logs, total] = await Promise.all([
      AdminAudit.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      AdminAudit.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      data: logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return handleControllerError(res, error, "Get Admin Audit Logs");
  }
};

// ==========================================
// GET CURRENT ADMIN PROFILE
// GET /api/admins/me
// ==========================================

const getMyAdminProfile = async (req, res) => {
  return res.status(200).json({
    success: true,
    data: {
      firebaseUid: req.admin.firebaseUid,
      email: req.admin.email,
      displayName: req.admin.displayName,
      role: req.admin.role,
      status: req.admin.status,
    },
  });
};

module.exports = {
  getAdmins,
  lookupFirebaseUser,
  grantAdminAccess,
  revokeAdminAccess,
  restoreAdminAccess,
  getAdminAuditLogs,
  getMyAdminProfile,
  getOperationalIssues,
  getOperationalIssueById,
  resolveOperationalIssueByAdmin,
  saveBseCodeAndStartCapture,
  getListingRecoveries,
  retryListingPriceCapture,
};
