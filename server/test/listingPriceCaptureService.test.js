const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createListingPriceCaptureService,
} = require("../src/services/ipoSync/listingPriceCaptureService");

const BASE_INPUT = {
  bseScripCode: "545048",
  tentativeListingDate: "2026-12-10",
  upperPriceBand: 100,
  symbol: "VRCL",
  isin: "INE0Q8001010",
};

const createTestService = (overrides = {}) =>
  createListingPriceCaptureService({
    fetchListingPrice: async () => ({
      openingPrice: 110,
    }),

    fetchHistoricalListingPrice: async () => ({
      listingDate: "2026-12-10",
      openingPrice: 96,
    }),

    nowProvider: () => new Date("2026-12-17T12:00:00+05:30"),

    ...overrides,
  });

// 1. Today's listing must use BSE Header API.
test("uses BSE Header API for today's listing", async () => {
  let historicalCalls = 0;

  const service = createTestService({
    fetchListingPrice: async (code, date) => {
      assert.equal(code, "545048");
      assert.equal(date instanceof Date, true);

      return { openingPrice: 110 };
    },

    fetchHistoricalListingPrice: async () => {
      historicalCalls++;
      return { listingDate: "2026-12-17", openingPrice: 110 };
    },
  });

  const result = await service.captureListingPrice({
    ...BASE_INPUT,
    tentativeListingDate: "2026-12-17",
  });

  assert.equal(result.captureSource, "BSE_SCRIP_HEADER");
  assert.equal(result.actualListingPrice, 110);
  assert.equal(historicalCalls, 0);
});

// 2. Past listing must use historical BhavCopy.
test("uses historical BhavCopy for past listing", async () => {
  let headerCalls = 0;

  const service = createTestService({
    fetchListingPrice: async () => {
      headerCalls++;
      return { openingPrice: 110 };
    },

    fetchHistoricalListingPrice: async (params) => {
      assert.deepEqual(params, {
        bseScripCode: "545048",
        tentativeListingDate: "2026-12-10",
        symbol: "VRCL",
        isin: "INE0Q8001010",
      });

      return {
        listingDate: "2026-12-10",
        openingPrice: 96,
      };
    },
  });

  const result = await service.captureListingPrice(BASE_INPUT);

  assert.equal(result.captureSource, "BSE_UDIFF_BHAVCOPY");
  assert.equal(result.actualListingPrice, 96);
  assert.equal(headerCalls, 0);
});

// 3. Future listing must be blocked.
test("blocks future listing dates", async () => {
  let apiCalls = 0;

  const service = createTestService({
    fetchListingPrice: async () => {
      apiCalls++;
      return { openingPrice: 100 };
    },

    fetchHistoricalListingPrice: async () => {
      apiCalls++;
      return { listingDate: "2026-12-18", openingPrice: 100 };
    },
  });

  await assert.rejects(
    service.captureListingPrice({
      ...BASE_INPUT,
      tentativeListingDate: "2026-12-18",
    }),
    /in the future/i,
  );

  assert.equal(apiCalls, 0);
});

// 4. Invalid ISIN must be rejected for historical capture.
test("rejects invalid ISIN for historical listing", async () => {
  const service = createTestService();

  await assert.rejects(
    service.captureListingPrice({
      ...BASE_INPUT,
      isin: "INVALID",
    }),
    /valid IPO ISIN/i,
  );
});

// 5. Historical listing date mismatch must be rejected.
test("rejects historical BhavCopy date mismatch", async () => {
  const service = createTestService({
    fetchHistoricalListingPrice: async () => ({
      listingDate: "2026-12-11",
      openingPrice: 96,
    }),
  });

  await assert.rejects(
    service.captureListingPrice(BASE_INPUT),
    /date mismatch/i,
  );
});

// 6. Historical failure must never fall back to live Header API.
test("does not fall back to Header API when historical capture fails", async () => {
  let headerCalls = 0;

  const service = createTestService({
    fetchListingPrice: async () => {
      headerCalls++;
      return { openingPrice: 110 };
    },

    fetchHistoricalListingPrice: async () => {
      throw new Error("Historical BhavCopy unavailable");
    },
  });

  await assert.rejects(
    service.captureListingPrice(BASE_INPUT),
    /Historical BhavCopy unavailable/,
  );

  assert.equal(headerCalls, 0);
});

test("allows historical capture when IPO symbol is missing", async () => {
  const service = createTestService({
    fetchHistoricalListingPrice: async (params) => {
      assert.equal(params.symbol, "");
      assert.equal(params.isin, "INE0Q8001010");

      return {
        listingDate: "2026-12-10",
        openingPrice: 96,
      };
    },
  });

  const result = await service.captureListingPrice({
    ...BASE_INPUT,
    symbol: "",
  });

  assert.equal(result.actualListingPrice, 96);
  assert.equal(result.captureSource, "BSE_UDIFF_BHAVCOPY");
});
