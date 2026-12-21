const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const IpoOperationalIssue = require("../src/models/IpoOperationalIssue");
const AdminAudit = require("../src/models/AdminAudit");
const Ipo = require("../src/models/Ipo");
const {
  resolveOperationalIssueByAdmin,
} = require("../src/controllers/adminController");

const ISSUE_ID = "64b000000000000000000001";
const IPO_ID = "64b000000000000000000002";
const ADMIN_UID = "test-admin-uid";

const createIssue = (status = "NEEDS_ADMIN") => ({
  _id: new mongoose.Types.ObjectId(ISSUE_ID),
  ipoId: {
    _id: new mongoose.Types.ObjectId(IPO_ID),
    companyName: "Test IPO Limited",
  },
  issueType: "FINAL_SUBSCRIPTION",
  status,
});

const createResponse = () => {
  const res = {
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
  };

  return res;
};

/**
 * Stubs the MongoDB-facing model methods and session so the controller can be
 * tested without a running database. The fake transaction restores the issue
 * state when any operation in the transaction throws.
 */
const createHarness = (
  t,
  { issue = createIssue(), modifiedCount = 1, auditError = null } = {},
) => {
  const auditEntries = [];
  const ipo = {
    _id: new mongoose.Types.ObjectId(IPO_ID),
    companyName: "Test IPO Limited",
    subscriptionDemand: {},
    async save() {},
  };
  let sessionEnded = false;
  let updateFilter = null;
  let updateDocument = null;
  let updateOptions = null;

  const session = {
    async withTransaction(callback) {
      const originalStatus = issue?.status;
      const originalAuditLength = auditEntries.length;

      try {
        await callback();
      } catch (error) {
        if (issue) issue.status = originalStatus;
        auditEntries.length = originalAuditLength;
        throw error;
      }
    },
    async endSession() {
      sessionEnded = true;
    },
  };

  t.mock.method(mongoose, "startSession", async () => session);

  t.mock.method(IpoOperationalIssue, "findById", () => ({
    populate() {
      return this;
    },
    async session() {
      return issue;
    },
  }));

  t.mock.method(Ipo, "findById", () => ({
    async session() {
      return ipo;
    },
  }));

  t.mock.method(
    IpoOperationalIssue,
    "updateOne",
    async (filter, update, options) => {
      updateFilter = filter;
      updateDocument = update;
      updateOptions = options;

      const matchesIssue =
        issue &&
        String(issue._id) === String(filter._id) &&
        issue.issueType === filter.issueType &&
        issue.status === filter.status;

      if (!matchesIssue || modifiedCount !== 1) {
        return {
          acknowledged: true,
          matchedCount: matchesIssue ? 1 : 0,
          modifiedCount: 0,
        };
      }

      Object.assign(issue, update.$set);
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    },
  );

  t.mock.method(AdminAudit, "create", async (documents, options) => {
    if (auditError) throw auditError;
    auditEntries.push(...documents);
    return documents;
  });

  // Keep expected controller errors from cluttering the test output.
  t.mock.method(console, "error", () => {});

  return {
    issue,
    auditEntries,
    session,
    get sessionEnded() {
      return sessionEnded;
    },
    get updateFilter() {
      return updateFilter;
    },
    get updateDocument() {
      return updateDocument;
    },
    get updateOptions() {
      return updateOptions;
    },
  };
};

const createRequest = ({
  issueId = ISSUE_ID,
  resolutionNote = "Verified and corrected manually.",
} = {}) => ({
  params: { issueId },
  body: {
    resolutionNote,
    qib: 12.4,
    nii: 5.6,
    rii: 3.2,
    overallSubscriptionRate: 7.8,
  },
  admin: {
    firebaseUid: ADMIN_UID,
    email: "admin@example.com",
  },
});

