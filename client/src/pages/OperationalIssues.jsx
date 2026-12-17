import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { createPortal } from "react-dom";
import {
  FiAlertCircle,
  FiActivity,
  FiCheckCircle,
  FiClock,
  FiRefreshCw,
  FiSearch,
  FiX,
  FiLoader,
  FiShield,
  FiExternalLink,
} from "react-icons/fi";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const formatDate = (value) => {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatIssueType = (type) => type?.replaceAll("_", " ") || "Unknown issue";

const StatusBadge = ({ status }) => {
  const styles = {
    RETRYING: "bg-amber-400/10 border-amber-400/20 text-amber-300",
    NEEDS_ADMIN: "bg-red-400/10 border-red-400/20 text-red-400",
    RESOLVED: "bg-emerald-400/10 border-emerald-400/20 text-emerald-400",
    CAPTURING: "bg-blue-400/10 border-blue-400/20 text-blue-300",
    RETRY_AVAILABLE: "bg-amber-400/10 border-amber-400/20 text-amber-300",
    MANUAL_REQUIRED: "bg-red-400/10 border-red-400/20 text-red-400",
    CAPTURED: "bg-emerald-400/10 border-emerald-400/20 text-emerald-400",
    MANUALLY_RESOLVED:
      "bg-emerald-400/10 border-emerald-400/20 text-emerald-400",
    RUNNING: "bg-blue-400/10 border-blue-400/20 text-blue-300",
    FAILED: "bg-red-400/10 border-red-400/20 text-red-400",
    SUCCEEDED: "bg-emerald-400/10 border-emerald-400/20 text-emerald-400",
  };

  return (
    <span
      className={`inline-flex items-center px-2.5 py-1 rounded-full border text-[10px] font-semibold tracking-wide ${
        styles[status] || "bg-white/5 border-white/10 text-slate-400"
      }`}
    >
      {status?.replaceAll("_", " ") || "UNKNOWN"}
    </span>
  );
};

const StatCard = ({ label, value, icon: Icon, accent }) => (
  <div className="glass-card p-5">
    <div className="flex justify-between items-center gap-3">
      <div>
        <p className="text-xs text-slate-400">{label}</p>
        <p className="text-2xl font-bold text-white mt-2 tabular-nums">
          {value}
        </p>
      </div>

      <div
        className={`w-11 h-11 rounded-xl border flex items-center justify-center ${accent}`}
      >
        <Icon className="text-xl" />
      </div>
    </div>
  </div>
);

const OperationalIssues = () => {
  const { user } = useAuth();

  const [issues, setIssues] = useState([]);
  const [resolvedCount, setResolvedCount] = useState(0);
  const [selectedIssue, setSelectedIssue] = useState(null);

  const [statusFilter, setStatusFilter] = useState("OPEN");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [resolving, setResolving] = useState(false);

  const [resolutionNote, setResolutionNote] = useState("");
  const [bseScripCode, setBseScripCode] = useState("");
  const [isin, setIsin] = useState("");
  const [qib, setQib] = useState("");
  const [nii, setNii] = useState("");
  const [rii, setRii] = useState("");
  const [overallSubscriptionRate, setOverallSubscriptionRate] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [listingRecoveries, setListingRecoveries] = useState([]);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [retryingRecoveryId, setRetryingRecoveryId] = useState("");

  // ==========================================
  // AUTHENTICATED API HELPER
  // ==========================================

  const apiRequest = useCallback(
    async (endpoint, options = {}) => {
      if (!user) {
        throw new Error("Authentication required.");
      }

      const idToken = await user.getIdToken();

      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${idToken}`,
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...options.headers,
        },
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const requestError = new Error(data.message || "Something went wrong.");

        requestError.status = response.status;
        throw requestError;
      }

      return data;
    },
    [user],
  );

  // ==========================================
  // LOAD OPERATIONAL ISSUES
  // ==========================================

  const loadIssues = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      // Active issue query
      const params = new URLSearchParams({
        limit: "100",
      });

      if (statusFilter !== "OPEN") {
        params.set("status", statusFilter);
      }

      if (typeFilter !== "ALL") {
        params.set("issueType", typeFilter);
      }

      // Resolved issue query
      const resolvedParams = new URLSearchParams({
        status: "RESOLVED",
        limit: "100",
      });

      if (typeFilter !== "ALL") {
        resolvedParams.set("issueType", typeFilter);
      }

      // Fetch both responses before accessing either one.
      const [response, resolvedResponse] = await Promise.all([
        apiRequest(`/api/admins/operational-issues?${params.toString()}`),
        apiRequest(
          `/api/admins/operational-issues?${resolvedParams.toString()}`,
        ),
      ]);

      setIssues(response.data || []);

      // Count unique IPOs, not individual resolved issues.
      const resolvedIpoIds = new Set(
        (resolvedResponse.data || [])
          .map((issue) => {
            const ipoId = issue.ipoId;

            return typeof ipoId === "object" ? ipoId?._id : ipoId;
          })
          .filter(Boolean)
          .map(String),
      );

      setResolvedCount(resolvedIpoIds.size);
    } catch (err) {
      console.error("[Operational Issues]", err);
      setError(err.message || "Unable to load operational issues.");
    } finally {
      setLoading(false);
    }
  }, [apiRequest, statusFilter, typeFilter]);
  // ==========================================
  // LOAD LISTING PRICE RECOVERY TRACKERS
  // ==========================================

  const loadListingRecoveries = useCallback(async () => {
    try {
      setRecoveryLoading(true);
      setRecoveryError("");

      const response = await apiRequest(
        "/api/admins/listing-recoveries?limit=100",
      );

      setListingRecoveries(response.data || []);
    } catch (err) {
      console.error("[Listing Recoveries]", err);
      setRecoveryError(
        err.message || "Unable to load listing recovery trackers.",
      );
    } finally {
      setRecoveryLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    loadIssues();
    loadListingRecoveries();
  }, [loadIssues, loadListingRecoveries]);

  // ==========================================
  // LOAD ISSUE DETAILS
  // ==========================================

  const openIssueDetails = async (issueId) => {
    try {
      setDetailLoading(true);
      setSelectedIssue(null);
      setResolutionNote("");
      setBseScripCode("");
      setIsin("");
      setQib("");
      setNii("");
      setRii("");
      setOverallSubscriptionRate("");
      setNotice("");
      setError("");

      const response = await apiRequest(
        `/api/admins/operational-issues/${encodeURIComponent(issueId)}`,
      );

      setSelectedIssue(response.data);
      setBseScripCode(response.data?.ipoId?.bseScripCode || "");
      setIsin(response.data?.ipoId?.isin || "");

      const subscriptionDemand = response.data?.ipoId?.subscriptionDemand || {};
      setQib(
        subscriptionDemand.qib == null ? "" : String(subscriptionDemand.qib),
      );
      setNii(
        subscriptionDemand.nii == null ? "" : String(subscriptionDemand.nii),
      );
      setRii(
        subscriptionDemand.retail == null
          ? ""
          : String(subscriptionDemand.retail),
      );
      setOverallSubscriptionRate(
        subscriptionDemand.overallSubscriptionRate == null
          ? ""
          : String(subscriptionDemand.overallSubscriptionRate),
      );
    } catch (err) {
      console.error("[Operational Issue Details]", err);
      setError(err.message || "Unable to load issue details.");
    } finally {
      setDetailLoading(false);
    }
  };

  // ==========================================
  // MANUAL RESOLUTION
  // ==========================================

  const handleResolve = async (event) => {
    event.preventDefault();

    if (!selectedIssue?._id || !resolutionNote.trim()) {
      return;
    }

    if (
      selectedIssue.issueType === "BSE_SECURITY_CODE" &&
      !/^\d{6}$/.test(bseScripCode.trim())
    ) {
      setError("Enter a valid 6-digit BSE Scrip Code.");
      return;
    }

    if (
      selectedIssue.issueType === "BSE_SECURITY_CODE" &&
      !/^IN[A-Z0-9]{10}$/.test(isin.trim().toUpperCase())
    ) {
      setError("Enter a valid 12-character ISIN.");
      return;
    }

    const isFinalSubscriptionIssue =
      selectedIssue.issueType === "FINAL_SUBSCRIPTION";

    if (isFinalSubscriptionIssue) {
      const subscriptionValues = [
        ["QIB", qib],
        ["NII", nii],
        ["RII", rii],
        ["Overall", overallSubscriptionRate],
      ];

      for (const [label, rawValue] of subscriptionValues) {
        const value = rawValue.trim();
        if (!value || !Number.isFinite(Number(value)) || Number(value) < 0) {
          setError(
            label + " subscription must be a valid non-negative number.",
          );
          return;
        }
      }
    }

    try {
      setResolving(true);
      setError("");
      setNotice("");

      const isBseCodeIssue = selectedIssue.issueType === "BSE_SECURITY_CODE";
      const isFinalSubscription =
        selectedIssue.issueType === "FINAL_SUBSCRIPTION";

      const endpoint = isBseCodeIssue
        ? `/api/admins/operational-issues/${encodeURIComponent(
            selectedIssue._id,
          )}/save-code-and-capture`
        : `/api/admins/operational-issues/${encodeURIComponent(
            selectedIssue._id,
          )}/resolve`;

      const requestBody = isBseCodeIssue
        ? {
            bseScripCode: bseScripCode.trim(),
            isin: isin.trim().toUpperCase(),
            resolutionNote: resolutionNote.trim(),
          }
        : isFinalSubscription
          ? {
              qib: Number(qib),
              nii: Number(nii),
              rii: Number(rii),
              overallSubscriptionRate: Number(overallSubscriptionRate),
              resolutionNote: resolutionNote.trim(),
            }
          : {
              resolutionNote: resolutionNote.trim(),
            };
      const resolvedIssueId = selectedIssue._id;
      const response = await apiRequest(endpoint, {
        method: "PATCH",
        body: JSON.stringify(requestBody),
      });

      setNotice(response.message || "Issue resolved successfully.");
      setResolutionNote("");

      if (isBseCodeIssue || isFinalSubscription) {
        // Close the resolved issue so the success notice remains visible.
        setSelectedIssue(null);
        setBseScripCode("");
        setIsin("");
        setQib("");
        setNii("");
        setRii("");
        setOverallSubscriptionRate("");

        if (isBseCodeIssue) {
          await Promise.all([loadIssues(), loadListingRecoveries()]);
        } else {
          await loadIssues();
        }
      } else {
        await Promise.all([loadIssues(), openIssueDetails(resolvedIssueId)]);
      }
    } catch (err) {
      console.error("[Resolve Operational Issue]", err);
      setError(err.message || "Unable to resolve operational issue.");
    } finally {
      setResolving(false);
    }
  };

  // ==========================================
  // MANUAL LISTING PRICE RETRY
  // ==========================================

  const handleRetryCapture = async (recoveryId) => {
    try {
      setRetryingRecoveryId(recoveryId);
      setRecoveryError("");
      setNotice("");

      // Reflect the claimed state while the API request is running.
      setListingRecoveries((current) =>
        current.map((recovery) =>
          recovery._id === recoveryId
            ? { ...recovery, status: "CAPTURING" }
            : recovery,
        ),
      );

      const response = await apiRequest(
        `/api/admins/listing-recoveries/${encodeURIComponent(
          recoveryId,
        )}/retry`,
        {
          method: "POST",
        },
      );

      setNotice(response.message || "Listing price retry completed.");

      await Promise.all([loadListingRecoveries(), loadIssues()]);
    } catch (err) {
      console.error("[Listing Price Retry]", err);
      setRecoveryError(err.message || "Unable to retry listing price capture.");

      // Restore the latest persisted state after an error.
      await loadListingRecoveries();
    } finally {
      setRetryingRecoveryId("");
    }
  };

  // ==========================================
  // SEARCH
  // ==========================================

  const filteredIssues = issues.filter((issue) => {
    const query = search.trim().toLowerCase();

    if (!query) return true;

    const companyName =
      typeof issue.ipoId === "object" ? issue.ipoId?.companyName || "" : "";

    return (
      companyName.toLowerCase().includes(query) ||
      issue.issueType?.toLowerCase().includes(query) ||
      issue.lastError?.toLowerCase().includes(query)
    );
  });

  const retryingCount = issues.filter(
    (issue) => issue.status === "RETRYING",
  ).length;

  const needsAdminCount = issues.filter(
    (issue) => issue.status === "NEEDS_ADMIN",
  ).length;

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <div className="space-y-7">
      {/* Page Introduction */}

      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-widest mb-2">
            <FiActivity />
            System Operations
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-white">
            Operational Issues
          </h1>

          <p className="text-sm text-slate-400 mt-2">
            Monitor IPO synchronization failures, retries and manual
            resolutions.
          </p>
        </div>

        <button
          onClick={() => Promise.all([loadIssues(), loadListingRecoveries()])}
          disabled={loading || recoveryLoading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold text-slate-300 hover:bg-white/10 transition disabled:opacity-50"
        >
          <FiRefreshCw
            className={loading || recoveryLoading ? "animate-spin" : ""}
          />
          Refresh Issues
        </button>
      </section>

      {/* Alerts */}

      {error && (
        <div className="rounded-xl bg-red-400/[0.08] border border-red-400/20 p-4 flex items-start gap-3">
          <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" />
          <p className="text-sm text-red-300">{error}</p>
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-emerald-400/[0.08] border border-emerald-400/20 p-4 flex items-start gap-3">
          <FiCheckCircle className="text-emerald-400 mt-0.5 shrink-0" />
          <p className="text-sm text-emerald-300">{notice}</p>
        </div>
      )}

      {/* Statistics */}

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          icon={FiActivity}
          label="Retrying"
          value={loading ? "—" : retryingCount}
          accent="bg-amber-400/10 border-amber-400/20 text-amber-300"
        />

        <StatCard
          icon={FiAlertCircle}
          label="Needs Admin"
          value={loading ? "—" : needsAdminCount}
          accent="bg-red-400/10 border-red-400/20 text-red-400"
        />

        <StatCard
          icon={FiCheckCircle}
          label="Resolved"
          value={loading ? "—" : resolvedCount}
          accent="bg-emerald-400/10 border-emerald-400/20 text-emerald-400"
        />
      </section>

      {/* Listing Price Recovery Trackers */}

      <section className="glass-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Listing Price Recovery
            </h2>

            <p className="text-xs text-slate-400 mt-1">
              Track BSE opening-price capture attempts and admin retries.
            </p>
          </div>

          <div className="text-xs text-slate-400">
            {listingRecoveries.length} tracker
            {listingRecoveries.length === 1 ? "" : "s"}
          </div>
        </div>

        {recoveryError && (
          <div className="rounded-xl bg-red-400/[0.08] border border-red-400/20 p-4 mb-4 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" />
            <p className="text-xs text-red-300">{recoveryError}</p>
          </div>
        )}

        {recoveryLoading && listingRecoveries.length === 0 ? (
          <div className="py-12 flex justify-center items-center gap-3 text-slate-500">
            <FiLoader className="animate-spin text-emerald-400" />
            <p className="text-xs">Loading recovery trackers...</p>
          </div>
        ) : listingRecoveries.length === 0 ? (
          <div className="py-12 text-center">
            <FiActivity className="text-3xl text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-300">
              No listing recovery records
            </p>
            <p className="text-xs text-slate-500 mt-2">
              Trackers will appear here after a BSE Security Code correction.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {listingRecoveries.map((recovery) => {
              const ipo = recovery.ipoId || {};
              const attempts = recovery.captureAttempts || [];

              const isRetryingThis = retryingRecoveryId === recovery._id;

              return (
                <div
                  key={recovery._id}
                  className="rounded-xl border border-white/10 bg-white/[0.025] p-4 sm:p-5"
                >
                  {/* Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {ipo.companyName || "Unknown IPO"}
                      </h3>

                      <p className="text-[10px] text-slate-500 mt-1">
                        {ipo.symbol || "—"} · BSE Code:{" "}
                        <span className="font-mono text-slate-300">
                          {recovery.bseScripCode}
                        </span>
                      </p>
                    </div>

                    <StatusBadge status={recovery.status} />
                  </div>

                  {/* Recovery details */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
                    <div className="rounded-lg bg-black/20 p-3">
                      <p className="text-[9px] uppercase tracking-wider text-slate-500">
                        Total Attempts
                      </p>
                      <p className="text-sm font-semibold text-white mt-2 tabular-nums">
                        {attempts.length}
                      </p>
                    </div>

                    <div className="rounded-lg bg-black/20 p-3">
                      <p className="text-[9px] uppercase tracking-wider text-slate-500">
                        Manual Retries
                      </p>
                      <p className="text-sm font-semibold text-white mt-2 tabular-nums">
                        {recovery.manualRetryCount || 0}/3
                      </p>
                    </div>

                    <div className="rounded-lg bg-black/20 p-3">
                      <p className="text-[9px] uppercase tracking-wider text-slate-500">
                        Opening Price
                      </p>
                      <p className="text-sm font-semibold text-white mt-2 tabular-nums">
                        {ipo.actualListingPrice != null
                          ? `₹${Number(ipo.actualListingPrice).toFixed(2)}`
                          : "—"}
                      </p>
                    </div>

                    <div className="rounded-lg bg-black/20 p-3">
                      <p className="text-[9px] uppercase tracking-wider text-slate-500">
                        Listing Gain
                      </p>
                      <p className="text-sm font-semibold text-white mt-2 tabular-nums">
                        {ipo.actualListingGain != null
                          ? `${Number(ipo.actualListingGain).toFixed(2)}%`
                          : "—"}
                      </p>
                    </div>
                  </div>

                  {/* Code entry audit */}
                  <div className="mt-4 text-[10px] text-slate-500 space-y-1">
                    <p>
                      Code entered by:{" "}
                      <span className="text-slate-300">
                        {recovery.codeEnteredByEmail ||
                          recovery.codeEnteredByFirebaseUid ||
                          "—"}
                      </span>
                    </p>

                    <p>
                      Code entered at:{" "}
                      <span className="text-slate-300">
                        {formatDate(recovery.codeEnteredAt)}
                      </span>
                    </p>

                    {recovery.captureMethod && (
                      <p>
                        Capture method:{" "}
                        <span className="text-slate-300">
                          {recovery.captureMethod.replaceAll("_", " ")}
                        </span>
                      </p>
                    )}
                    {recovery.captureSource && (
                      <p>
                        Capture source:{" "}
                        <span className="text-slate-300">
                          {recovery.captureSource === "BSE_UDIFF_BHAVCOPY"
                            ? "BSE UDiFF BhavCopy"
                            : recovery.captureSource === "BSE_SCRIP_HEADER"
                              ? "BSE Scrip Header API"
                              : recovery.captureSource.replaceAll("_", " ")}
                        </span>
                      </p>
                    )}
                  </div>

                  {/* Latest error */}
                  {recovery.lastCaptureError && (
                    <div className="mt-4 rounded-lg bg-red-400/[0.05] border border-red-400/15 p-3">
                      <p className="text-[10px] uppercase tracking-wider font-semibold text-red-400 mb-1">
                        Latest Capture Error
                      </p>

                      <p className="text-xs text-slate-300 break-words">
                        {recovery.lastCaptureError}
                      </p>
                    </div>
                  )}

                  {/* Attempt history */}
                  <div className="mt-5">
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 mb-3">
                      Capture Attempt History
                    </p>

                    {attempts.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No capture attempts recorded.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {[...attempts]
                          .sort((a, b) => a.attemptNumber - b.attemptNumber)
                          .map((attempt) => (
                            <div
                              key={`${recovery._id}-${attempt.attemptNumber}`}
                              className="rounded-lg border border-white/[0.07] bg-black/10 p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-semibold text-slate-200">
                                  Attempt #{attempt.attemptNumber}
                                  <span className="text-slate-500 font-normal ml-2">
                                    {attempt.trigger?.replaceAll("_", " ")}
                                  </span>
                                </p>

                                <StatusBadge status={attempt.status} />
                              </div>

                              <div className="mt-2 space-y-1 text-[10px] text-slate-500">
                                <p>
                                  Started:{" "}
                                  <span className="text-slate-300">
                                    {formatDate(attempt.startedAt)}
                                  </span>
                                </p>

                                {attempt.completedAt && (
                                  <p>
                                    Completed:{" "}
                                    <span className="text-slate-300">
                                      {formatDate(attempt.completedAt)}
                                    </span>
                                  </p>
                                )}

                                <p>
                                  Actor:{" "}
                                  <span className="text-slate-300">
                                    {attempt.actorEmail ||
                                      attempt.actorFirebaseUid ||
                                      "System"}
                                  </span>
                                </p>

                                {attempt.openingPrice != null && (
                                  <p>
                                    Opening Price:{" "}
                                    <span className="text-slate-300">
                                      ₹{Number(attempt.openingPrice).toFixed(2)}
                                    </span>
                                  </p>
                                )}
                              </div>

                              {attempt.error && (
                                <p className="text-[10px] text-red-300 mt-2 break-words">
                                  {attempt.error}
                                </p>
                              )}
                            </div>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* Retry / manual resolution state */}
                  {recovery.status === "RETRY_AVAILABLE" && (
                    <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
                      <p className="text-xs text-slate-400">
                        {Math.max(0, 3 - (recovery.manualRetryCount || 0))}{" "}
                        manual retry attempt(s) remaining.
                      </p>

                      <button
                        type="button"
                        onClick={() => handleRetryCapture(recovery._id)}
                        disabled={Boolean(retryingRecoveryId)}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400/10 border border-amber-400/25 text-amber-300 text-xs font-semibold hover:bg-amber-400/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {isRetryingThis ? (
                          <FiLoader className="animate-spin" />
                        ) : (
                          <FiRefreshCw />
                        )}

                        {isRetryingThis ? "Capturing..." : "Retry Capture"}
                      </button>
                    </div>
                  )}

                  {recovery.status === "CAPTURING" && (
                    <div className="mt-5 flex items-center gap-2 border-t border-white/[0.07] pt-4 text-xs text-blue-300">
                      <FiLoader className="animate-spin" />
                      Listing price capture is in progress.
                    </div>
                  )}

                  {recovery.status === "MANUAL_REQUIRED" && (
                    <div className="mt-5 rounded-lg bg-red-400/[0.05] border border-red-400/15 p-3">
                      <p className="text-xs font-semibold text-red-300">
                        Manual Correction Required
                      </p>

                      <p className="text-xs text-slate-400 mt-1">
                        All three manual retries have failed. A verified opening
                        price and its source must be entered to complete
                        listing.
                      </p>
                    </div>
                  )}

                  {["CAPTURED", "MANUALLY_RESOLVED"].includes(
                    recovery.status,
                  ) && (
                    <div className="mt-5 flex items-center gap-2 border-t border-white/[0.07] pt-4 text-xs text-emerald-300">
                      <FiCheckCircle />
                      Listing price successfully recorded.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Issue Queue */}

      <section className="glass-card p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-lg font-semibold text-white">Issue Queue</h2>

            <p className="text-xs text-slate-400 mt-1">
              Review synchronization issues and their current status.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />

              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search IPO or error..."
                className="w-full sm:w-52 pl-9 pr-3 py-2.5 rounded-xl bg-black/20 border border-white/10 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400/50"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="px-3 py-2.5 rounded-xl bg-[#111827] border border-white/10 text-xs text-slate-300 outline-none"
            >
              <option value="OPEN">All Active Issues</option>
              <option value="RETRYING">Retrying</option>
              <option value="NEEDS_ADMIN">Needs Admin</option>
              <option value="RESOLVED">Resolved</option>
            </select>

            <select
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
              className="px-3 py-2.5 rounded-xl bg-[#111827] border border-white/10 text-xs text-slate-300 outline-none"
            >
              <option value="ALL">All Types</option>
              <option value="BSE_SECURITY_CODE">BSE Security Code</option>
              <option value="LISTING_PRICE">Listing Price</option>
              <option value="FINAL_SUBSCRIPTION">Final Subscription</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="py-16 flex flex-col items-center gap-3 text-slate-500">
            <FiLoader className="text-xl animate-spin text-emerald-400" />
            <p className="text-xs">Loading operational issues...</p>
          </div>
        ) : filteredIssues.length === 0 ? (
          <div className="py-16 text-center">
            <FiShield className="text-3xl text-slate-600 mx-auto mb-3" />

            <p className="text-sm font-medium text-slate-300">
              No operational issues found
            </p>

            <p className="text-xs text-slate-500 mt-2">
              There are no records matching the selected filters.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-4 px-3 font-semibold">IPO</th>
                  <th className="py-4 px-3 font-semibold">Issue Type</th>
                  <th className="py-4 px-3 font-semibold">Attempts</th>
                  <th className="py-4 px-3 font-semibold">Last Attempt</th>
                  <th className="py-4 px-3 font-semibold">Status</th>
                  <th className="py-4 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>

              <tbody>
                {filteredIssues.map((issue) => (
                  <tr
                    key={issue._id}
                    className="border-b border-white/[0.06] last:border-0 hover:bg-white/[0.025] transition"
                  >
                    <td className="py-4 px-3">
                      <p className="text-sm font-medium text-slate-200">
                        {issue.ipoId?.companyName || "Unknown IPO"}
                      </p>

                      <p className="text-[10px] text-slate-500 mt-1">
                        {issue.ipoId?.symbol || "—"}
                      </p>
                    </td>

                    <td className="py-4 px-3 text-xs text-slate-300">
                      {formatIssueType(issue.issueType)}
                    </td>

                    <td className="py-4 px-3 text-sm text-slate-300 tabular-nums">
                      {issue.attemptCount ?? 0}
                    </td>

                    <td className="py-4 px-3 text-xs text-slate-400">
                      {formatDate(issue.lastAttemptAt)}
                    </td>

                    <td className="py-4 px-3">
                      <StatusBadge status={issue.status} />
                    </td>

                    <td className="py-4 px-3 text-right">
                      <button
                        onClick={() => openIssueDetails(issue._id)}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-[11px] font-semibold text-slate-300 hover:bg-white/10 transition"
                      >
                        View Details
                        <FiExternalLink />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Issue Detail Panel */}

      {(selectedIssue || detailLoading) &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center overflow-hidden bg-slate-950/45 backdrop-blur-xl p-3 sm:p-4">
            <div
              className="glass-card admin-issue-modal-scroll w-full max-w-2xl mx-auto p-5 sm:p-7"
              style={{
                height: "calc(100dvh - 2rem)",
                maxHeight: "calc(100dvh - 2rem)",
                minHeight: 0,
                overflowY: "scroll",
                overflowX: "hidden",
                overscrollBehavior: "contain",
                WebkitOverflowScrolling: "touch",
                scrollbarWidth: "thin",
                scrollbarColor: "rgba(148, 163, 184, 0.28) transparent",
              }}
            >
              <div className="flex items-start justify-between gap-4 mb-6">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-emerald-400 font-semibold">
                    Issue Inspection
                  </p>

                  <h2 className="text-xl font-semibold text-white mt-2">
                    Issue Details
                  </h2>
                </div>

                <button
                  onClick={() => setSelectedIssue(null)}
                  className="p-2 rounded-lg bg-white/5 border border-white/10 text-slate-400 hover:text-white"
                  aria-label="Close issue details"
                >
                  <FiX />
                </button>
              </div>

              {detailLoading ? (
                <div className="py-16 flex justify-center">
                  <FiLoader className="text-2xl text-emerald-400 animate-spin" />
                </div>
              ) : (
                selectedIssue && (
                  <div className="space-y-5">
                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="text-base font-semibold text-white">
                            {selectedIssue.ipoId?.companyName || "Unknown IPO"}
                          </h3>

                          <p className="text-xs text-slate-500 mt-1">
                            {selectedIssue.ipoId?.symbol ||
                              "No symbol available"}
                          </p>
                        </div>

                        <StatusBadge status={selectedIssue.status} />
                      </div>

                      <p className="text-xs text-slate-400 mt-4">
                        {formatIssueType(selectedIssue.issueType)}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {[
                        ["Attempt Count", selectedIssue.attemptCount ?? 0],
                        [
                          "Last Attempt",
                          formatDate(selectedIssue.lastAttemptAt),
                        ],
                        ["Next Retry", formatDate(selectedIssue.nextRetryAt)],
                        [
                          "Retry Deadline",
                          formatDate(selectedIssue.retryWindowEndsAt),
                        ],
                        ["Escalated At", formatDate(selectedIssue.escalatedAt)],
                        ["Resolved At", formatDate(selectedIssue.resolvedAt)],
                      ].map(([label, value]) => (
                        <div
                          key={label}
                          className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-4"
                        >
                          <p className="text-[10px] uppercase tracking-wider text-slate-500">
                            {label}
                          </p>

                          <p className="text-xs text-slate-200 mt-2">{value}</p>
                        </div>
                      ))}
                    </div>

                    {selectedIssue.lastError && (
                      <div className="rounded-xl bg-red-400/[0.05] border border-red-400/15 p-4">
                        <p className="text-[10px] uppercase tracking-wider font-semibold text-red-400 mb-2">
                          Latest Error
                        </p>

                        <p className="text-xs leading-relaxed text-slate-300 break-words">
                          {selectedIssue.lastError}
                        </p>
                      </div>
                    )}

                    {selectedIssue.status === "RESOLVED" && (
                      <div className="rounded-xl bg-emerald-400/[0.05] border border-emerald-400/15 p-4">
                        <p className="text-[10px] uppercase tracking-wider font-semibold text-emerald-400 mb-2">
                          Resolution Information
                        </p>

                        <p className="text-xs text-slate-300">
                          Resolved by: {selectedIssue.resolvedBy || "—"}
                        </p>

                        <p className="text-xs text-slate-300 mt-2">
                          Note: {selectedIssue.resolutionNote || "—"}
                        </p>
                      </div>
                    )}

                    {selectedIssue.status === "NEEDS_ADMIN" &&
                      selectedIssue.issueType === "FINAL_SUBSCRIPTION" && (
                        <form
                          onSubmit={handleResolve}
                          className="rounded-xl bg-white/[0.025] border border-white/10 p-4 sm:p-5"
                        >
                          <div className="flex items-center gap-2 mb-3">
                            <FiShield className="text-emerald-400" />
                            <h3 className="text-sm font-semibold text-white">
                              Final Subscription Manual Entry
                            </h3>
                          </div>

                          <p className="text-xs text-slate-400 mb-4">
                            Enter the verified final subscription figures. These
                            values will replace the current IPO subscription
                            snapshot.
                          </p>

                          {[
                            {
                              label: "QIB Subscription (x)",
                              value: qib,
                              setter: setQib,
                            },
                            {
                              label: "NII Subscription (x)",
                              value: nii,
                              setter: setNii,
                            },
                            {
                              label: "RII Subscription (x)",
                              value: rii,
                              setter: setRii,
                            },
                            {
                              label: "Overall Subscription (x)",
                              value: overallSubscriptionRate,
                              setter: setOverallSubscriptionRate,
                            },
                          ].map((field) => (
                            <div className="mb-4" key={field.label}>
                              <label className="block text-xs font-medium text-slate-300 mb-2">
                                {field.label}
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                inputMode="decimal"
                                value={field.value}
                                onChange={(event) =>
                                  field.setter(event.target.value)
                                }
                                placeholder="Enter verified subscription value"
                                className="w-full rounded-xl bg-black/20 border border-white/10 px-4 py-3 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-400/50 transition"
                              />
                            </div>
                          ))}

                          <div className="mb-4 rounded-lg bg-black/20 border border-white/[0.07] p-3">
                            <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-2">
                              Existing snapshot
                            </p>
                            <div className="grid grid-cols-2 gap-2 text-xs text-slate-300">
                              <p>
                                QIB:{" "}
                                {selectedIssue.ipoId?.subscriptionDemand?.qib ??
                                  "—"}
                                x
                              </p>
                              <p>
                                NII:{" "}
                                {selectedIssue.ipoId?.subscriptionDemand?.nii ??
                                  "—"}
                                x
                              </p>
                              <p>
                                RII:{" "}
                                {selectedIssue.ipoId?.subscriptionDemand
                                  ?.retail ?? "—"}
                                x
                              </p>
                              <p>
                                Overall:{" "}
                                {selectedIssue.ipoId?.subscriptionDemand
                                  ?.overallSubscriptionRate ?? "—"}
                                x
                              </p>
                            </div>
                          </div>

                          <div className="mb-4">
                            <label className="block text-xs font-medium text-slate-300 mb-2">
                              Resolution Note
                            </label>
                            <textarea
                              value={resolutionNote}
                              onChange={(event) =>
                                setResolutionNote(event.target.value)
                              }
                              maxLength={2000}
                              rows={3}
                              placeholder="Mention the source used to verify the final subscription figures..."
                              className="w-full resize-y rounded-xl bg-black/20 border border-white/10 p-3 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-400/50"
                            />
                            <p className="text-[10px] text-slate-500 mt-1">
                              {resolutionNote.length}/2000 characters
                            </p>
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={
                                resolving ||
                                !resolutionNote.trim() ||
                                [qib, nii, rii, overallSubscriptionRate].some(
                                  (value) =>
                                    !value.trim() ||
                                    !Number.isFinite(Number(value)) ||
                                    Number(value) < 0,
                                )
                              }
                              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-400/10 border border-emerald-400/30 text-emerald-300 text-xs font-semibold hover:bg-emerald-400/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {resolving ? (
                                <FiLoader className="animate-spin" />
                              ) : (
                                <FiCheckCircle />
                              )}
                              {resolving
                                ? "Saving..."
                                : "Save Final Subscription"}
                            </button>
                          </div>
                        </form>
                      )}

                    {selectedIssue.status === "NEEDS_ADMIN" &&
                      selectedIssue.issueType === "BSE_SECURITY_CODE" && (
                        <form
                          onSubmit={handleResolve}
                          className="rounded-xl bg-white/[0.025] border border-white/10 p-4 sm:p-5"
                        >
                          <div className="flex items-center gap-2 mb-3">
                            <FiShield className="text-emerald-400" />

                            <h3 className="text-sm font-semibold text-white">
                              BSE Security Code Correction
                            </h3>
                          </div>

                          <p className="text-xs text-slate-400 mb-4">
                            Enter the verified BSE Scrip Code for this IPO. The
                            IPO record will be updated before the issue is
                            resolved.
                          </p>

                          {/* Current Code */}
                          <div className="mb-4">
                            <label className="block text-[10px] uppercase tracking-wider text-slate-500 mb-2">
                              Current BSE Scrip Code
                            </label>

                            <p className="text-sm text-slate-300 font-mono">
                              {selectedIssue.ipoId?.bseScripCode ||
                                "Not assigned"}
                            </p>
                          </div>

                          {/* New BSE Code */}
                          <div className="mb-4">
                            <label className="block text-xs font-medium text-slate-300 mb-2">
                              Verified BSE Scrip Code
                            </label>

                            <input
                              type="text"
                              inputMode="numeric"
                              autoComplete="off"
                              maxLength={6}
                              value={bseScripCode}
                              onChange={(event) => {
                                setBseScripCode(
                                  event.target.value
                                    .replace(/\D/g, "")
                                    .slice(0, 6),
                                );
                              }}
                              placeholder="Enter 6-digit BSE code"
                              className="w-full rounded-xl bg-black/20 border border-white/10 px-4 py-3 text-sm font-mono tracking-widest text-white placeholder-slate-500 outline-none focus:border-emerald-400/50 transition"
                            />

                            <div className="flex justify-between mt-2">
                              <p className="text-[10px] text-slate-500">
                                Exactly 6 digits required
                              </p>

                              <p className="text-[10px] text-slate-500 tabular-nums">
                                {bseScripCode.length}/6
                              </p>
                            </div>
                          </div>

                          {/* Current ISIN */}
                          <div className="mb-4">
                            <label className="block text-[10px] uppercase tracking-wider text-slate-500 mb-2">
                              Current ISIN
                            </label>

                            <p className="text-sm text-slate-300 font-mono">
                              {selectedIssue.ipoId?.isin || "Not assigned"}
                            </p>
                          </div>

                          {/* Verified ISIN */}
                          <div className="mb-4">
                            <label className="block text-xs font-medium text-slate-300 mb-2">
                              Verified ISIN
                            </label>

                            <input
                              type="text"
                              autoComplete="off"
                              maxLength={12}
                              value={isin}
                              onChange={(event) =>
                                setIsin(
                                  event.target.value
                                    .toUpperCase()
                                    .replace(/[^A-Z0-9]/g, "")
                                    .slice(0, 12),
                                )
                              }
                              placeholder="e.g. INE0Q8001010"
                              className="w-full rounded-xl bg-black/20 border border-white/10 px-4 py-3 text-sm font-mono tracking-widest text-white placeholder-slate-500 outline-none focus:border-emerald-400/50 transition"
                            />

                            <div className="flex justify-between mt-2">
                              <p className="text-[10px] text-slate-500">
                                Must start with IN and contain 12 characters
                              </p>

                              <p className="text-[10px] text-slate-500 tabular-nums">
                                {isin.length}/12
                              </p>
                            </div>
                          </div>

                          {/* Resolution Note */}
                          <div className="mb-4">
                            <label className="block text-xs font-medium text-slate-300 mb-2">
                              Resolution Note
                            </label>

                            <textarea
                              value={resolutionNote}
                              onChange={(event) =>
                                setResolutionNote(event.target.value)
                              }
                              maxLength={2000}
                              rows={3}
                              placeholder="Mention how the BSE code was verified..."
                              className="w-full resize-y rounded-xl bg-black/20 border border-white/10 p-3 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-400/50"
                            />

                            <p className="text-[10px] text-slate-500 mt-1">
                              {resolutionNote.length}/2000 characters
                            </p>
                          </div>

                          {/* Submit */}
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={
                                resolving ||
                                !/^\d{6}$/.test(bseScripCode.trim()) ||
                                !/^IN[A-Z0-9]{10}$/.test(
                                  isin.trim().toUpperCase(),
                                ) ||
                                !resolutionNote.trim()
                              }
                              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-400/10 border border-emerald-400/30 text-emerald-300 text-xs font-semibold hover:bg-emerald-400/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {resolving ? (
                                <FiLoader className="animate-spin" />
                              ) : (
                                <FiCheckCircle />
                              )}

                              {resolving
                                ? "Updating..."
                                : "Save Code & Resolve"}
                            </button>
                          </div>
                        </form>
                      )}

                    {selectedIssue.status === "RETRYING" && (
                      <div className="rounded-xl bg-amber-400/[0.05] border border-amber-400/15 p-4 flex items-start gap-3">
                        <FiClock className="text-amber-300 mt-0.5 shrink-0" />

                        <p className="text-xs leading-relaxed text-slate-300">
                          Automatic retry is still active. Manual resolution
                          becomes available when this issue is escalated to
                          NEEDS ADMIN.
                        </p>
                      </div>
                    )}

                    {error && <p className="text-xs text-red-400">{error}</p>}
                  </div>
                )
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default OperationalIssues;
