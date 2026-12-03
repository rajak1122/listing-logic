const axios = require("axios");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  extractBseSubscriptionRows,
  parseBseSubscriptionRows,
  fetchBseFinalSubscription,
} = require("../src/services/scraperService");

test("unwraps lower-case table1 BSE payload and parses category multiples", () => {
  const payload = {
    table1: [
      {
        SRNo: "1",
        col2: "Qualified Institutional Buyers",
        col5: "3.25",
        Maxdt: "14-10-2026 17:00:00",
      },
      {
        SRNo: "2",
        col2: "Non-Institutional Buyers",
        col5: "7.40",
        Maxdt: "14-10-2026 17:00:00",
      },
      {
        SRNo: "3",
        col2: "Individual Investors",
        col5: "1.80",
        Maxdt: "14-10-2026 17:00:00",
      },
      { SRNo: "4", col2: "Total", col5: "4.02", Maxdt: "14-10-2026 17:00:00" },
    ],
  };
  const rows = extractBseSubscriptionRows(payload);
  assert.equal(rows.length, 4);
  assert.deepEqual(parseBseSubscriptionRows(rows), {
    qib: 3.25,
    nii: 7.4,
    retail: 1.8,
    total: 4.02,
    updatedAt: "14-10-2026 17:00:00",
  });
});

test("unwraps capitalized Table1 and handles named category/multiple fields", () => {
  const payload = {
    Table: [],
    Table1: [
      { Category: "QIB", SubscriptionMultiple: "5.12x" },
      { InvestorCategory: "NII / HNI", SubscriptionRate: "6.2 times" },
      {
        CategoryName: "Retail Individual Investors",
        SubscriptionMultiple: "2.01",
      },
      { Particulars: "Total Subscription", SubscriptionMultiple: "4.88" },
    ],
  };
  const rows = extractBseSubscriptionRows(payload);
  assert.equal(rows.length, 4);
  assert.deepEqual(parseBseSubscriptionRows(rows), {
    qib: 5.12,
    nii: 6.2,
    retail: 2.01,
    total: 4.88,
    updatedAt: null,
  });
});

test("accepts a top-level row array and does not require SRNo when category labels exist", () => {
  const rows = [
    { col2: "Qualified Institutional Buyers", col5: "3.5" },
    { col2: "Non Institutional Buyers", col5: "4.6" },
    { col2: "Retail Individual Investors", col5: "2.1" },
    { col2: "Total", col5: "3.9" },
  ];
  assert.deepEqual(parseBseSubscriptionRows(extractBseSubscriptionRows(rows)), {
    qib: 3.5,
    nii: 4.6,
    retail: 2.1,
    total: 3.9,
    updatedAt: null,
  });
});

test("returns null for payloads with no usable subscription multiples", () => {
  assert.deepEqual(
    extractBseSubscriptionRows({ data: { message: "no rows" } }),
    [],
  );
  assert.equal(parseBseSubscriptionRows([]), null);
  assert.equal(
    parseBseSubscriptionRows([{ col2: "Total", col5: "N/A" }]),
    null,
  );
});

const makeFinalSubscriptionPayload = (values) => {
  const categories = {
    qib: "Qualified Institutional Buyers",
    nii: "Non-Institutional Buyers",
    retail: "Individual Investors",
    total: "Total",
  };

  return {
    table1: Object.entries(categories)
      .filter(([key]) => Object.hasOwn(values, key))
      .map(([key, category], index) => ({
        SRNo: String(index + 1),
        col2: category,
        col5: String(values[key]),
        Maxdt: "02-12-2026 17:00:00",
      })),
  };
};

// ==========================================
// FINAL SUBSCRIPTION FETCH TESTS
// ==========================================

test("Final subscription: accepts a complete first endpoint snapshot", async (t) => {
  const payload = makeFinalSubscriptionPayload({
    qib: 10,
    nii: 8,
    retail: 3,
    total: 7,
  });

  let calls = 0;

  t.mock.method(axios, "get", async () => {
    calls++;
    return { data: payload };
  });

  const result = await fetchBseFinalSubscription("12345");

  assert.equal(calls, 1);
  assert.equal(result.qib, 10);
  assert.equal(result.nii, 8);
  assert.equal(result.retail, 3);
  assert.equal(result.total, 7);
  assert.equal(result.source, "BSE");
  assert.equal(result.sourceEndpoint, "current-category-demand");
});

test("Final subscription: uses second endpoint when first is incomplete", async (t) => {
  let calls = 0;

  t.mock.method(axios, "get", async () => {
    calls++;

    if (calls === 1) {
      return {
        data: makeFinalSubscriptionPayload({
          qib: 5,
          nii: 4,
          retail: 3,
        }),
      };
    }

    return {
      data: makeFinalSubscriptionPayload({
        qib: 20,
        nii: 15,
        retail: 10,
        total: 12,
      }),
    };
  });

  const result = await fetchBseFinalSubscription("12345");

  assert.equal(calls, 2);
  assert.equal(result.qib, 20);
  assert.equal(result.nii, 15);
  assert.equal(result.retail, 10);
  assert.equal(result.total, 12);
  assert.equal(result.sourceEndpoint, "cumulative-category-demand");
});

test("Final subscription: never combines partial endpoint snapshots", async (t) => {
  let calls = 0;

  t.mock.method(axios, "get", async () => {
    calls++;

    if (calls === 1) {
      return {
        data: makeFinalSubscriptionPayload({
          qib: 5,
          nii: 4,
        }),
      };
    }

    return {
      data: makeFinalSubscriptionPayload({
        retail: 3,
        total: 2,
      }),
    };
  });

  const result = await fetchBseFinalSubscription("12345");

  assert.equal(calls, 2);
  assert.equal(result, null);
});

test("Final subscription: genuine zero values are accepted", async (t) => {
  t.mock.method(axios, "get", async () => ({
    data: makeFinalSubscriptionPayload({
      qib: 0,
      nii: 0,
      retail: 0,
      total: 0,
    }),
  }));

  const result = await fetchBseFinalSubscription("12345");

  assert.equal(result.qib, 0);
  assert.equal(result.nii, 0);
  assert.equal(result.retail, 0);
  assert.equal(result.total, 0);
});

test("Final subscription: invalid IPO number skips network requests", async (t) => {
  let calls = 0;

  t.mock.method(axios, "get", async () => {
    calls++;
  });

  const result = await fetchBseFinalSubscription("");

  assert.equal(result, null);
  assert.equal(calls, 0);
});
