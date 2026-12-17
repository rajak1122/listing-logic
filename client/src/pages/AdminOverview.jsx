import { useCallback, useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

import {
  FiActivity,
  FiAlertCircle,
  FiArrowUpRight,
  FiCheckCircle,
  FiClock,
  FiDatabase,
  FiLayers,
  FiRefreshCw,
  FiTrendingUp,
} from "react-icons/fi";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

// ==========================================
// HELPERS
// ==========================================

const formatDate = (value) => {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Not available";

  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const timeAgo = (value) => {
  if (!value) return "No sync recorded";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "No sync recorded";

  const minutes = Math.max(
    0,
    Math.floor((Date.now() - date.getTime()) / 60000),
  );

  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);

  if (hours < 24) return `${hours} hr ago`;

  return `${Math.floor(hours / 24)} days ago`;
};

const getTimestamp = (value) => {
  const timestamp = new Date(value || 0).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
};

const getIpoName = (ipo) => {
  if (!ipo) return "Unknown IPO";
  return ipo.companyName || "Unknown IPO";
};

const getIssueName = (issue) => {
  const ipo = typeof issue.ipoId === "object" ? issue.ipoId : null;

  return getIpoName(ipo);
};

// ==========================================
// REUSABLE COMPONENTS
// ==========================================

const StatCard = ({ label, value, description, icon: Icon, accent }) => (
  <div className="glass-card p-5">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs text-slate-400">{label}</p>

        <p className="text-3xl font-bold text-white mt-3 tabular-nums">
          {value}
        </p>

        {description && (
          <p className="text-[11px] text-slate-500 mt-2">{description}</p>
        )}
      </div>

      <div
        className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${accent}`}
      >
        <Icon className="text-xl" />
      </div>
    </div>
  </div>
);

const StatusBadge = ({ status }) => {
  const styles = {
    ACTIVE: "bg-emerald-400/10 border-emerald-400/20 text-emerald-300",
    UPCOMING: "bg-blue-400/10 border-blue-400/20 text-blue-300",
    CLOSED: "bg-slate-400/10 border-slate-400/20 text-slate-400",
    LISTED: "bg-cyan-400/10 border-cyan-400/20 text-cyan-300",

    RETRYING: "bg-amber-400/10 border-amber-400/20 text-amber-300",
    NEEDS_ADMIN: "bg-red-400/10 border-red-400/20 text-red-400",
    RESOLVED: "bg-emerald-400/10 border-emerald-400/20 text-emerald-300",

    CAPTURED: "bg-emerald-400/10 border-emerald-400/20 text-emerald-300",
    CAPTURING: "bg-blue-400/10 border-blue-400/20 text-blue-300",
    RETRY_AVAILABLE: "bg-amber-400/10 border-amber-400/20 text-amber-300",
    MANUAL_REQUIRED: "bg-red-400/10 border-red-400/20 text-red-400",
    MANUALLY_RESOLVED:
      "bg-emerald-400/10 border-emerald-400/20 text-emerald-300",
  };

  return (
    <span
      className={`inline-flex px-2.5 py-1 rounded-full border text-[10px] font-semibold tracking-wide ${
        styles[status] || "bg-white/5 border-white/10 text-slate-400"
      }`}
    >
      {status?.replaceAll("_", " ") || "UNKNOWN"}
    </span>
  );
};

const SectionHeading = ({ title, description, action }) => (
  <div className="flex items-center justify-between gap-3 mb-5">
    <div>
      <h2 className="text-base font-semibold text-white">{title}</h2>
      <p className="text-xs text-slate-500 mt-1">{description}</p>
    </div>

    {action}
  </div>
);

const EmptyState = ({ message }) => (
  <div className="py-8 text-center">
    <p className="text-xs text-slate-500">{message}</p>
  </div>
);

// ==========================================
// MAIN OVERVIEW
// ==========================================

const AdminOverview = () => {
  const { user } = useAuth();
  const { profile } = useOutletContext();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sectionErrors, setSectionErrors] = useState({});
  const [lastRefreshed, setLastRefreshed] = useState(null);

  const [dashboardData, setDashboardData] = useState({
    ipos: [],
    issues: [],
    issueTotal: 0,
    recoveries: [],
    recoveryTotal: 0,
  });

  // ==========================================
  // API REQUEST
  // ==========================================

  const apiRequest = useCallback(
    async (endpoint) => {
      if (!user) {
        throw new Error("Authentication required.");
      }

      const token = await user.getIdToken();

      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.message || "Unable to load dashboard data.");
      }

      return data;
    },
    [user],
  );

  // ==========================================
  // LOAD OVERVIEW DATA
  // ==========================================

  const loadOverview = useCallback(async () => {
    if (!user) return;

    try {
      setLoading(true);
      setError("");
      setSectionErrors({});

      const [ipoResult, issueResult, recoveryResult] = await Promise.allSettled(
        [
          apiRequest("/api/ipos"),
          apiRequest("/api/admins/operational-issues?limit=100"),
          apiRequest("/api/admins/listing-recoveries?limit=100"),
        ],
      );

      // IPO data is essential for the main overview.
      if (ipoResult.status === "rejected") {
        throw ipoResult.reason;
      }

      const ipos = Array.isArray(ipoResult.value.data)
        ? ipoResult.value.data
        : [];

      const issues =
        issueResult.status === "fulfilled" ? issueResult.value.data || [] : [];

      const recoveries =
        recoveryResult.status === "fulfilled"
          ? recoveryResult.value.data || []
          : [];

      setDashboardData({
        ipos,
        issues,
        issueTotal:
          issueResult.status === "fulfilled"
            ? (issueResult.value.pagination?.total ?? issues.length)
            : 0,
        recoveries,
        recoveryTotal:
          recoveryResult.status === "fulfilled"
            ? (recoveryResult.value.pagination?.total ?? recoveries.length)
            : 0,
      });

      setSectionErrors({
        issues:
          issueResult.status === "rejected" ? issueResult.reason.message : "",
        recoveries:
          recoveryResult.status === "rejected"
            ? recoveryResult.reason.message
            : "",
      });

      setLastRefreshed(new Date());
    } catch (err) {
      console.error("[Admin Overview]", err);
      setError(err.message || "Unable to load the overview.");
    } finally {
      setLoading(false);
    }
  }, [apiRequest, user]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // ==========================================
  // DERIVED STATISTICS
  // ==========================================

  const { ipos, issues, recoveries } = dashboardData;

  const totalIpos = ipos.length;

  const activeIpos = ipos.filter((ipo) => ipo.status === "ACTIVE").length;

  const upcomingIpos = ipos.filter((ipo) => ipo.status === "UPCOMING").length;

  const listedIpos = ipos.filter((ipo) => ipo.status === "LISTED").length;

  const closedIpos = ipos.filter((ipo) => ipo.status === "CLOSED").length;

  const retryingCount = issues.filter(
    (issue) => issue.status === "RETRYING",
  ).length;

  const needsAdminCount = issues.filter(
    (issue) => issue.status === "NEEDS_ADMIN",
  ).length;

  const capturedRecoveries = recoveries.filter(
    (item) => item.status === "CAPTURED",
  ).length;

  const pendingRecoveries = recoveries.filter((item) =>
    ["CAPTURING", "RETRY_AVAILABLE", "MANUAL_REQUIRED"].includes(item.status),
  ).length;

  const latestSync = ipos.reduce((latest, ipo) => {
    if (!ipo.lastSynced) return latest;

    const current = new Date(ipo.lastSynced);

    if (Number.isNaN(current.getTime())) return latest;

    return !latest || current > latest ? current : latest;
  }, null);

  const recentIpos = [...ipos]
    .sort(
      (a, b) =>
        getTimestamp(b.updatedAt || b.lastSynced || b.createdAt) -
        getTimestamp(a.updatedAt || a.lastSynced || a.createdAt),
    )
    .slice(0, 5);

  const recentIssues = [...issues]
    .sort(
      (a, b) =>
        getTimestamp(b.updatedAt || b.lastAttemptAt) -
        getTimestamp(a.updatedAt || a.lastAttemptAt),
    )
    .slice(0, 5);

  const recentRecoveries = [...recoveries]
    .sort((a, b) => getTimestamp(b.updatedAt) - getTimestamp(a.updatedAt))
    .slice(0, 5);

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <div className="space-y-7">
      {/* PAGE HEADER */}

      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-widest mb-2">
            <FiActivity />
            Platform Intelligence
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-white">
            Dashboard Overview
          </h1>

          <p className="text-sm text-slate-400 mt-2">
            Welcome back, {profile?.displayName || "Administrator"}. Here's
            what's happening across ListingLogic.
          </p>
        </div>

        <button
          type="button"
          onClick={loadOverview}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold text-slate-300 hover:bg-white/10 transition disabled:opacity-50"
        >
          <FiRefreshCw className={loading ? "animate-spin" : ""} />
          Refresh Overview
        </button>
      </section>

      {/* ERROR */}

      {error && (
        <div className="rounded-xl bg-red-400/[0.08] border border-red-400/20 p-4 flex items-start gap-3">
          <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" />
          <p className="text-sm text-red-300">{error}</p>
        </div>
      )}

      {/* IPO STATISTICS */}

      <section>
        <div className="flex items-center gap-2 mb-4">
          <FiLayers className="text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-300">
            IPO Portfolio
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          <StatCard
            label="Total IPOs"
            value={loading ? "—" : totalIpos}
            description="All records in the platform"
            icon={FiDatabase}
            accent="bg-cyan-400/10 border-cyan-400/20 text-cyan-300"
          />

          <StatCard
            label="Live IPOs"
            value={loading ? "—" : activeIpos}
            description="Currently open for subscription"
            icon={FiActivity}
            accent="bg-emerald-400/10 border-emerald-400/20 text-emerald-400"
          />

          <StatCard
            label="Upcoming IPOs"
            value={loading ? "—" : upcomingIpos}
            description="Scheduled to open"
            icon={FiClock}
            accent="bg-blue-400/10 border-blue-400/20 text-blue-300"
          />

          <StatCard
            label="Closed IPOs"
            value={loading ? "—" : closedIpos}
            description="Subscription window closed"
            icon={FiClock}
            accent="bg-slate-400/10 border-slate-400/20 text-slate-300"
          />

          <StatCard
            label="Listed IPOs"
            value={loading ? "—" : listedIpos}
            description="Completed listing lifecycle"
            icon={FiTrendingUp}
            accent="bg-violet-400/10 border-violet-400/20 text-violet-300"
          />
        </div>
      </section>

      {/* OPERATIONAL STATISTICS */}

      <section>
        <div className="flex items-center gap-2 mb-4">
          <FiActivity className="text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-300">
            System Operations
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard
            label="Active Issues"
            value={sectionErrors.issues ? "—" : dashboardData.issueTotal}
            description="Issues awaiting resolution"
            icon={FiAlertCircle}
            accent="bg-amber-400/10 border-amber-400/20 text-amber-300"
          />

          <StatCard
            label="Needs Admin"
            value={sectionErrors.issues ? "—" : needsAdminCount}
            description="Require administrator attention"
            icon={FiAlertCircle}
            accent="bg-red-400/10 border-red-400/20 text-red-400"
          />

          <StatCard
            label="Captured Recoveries"
            value={sectionErrors.recoveries ? "—" : capturedRecoveries}
            description={`From ${dashboardData.recoveryTotal} recovery trackers`}
            icon={FiCheckCircle}
            accent="bg-emerald-400/10 border-emerald-400/20 text-emerald-400"
          />

          <StatCard
            label="Pending Recoveries"
            value={sectionErrors.recoveries ? "—" : pendingRecoveries}
            description="Capturing or awaiting retry"
            icon={FiClock}
            accent="bg-blue-400/10 border-blue-400/20 text-blue-300"
          />
        </div>
      </section>

      {/* SYNC HEALTH */}

      <section className="glass-card p-5 sm:p-6">
        <SectionHeading
          title="Data Synchronization"
          description="Latest recorded synchronization timestamp across IPO records."
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-400/10 border border-emerald-400/20 flex items-center justify-center text-emerald-400">
              <FiDatabase className="text-xl" />
            </div>

            <div>
              <p className="text-sm font-medium text-white">
                Latest IPO record sync
              </p>

              <p className="text-xs text-slate-400 mt-1">
                {loading ? "Loading..." : formatDate(latestSync)}
              </p>
            </div>
          </div>

          <div className="sm:text-right">
            <p className="text-xs text-slate-500">Last refreshed</p>
            <p className="text-sm text-emerald-300 mt-1">
              {formatDate(lastRefreshed)}
            </p>
          </div>
        </div>
      </section>

      {/* RECENT IPO ACTIVITY */}

      <section className="glass-card p-5 sm:p-6">
        <SectionHeading
          title="Recent IPO Activity"
          description="Latest updated IPO records."
          action={
            <Link
              to="/"
              className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
            >
              Public Dashboard <FiArrowUpRight />
            </Link>
          }
        />

        {loading ? (
          <p className="py-8 text-center text-xs text-slate-500">
            Loading IPO records...
          </p>
        ) : recentIpos.length === 0 ? (
          <EmptyState message="No IPO records available." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-3 pr-4">Company</th>
                  <th className="py-3 pr-4">Type</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 pr-4">Last Updated</th>
                  <th className="py-3 text-right">View</th>
                </tr>
              </thead>

              <tbody>
                {recentIpos.map((ipo) => (
                  <tr
                    key={ipo._id}
                    className="border-b border-white/[0.05] last:border-0"
                  >
                    <td className="py-4 pr-4">
                      <p className="text-sm font-medium text-slate-200">
                        {getIpoName(ipo)}
                      </p>
                      <p className="text-[10px] text-slate-500 mt-1">
                        {ipo.symbol || ipo.exchange || "—"}
                      </p>
                    </td>

                    <td className="py-4 pr-4 text-xs text-slate-400">
                      {ipo.ipoType || "—"}
                    </td>

                    <td className="py-4 pr-4">
                      <StatusBadge status={ipo.status} />
                    </td>

                    <td className="py-4 pr-4 text-xs text-slate-500">
                      {timeAgo(
                        ipo.updatedAt || ipo.lastSynced || ipo.createdAt,
                      )}
                    </td>

                    <td className="py-4 text-right">
                      <Link
                        to={`/ipo/${ipo._id}`}
                        className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
                      >
                        View <FiArrowUpRight />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ISSUES + RECOVERIES */}

      <section className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* OPERATIONAL ISSUES */}

        <div className="glass-card p-5 sm:p-6">
          <SectionHeading
            title="Recent Operational Issues"
            description="Latest unresolved synchronization issues."
            action={
              <Link
                to="/admin/dashboard/issues"
                className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
              >
                View all <FiArrowUpRight />
              </Link>
            }
          />

          {sectionErrors.issues ? (
            <EmptyState message={sectionErrors.issues} />
          ) : loading ? (
            <EmptyState message="Loading operational issues..." />
          ) : recentIssues.length === 0 ? (
            <EmptyState message="No active operational issues. System looks good!" />
          ) : (
            <div className="space-y-3">
              {recentIssues.map((issue) => (
                <div
                  key={issue._id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-200 truncate">
                      {getIssueName(issue)}
                    </p>

                    <p className="text-[10px] text-slate-500 mt-1">
                      {issue.issueType?.replaceAll("_", " ")}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    <StatusBadge status={issue.status} />
                    <p className="text-[10px] text-slate-500 mt-2">
                      {timeAgo(issue.updatedAt || issue.lastAttemptAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* LISTING RECOVERIES */}

        <div className="glass-card p-5 sm:p-6">
          <SectionHeading
            title="Listing Price Recoveries"
            description="Latest BSE listing-price capture workflows."
            action={
              <Link
                to="/admin/dashboard/issues"
                className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
              >
                View all <FiArrowUpRight />
              </Link>
            }
          />

          {sectionErrors.recoveries ? (
            <EmptyState message={sectionErrors.recoveries} />
          ) : loading ? (
            <EmptyState message="Loading recovery trackers..." />
          ) : recentRecoveries.length === 0 ? (
            <EmptyState message="No listing recovery records yet." />
          ) : (
            <div className="space-y-3">
              {recentRecoveries.map((recovery) => {
                const ipo =
                  typeof recovery.ipoId === "object" ? recovery.ipoId : null;

                return (
                  <div
                    key={recovery._id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-200 truncate">
                        {getIpoName(ipo)}
                      </p>

                      <p className="text-[10px] text-slate-500 mt-1">
                        {recovery.captureSource?.replaceAll("_", " ") ||
                          "Capture source not recorded"}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <StatusBadge status={recovery.status} />

                      <p className="text-xs font-semibold text-white mt-2">
                        {recovery.status === "CAPTURED" &&
                        ipo?.actualListingPrice != null
                          ? `₹${Number(ipo.actualListingPrice).toFixed(2)}`
                          : timeAgo(recovery.updatedAt)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default AdminOverview;
