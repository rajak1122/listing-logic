const Ipo = require("../../models/Ipo");

const { fetchBseSecurityCode } = require("../scraperService");

const { fetchBseListingDayPrice } = require("../bseListingPriceService");

const { isValidListingPrice } = require("./dataMerge");

const {
  calculateListingGain,
  getNextRetryAt,
  scheduleBseSecurityRetry,
  scheduleListingPriceRetry,
  isListingPriceRetryWindowOpen,
} = require("./listingLifecycle");

const createListingRetryService = ({
  IpoModel = Ipo,
  fetchSecurityCode = fetchBseSecurityCode,
  fetchListingPrice = fetchBseListingDayPrice,
  nowProvider = () => new Date(),
  scheduleSecurityRetry = scheduleBseSecurityRetry,
  schedulePriceRetry = scheduleListingPriceRetry,
  isPriceWindowOpen = isListingPriceRetryWindowOpen,
} = {}) => {
  const isRetryDue = (retryAt, now) => {
    if (!retryAt) return true;

    const timestamp = new Date(retryAt).getTime();

    return !Number.isFinite(timestamp) || timestamp <= now.getTime();
  };

  const processDueListingRetries = async () => {
    const now = nowProvider();
    const eligibleIpos = await IpoModel.find({
      status: { $ne: "LISTED" },
      tentativeListingDate: { $lte: now },
      upperPriceBand: { $gt: 0 },
      $or: [
        { actualListingPrice: null },
        { actualListingPrice: { $exists: false } },
        { actualListingPrice: { $lte: 0 } },
      ],
    }).lean();

    const result = {
      checked: eligibleIpos.length,
      securityCodeAttempts: 0,
      securityCodesFound: 0,
      priceAttempts: 0,
      listed: 0,
      securityRetriesScheduled: 0,
      priceRetriesScheduled: 0,
      skippedBefore10AM: 0,
    };

    if (!eligibleIpos.length) {
      return result;
    }

    const priceWindowOpen = isPriceWindowOpen(now);

    for (const ipo of eligibleIpos) {
      let bseScripCode = String(ipo.bseScripCode || "").trim();

      // --------------------------------
      // 1. Discover missing BSE security code
      // --------------------------------

      if (
        !/^\d{6}$/.test(bseScripCode) &&
        isRetryDue(ipo.nextBseSecurityRetryAt, now)
      ) {
        result.securityCodeAttempts++;

        try {
          const discoveredCode = await fetchSecurityCode(ipo.companyName, {
            symbol: ipo.symbol,
            isin: ipo.isin,
          });

          const validCode = String(discoveredCode || "").trim();

          if (/^\d{6}$/.test(validCode)) {
            bseScripCode = validCode;

            await IpoModel.findOneAndUpdate(
              { _id: ipo._id, status: { $ne: "LISTED" } },
              {
                $set: {
                  bseScripCode: validCode,
                  nextBseSecurityRetryAt: null,
                  // Clear legacy retry timestamps from the old shared field.
                  nextListingRetryAt: null,
                  updatedAt: new Date(),
                },
              },
              { runValidators: true },
            );

            result.securityCodesFound++;

            console.log(
              `[BSE SECURITY SAVED] ${ipo.companyName} → ${validCode}`,
            );
          } else {
            await scheduleSecurityRetry(
              ipo,
              "BSE security code not available or ambiguous",
            );

            result.securityRetriesScheduled++;
            continue;
          }
        } catch (error) {
          console.error(
            `[BSE SECURITY ERROR] ${ipo.companyName}: ${error.message}`,
          );

          await scheduleSecurityRetry(
            ipo,
            `Security lookup failed: ${error.message}`,
          );

          result.securityRetriesScheduled++;
          continue;
        }
      }

      // --------------------------------
      // 2. Listing price is strictly gated until 10 AM IST
      // --------------------------------

      if (!priceWindowOpen) {
        result.skippedBefore10AM++;

        // Remove any legacy retry time created by the old retry system.
        // This makes the first permitted attempt eligible at 10 AM.
        if (ipo.nextListingRetryAt) {
          await Ipo.updateOne(
            { _id: ipo._id, status: { $ne: "LISTED" } },
            { $set: { nextListingRetryAt: null } },
          );
        }

        continue;
      }

      if (!/^\d{6}$/.test(bseScripCode)) {
        continue;
      }

      if (!isRetryDue(ipo.nextListingRetryAt, now)) {
        continue;
      }

      // --------------------------------
      // 3. Fetch listing-day opening price
      // --------------------------------

      result.priceAttempts++;

      try {
        const listingData = await fetchListingPrice(
          bseScripCode,
          ipo.tentativeListingDate,
        );

        const actualListingPrice = isValidListingPrice(
          listingData?.openingPrice,
        )
          ? Number(listingData.openingPrice)
          : null;

        const actualListingGain = actualListingPrice
          ? calculateListingGain(actualListingPrice, ipo.upperPriceBand)
          : null;

        if (
          !isValidListingPrice(actualListingPrice) ||
          !Number.isFinite(actualListingGain)
        ) {
          throw new Error(
            "BSE opening price or calculated listing gain is invalid",
          );
        }

        await IpoModel.findOneAndUpdate(
          { _id: ipo._id, status: { $ne: "LISTED" } },
          {
            $set: {
              bseScripCode,
              actualListingPrice,
              actualListingGain,
              status: "LISTED",
              nextBseSecurityRetryAt: null,
              nextListingRetryAt: null,
              lastSynced: new Date(),
              updatedAt: new Date(),
            },
          },
          { runValidators: true },
        );

        result.listed++;

        console.log(
          `[LISTING COMPLETE] ${ipo.companyName} → LISTED | Opening ₹${actualListingPrice} | Gain ${actualListingGain.toFixed(2)}%`,
        );
      } catch (error) {
        console.warn(
          `[LISTING PRICE RETRY] ${ipo.companyName}: ${error.message}`,
        );

        await schedulePriceRetry(
          ipo,
          `BSE listing price unavailable: ${error.message}`,
        );

        result.priceRetriesScheduled++;
      }
    }

    console.log("[Listing Retry Processor] Completed:", result);

    return result;
  };
  return {
    processDueListingRetries,
  };
};

const { processDueListingRetries } = createListingRetryService();

module.exports = {
  createListingRetryService,
  processDueListingRetries,
};
