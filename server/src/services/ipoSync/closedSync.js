const Ipo = require("../../models/Ipo");

const {
  fetchOpenIpos,
  fetchBseIpoList,
  normalizeCompanyName,
} = require("../scraperService");
const { parseSourceDate } = require("./dateUtils");
const { fetchCompanyFinancialsWithFallback } = require("./financialService");
const {
  parseGmpValue,
  mergeFinancialSnapshot,
  mergeFinancialHistory,
} = require("./dataMerge");
const { promoteToListedIfComplete } = require("./listingLifecycle");

const syncClosedIposData = async () => {
  // LISTED is terminal: no repeated GMP/subscription/financial sync for it.
  // Only CLOSED IPOs remain eligible for listing-result completion and retries.
  const closedIpos = await Ipo.find({ status: "CLOSED" });
  if (!closedIpos.length) {
    console.log("[Sync] No CLOSED IPOs awaiting listing results");
    return 0;
  }

  // Fetch broad live sources only when there are CLOSED records to process.
  const [liveIpos, bseIpos] = await Promise.all([
    fetchOpenIpos(),
    fetchBseIpoList(),
  ]);

  let updatedCount = 0;

  // --------------------------------
  // 3. Process CLOSED IPOs
  // --------------------------------
  for (const ipo of closedIpos) {
    // Recover any record where price/gain persisted but status transition did not.
    if (await promoteToListedIfComplete(ipo)) {
      console.log(
        `[Sync Skip] ${ipo.companyName}: listing result already complete`,
      );
      continue;
    }

    // Match the IPO with ScriptTick using normalized company names.
    const normalizedCompanyName = normalizeCompanyName(ipo.companyName);

    const matchingScriptTickIpo = liveIpos.find(
      (item) =>
        normalizeCompanyName(item.companyName) === normalizedCompanyName,
    );

    let chittorgarhListingDate = null;

    // Backfill historical financials once for closed IPOs still awaiting a listing result.
    // Failed/empty lookups are retried no more than once every 7 days.
    const lastFinancialAttempt = ipo.financialHistoryLastSynced
      ? new Date(ipo.financialHistoryLastSynced).getTime()
      : 0;
    const retryWindowMs = 7 * 24 * 60 * 60 * 1000;
    const currentHistory = Array.isArray(ipo.financialHistory)
      ? ipo.financialHistory
      : [];
    const historyMissing = currentHistory.length === 0;
    const epsMissing =
      ipo.financials?.eps === null || ipo.financials?.eps === undefined;
    const fallbackMetricsMissing = currentHistory.some(
      (row) =>
        row &&
        (row.revenueFromOperations === null ||
          row.revenueFromOperations === undefined ||
          row.eps === null ||
          row.eps === undefined),
    );
    const shouldFetchFinancials =
      (historyMissing || epsMissing || fallbackMetricsMissing) &&
      (!lastFinancialAttempt ||
        Date.now() - lastFinancialAttempt >= retryWindowMs);

    if (shouldFetchFinancials) {
      const result = await fetchCompanyFinancialsWithFallback(
        ipo.symbol || ipo.companyName,
        ipo.companyName,
      );
      chittorgarhListingDate = parseSourceDate(result?.tentativeListingDate);
      const fetchedHistory = Array.isArray(result?.financialHistory)
        ? result.financialHistory
        : [];
      const mergedHistory = mergeFinancialHistory(
        ipo.financialHistory,
        fetchedHistory,
      );
      const mergedSnapshot = mergeFinancialSnapshot(
        ipo.financials,
        result?.financials,
      );
      const hasSnapshotData = Object.values(result?.financials || {}).some(
        (value) => value !== null && value !== undefined,
      );

      if (fetchedHistory.length || hasSnapshotData) {
        const update = {
          financials: mergedSnapshot,
          financialHistory: mergedHistory,
          financialHistoryLastSynced: new Date(),
          lastSynced: new Date(),
        };
        if (
          !ipo.issueSizeCr &&
          result?.issueSizeCr !== null &&
          result?.issueSizeCr !== undefined
        ) {
          update.issueSizeCr = result.issueSizeCr;
        }

        await Ipo.findOneAndUpdate({ _id: ipo._id }, update, {
          returnDocument: "after",
          runValidators: true,
        });
        updatedCount++;
        console.log(
          `[Company Quality] ${ipo.companyName}: saved ${mergedHistory.length} historical periods`,
        );
      } else {
        await Ipo.findOneAndUpdate(
          { _id: ipo._id },
          { financialHistoryLastSynced: new Date() },
          { returnDocument: "after", runValidators: true },
        );
        console.warn(
          `[Company Quality] No Chittorgarh history returned for ${ipo.companyName}`,
        );
      }
    }

    // Save listing date independently of financial data availability.
    if (!ipo.tentativeListingDate) {
      const scriptTickListingDate = parseSourceDate(
        matchingScriptTickIpo?.dates?.listing,
      );

      // Primary: Chittorgarh
      // Fallback: ScriptTick
      const resolvedListingDate =
        chittorgarhListingDate || scriptTickListingDate;

      const listingDateSource = chittorgarhListingDate
        ? "Chittorgarh"
        : scriptTickListingDate
          ? "ScriptTick"
          : null;

      if (resolvedListingDate) {
        const dateUpdate = await Ipo.updateOne(
          {
            _id: ipo._id,
            status: "CLOSED",
            tentativeListingDate: null,
          },
          {
            $set: {
              tentativeListingDate: resolvedListingDate,
            },
          },
        );

        if (dateUpdate.modifiedCount > 0) {
          updatedCount++;

          console.log(
            `[Listing Date Sync] ${ipo.companyName} → ${resolvedListingDate.toISOString()} (${listingDateSource})`,
          );
        }
      }
    }

    // --------------------------------
    // 3A. Update current GMP if ScriptTick match exists
    // --------------------------------
    if (matchingScriptTickIpo) {
      const parsedGmp = parseGmpValue(matchingScriptTickIpo.gmp);
      const gmpUpdate = {
        lastSynced: new Date(),
      };

      // Only overwrite the stored GMP when a usable numeric value arrives.
      // A genuine 0 is valid and must be preserved as zero.
      if (Number.isFinite(parsedGmp)) {
        gmpUpdate.gmpData = parsedGmp;
      }

      await Ipo.findOneAndUpdate({ _id: ipo._id }, gmpUpdate, {
        returnDocument: "after",
        runValidators: true,
      });

      updatedCount++;
    }
  }
  return updatedCount;
};

module.exports = { syncClosedIposData };
