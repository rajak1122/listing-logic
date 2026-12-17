const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createFinalizationService,
} = require("../src/services/ipoSync/finalizationService");

const createFakeIssueService = (dueIssues = []) => {
  const calls = {
    failures: [],
    resolved: [],
    dueQueries: [],
  };

  return {
    calls,

    findDueIssues: async (payload) => {
      calls.dueQueries.push(payload);
      return dueIssues;
    },

    recordFailure: async (payload) => {
      calls.failures.push(payload);
      return { acknowledged: true };
    },

    markResolved: async (payload) => {
      calls.resolved.push(payload);
      return { modifiedCount: 1 };
    },
  };
};

const CLOSE_DATE = new Date("2026-12-02T18:29:59.999Z");

// All times below are UTC equivalents of the stated IST times.
const IST_330 = new Date("2026-12-02T10:00:00.000Z");
const IST_400 = new Date("2026-12-02T10:30:00.000Z");
const IST_500 = new Date("2026-12-02T11:30:00.000Z");
const IST_510 = new Date("2026-12-02T11:40:00.000Z");
const IST_520 = new Date("2026-12-02T11:50:00.000Z");
const IST_600 = new Date("2026-12-02T12:30:00.000Z");
const IST_610 = new Date("2026-12-02T12:40:00.000Z");

const makeCompleteSnapshot = () => ({
  qib: 10,
  nii: 8,
  retail: 3,
  total: 7,
  updatedAt: "02-12-2026 17:00:00",
  source: "BSE",
});

const makeIpo = (overrides = {}) => ({
  _id: "ipo-1",
  companyName: "Example Limited",
  status: "ACTIVE",
  closeDate: CLOSE_DATE,
  closingTime: "17:00",
  bseIpoNumber: "12345",
  finalizationStatus: "NOT_STARTED",
  finalizationLastAttemptAt: null,
  finalSubscriptionCapturedAt: null,
  nextFinalizationRetryAt: null,
  finalizationLastError: null,
  subscriptionDemand: {
    qib: 2,
    nii: 3,
    retail: 1,
    overallSubscriptionRate: 2,
  },
  ...overrides,
});

// Lightweight in-memory model for testing without MongoDB.
const createFakeIpoModel = (documents) => ({
  find(query) {
    return {
      lean: async () =>
        documents.filter((ipo) => {
          if (query.status) {
            if (
              typeof query.status === "string" &&
              ipo.status !== query.status
            ) {
              return false;
            }

            if (
              Array.isArray(query.status.$in) &&
              !query.status.$in.includes(ipo.status)
            ) {
              return false;
            }
          }
          if (query._id?.$in) {
            const allowedIds = new Set(query._id.$in.map((id) => String(id)));

            if (!allowedIds.has(String(ipo._id))) {
              return false;
            }
          }
          if (query.closeDate?.$ne === null && !ipo.closeDate) {
            return false;
          }

          if (
            query.finalizationStatus?.$nin?.includes(ipo.finalizationStatus)
          ) {
            return false;
          }

          if (
            query.finalizationStatus === "PENDING" &&
            ipo.finalizationStatus !== "PENDING"
          ) {
            return false;
          }

          if (
            query.nextFinalizationRetryAt?.$lte &&
            (!ipo.nextFinalizationRetryAt ||
              ipo.nextFinalizationRetryAt > query.nextFinalizationRetryAt.$lte)
          ) {
            return false;
          }

          return true;
        }),
    };
  },

  async findOneAndUpdate(filter, update) {
    const ipo = documents.find((item) => item._id === filter._id);

    if (!ipo) return null;

    if (filter.status && ipo.status !== filter.status) {
      return null;
    }

    if (
      filter.finalizationStatus === "PENDING" &&
      ipo.finalizationStatus !== "PENDING"
    ) {
      return null;
    }

    if (filter.finalizationStatus?.$nin?.includes(ipo.finalizationStatus)) {
      return null;
    }

    if (filter.nextFinalizationRetryAt?.$lte) {
      if (
        !ipo.nextFinalizationRetryAt ||
        ipo.nextFinalizationRetryAt > filter.nextFinalizationRetryAt.$lte
      ) {
        return null;
      }
    }

    if (filter.$or) {
      const matchesAttemptCondition = filter.$or.some((condition) => {
        const expected = condition.finalizationLastAttemptAt;
        const actual = ipo.finalizationLastAttemptAt;

        if (expected === null) return actual == null;

        if (expected?.$exists === false) return actual === undefined;

        if (expected?.$lt) {
          return actual && actual < expected.$lt;
        }

        return false;
      });

      if (!matchesAttemptCondition) return null;
    }

    Object.assign(ipo, update.$set);

    return ipo;
  },
});

