const { fetchBseListingDayPrice } = require("../bseListingPriceService");

const {
  fetchBseHistoricalListingPrice,
} = require("../bseHistoricalListingPriceService");

const { isValidListingPrice } = require("./dataMerge");

const { calculateListingGain } = require("./listingLifecycle");

// Get calendar date in IST.
// This avoids relying on the server's local timezone.
const getIstDateKey = (value) => {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid date provided.");
  }

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const dateParts = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
};

const createListingPriceCaptureService = ({
  fetchListingPrice = fetchBseListingDayPrice,
  fetchHistoricalListingPrice = fetchBseHistoricalListingPrice,
  nowProvider = () => new Date(),
} = {}) => {
  const captureListingPrice = async ({
    bseScripCode,
    tentativeListingDate,
    upperPriceBand,
    symbol,
    isin,
  }) => {
    // --------------------------------------
    // 1. Validate BSE Scrip Code
    // --------------------------------------

    const code = String(bseScripCode || "").trim();

    if (!/^\d{6}$/.test(code)) {
      throw new Error("Invalid BSE Scrip Code.");
    }

    // --------------------------------------
    // 2. Validate listing date
    // --------------------------------------

    if (!tentativeListingDate) {
      throw new Error("Valid IPO listing date is required.");
    }

    const listingDate = new Date(tentativeListingDate);

    if (Number.isNaN(listingDate.getTime())) {
      throw new Error("Valid IPO listing date is required.");
    }

    const listingDateKey = getIstDateKey(listingDate);
    const todayDateKey = getIstDateKey(nowProvider());

    // --------------------------------------
    // 3. Validate issue price
    // --------------------------------------

    if (!isValidListingPrice(upperPriceBand)) {
      throw new Error("Invalid IPO upper price band.");
    }

    // --------------------------------------
    // 4. Select BSE price source
    // --------------------------------------

    let listingData;
    let captureSource;

    if (listingDateKey > todayDateKey) {
      throw new Error(
        `Listing date ${listingDateKey} is in the future. Price capture is not allowed.`,
      );
    }

    if (listingDateKey < todayDateKey) {
      // Historical listing: use the exact day's UDiFF BhavCopy.

      const normalizedSymbol = String(symbol || "")
        .trim()
        .toUpperCase();
      const normalizedIsin = String(isin || "")
        .trim()
        .toUpperCase();

      if (normalizedIsin && !/^IN[A-Z0-9]{10}$/.test(normalizedIsin)) {
        throw new Error("Valid IPO ISIN is required when an ISIN is provided.");
      }

      listingData = await fetchHistoricalListingPrice({
        bseScripCode: code,
        tentativeListingDate: listingDateKey,
        symbol: normalizedSymbol,
        isin: normalizedIsin,
      });

      const returnedDateKey = listingData?.listingDate
        ? getIstDateKey(listingData.listingDate)
        : null;

      if (returnedDateKey !== listingDateKey) {
        throw new Error("Historical BSE BhavCopy listing date mismatch.");
      }

      captureSource = "BSE_UDIFF_BHAVCOPY";
    } else {
      // Today's listing: use the existing live BSE Header API.

      listingData = await fetchListingPrice(code, listingDate);

      captureSource = "BSE_SCRIP_HEADER";
    }

    // --------------------------------------
    // 5. Validate opening price
    // --------------------------------------

    const actualListingPrice = isValidListingPrice(listingData?.openingPrice)
      ? Number(listingData.openingPrice)
      : null;

    if (!isValidListingPrice(actualListingPrice)) {
      throw new Error("BSE opening price unavailable or invalid.");
    }

    // --------------------------------------
    // 6. Calculate listing gain
    // --------------------------------------

    const actualListingGain = calculateListingGain(
      actualListingPrice,
      upperPriceBand,
    );

    if (!Number.isFinite(actualListingGain)) {
      throw new Error("Unable to calculate listing gain.");
    }

    // --------------------------------------
    // 7. Return verified capture result
    // --------------------------------------

    return {
      bseScripCode: code,
      actualListingPrice,
      actualListingGain,
      captureMethod: "BSE_AUTO",
      captureSource,
      capturedAt: nowProvider(),
    };
  };

  return {
    captureListingPrice,
  };
};

const { captureListingPrice } = createListingPriceCaptureService();

module.exports = {
  createListingPriceCaptureService,
  captureListingPrice,
};
