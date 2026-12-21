const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const mongoose = require("mongoose");
const Ipo = require("../src/models/Ipo");
const IpoOperationalIssue = require("../src/models/IpoOperationalIssue");
const AdminAudit = require("../src/models/AdminAudit");
const {
  resolveOperationalIssueByAdmin,
} = require("../src/controllers/adminController");

const TEST_URI = process.env.MONGO_TEST_URI;
const ADMIN_UID = "integration-test-admin";

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

const createRequest = (issueId) => ({
  params: { issueId: String(issueId) },
  body: {
    resolutionNote: "Integration test: issue details reviewed and corrected.",
    qib: 12.4,
    nii: 5.6,
    rii: 3.2,
    overallSubscriptionRate: 7.8,
  },
  admin: {
    firebaseUid: ADMIN_UID,
    email: "integration-admin@example.test",
  },
});

const getMongoIdentity = (uri) => {
  if (typeof uri !== "string" || !uri.trim()) {
    throw new Error("MongoDB connection string is missing.");
  }

  const value = uri.trim();
  const schemeMatch = value.match(/^(mongodb(?:\+srv)?):\/\//i);

  if (!schemeMatch) {
    throw new Error(
      "MongoDB connection string must start with mongodb:// or mongodb+srv://.",
    );
  }

  const scheme = schemeMatch[1].toLowerCase();
  const remainder = value.slice(schemeMatch[0].length);
  const queryIndex = remainder.indexOf("?");
  const fragmentIndex = remainder.indexOf("#");
  const endings = [queryIndex, fragmentIndex].filter((index) => index >= 0);
  const mainPart = endings.length
    ? remainder.slice(0, Math.min(...endings))
    : remainder;

  // MongoDB's standard mongodb:// format permits comma-separated seed hosts.
  // The WHATWG URL parser rejects that valid format, so parse the authority
  // and database path according to MongoDB's connection-string structure.
  const slashIndex = mainPart.indexOf("/");
  const authority = slashIndex >= 0 ? mainPart.slice(0, slashIndex) : mainPart;
  const databasePath = slashIndex >= 0 ? mainPart.slice(slashIndex + 1) : "";
  const hostList = authority.slice(authority.lastIndexOf("@") + 1);
  const hosts = hostList
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)
    .sort();

  if (
    !hosts.length ||
    /\s/.test(hostList) ||
    (scheme === "mongodb+srv" && hosts.length !== 1)
  ) {
    throw new Error("MongoDB connection string has an invalid host section.");
  }

  let databaseName = "";
  try {
    databaseName = decodeURIComponent(databasePath.split("/")[0] || "");
  } catch {
    throw new Error("MongoDB connection string has an invalid database name.");
  }

  return {
    host: hosts.join(","),
    databaseName,
  };
};

const assertSafeTestDatabase = (testUri) => {
  const testIdentity = getMongoIdentity(testUri);

  if (!/(^|[_-])test($|[_-])/i.test(testIdentity.databaseName)) {
    throw new Error(
      "Safety check failed: MONGO_TEST_URI database name must include a separate 'test' segment, e.g. listinglogic_test.",
    );
  }

  if (process.env.MONGO_URI) {
    const productionIdentity = getMongoIdentity(process.env.MONGO_URI);

    if (
      testIdentity.host === productionIdentity.host &&
      testIdentity.databaseName === productionIdentity.databaseName
    ) {
      throw new Error(
        "Safety check failed: MONGO_TEST_URI points to the same database as MONGO_URI.",
      );
    }
  }
};

const ensureCollectionExists = async (Model) => {
  try {
    await Model.createCollection();
  } catch (error) {
    // MongoDB returns NamespaceExists when the collection is already present.
    if (error.code !== 48 && error.codeName !== "NamespaceExists") {
      throw error;
    }
  }
};

