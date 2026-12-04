const axios = require("axios");

const runTest = async () => {
  const startedAt = Date.now();

  try {
    const response = await axios.get(
      "https://api.bseindia.com/BseIndiaAPI/api/PeerSmartSearch/w",
      {
        params: {
          Type: "SS",
          text: "Crystal Crop Protection",
        },
        timeout: 15000,
        insecureHTTPParser: true,
        headers: {
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "en-US,en;q=0.9",
          Origin: "https://www.bseindia.com",
          Referer: "https://www.bseindia.com/",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36",
        },
        validateStatus: () => true,
      },
    );

    const body =
      typeof response.data === "string"
        ? response.data
        : JSON.stringify(response.data ?? "");

    console.log({
      environment: "LOCALHOST",
      upstreamStatus: response.status,
      contentType: response.headers["content-type"],
      responseTimeMs: Date.now() - startedAt,
      responseLength: body.length,
      responsePreview: body.slice(0, 500),
    });
  } catch (error) {
    console.error({
      environment: "LOCALHOST",
      errorCode: error.code,
      errorMessage: error.message,
      responseStatus: error.response?.status,
    });
  }
};

runTest();
