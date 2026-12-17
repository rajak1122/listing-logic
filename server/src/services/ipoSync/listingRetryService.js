const Ipo = require("../../models/Ipo");

const { fetchBseSecurityCode } = require("../scraperService");

const { fetchBseListingDayPrice } = require("../bseListingPriceService");

const { isValidListingPrice } = require("./dataMerge");

const {
  calculateListingGain,
  getNextRetryAt,
  getIstDeadline,
  isListingPriceRetryWindowOpen,
} = require("./listingLifecycle");

const operationalIssueService = require("../operationalIssueService");

const createListingRetryService = ({
  IpoModel = Ipo,
  issueService = operationalIssueService,
  fetchSecurityCode = fetchBseSecurityCode,
  fetchListingPrice = fetchBseListingDayPrice,
  nowProvider = () => new Date(),
  isPriceWindowOpen = isListingPriceRetryWindowOpen,
} = {}) => {
  const canAttemptIssue = async ({ ipoId, issueType, now }) => {
    const issue = await issueService.findIssue({
      ipoId,
      issueType,
    });

    // First attempt: no previous issue exists.
    if (!issue) return true;

    // Admin-owned or already-resolved issues must not retry.
    if (issue.status !== "RETRYING") return false;

    const nextRetryAt = issue.nextRetryAt
      ? new Date(issue.nextRetryAt).getTime()
      : NaN;

    const retryWindowEndsAt = issue.retryWindowEndsAt
      ? new Date(issue.retryWindowEndsAt).getTime()
      : NaN;

    return (
      Number.isFinite(nextRetryAt) &&
      Number.isFinite(retryWindowEndsAt) &&
      nextRetryAt <= now.getTime() &&
      retryWindowEndsAt >= now.getTime()
    );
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

      const securityRetryDeadline = getIstDeadline(
        ipo.tentativeListingDate,
        11,
      );

      if (
        !/^\d{6}$/.test(bseScripCode) &&
        securityRetryDeadline &&
        now <= securityRetryDeadline
      ) {
        const canRetrySecurity = await canAttemptIssue({
          ipoId: ipo._id,
          issueType: "BSE_SECURITY_CODE",
          now,
        });

        if (canRetrySecurity) {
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
                    updatedAt: nowProvider(),
                  },
                },
                { runValidators: true },
              );

              await issueService.markResolved({
                ipoId: ipo._id,
                issueType: "BSE_SECURITY_CODE",
                resolutionNote: "BSE security code discovered successfully.",
              });

              result.securityCodesFound++;

              console.log(
                `[BSE SECURITY SAVED] ${ipo.companyName} → ${validCode}`,
              );
            } else {
              await issueService.recordFailure({
                ipoId: ipo._id,
                issueType: "BSE_SECURITY_CODE",
                error: "BSE security code not available or ambiguous.",
                nextRetryAt: getNextRetryAt(now),
                retryWindowEndsAt: securityRetryDeadline,
              });

              result.securityRetriesScheduled++;
              continue;
            }
          } catch (error) {
            console.error(
              `[BSE SECURITY ERROR] ${ipo.companyName}: ${error.message}`,
            );

            await issueService.recordFailure({
              ipoId: ipo._id,
              issueType: "BSE_SECURITY_CODE",
              error,
              nextRetryAt: getNextRetryAt(now),
              retryWindowEndsAt: securityRetryDeadline,
            });

            result.securityRetriesScheduled++;
            continue;
          }
        } else {
          // Wait for the next retry time or stop when Admin owns the issue.
          if (!/^\d{6}$/.test(bseScripCode)) {
            continue;
          }
        }
      }

      // --------------------------------
      // 2. Listing price retry using operational issues
      // --------------------------------

      const priceRetryDeadline = getIstDeadline(ipo.tentativeListingDate, 11);

      if (!priceWindowOpen || !priceRetryDeadline || now > priceRetryDeadline) {
        if (!priceWindowOpen) {
          result.skippedBefore10AM++;
        }

        continue;
      }

      if (!/^\d{6}$/.test(bseScripCode)) {
        continue;
      }

      const canRetryPrice = await canAttemptIssue({
        ipoId: ipo._id,
        issueType: "LISTING_PRICE",
        now,
      });

      if (!canRetryPrice) {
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

        const updatedIpo = await IpoModel.findOneAndUpdate(
          { _id: ipo._id, status: { $ne: "LISTED" } },
          {
            $set: {
              bseScripCode,
              actualListingPrice,
              actualListingGain,
              status: "LISTED",
              lastSynced: nowProvider(),
              updatedAt: nowProvider(),
            },
          },
          {
            returnDocument: "after",
            runValidators: true,
          },
        );

        if (!updatedIpo) {
          continue;
        }

        await issueService.markResolved({
          ipoId: ipo._id,
          issueType: "LISTING_PRICE",
          resolutionNote: "BSE listing price captured successfully.",
        });

        result.listed++;

        console.log(
          `[LISTING COMPLETE] ${ipo.companyName} → LISTED | Opening ₹${actualListingPrice} | Gain ${actualListingGain.toFixed(2)}%`,
        );
      } catch (error) {
        console.warn(
          `[LISTING PRICE RETRY] ${ipo.companyName}: ${error.message}`,
        );

        await issueService.recordFailure({
          ipoId: ipo._id,
          issueType: "LISTING_PRICE",
          error,
          nextRetryAt: getNextRetryAt(now),
          retryWindowEndsAt: priceRetryDeadline,
        });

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