const createTestService = (
  ipo,
  fetchFinalSubscription,
  nowProvider,
  issueService = createFakeIssueService(),
) =>
  createFinalizationService({
    IpoModel: createFakeIpoModel([ipo]),
    issueService,
    fetchFinalSubscription,
    nowProvider,
  });

// ==========================================
// SCHEDULED CHECKPOINT TESTS
// ==========================================

test("Finalization: 3:30 PM saves a complete monitoring snapshot", async () => {
  const ipo = makeIpo();

  const service = createTestService(
    ipo,
    async () => makeCompleteSnapshot(),
    () => IST_330,
  );

  const result = await service.processScheduledCheckpoints();

  assert.equal(result.checked, 1);
  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 0);

  assert.equal(ipo.status, "ACTIVE");
  assert.equal(ipo.finalizationStatus, "NOT_STARTED");
  assert.equal(ipo.subscriptionDemand.qib, 10);
  assert.equal(ipo.finalizationLastError, null);
  assert.equal(
    ipo.finalizationLastAttemptAt.toISOString(),
    IST_330.toISOString(),
  );
});

test("Finalization: intermediate checkpoint failure waits for next slot", async () => {
  const ipo = makeIpo();
  const issueService = createFakeIssueService();

  let currentTime = IST_330;
  let fetchCalls = 0;

  const service = createTestService(
    ipo,
    async () => {
      fetchCalls++;
      return null;
    },
    () => currentTime,
    issueService,
  );

  const firstResult = await service.processScheduledCheckpoints();

  assert.equal(firstResult.failed, 1);
  assert.equal(ipo.finalizationStatus, "NOT_STARTED");
  assert.equal(issueService.calls.failures.length, 0);
  currentTime = IST_400;

  const secondResult = await service.processScheduledCheckpoints();

  assert.equal(secondResult.failed, 1);
  assert.equal(fetchCalls, 2);
  assert.equal(
    ipo.finalizationLastAttemptAt.toISOString(),
    IST_400.toISOString(),
  );
});

test("Finalization: 5 PM failure enters persistent retry mode", async () => {
  const ipo = makeIpo();
  const issueService = createFakeIssueService();

  const service = createTestService(
    ipo,
    async () => null,
    () => IST_500,
    issueService,
  );

  const result = await service.processScheduledCheckpoints();

  assert.equal(result.failed, 1);
  assert.equal(ipo.status, "ACTIVE");
  assert.equal(ipo.finalizationStatus, "PENDING");
  assert.equal(issueService.calls.failures.length, 1);

  const failure = issueService.calls.failures[0];

  assert.equal(failure.issueType, "FINAL_SUBSCRIPTION");
  assert.equal(String(failure.ipoId), "ipo-1");

  assert.equal(failure.nextRetryAt.toISOString(), IST_510.toISOString());

  assert.ok(failure.retryWindowEndsAt instanceof Date);
  assert.ok(failure.retryWindowEndsAt > failure.nextRetryAt);
});

test("Finalization: 5 PM success closes IPO and completes finalization", async () => {
  const ipo = makeIpo();
  const issueService = createFakeIssueService();

  const service = createTestService(
    ipo,
    async () => makeCompleteSnapshot(),
    () => IST_500,
    issueService,
  );

  const result = await service.processScheduledCheckpoints();

  assert.equal(result.succeeded, 1);
  assert.equal(ipo.status, "CLOSED");
  assert.equal(ipo.finalizationStatus, "COMPLETED");
  assert.equal(issueService.calls.resolved.length, 1);

  assert.equal(issueService.calls.resolved[0].issueType, "FINAL_SUBSCRIPTION");

  assert.equal(String(issueService.calls.resolved[0].ipoId), "ipo-1");

  assert.equal(
    ipo.finalSubscriptionCapturedAt.toISOString(),
    IST_500.toISOString(),
  );
});

test("Finalization: legacy CLOSED IPO completes finalization", async () => {
  const ipo = makeIpo({
    status: "CLOSED",
  });
  const issueService = createFakeIssueService();

  const service = createTestService(
    ipo,
    async () => makeCompleteSnapshot(),
    () => IST_500,
    issueService,
  );

  const result = await service.processScheduledCheckpoints();

  assert.equal(result.succeeded, 1);
  assert.equal(ipo.status, "CLOSED");
  assert.equal(ipo.finalizationStatus, "COMPLETED");
  assert.equal(issueService.calls.resolved.length, 1);

  assert.equal(issueService.calls.resolved[0].issueType, "FINAL_SUBSCRIPTION");

  assert.equal(String(issueService.calls.resolved[0].ipoId), "ipo-1");

  assert.equal(
    ipo.finalSubscriptionCapturedAt.toISOString(),
    IST_500.toISOString(),
  );
});

// ==========================================
// PERSISTENT RETRY TESTS
// ==========================================

