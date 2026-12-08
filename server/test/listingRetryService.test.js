const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createListingRetryService,
} = require("../src/services/ipoSync/listingRetryService");

test("listing price API is not called before 10 AM IST", async () => {
  let listingPriceCalls = 0;
  let securityCodeCalls = 0;

  const fakeIpo = {
    _id: "ipo-test-1",
    companyName: "Test Company",
    symbol: "TEST",
    isin: "INE000000001",
    status: "CLOSED",
    tentativeListingDate: new Date("2026-12-08T00:00:00.000Z"),
    upperPriceBand: 100,
    bseScripCode: "123456",
    nextListingRetryAt: null,
    actualListingPrice: null,
  };

  const fakeIpoModel = {
    find: () => ({
      lean: async () => [fakeIpo],
    }),
    updateOne: async () => ({}),
    findOneAndUpdate: async () => ({}),
  };

  const service = createListingRetryService({
    IpoModel: fakeIpoModel,

    fetchSecurityCode: async () => {
      securityCodeCalls++;
      return "123456";
    },

    fetchListingPrice: async () => {
      listingPriceCalls++;
      return { openingPrice: 110 };
    },

    nowProvider: () => new Date("2026-12-08T04:29:00.000Z"),

    isPriceWindowOpen: () => false,

    scheduleSecurityRetry: async () => {},
    schedulePriceRetry: async () => {},
  });

  const result = await service.processDueListingRetries();

  assert.equal(listingPriceCalls, 0);
  assert.equal(securityCodeCalls, 0);
  assert.equal(result.priceAttempts, 0);
  assert.equal(result.skippedBefore10AM, 1);
});

test("missing BSE security code schedules a retry before 10 AM", async () => {
  let securityRetryCalls = 0;
  let listingPriceCalls = 0;

  const fakeIpo = {
    _id: "ipo-test-2",
    companyName: "Test Company",
    symbol: "TEST",
    isin: "INE000000001",
    status: "CLOSED",
    tentativeListingDate: new Date("2026-12-08T00:00:00.000Z"),
    upperPriceBand: 100,
    bseScripCode: null,
    nextBseSecurityRetryAt: null,
    nextListingRetryAt: null,
    actualListingPrice: null,
  };

  const fakeIpoModel = {
    find: () => ({
      lean: async () => [fakeIpo],
    }),
  };

  const service = createListingRetryService({
    IpoModel: fakeIpoModel,

    fetchSecurityCode: async () => null,

    fetchListingPrice: async () => {
      listingPriceCalls++;
      return { openingPrice: 110 };
    },

    nowProvider: () => new Date("2026-12-08T03:31:33.000Z"),

    scheduleSecurityRetry: async () => {
      securityRetryCalls++;
    },

    isPriceWindowOpen: () => false,
  });

  const result = await service.processDueListingRetries();

  assert.equal(securityRetryCalls, 1);
  assert.equal(listingPriceCalls, 0);
  assert.equal(result.securityRetriesScheduled, 1);
  assert.equal(result.priceAttempts, 0);
});

test("successfully discovered BSE security code is saved", async () => {
  let savedUpdate = null;

  const fakeIpo = {
    _id: "ipo-test-3",
    companyName: "Test Company",
    symbol: "TEST",
    isin: "INE000000001",
    status: "CLOSED",
    tentativeListingDate: new Date("2026-12-08T00:00:00.000Z"),
    upperPriceBand: 100,
    bseScripCode: null,
    nextBseSecurityRetryAt: null,
    nextListingRetryAt: null,
    actualListingPrice: null,
  };

  const fakeIpoModel = {
    find: () => ({
      lean: async () => [fakeIpo],
    }),

    findOneAndUpdate: async (filter, update) => {
      savedUpdate = update;
      return {};
    },
  };

  const service = createListingRetryService({
    IpoModel: fakeIpoModel,

    fetchSecurityCode: async () => "123456",

    fetchListingPrice: async () => {
      throw new Error("Listing price API must not run before 10 AM");
    },

    nowProvider: () => new Date("2026-12-08T03:31:33.000Z"),

    isPriceWindowOpen: () => false,

    scheduleSecurityRetry: async () => {
      assert.fail("Retry should not be scheduled after successful discovery");
    },
  });

  const result = await service.processDueListingRetries();

  assert.equal(result.securityCodesFound, 1);
  assert.equal(result.securityRetriesScheduled, 0);
  assert.equal(result.priceAttempts, 0);

  assert.equal(savedUpdate.$set.bseScripCode, "123456");

  assert.equal(savedUpdate.$set.nextBseSecurityRetryAt, null);
});

