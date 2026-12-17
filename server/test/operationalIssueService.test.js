const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createOperationalIssueService,
} = require("../src/services/operationalIssueService");

const fixedNow = new Date("2026-12-12T04:30:00.000Z");

test("recordFailure creates or updates an operational issue", async () => {
  let captured = {};

  const fakeModel = {
    findOneAndUpdate: async (filter, update, options) => {
      captured = { filter, update, options };
      return { _id: "issue-1" };
    },
  };

  const service = createOperationalIssueService({
    IssueModel: fakeModel,
    nowProvider: () => fixedNow,
  });

  const nextRetryAt = new Date("2026-12-12T04:40:00.000Z");
  const deadline = new Date("2026-12-12T05:30:00.000Z");

  await service.recordFailure({
    ipoId: "ipo-1",
    issueType: "LISTING_PRICE",
    error: new Error("BSE opening price unavailable"),
    nextRetryAt,
    retryWindowEndsAt: deadline,
  });

  assert.equal(captured.filter.ipoId, "ipo-1");
  assert.equal(captured.filter.issueType, "LISTING_PRICE");

  assert.equal(captured.update.$set.status, "RETRYING");
  assert.equal(captured.update.$set.lastError, "BSE opening price unavailable");
  assert.equal(captured.update.$set.nextRetryAt, nextRetryAt);
  assert.equal(captured.update.$set.retryWindowEndsAt, deadline);

  assert.equal(captured.update.$inc.attemptCount, 1);
  assert.equal(captured.update.$setOnInsert.firstFailedAt, fixedNow);
  assert.equal(captured.options.upsert, true);
});

test("expired retry issues are escalated to NEEDS_ADMIN", async () => {
  let captured = {};

  const fakeModel = {
    updateMany: async (filter, update) => {
      captured = { filter, update };
      return { modifiedCount: 2 };
    },
  };

  const service = createOperationalIssueService({
    IssueModel: fakeModel,
    nowProvider: () => fixedNow,
  });

  const result = await service.escalateExpiredIssues();

  assert.equal(captured.filter.status, "RETRYING");
  assert.equal(captured.filter.retryWindowEndsAt.$lte, fixedNow);

  assert.equal(captured.update.$set.status, "NEEDS_ADMIN");
  assert.equal(captured.update.$set.nextRetryAt, null);

  assert.equal(result.escalated, 2);
});

test("findDueIssues returns only retryable issues", async () => {
  let captured = {};

  const fakeIssues = [{ _id: "issue-1", issueType: "LISTING_PRICE" }];

  const fakeModel = {
    find: (filter) => {
      captured.filter = filter;

      return {
        sort: (sortOptions) => {
          captured.sort = sortOptions;

          return {
            lean: async () => fakeIssues,
          };
        },
      };
    },
  };

  const service = createOperationalIssueService({
    IssueModel: fakeModel,
    nowProvider: () => fixedNow,
  });

  const result = await service.findDueIssues({
    issueType: "LISTING_PRICE",
  });

  assert.equal(captured.filter.status, "RETRYING");
  assert.equal(captured.filter.issueType, "LISTING_PRICE");
  assert.equal(captured.filter.nextRetryAt.$lte, fixedNow);
  assert.equal(captured.filter.retryWindowEndsAt.$gte, fixedNow);
  assert.deepEqual(result, fakeIssues);
});

test("admin can resolve an escalated issue", async () => {
  let captured = {};

  const fakeModel = {
    updateOne: async (filter, update, options) => {
      captured = { filter, update, options };
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };

  const service = createOperationalIssueService({
    IssueModel: fakeModel,
    nowProvider: () => fixedNow,
  });

  await service.resolveByAdmin({
    ipoId: "ipo-1",
    issueType: "LISTING_PRICE",
    adminUid: "admin-1",
    resolutionNote: "BSE listing price verified manually",
  });

  assert.equal(captured.filter.status, "NEEDS_ADMIN");
  assert.equal(captured.update.$set.status, "RESOLVED");
  assert.equal(captured.update.$set.resolvedBy, "admin-1");
  assert.equal(
    captured.update.$set.resolutionNote,
    "BSE listing price verified manually",
  );
  assert.equal(captured.update.$set.nextRetryAt, null);
});
test("findIssue retrieves an existing IPO issue", async () => {
  let capturedFilter;

  const fakeIssue = {
    ipoId: "ipo-1",
    issueType: "LISTING_PRICE",
    status: "RETRYING",
  };

  const fakeModel = {
    findOne: (filter) => {
      capturedFilter = filter;

      return {
        lean: async () => fakeIssue,
      };
    },
  };

  const service = createOperationalIssueService({
    IssueModel: fakeModel,
  });

  const result = await service.findIssue({
    ipoId: "ipo-1",
    issueType: "LISTING_PRICE",
  });

  assert.deepEqual(capturedFilter, {
    ipoId: "ipo-1",
    issueType: "LISTING_PRICE",
  });

  assert.deepEqual(result, fakeIssue);
});
test("last retry at the deadline remains eligible for final attempt", async () => {
  let captured;

  const deadline = new Date("2026-12-12T05:30:00.000Z");
  const now = new Date("2026-12-12T05:20:00.000Z");

  const service = createOperationalIssueService({
    IssueModel: {
      findOneAndUpdate: async (filter, update) => {
        captured = update;
        return {};
      },
    },
    nowProvider: () => now,
  });

  await service.recordFailure({
    ipoId: "ipo-boundary",
    issueType: "LISTING_PRICE",
    error: "Price unavailable",
    nextRetryAt: deadline,
    retryWindowEndsAt: deadline,
  });

  assert.equal(captured.$set.status, "RETRYING");
  assert.equal(captured.$set.nextRetryAt, deadline);
  assert.equal(captured.$set.escalatedAt, null);
});
test("final retry failure at deadline automatically escalates to NEEDS_ADMIN", async () => {
  let captured = {};

  const finalAttemptAt = new Date("2026-12-14T12:30:00.000Z");
  const retryWindowEndsAt = finalAttemptAt;
  const nextRetryAt = new Date("2026-12-14T12:40:00.000Z");

  const fakeModel = {
    findOneAndUpdate: async (filter, update, options) => {
      captured = { filter, update, options };
      return { _id: "issue-final" };
    },
  };

  const service = createOperationalIssueService({
    IssueModel: fakeModel,
    nowProvider: () => finalAttemptAt,
  });

  await service.recordFailure({
    ipoId: "ipo-final",
    issueType: "FINAL_SUBSCRIPTION",
    error: "BSE final subscription unavailable",
    nextRetryAt,
    retryWindowEndsAt,
  });

  assert.equal(captured.update.$set.status, "NEEDS_ADMIN");

  assert.equal(captured.update.$set.nextRetryAt, null);

  assert.equal(
    captured.update.$set.escalatedAt.toISOString(),
    finalAttemptAt.toISOString(),
  );

  assert.equal(
    captured.update.$set.lastError,
    "BSE final subscription unavailable",
  );

  assert.equal(captured.update.$inc.attemptCount, 1);
});