test("Finalization retry: failure schedules another 10-minute retry", async () => {
  const issue = {
    ipoId: "ipo-1",
    issueType: "FINAL_SUBSCRIPTION",
    status: "RETRYING",
    nextRetryAt: IST_510,
    retryWindowEndsAt: new Date("2026-12-02T12:30:00.000Z"),
  };

  const issueService = createFakeIssueService([issue]);
  const ipo = makeIpo({
    finalizationStatus: "PENDING",
    nextFinalizationRetryAt: IST_510,
  });

  const service = createTestService(
    ipo,
    async () => null,
    () => IST_510,
    issueService,
  );

  const result = await service.processDueFinalizationRetries();

  assert.equal(result.failed, 1);
  assert.equal(ipo.status, "ACTIVE");
  assert.equal(ipo.finalizationStatus, "PENDING");

  assert.equal(issueService.calls.failures.length, 1);

  const failure = issueService.calls.failures[0];

  assert.equal(failure.issueType, "FINAL_SUBSCRIPTION");
  assert.equal(String(failure.ipoId), "ipo-1");

  assert.equal(failure.nextRetryAt.toISOString(), IST_520.toISOString());

  assert.equal(
    failure.retryWindowEndsAt.toISOString(),
    issue.retryWindowEndsAt.toISOString(),
  );
});

test("Finalization retry: success completes IPO and stops retries", async () => {
  const issue = {
    ipoId: "ipo-1",
    issueType: "FINAL_SUBSCRIPTION",
    status: "RETRYING",
    nextRetryAt: IST_510,
    retryWindowEndsAt: new Date("2026-12-02T12:30:00.000Z"),
  };

  const issueService = createFakeIssueService([issue]);

  const ipo = makeIpo({
    finalizationStatus: "PENDING",
  });

  const service = createTestService(
    ipo,
    async () => makeCompleteSnapshot(),
    () => IST_510,
    issueService,
  );

  const result = await service.processDueFinalizationRetries();

  assert.equal(result.succeeded, 1);
  assert.equal(ipo.status, "CLOSED");
  assert.equal(ipo.finalizationStatus, "COMPLETED");
  assert.equal(issueService.calls.resolved.length, 1);

  assert.equal(issueService.calls.resolved[0].issueType, "FINAL_SUBSCRIPTION");

  assert.equal(String(issueService.calls.resolved[0].ipoId), "ipo-1");
});

test("Finalization: legacy LISTED IPO preserves LISTED status", async () => {
  const ipo = makeIpo({
    status: "LISTED",
  });
  const issueService = createFakeIssueService();

  const service = createTestService(
    ipo,
    async () => makeCompleteSnapshot(),
    () => IST_500,
    issueService,
  );

  const result = await service.processScheduledCheckpoints();

  assert.equal(result.succeeded, 1);
  assert.equal(ipo.status, "LISTED");
  assert.equal(ipo.finalizationStatus, "COMPLETED");
  assert.equal(issueService.calls.resolved.length, 1);

  assert.equal(issueService.calls.resolved[0].issueType, "FINAL_SUBSCRIPTION");

  assert.equal(String(issueService.calls.resolved[0].ipoId), "ipo-1");

  assert.equal(
    ipo.finalSubscriptionCapturedAt.toISOString(),
    IST_500.toISOString(),
  );
});
test("Finalization retry: 6 PM is the final attempt and failure escalates to Admin", async () => {
  const issue = {
    ipoId: "ipo-1",
    issueType: "FINAL_SUBSCRIPTION",
    status: "RETRYING",
    nextRetryAt: IST_600,
    retryWindowEndsAt: IST_600,
  };

  const issueService = createFakeIssueService([issue]);

  const ipo = makeIpo({
    finalizationStatus: "PENDING",
  });

  let fetchCalls = 0;

  const service = createTestService(
    ipo,
    async () => {
      fetchCalls++;
      return null;
    },
    () => IST_600,
    issueService,
  );

  const result = await service.processDueFinalizationRetries();

  assert.equal(result.checked, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.succeeded, 0);
  assert.equal(fetchCalls, 1);

  assert.equal(issueService.calls.dueQueries.length, 1);

  assert.equal(
    issueService.calls.dueQueries[0].now.toISOString(),
    IST_600.toISOString(),
  );

  assert.equal(issueService.calls.failures.length, 1);

  const failure = issueService.calls.failures[0];

  assert.equal(failure.issueType, "FINAL_SUBSCRIPTION");

  assert.equal(failure.nextRetryAt.toISOString(), IST_610.toISOString());

  assert.equal(failure.retryWindowEndsAt.toISOString(), IST_600.toISOString());

  assert.ok(failure.nextRetryAt > failure.retryWindowEndsAt);
});
