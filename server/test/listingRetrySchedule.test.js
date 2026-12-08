const test = require("node:test");
const assert = require("node:assert/strict");

const { getNextRetryAt } = require("../src/services/ipoSync/listingLifecycle");

test("09:01:33 retry aligns to 09:10", () => {
  const result = getNextRetryAt(new Date("2026-12-08T03:31:33.000Z"));
  assert.equal(result.toISOString(), "2026-12-08T03:40:00.000Z");
});

test("09:11:33 retry aligns to 09:20", () => {
  const result = getNextRetryAt(new Date("2026-12-08T03:41:33.000Z"));
  assert.equal(result.toISOString(), "2026-12-08T03:50:00.000Z");
});

test("09:29:10 retry aligns to 09:30", () => {
  const result = getNextRetryAt(new Date("2026-12-08T03:59:10.000Z"));
  assert.equal(result.toISOString(), "2026-12-08T04:00:00.000Z");
});

test("09:56 retry aligns to 10:00", () => {
  const result = getNextRetryAt(new Date("2026-12-08T04:26:00.000Z"));
  assert.equal(result.toISOString(), "2026-12-08T04:30:00.000Z");
});

const { isListingPriceRetryWindowOpen } = require("../src/services/ipoSync/listingLifecycle");

test("listing price window stays closed before 10 AM IST", () => {
  const result = isListingPriceRetryWindowOpen(
    new Date("2026-12-08T04:29:00.000Z"),
  );

  assert.equal(result, false);
});

test("listing price window opens at 10 AM IST", () => {
  const result = isListingPriceRetryWindowOpen(
    new Date("2026-12-08T04:30:00.000Z"),
  );

  assert.equal(result, true);
});