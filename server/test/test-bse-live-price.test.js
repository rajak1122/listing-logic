const scripCode = "545031";

const getBseListingPrice = async (code) => {
  const url =
    `https://api.bseindia.com/BseIndiaAPI/api/getScripHeaderData/w` +
    `?Debtflag=&scripcode=${encodeURIComponent(code)}&seriesid=`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "en-US,en;q=0.9",
      Origin: "https://www.bseindia.com",
      Referer: "https://www.bseindia.com/",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(15000),
  });

  console.log("HTTP STATUS:", response.status);

  if (!response.ok) {
    throw new Error(`BSE API returned ${response.status}`);
  }

  const data = await response.json();

  console.log("\nRAW BSE RESPONSE:");
  console.dir(data, { depth: null });

  const header = data?.Header;

  if (!header) {
    throw new Error("BSE response does not contain Header");
  }

  const parsePrice = (value) => {
    if (value == null || value === "") return null;

    const number = Number(String(value).replace(/,/g, ""));

    return Number.isFinite(number) && number > 0 ? number : null;
  };

  const result = {
    scripCode: String(code),
    open: parsePrice(header.Open),
    high: parsePrice(header.High),
    low: parsePrice(header.Low),
    previousClose: parsePrice(header.PrevClose),
    ltp: parsePrice(header.LTP),
    asOn: header.Ason || null,
  };

  console.log("\nPARSED BSE PRICE DATA:");
  console.table([result]);

  return result;
};

(async () => {
  try {
    await getBseListingPrice(scripCode);
  } catch (error) {
    console.error("\nBSE PRICE TEST FAILED:", error.message);
  }
})();
