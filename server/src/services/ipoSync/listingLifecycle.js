const Ipo = require("../../models/Ipo");

const { isFiniteNumericValue, isValidListingPrice } = require("./dataMerge");

const RETRY_INTERVAL_MS = 10 * 60 * 1000;

const getNextRetryAt = (date = new Date()) => {
  return new Date(
    (Math.floor(date.getTime() / RETRY_INTERVAL_MS) + 1) * RETRY_INTERVAL_MS,
  );
};

const IST_OFFSET_MS = 330 * 60 * 1000;

const getIstDeadline = (sourceDate, hour, minute = 0) => {
  if (!sourceDate) return null;

  const date = new Date(sourceDate);

  if (Number.isNaN(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  const timestamp =
    Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      hour,
      minute,
    ) - IST_OFFSET_MS;

  return new Date(timestamp);
};

const isListingPriceRetryWindowOpen = (date = new Date()) => {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );

  return hour >= 10;
};

const calculateListingGain = (listingPrice, issuePrice) => {
  if (!isValidListingPrice(listingPrice) || !isValidListingPrice(issuePrice))
    return null;
  return (
    ((Number(listingPrice) - Number(issuePrice)) / Number(issuePrice)) * 100
  );
};

const hasCompleteListingResult = (ipo) =>
  isValidListingPrice(ipo?.actualListingPrice) &&
  isFiniteNumericValue(ipo?.actualListingGain);

// Promote only when an actual listing price and a numeric gain are both stored.
// A 0% or negative listing gain is still a valid completed listing result.
const promoteToListedIfComplete = async (ipo) => {
  if (!ipo) return false;
  if (ipo.status === "LISTED") return true;

  if (!isValidListingPrice(ipo.actualListingPrice)) return false;

  const computedGain = calculateListingGain(
    ipo.actualListingPrice,
    ipo.upperPriceBand,
  );
  const actualListingGain = isFiniteNumericValue(ipo.actualListingGain)
    ? Number(ipo.actualListingGain)
    : computedGain;

  if (!isFiniteNumericValue(actualListingGain)) return false;

  await Ipo.findOneAndUpdate(
    { _id: ipo._id },
    {
      status: "LISTED",
      actualListingGain,
      updatedAt: new Date(),
    },
    { returnDocument: "after", runValidators: true },
  );

  console.log(
    `[Status Update] ${ipo.companyName} → LISTED (opening ₹${Number(ipo.actualListingPrice)}, gain ${Number(actualListingGain).toFixed(2)}%)`,
  );
  return true;
};

module.exports = {
  calculateListingGain,
  hasCompleteListingResult,
  promoteToListedIfComplete,
  getNextRetryAt,
  getIstDeadline,
  isListingPriceRetryWindowOpen,
};
