const axios = require("axios");

const BSE_HEADERS = {
  Accept: "text/csv,text/plain,*/*",
  Origin: "https://www.bseindia.com",
  Referer: "https://www.bseindia.com/",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
};

const getDateKey = (value) => {
  if (!value) {
    throw new Error("Valid historical listing date is required.");
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error("Invalid historical listing date.");
    }

    return value.toISOString().slice(0, 10);
  }

  const raw = String(value).trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);

  if (match) {
    const dateKey = `${match[1]}-${match[2]}-${match[3]}`;
    const parsed = new Date(`${dateKey}T00:00:00.000Z`);

    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== dateKey
    ) {
      throw new Error("Invalid historical listing date.");
    }

    return dateKey;
  }

  const parsed = new Date(raw);

  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid historical listing date.");
  }

  return parsed.toISOString().slice(0, 10);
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
    throw new Error("Malformed BSE BhavCopy CSV: unmatched quote.");
  }

  if (field || row.length) {
    row.push(field);

    if (row.some((value) => value.trim())) {
      rows.push(row);
    }
  }

  return rows;
};

const fetchBseHistoricalListingPrice = async ({
  bseScripCode,
  tentativeListingDate,
  symbol,
  isin,
}) => {
  const code = String(bseScripCode || "").trim();
  const expectedSymbol = String(symbol || "")
    .trim()
    .toUpperCase();
  const expectedIsin = String(isin || "")
    .trim()
    .toUpperCase();

  if (!/^\d{6}$/.test(code)) {
    throw new Error("Invalid BSE Scrip Code for historical capture.");
  }

  if (expectedIsin && !/^IN[A-Z0-9]{10}$/.test(expectedIsin)) {
    throw new Error("Invalid IPO ISIN for historical BhavCopy verification.");
  }

  const listingDateKey = getDateKey(tentativeListingDate);
  const dateDigits = listingDateKey.replace(/-/g, "");

  const fileName = `BhavCopy_BSE_CM_0_0_0_${dateDigits}_F_0000.CSV`;

  const url = `https://www.bseindia.com/download/BhavCopy/Equity/${fileName}`;

  const response = await axios.get(url, {
    headers: BSE_HEADERS,
    timeout: 30000,
    responseType: "text",
    validateStatus: () => true,
  });

  if (response.status !== 200) {
    throw new Error(
      `BSE historical BhavCopy download failed with HTTP ${response.status}.`,
    );
  }

  const csvText = String(response.data || "");

  if (!csvText.trim() || csvText.trimStart().startsWith("<")) {
    throw new Error("BSE did not return a usable historical BhavCopy CSV.");
  }

  const records = parseCsv(csvText);

  if (records.length < 2) {
    throw new Error("BSE historical BhavCopy contains no data rows.");
  }

  const headers = records[0].map((header) => header.trim());

  const requiredColumns = [
    "TradDt",
    "FinInstrmId",
    "ISIN",
    "TckrSymb",
    "OpnPric",
  ];

  const missingColumns = requiredColumns.filter(
    (column) => !headers.includes(column),
  );

  if (missingColumns.length) {
    throw new Error(
      `Unexpected BSE BhavCopy schema. Missing columns: ${missingColumns.join(", ")}.`,
    );
  }

  const columnIndex = Object.fromEntries(
    headers.map((header, index) => [header, index]),
  );

  const dataRows = records.slice(1).map((record) => {
    const result = {};

    for (const column of requiredColumns) {
      result[column] = String(record[columnIndex[column]] ?? "").trim();
    }

    return result;
  });

  const matchingRows = dataRows.filter(
    (row) =>
      row.TradDt === listingDateKey &&
      row.FinInstrmId === code &&
      (!expectedIsin || row.ISIN.toUpperCase() === expectedIsin) &&
      (!expectedSymbol || row.TckrSymb.toUpperCase() === expectedSymbol),
  );

  if (matchingRows.length !== 1) {
    throw new Error(
      `Expected exactly one BSE BhavCopy match for ${code} / ${expectedSymbol} / ${expectedIsin} on ${listingDateKey}; found ${matchingRows.length}.`,
    );
  }

  const matched = matchingRows[0];
  const openingPrice = Number(matched.OpnPric);

  if (!Number.isFinite(openingPrice) || openingPrice <= 0) {
    throw new Error("Invalid historical BSE opening price.");
  }

  return {
    listingDate: listingDateKey,
    openingPrice,
    source: "BSE_UDIFF_BHAVCOPY",
  };
};

module.exports = {
  fetchBseHistoricalListingPrice,
};