test("unavailable listing price schedules the next retry", async () => {
  let listingPriceCalls = 0;
  let priceRetryCalls = 0;
  let scheduledIpo = null;
  let scheduledReason = "";

  const fakeIpo = {
    _id: "ipo-test-4",
    companyName: "Test Company",
    symbol: "TEST",
    isin: "INE000000001",
    status: "CLOSED",
    tentativeListingDate: new Date("2026-12-08T00:00:00.000Z"),
    upperPriceBand: 100,
    bseScripCode: "123456",
    nextBseSecurityRetryAt: null,
    nextListingRetryAt: null,
    actualListingPrice: null,
  };

  const fakeIpoModel = {
    find: () => ({
      lean: async () => [fakeIpo],
    }),
  };

  const service = createListingRetryService({
    IpoModel: fakeIpoModel,

    fetchSecurityCode: async () => {
      assert.fail("Existing BSE security code should be reused");
    },

    fetchListingPrice: async () => {
      listingPriceCalls++;
      return { openingPrice: null };
    },

    nowProvider: () => new Date("2026-12-08T04:31:33.000Z"),

    isPriceWindowOpen: () => true,

    schedulePriceRetry: async (ipo, reason) => {
      priceRetryCalls++;
      scheduledIpo = ipo;
      scheduledReason = reason;
    },

    scheduleSecurityRetry: async () => {
      assert.fail("Security-code retry should not be scheduled");
    },
  });

  const result = await service.processDueListingRetries();

  assert.equal(listingPriceCalls, 1);
  assert.equal(priceRetryCalls, 1);
  assert.equal(scheduledIpo._id, "ipo-test-4");
  assert.match(scheduledReason, /listing price unavailable/i);

  assert.equal(result.priceAttempts, 1);
  assert.equal(result.priceRetriesScheduled, 1);
  assert.equal(result.listed, 0);
});

test("valid listing price saves result and marks IPO as LISTED", async () => {
  let savedUpdate = null;
  let listingPriceCalls = 0;

  const fakeIpo = {
    _id: "ipo-test-5",
    companyName: "Test Company",
    symbol: "TEST",
    isin: "INE000000001",
    status: "CLOSED",
    tentativeListingDate: new Date("2026-12-08T00:00:00.000Z"),
    upperPriceBand: 100,
    bseScripCode: "123456",
    nextBseSecurityRetryAt: null,
    nextListingRetryAt: null,
    actualListingPrice: null,
  };

  const fakeIpoModel = {
    find: () => ({
      lean: async () => [fakeIpo],
    }),

    findOneAndUpdate: async (filter, update) => {
      savedUpdate = update;
      return {};
    },
  };

  const service = createListingRetryService({
    IpoModel: fakeIpoModel,

    fetchListingPrice: async () => {
      listingPriceCalls++;
      return { openingPrice: 120 };
    },

    nowProvider: () => new Date("2026-12-08T04:30:00.000Z"),

    isPriceWindowOpen: () => true,
    schedulePriceRetry: async () => {},
    scheduleSecurityRetry: async () => {},
  });

  const result = await service.processDueListingRetries();

  assert.equal(listingPriceCalls, 1);
  assert.equal(result.listed, 1);

  assert.equal(savedUpdate.$set.actualListingPrice, 120);
  assert.equal(savedUpdate.$set.actualListingGain, 20);
  assert.equal(savedUpdate.$set.status, "LISTED");

  assert.equal(savedUpdate.$set.nextBseSecurityRetryAt, null);
  assert.equal(savedUpdate.$set.nextListingRetryAt, null);
});

test("already LISTED IPO is excluded from retry processing", async () => {
  let listingPriceCalls = 0;
  let securityCodeCalls = 0;

  const fakeIpoModel = {
    find: () => ({
      lean: async () => [],
    }),
  };

  const service = createListingRetryService({
    IpoModel: fakeIpoModel,

    fetchSecurityCode: async () => {
      securityCodeCalls++;
      return "123456";
    },

    fetchListingPrice: async () => {
      listingPriceCalls++;
      return { openingPrice: 120 };
    },

    nowProvider: () => new Date("2026-12-08T04:30:00.000Z"),
  });

  const result = await service.processDueListingRetries();

  assert.equal(listingPriceCalls, 0);
  assert.equal(securityCodeCalls, 0);
  assert.equal(result.priceAttempts, 0);
  assert.equal(result.securityCodeAttempts, 0);
  assert.equal(result.listed, 0);
});
