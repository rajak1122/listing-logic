const axios = require("axios");

const TEST = {
  scripCode: "545048",
  symbol: "VRCL",
  isin: "INE0Q8001010",
  listingDate: "2026-12-10",
  expectedOpeningPrice: 96,
};

const BSE_HEADERS = {
  Accept: "text/csv,text/plain,*/*",
  Origin: "https://www.bseindia.com",
  Referer: "https://www.bseindia.com/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
};

const parseCsv = (input) => {
  const text = String(input || "").replace(/^\uFEFF/, "");

  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") {
        i++;
      }

      row.push(field);

      if (row.some((value) => value.trim())) {
        rows.push(row);
      }

      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (quoted) {
    throw new Error("Malformed CSV: unmatched quote.");
  }

  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows;
};

const run = async () => {
  const dateKey = TEST.listingDate.replace(/-/g, "");

  const fileName = `BhavCopy_BSE_CM_0_0_0_${dateKey}_F_0000.CSV`;

  const url = `https://www.bseindia.com/download/BhavCopy/Equity/${fileName}`;

  console.log("\n[BSE HISTORICAL BHAVCOPY TEST]");
  console.log("Scrip:", TEST.scripCode);
  console.log("Listing date:", TEST.listingDate);
  console.log("URL:", url);

  const response = await axios.get(url, {
    headers: BSE_HEADERS,
    timeout: 30000,
    responseType: "text",
    validateStatus: () => true,
  });

  console.log("\nHTTP Status:", response.status);
  console.log("Content-Type:", response.headers["content-type"]);
  console.log("Downloaded length:", String(response.data || "").length);

  if (response.status !== 200) {
    throw new Error(`BSE download failed with HTTP ${response.status}.`);
  }

  const csvText = String(response.data || "");

  if (!csvText.trim() || csvText.trimStart().startsWith("<")) {
    throw new Error(
      `BSE did not return a usable CSV. Response: ${csvText.slice(0, 250)}`,
    );
  }

  const records = parseCsv(csvText);

  if (records.length < 2) {
    throw new Error("BhavCopy contains no data rows.");
  }

  const headers = records[0].map((header) => header.trim());

  const required = ["TradDt", "FinInstrmId", "ISIN", "TckrSymb", "OpnPric"];

  const missing = required.filter((column) => !headers.includes(column));

  if (missing.length) {
    throw new Error(
      `Unexpected BhavCopy schema. Missing: ${missing.join(", ")}. Available: ${headers.join(", ")}`,
    );
  }

  const columnIndex = Object.fromEntries(
    headers.map((header, index) => [header, index]),
  );

  const dataRows = records.slice(1).map((record) => {
    const result = {};

    for (const column of required) {
      result[column] = String(record[columnIndex[column]] ?? "").trim();
    }

    return result;
  });

  const dateRows = dataRows.filter((row) => row.TradDt === TEST.listingDate);

  const matchingRows = dateRows.filter(
    (row) =>
      row.FinInstrmId === TEST.scripCode &&
      row.ISIN === TEST.isin &&
      row.TckrSymb === TEST.symbol,
  );

  console.log("\nRows for requested date:", dateRows.length);
  console.log("Exact security matches:", matchingRows.length);

  if (matchingRows.length !== 1) {
    const candidates = dateRows.filter(
      (row) =>
        row.FinInstrmId === TEST.scripCode ||
        row.ISIN === TEST.isin ||
        row.TckrSymb === TEST.symbol,
    );

    console.log("\nCandidate rows:", candidates);

    throw new Error(
      "Could not identify exactly one matching BSE security row.",
    );
  }

  const matched = matchingRows[0];
  const openingPrice = Number(matched.OpnPric);

  if (!Number.isFinite(openingPrice) || openingPrice <= 0) {
    throw new Error("Invalid historical opening price.");
  }

  console.log("\n========== VERIFIED RESULT ==========");
  console.log("Trading date:", matched.TradDt);
  console.log("BSE Scrip Code:", matched.FinInstrmId);
  console.log("Symbol:", matched.TckrSymb);
  console.log("ISIN:", matched.ISIN);
  console.log("Opening Price: ₹", openingPrice);
  console.log("Expected cross-check: ₹", TEST.expectedOpeningPrice);
  console.log(
    "Cross-check:",
    openingPrice === TEST.expectedOpeningPrice ? "MATCH" : "DIFFERENT",
  );
  console.log("Source: BSE Equity UDiFF BhavCopy");
  console.log("=====================================\n");
};

run().catch((error) => {
  console.error("\n[BHAVCOPY TEST FAILED]", error.message);
  process.exitCode = 1;
});