const seedIssue = async () => {
  const issueId = new mongoose.Types.ObjectId();
  const ipoId = new mongoose.Types.ObjectId();
  const now = new Date();

  // Use raw collection inserts so the integration test does not need to
  // fabricate every required IPO field. Only companyName is populated by the
  // controller for its audit label.
  await Ipo.collection.insertOne({
    _id: ipoId,
    companyName: "Operational Issue Integration Test IPO",
    upperPriceBand: 100,
    status: "CLOSED",
  });

  await IpoOperationalIssue.collection.insertOne({
    _id: issueId,
    ipoId,
    issueType: "FINAL_SUBSCRIPTION",
    status: "NEEDS_ADMIN",
    attemptCount: 1,
    firstFailedAt: now,
    lastAttemptAt: now,
    nextRetryAt: null,
    retryWindowEndsAt: new Date(now.getTime() - 60_000),
    lastError: "Seeded integration test issue",
    escalatedAt: now,
    createdAt: now,
    updatedAt: now,
  });

  return { issueId, ipoId };
};

const cleanSeed = async ({ issueId, ipoId }) => {
  await Promise.all([
    IpoOperationalIssue.collection.deleteOne({ _id: issueId }),
    AdminAudit.deleteMany({ targetEntityId: String(issueId) }),
    Ipo.collection.deleteOne({ _id: ipoId }),
  ]);
};

test(
  "MongoDB transaction integration: manual issue resolution and audit rollback",
  {
    skip:
      !TEST_URI && "Set MONGO_TEST_URI to a dedicated MongoDB test database.",
  },
  async (t) => {
    assertSafeTestDatabase(TEST_URI);

    await mongoose.connect(TEST_URI, {
      serverSelectionTimeoutMS: 10_000,
      maxPoolSize: 5,
    });

    t.after(async () => {
      await mongoose.disconnect();
    });

    // Ensure every collection exists before opening a transaction. MongoDB
    // deployments can reject implicit collection creation inside transactions.
    await ensureCollectionExists(Ipo);
    await ensureCollectionExists(IpoOperationalIssue);
    await ensureCollectionExists(AdminAudit);

    await t.test(
      "commits the issue update and audit entry together",
      async (st) => {
        const seeded = await seedIssue();

        try {
          const res = createResponse();
          await resolveOperationalIssueByAdmin(
            createRequest(seeded.issueId),
            res,
          );

          assert.equal(res.statusCode, 200, res.body?.message);
          assert.equal(res.body.success, true);

          const savedIssue = await IpoOperationalIssue.findById(
            seeded.issueId,
          ).lean();
          assert.equal(savedIssue.status, "RESOLVED");
          assert.equal(savedIssue.resolvedBy, ADMIN_UID);
          assert.equal(
            savedIssue.resolutionNote,
            "Integration test: issue details reviewed and corrected.",
          );

          const audit = await AdminAudit.findOne({
            targetEntityId: String(seeded.issueId),
            action: "OPERATIONAL_ISSUE_RESOLVED",
          }).lean();

          assert.ok(
            audit,
            "Expected the matching audit document to be persisted",
          );
          assert.equal(audit.actorFirebaseUid, ADMIN_UID);
          assert.equal(audit.targetEntityType, "IPO_OPERATIONAL_ISSUE");
        } finally {
          await cleanSeed(seeded);
        }
      },
    );

    await t.test(
      "rolls back the real issue update when audit creation fails",
      async (st) => {
        const seeded = await seedIssue();

        try {
          st.mock.method(AdminAudit, "create", async () => {
            throw new Error("Simulated audit persistence failure");
          });

          const res = createResponse();
          await resolveOperationalIssueByAdmin(
            createRequest(seeded.issueId),
            res,
          );

          assert.equal(res.statusCode, 500);
          assert.equal(res.body.success, false);

          // This is the key assertion: the database update must have been part
          // of the same transaction and therefore must not survive the failure.
          const savedIssue = await IpoOperationalIssue.findById(
            seeded.issueId,
          ).lean();
          assert.equal(savedIssue.status, "NEEDS_ADMIN");
          assert.equal(savedIssue.resolvedAt, undefined);
          assert.equal(savedIssue.resolvedBy, undefined);

          const auditCount = await AdminAudit.countDocuments({
            targetEntityId: String(seeded.issueId),
          });
          assert.equal(auditCount, 0);
        } finally {
          await cleanSeed(seeded);
        }
      },
    );
  },
);
