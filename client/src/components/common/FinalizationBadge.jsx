import { useEffect, useState } from "react";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONITORING_LEAD_MS = 90 * 60 * 1000;

const getIpoClosingAt = (closeDate, closingTime = "17:00") => {
  if (!closeDate) return null;

  const parsedDate = new Date(closeDate);

  if (Number.isNaN(parsedDate.getTime())) return null;

  const [hours, minutes] = String(closingTime).split(":").map(Number);

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }

  // closeDate represents the end of its IST calendar day.
  const istDate = new Date(parsedDate.getTime() + IST_OFFSET_MS);

  const closingTimestamp =
    Date.UTC(
      istDate.getUTCFullYear(),
      istDate.getUTCMonth(),
      istDate.getUTCDate(),
      hours,
      minutes,
    ) - IST_OFFSET_MS;

  return closingTimestamp;
};

const shouldShowFinalizing = (ipo, now) => {
  if (!ipo) return false;

  const status = String(ipo.status || "").toUpperCase();

  if (!["ACTIVE", "CLOSED", "LISTED"].includes(status)) {
    return false;
  }

  if (ipo.finalizationStatus === "COMPLETED") {
    return false;
  }

  if (ipo.finalizationStatus === "PENDING") {
    return true;
  }

  const closingAt = getIpoClosingAt(ipo.closeDate, ipo.closingTime || "17:00");

  if (!closingAt) return false;

  return now >= closingAt - MONITORING_LEAD_MS;
};

const FinalizationBadge = ({ ipo }) => {
  const [now, setNow] = useState(() => Date.now());
  const [showInfo, setShowInfo] = useState(false);

  // Refresh the time check while the page is open.
  useEffect(() => {
    const intervalId = setInterval(() => {
      setNow(Date.now());
    }, 30_000);

    return () => clearInterval(intervalId);
  }, []);

  if (!shouldShowFinalizing(ipo, now)) {
    return null;
  }

  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setShowInfo(true)}
      onMouseLeave={() => setShowInfo(false)}
    >
      <button
        type="button"
        aria-describedby="finalization-tooltip"
        onFocus={() => setShowInfo(true)}
        onBlur={() => setShowInfo(false)}
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-amber-300 hover:bg-amber-500/20 transition-colors cursor-help"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
        FINALIZING
      </button>

      <div
        id="finalization-tooltip"
        role="tooltip"
        className={`absolute left-0 top-full z-50 mt-2 w-64 sm:w-72 rounded-xl border border-amber-400/20 bg-slate-900 p-3 shadow-xl transition-opacity duration-150 ${
          showInfo ? "visible opacity-100" : "invisible opacity-0"
        }`}
      >
        <p className="text-xs font-semibold text-amber-300">
          Final subscription verification
        </p>

        <p className="mt-2 text-xs leading-5 text-slate-300">
          ListingLogic is checking the latest BSE subscription figures at
          scheduled checkpoints.
        </p>

        <p className="mt-2 text-xs leading-5 text-slate-400">
          Only complete QIB, NII, Retail and Overall figures are saved for the
          closing analysis.
        </p>

        <p className="mt-2 text-xs leading-5 text-slate-300">
          If the final closing fetch is incomplete, the system retries every 10
          minutes until a complete snapshot is captured.
        </p>
      </div>
    </div>
  );
};

export default FinalizationBadge;
