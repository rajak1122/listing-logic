const { fetchBseSecurityCode } = require("../src/services/scraperService");

(async () => {
  const code = await fetchBseSecurityCode(
    "Crystal Crop Protection",
    {
      isin: "INE101P01016",
      symbol: "CRYSTALCP",
    }
  );

  console.log("FINAL BSE SECURITY CODE:", code);
})();