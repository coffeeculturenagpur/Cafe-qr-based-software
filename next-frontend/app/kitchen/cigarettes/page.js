"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Package } from "lucide-react";
import { getCafeWithCache } from "../../../lib/cafeClient";
import { useClientAuth } from "../../../lib/useClientAuth";
import { AppLoading } from "../../../components/AppLoading";
import { StaffShell } from "../../../components/StaffShell";
import { KitchenStocksPanel } from "../../../components/staff/KitchenStocksPanel";
import { CigarettePanel } from "../../../components/staff/CigarettePanel";

export default function KitchenStocksPage() {
  const { token, user, ready: authReady } = useClientAuth();
  const role = user?.role || "";
  const cafeId = useMemo(() => String(user?.cafeId || "").trim(), [user?.cafeId]);

  const [cafeInfo, setCafeInfo] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [activeTab, setActiveTab] = useState("kitchen");

  useEffect(() => {
    if (!authReady) return;
    if (!token) {
      window.location.href = "/chef/login";
      return;
    }
    if (role && role !== "kitchen" && role !== "super_admin") {
      window.location.href = "/chef/login";
    }
  }, [authReady, token, role]);

  const loadCafe = useCallback(
    async (force = false) => {
      if (!cafeId) return;
      try {
        const data = await getCafeWithCache(cafeId, { force });
        setCafeInfo(data || null);
      } catch {
        // Non-fatal; panels load their own stock data.
      }
    },
    [cafeId],
  );

  useEffect(() => {
    if (authReady && token && cafeId) {
      loadCafe(false);
    }
  }, [authReady, token, cafeId, loadCafe]);

  if (!authReady || !token || (role && role !== "kitchen" && role !== "super_admin")) {
    return (
      <StaffShell
        title="Stocks"
        titleIcon={<Package className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      >
        <AppLoading label="Authenticating" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={{
        variant: "kitchen",
        onRefresh: () => {
          loadCafe(true);
          setRefreshTick((t) => t + 1);
        },
        refreshLabel: "Refresh",
        historyHref: "/kitchen/history",
        cafeInfo,
      }}
      title="Stocks"
      titleIcon={<Package className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      wide
      contentClassName="w-full max-w-5xl mx-auto pb-10 space-y-5"
    >
      <div
        role="tablist"
        aria-label="Stocks sections"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "kitchen"}
          onClick={() => setActiveTab("kitchen")}
          className={`rounded-lg border px-3 py-2.5 text-center text-base font-black tracking-tight transition sm:text-lg ${
            activeTab === "kitchen"
              ? "border-orange-300 bg-orange-50/70 text-slate-950 shadow-2xs dark:border-orange-500/60 dark:bg-orange-950/40 dark:text-white"
              : "border-transparent bg-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200"
          }`}
        >
          Kitchen
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "cigarette"}
          onClick={() => setActiveTab("cigarette")}
          className={`rounded-lg border px-3 py-2.5 text-center text-base font-black tracking-tight transition sm:text-lg ${
            activeTab === "cigarette"
              ? "border-orange-300 bg-orange-50/70 text-slate-950 shadow-2xs dark:border-orange-500/60 dark:bg-orange-950/40 dark:text-white"
              : "border-transparent bg-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200"
          }`}
        >
          Cigarette
        </button>
      </div>

      {activeTab === "kitchen" ? (
        <KitchenStocksPanel
          key={`kitchen-stocks-${refreshTick}`}
          cafeId={cafeId}
          token={token}
          canManagePrincipal
        />
      ) : (
        <CigarettePanel
          key={`cigarette-panel-${refreshTick}`}
          id="cigarette-counter"
          cafeId={cafeId}
          token={token}
          cafeInfo={cafeInfo}
          canCreate
          canMarkPaid
          canManagePrincipal
        />
      )}
    </StaffShell>
  );
}
