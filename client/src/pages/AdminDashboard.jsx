import { useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, useNavigate } from "react-router-dom";

import {
  FiShield,
  FiLayout,
  FiAlertCircle,
  FiUsers,
  FiLogOut,
  FiLoader,
  FiRefreshCw,
} from "react-icons/fi";

import { useAuth } from "../context/AuthContext";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const AdminDashboard = () => {
  const { user, loading: authLoading, logout } = useAuth();
  const navigate = useNavigate();

  const [profile, setProfile] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [error, setError] = useState("");

  const loadProfile = useCallback(async () => {
    if (!user) return;

    try {
      setLoadingProfile(true);
      setError("");

      const token = await user.getIdToken();

      const response = await fetch(`${API_BASE_URL}/api/admins/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const requestError = new Error(
          data.message || "Unable to verify administrator access.",
        );

        requestError.status = response.status;
        throw requestError;
      }

      setProfile(data.data);
    } catch (err) {
      console.error("[Admin Dashboard]", err);

      if (err.status === 401) {
        setError("Your session has expired. Please sign in again.");
      } else if (err.status === 403) {
        setError("You don't have administrator access.");
      } else {
        setError(err.message || "Unable to load dashboard.");
      }
    } finally {
      setLoadingProfile(false);
    }
  }, [user]);

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      navigate("/login", { replace: true });
      return;
    }

    loadProfile();
  }, [authLoading, user, navigate, loadProfile]);

  const handleLogout = async () => {
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch (err) {
      setError("Unable to sign out.");
    }
  };

  if (authLoading || loadingProfile) {
    return (
      <div className="min-h-screen bg-darkbg flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <FiLoader className="text-2xl animate-spin text-emerald-400" />
          <p className="text-sm">Preparing admin workspace...</p>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-darkbg flex items-center justify-center px-5">
        <div className="glass-card max-w-md w-full p-7 text-center">
          <FiShield className="text-3xl text-red-400 mx-auto mb-4" />

          <h1 className="text-lg font-semibold text-white">
            Access Restricted
          </h1>

          <p className="text-sm text-slate-400 mt-3">
            {error || "Administrator access could not be verified."}
          </p>

          <button
            onClick={loadProfile}
            className="mt-6 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-slate-300"
          >
            <FiRefreshCw />
            Try Again
          </button>
        </div>
      </div>
    );
  }

  const isSuperAdmin = profile.role === "SUPER_ADMIN";

  const navClass = ({ isActive }) =>
    `flex items-center gap-3 px-4 py-3 rounded-xl text-sm transition ${
      isActive
        ? "bg-emerald-400/10 border border-emerald-400/20 text-emerald-300"
        : "border border-transparent text-slate-400 hover:bg-white/5 hover:text-white"
    }`;

  return (
    <div className="min-h-screen bg-darkbg text-slate-100 flex">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 border-r border-white/10 bg-[#0b0f19] p-5 hidden md:flex flex-col">
        <div className="flex items-center gap-3 mb-10">
          <div className="w-10 h-10 rounded-xl bg-emerald-400/10 border border-emerald-400/20 flex items-center justify-center text-emerald-400">
            <FiShield className="text-xl" />
          </div>

          <div>
            <h1 className="text-lg font-bold text-white">
              Listing<span className="text-emerald-400">Logic</span>
            </h1>
            <p className="text-[10px] uppercase tracking-widest text-slate-500">
              Admin Workspace
            </p>
          </div>
        </div>

        <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mb-3 px-4">
          Workspace
        </p>

        <nav className="space-y-2">
          <NavLink to="/admin/dashboard" end className={navClass}>
            <FiLayout />
            Overview
          </NavLink>

          <NavLink to="/admin/dashboard/issues" className={navClass}>
            <FiAlertCircle />
            Operational Issues
          </NavLink>
        </nav>

        {isSuperAdmin && (
          <>
            <p className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold mt-8 mb-3 px-4">
              Administration
            </p>

            <NavLink to="/admin/dashboard/manage" className={navClass}>
              <FiUsers />
              Admin Management
            </NavLink>
          </>
        )}

        <div className="mt-auto pt-5 border-t border-white/10">
          <p className="text-xs text-slate-300 truncate">
            {profile.email || user.email}
          </p>

          <p className="text-[10px] text-emerald-400 mt-1">
            {profile.role.replace("_", " ")}
          </p>

          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 mt-5 rounded-xl text-sm text-red-400 hover:bg-red-400/10 transition"
          >
            <FiLogOut />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-5 sm:p-8">
        <header className="flex items-center justify-between gap-4 mb-8">
          <div>
            <h2 className="text-xl font-semibold text-white">
              Admin Workspace
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              ListingLogic operational control center
            </p>
          </div>

          <span className="text-[10px] px-3 py-2 rounded-full bg-emerald-400/10 border border-emerald-400/20 text-emerald-300">
            {profile.role.replace("_", " ")}
          </span>
        </header>

        <Outlet context={{ profile }} />
      </main>
    </div>
  );
};

export default AdminDashboard;
