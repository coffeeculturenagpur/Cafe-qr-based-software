"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Cigarette } from "lucide-react";
import { getCafeWithCache } from "../../../lib/cafeClient";
import { useClientAuth } from "../../../lib/useClientAuth";
import { AppLoading } from "../../../components/AppLoading";
import { StaffShell } from "../../../components/StaffShell";
import { CigarettePanel } from "../../../components/staff/CigarettePanel";

export default function KitchenCigarettesPage() {
  const { token, user, ready: authReady } = useClientAuth();
  const role = user?.role || "";
  const cafeId = useMemo(() => String(user?.cafeId || "").trim(), [user?.cafeId]);

  const [cafeInfo, setCafeInfo] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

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
        // Ignore non-fatal cafe fetch errors; CigarettePanel loads its own data.
      }
    },
    [cafeId],
  );

  useEffect(() => {
    if (authReady && token && cafeId) {
      loadCafe(false);
    }
  }, [authReady, token, cafeId, loadCafe]);

  if (!authReady) {
    return (
      <StaffShell
        title="Cigarette filling"
        titleIcon={<Cigarette className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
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
      title="Cigarette filling"
      titleIcon={<Cigarette className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      wide
      contentClassName="w-full max-w-5xl mx-auto pb-10"
    >
      <CigarettePanel
        key={refreshTick}
        id="cigarette-counter"
        cafeId={cafeId}
        token={token}
        cafeInfo={cafeInfo}
        canCreate
        canMarkPaid
        canManagePrincipal
      />
    </StaffShell>
  );
}