test("resolves a NEEDS_ADMIN issue and writes an audit entry", async (t) => {
  const harness = createHarness(t);
  const req = createRequest();
  const res = createResponse();

  await resolveOperationalIssueByAdmin(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.issueId, ISSUE_ID);
  assert.equal(res.body.data.ipoId, IPO_ID);
  assert.equal(res.body.data.issueType, "FINAL_SUBSCRIPTION");
  assert.equal(res.body.data.status, "RESOLVED");

  assert.equal(harness.issue.status, "RESOLVED");
  assert.equal(harness.updateFilter.status, "NEEDS_ADMIN");
  assert.equal(harness.updateDocument.$set.status, "RESOLVED");
  assert.equal(harness.updateDocument.$set.resolvedBy, ADMIN_UID);
  assert.equal(
    harness.updateDocument.$set.resolutionNote,
    "Verified and corrected manually.",
  );
  assert.equal(harness.updateOptions.session, harness.session);

  assert.equal(harness.auditEntries.length, 1);
  assert.equal(harness.auditEntries[0].action, "OPERATIONAL_ISSUE_RESOLVED");
  assert.equal(
    harness.auditEntries[0].targetEntityType,
    "IPO_OPERATIONAL_ISSUE",
  );
  assert.equal(harness.auditEntries[0].targetEntityId, ISSUE_ID);
  assert.equal(harness.auditEntries[0].actorFirebaseUid, ADMIN_UID);
  assert.equal(harness.sessionEnded, true);
});

test("rejects an invalid operational issue ID", async (t) => {
  const harness = createHarness(t);
  const res = createResponse();

  await resolveOperationalIssueByAdmin(
    createRequest({ issueId: "not-an-object-id" }),
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.equal(harness.auditEntries.length, 0);
  assert.equal(harness.sessionEnded, false);
});

test("rejects a missing resolution note", async (t) => {
  const harness = createHarness(t);
  const req = createRequest();
  delete req.body.resolutionNote;
  const res = createResponse();

  await resolveOperationalIssueByAdmin(req, res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /resolution note is required/i);
  assert.equal(harness.auditEntries.length, 0);
  assert.equal(harness.sessionEnded, false);
});

test("rejects a blank resolution note", async (t) => {
  const harness = createHarness(t);
  const res = createResponse();

  await resolveOperationalIssueByAdmin(
    createRequest({ resolutionNote: "   " }),
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /resolution note is required/i);
  assert.equal(harness.auditEntries.length, 0);
  assert.equal(harness.sessionEnded, false);
});

test("rejects a resolution note longer than 2000 characters", async (t) => {
  const harness = createHarness(t);
  const res = createResponse();

  await resolveOperationalIssueByAdmin(
    createRequest({ resolutionNote: "x".repeat(2001) }),
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.equal(harness.auditEntries.length, 0);
});

test("returns 404 when the operational issue does not exist", async (t) => {
  const harness = createHarness(t, { issue: null });
  const res = createResponse();

  await resolveOperationalIssueByAdmin(createRequest(), res);

  assert.equal(res.statusCode, 404);
  assert.match(res.body.message, /not found/i);
  assert.equal(harness.auditEntries.length, 0);
  assert.equal(harness.sessionEnded, true);
});

test("rejects an issue that is already resolved", async (t) => {
  const harness = createHarness(t, { issue: createIssue("RESOLVED") });
  const res = createResponse();

  await resolveOperationalIssueByAdmin(createRequest(), res);

  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /only issues requiring admin attention/i);
  assert.equal(harness.issue.status, "RESOLVED");
  assert.equal(harness.auditEntries.length, 0);
});

test("does not create an audit entry when the issue update matches no document", async (t) => {
  const harness = createHarness(t, { modifiedCount: 0 });
  const res = createResponse();

  await resolveOperationalIssueByAdmin(createRequest(), res);

  assert.equal(res.statusCode, 409);
  assert.equal(harness.issue.status, "NEEDS_ADMIN");
  assert.equal(harness.auditEntries.length, 0);
});

test("keeps the issue unresolved when audit creation fails", async (t) => {
  const harness = createHarness(t, {
    auditError: new Error("Simulated audit persistence failure"),
  });
  const res = createResponse();

  await resolveOperationalIssueByAdmin(createRequest(), res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
  assert.equal(harness.issue.status, "NEEDS_ADMIN");
  assert.equal(harness.auditEntries.length, 0);
  assert.equal(harness.sessionEnded, true);
});
