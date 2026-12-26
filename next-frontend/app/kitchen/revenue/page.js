"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Award,
  ClipboardList,
  IndianRupee,
  ListChecks,
  Utensils,
} from "lucide-react";
import { apiFetch } from "../../../lib/api";
import { authHeaders } from "../../../lib/auth";
import { getCafeWithCache } from "../../../lib/cafeClient";
import { connectCafeSocket } from "../../../lib/socket";
import {
  filterKitchenLiveOrders,
  isCigaretteOrder,
  isKitchenLiveOrder,
} from "../../../lib/staffOrderFilters";
import { ordersBusinessDayQueryString } from "../../../lib/staffOrderRange";
import {
  buildCigaretteCategorySet,
  isCigaretteMenuItem,
  normalizeCigaretteCategory,
} from "../../../lib/cigaretteMenu";
import { useClientAuth } from "../../../lib/useClientAuth";
import { AppLoading } from "../../../components/AppLoading";
import { StaffShell } from "../../../components/StaffShell";

function upsertOrder(list, order) {
  const orderId = String(order?._id || "");
  const idx = list.findIndex((x) => String(x?._id || "") === orderId);
  if (idx === -1) return [order, ...list];
  const copy = list.slice();
  copy[idx] = order;
  return copy;
}

function getOrderTotal(order, cafeInfo) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const lineSum = items.reduce(
    (sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0),
    0,
  );
  const hasServerPricing =
    typeof order?.subtotalAmount === "number" &&
    typeof order?.taxAmount === "number";
  const subtotal = hasServerPricing
    ? Number(order.subtotalAmount)
    : Number(order?.totalAmount || lineSum);
  const discount =
    typeof order?.discountAmount === "number"
      ? Number(order.discountAmount)
      : 0;
  const taxRate = Number(cafeInfo?.taxPercent || 0);
  const taxAmount = hasServerPricing
    ? Number(order.taxAmount || 0)
    : subtotal * (taxRate / 100);
  return hasServerPricing
    ? Number(order?.totalAmount || 0)
    : Math.max(0, subtotal + taxAmount - discount);
}

function monthToDateOrdersQueryString() {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  return new URLSearchParams({
    from: from.toISOString(),
    to: now.toISOString(),
    scope: "history",
    status: "paid",
    dateField: "paidAt",
  }).toString();
}

function formatMonthLabel() {
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
  }).format(new Date());
}

export default function KitchenRevenuePage() {
  const { token, user, ready: authReady } = useClientAuth();
  const role = user?.role || "";
  const cafeId = useMemo(() => String(user?.cafeId || "").trim(), [user?.cafeId]);

  const [cafeInfo, setCafeInfo] = useState(null);
  const [menuItems, setMenuItems] = useState([]);
  const [liveOrders, setLiveOrders] = useState([]);
  const [businessDayOrders, setBusinessDayOrders] = useState([]);
  const [todayAllOrders, setTodayAllOrders] = useState([]);
  const [todayOrders, setTodayOrders] = useState([]);
  const [monthOrders, setMonthOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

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

  const loadRevenue = useCallback(
    async ({ forceStatic = false } = {}) => {
      if (!cafeId || !token) return;
      setLoading(true);
      setError("");
      try {
        const businessDayQs = ordersBusinessDayQueryString({ startHour: 1 });
        const todayRevenueQs = `${businessDayQs}&scope=history&status=paid&dateField=paidAt&orderType=all`;
        const monthQs = `${monthToDateOrdersQueryString()}&orderType=all`;
        const [liveList, todayAllList, todayRevenueList, monthList, cafeData, staffMenu] =
          await Promise.all([
            apiFetch(`/api/orders/${cafeId}?scope=kitchen_live`, {
              headers: { ...authHeaders() },
            }),
            apiFetch(`/api/orders/${cafeId}?${businessDayQs}&orderType=all`, {
              headers: { ...authHeaders() },
            }),
            apiFetch(`/api/orders/${cafeId}?${todayRevenueQs}`, {
              headers: { ...authHeaders() },
            }),
            apiFetch(`/api/orders/${cafeId}?${monthQs}`, {
              headers: { ...authHeaders() },
            }),
            getCafeWithCache(cafeId, { force: forceStatic }),
            apiFetch(`/api/menu/${cafeId}/staff`, {
              headers: { ...authHeaders() },
            }).catch(() => []),
          ]);

        const safeTodayAll = Array.isArray(todayAllList) ? todayAllList : [];
        setLiveOrders(filterKitchenLiveOrders(Array.isArray(liveList) ? liveList : []));
        setTodayAllOrders(safeTodayAll);
        setBusinessDayOrders(safeTodayAll.filter((o) => !isCigaretteOrder(o)));
        setTodayOrders(Array.isArray(todayRevenueList) ? todayRevenueList : []);
        setMonthOrders(Array.isArray(monthList) ? monthList : []);
        setCafeInfo(cafeData || null);
        setMenuItems(Array.isArray(staffMenu) ? staffMenu : []);
      } catch (e) {
        setError(e?.message || "Failed to load revenue");
      } finally {
        setLoading(false);
      }
    },
    [cafeId, token],
  );

  useEffect(() => {
    if (authReady && token && cafeId) {
      loadRevenue();
    }
  }, [authReady, token, cafeId, loadRevenue]);

  useEffect(() => {
    if (!cafeId || !token) return undefined;
    const socket = connectCafeSocket(cafeId);
    const syncOrder = (order) => {
      if (!order?._id) return;
      if (isKitchenLiveOrder(order)) {
        setLiveOrders((prev) => upsertOrder(prev, order));
      } else {
        const id = String(order._id);
        setLiveOrders((prev) => prev.filter((o) => String(o?._id || "") !== id));
      }
      setTodayAllOrders((prev) => upsertOrder(prev, order));
      if (!isCigaretteOrder(order)) {
        setBusinessDayOrders((prev) => upsertOrder(prev, order));
      }
      if (String(order?.status || "").toLowerCase() === "paid") {
        setTodayOrders((prev) => upsertOrder(prev, order));
        setMonthOrders((prev) => upsertOrder(prev, order));
      }
    };
    socket.on("NEW_ORDER", syncOrder);
    socket.on("ORDER_UPDATED", syncOrder);
    socket.on("ORDER_PAID", syncOrder);
    return () => {
      socket.off("NEW_ORDER", syncOrder);
      socket.off("ORDER_UPDATED", syncOrder);
      socket.off("ORDER_PAID", syncOrder);
      socket.disconnect();
    };
  }, [cafeId, token]);

  const stats = useMemo(() => {
    const paidToday = todayOrders.filter(
      (o) => String(o?.status || "").trim().toLowerCase() === "paid",
    );
    const paidMonth = monthOrders.filter(
      (o) => String(o?.status || "").trim().toLowerCase() === "paid",
    );

    const todayRevenue = paidToday.reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);
    const monthRevenue = paidMonth.reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);
    const todayFoodRevenue = paidToday
      .filter((o) => !isCigaretteOrder(o))
      .reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);
    const todayCigaretteRevenue = paidToday
      .filter(isCigaretteOrder)
      .reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);
    const cashRevenue = paidToday
      .filter((o) => String(o?.paymentMode || "cash").toLowerCase() === "cash")
      .reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);
    const upiRevenue = paidToday
      .filter((o) => String(o?.paymentMode || "").toLowerCase() === "upi")
      .reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);

    return {
      total: liveOrders.length,
      queue: liveOrders.filter((o) => ["pending", "accepted"].includes(o.status)).length,
      preparing: liveOrders.filter((o) => ["preparing", "baking"].includes(o.status)).length,
      todayTotalOrders: businessDayOrders.length,
      todayRevenue,
      monthRevenue,
      todayFoodRevenue,
      todayCigaretteRevenue,
      cashRevenue,
      upiRevenue,
      paidCount: paidToday.length,
    };
  }, [liveOrders, businessDayOrders, todayOrders, monthOrders, cafeInfo]);

  const topSellingItem = useMemo(() => {
    const cigaretteCategorySet = buildCigaretteCategorySet(cafeInfo);
    const menuById = new Map(
      (Array.isArray(menuItems) ? menuItems : []).map((m) => [String(m._id), m]),
    );
    const isCigaretteLine = (line) => {
      const menuDoc = menuById.get(String(line?.menuItemId || ""));
      if (menuDoc && isCigaretteMenuItem(menuDoc, cigaretteCategorySet)) return true;
      if (isCigaretteMenuItem(line, cigaretteCategorySet)) return true;
      const cat = normalizeCigaretteCategory(line?.category || menuDoc?.category);
      return Boolean(cat && cat.includes("cigaret"));
    };

    const itemStats = new Map();
    for (const order of todayAllOrders) {
      if (String(order?.status || "").trim().toLowerCase() === "rejected") continue;
      if (isCigaretteOrder(order)) continue;
      const seenInOrder = new Set();
      for (const line of Array.isArray(order?.items) ? order.items : []) {
        if (isCigaretteLine(line)) continue;
        const qty = Math.max(0, Number(line?.qty || 0));
        if (!qty) continue;
        const name = String(line?.name || "").trim() || "Item";
        const key = line?.menuItemId ? String(line.menuItemId) : name.toLowerCase();
        const existing = itemStats.get(key) || {
          key,
          name,
          totalQty: 0,
          orderCount: 0,
          revenue: 0,
        };
        existing.totalQty += qty;
        existing.revenue += Number(line?.price || 0) * qty;
        if (!seenInOrder.has(key)) {
          existing.orderCount += 1;
          seenInOrder.add(key);
        }
        itemStats.set(key, existing);
      }
    }
    const sorted = Array.from(itemStats.values()).sort(
      (a, b) =>
        b.totalQty - a.totalQty ||
        b.orderCount - a.orderCount ||
        b.revenue - a.revenue,
    );
    return sorted[0] || null;
  }, [todayAllOrders, cafeInfo, menuItems]);

  if (!authReady || !token || (role && role !== "kitchen" && role !== "super_admin")) {
    return (
      <StaffShell
        title="Revenue"
        titleIcon={<IndianRupee className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      >
        <AppLoading label="Authenticating" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={{
        variant: "kitchen",
        onRefresh: () => loadRevenue({ forceStatic: true }),
        refreshLabel: "Refresh",
        historyHref: "/kitchen/history",
        cafeInfo,
      }}
      title="Revenue"
      titleIcon={<IndianRupee className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      wide
      contentClassName="w-full max-w-5xl mx-auto pb-10 space-y-5"
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {error}
        </div>
      )}

      {loading && !todayOrders.length ? (
        <AppLoading label="Loading revenue" />
      ) : (
        <>
          <section
            aria-label="Today's Top Selling Item"
            className="rounded-xl border border-orange-200/90 bg-gradient-to-r from-orange-50 via-amber-50/70 to-white p-4 shadow-sm dark:border-orange-900/60 dark:from-orange-950/40 dark:via-slate-900 dark:to-slate-900 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
                  <Award className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-black uppercase tracking-[0.16em] text-orange-700 dark:text-orange-300">
                    Today&apos;s Top Selling Item
                  </div>
                  {topSellingItem ? (
                    <div className="mt-0.5 truncate text-lg font-black text-slate-950 dark:text-white sm:text-xl">
                      {topSellingItem.name}
                    </div>
                  ) : (
                    <div className="mt-0.5 text-sm font-semibold text-slate-600 dark:text-slate-400">
                      No items ordered today yet
                    </div>
                  )}
                </div>
              </div>
              {topSellingItem ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="rounded-lg border border-orange-200 bg-white px-3 py-1.5 text-xs font-black text-orange-900 shadow-2xs dark:border-orange-800/60 dark:bg-slate-900 dark:text-orange-200">
                    {topSellingItem.totalQty} sold
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 shadow-2xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    {topSellingItem.orderCount} order{topSellingItem.orderCount === 1 ? "" : "s"}
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-black text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    ₹{topSellingItem.revenue.toFixed(0)}
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" aria-label="Revenue overview">
            <div className="relative overflow-hidden rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-teal-50 to-white p-5 text-emerald-950 shadow-sm dark:border-emerald-700 dark:from-emerald-950 dark:via-emerald-900 dark:to-teal-900 dark:text-white sm:p-6">
              <div className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-emerald-300/30 blur-2xl dark:bg-emerald-300/15" />
              <div className="relative flex h-full flex-col justify-between gap-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-100">
                      <IndianRupee className="h-4 w-4 text-emerald-600 dark:text-emerald-200" aria-hidden="true" />
                      <span className="text-[11px] font-black uppercase tracking-[0.16em]">Revenue desk</span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-100/80">
                      Revenue today ({stats.paidCount} paid)
                    </p>
                  </div>
                  <ArrowUpRight className="h-5 w-5 text-emerald-700 dark:text-emerald-200" aria-hidden="true" />
                </div>

                <div>
                  <div className="text-4xl font-black tabular-nums tracking-tight sm:text-5xl">
                    ₹{stats.todayRevenue.toFixed(0)}
                  </div>
                  <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-emerald-200 pt-4 dark:border-white/15">
                    <div>
                      <div className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-700/75 dark:text-emerald-200/75">
                        {formatMonthLabel()} · MTD
                      </div>
                      <div className="mt-1 text-2xl font-extrabold tabular-nums">
                        ₹{stats.monthRevenue.toFixed(0)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-white/10 dark:text-emerald-100">
                      Excludes rejected
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-orange-200/80 bg-gradient-to-br from-white to-orange-50/70 p-4 shadow-sm dark:border-orange-900/70 dark:from-slate-900 dark:to-orange-950/30">
                <div className="flex items-center justify-between text-orange-700 dark:text-orange-300">
                  <ClipboardList className="h-5 w-5" aria-hidden="true" />
                  <span className="text-[10px] font-black uppercase tracking-[0.14em]">Today</span>
                </div>
                <div className="mt-3 text-3xl font-black tabular-nums text-slate-950 dark:text-slate-100">
                  {stats.todayTotalOrders}
                </div>
                <div className="mt-1 text-xs font-bold text-slate-600 dark:text-slate-400">Orders received</div>
              </div>

              <div className="rounded-xl border border-orange-200/80 bg-white p-4 shadow-sm dark:border-orange-900/70 dark:bg-slate-900">
                <div className="flex items-center justify-between text-orange-700 dark:text-orange-300">
                  <Activity className="h-5 w-5" aria-hidden="true" />
                  <span className="text-[10px] font-black uppercase tracking-[0.14em]">Now</span>
                </div>
                <div className="mt-3 text-3xl font-black tabular-nums text-orange-950 dark:text-orange-200">
                  {stats.total}
                </div>
                <div className="mt-1 text-xs font-bold text-slate-600 dark:text-slate-400">Active on board</div>
              </div>

              <div className="rounded-xl border border-sky-200/80 bg-white p-4 shadow-sm dark:border-sky-900/70 dark:bg-slate-900">
                <div className="flex items-center justify-between text-sky-700 dark:text-sky-300">
                  <ListChecks className="h-5 w-5" aria-hidden="true" />
                  <span className="text-[10px] font-black uppercase tracking-[0.14em]">Next</span>
                </div>
                <div className="mt-3 text-3xl font-black tabular-nums text-slate-950 dark:text-slate-100">
                  {stats.queue}
                </div>
                <div className="mt-1 text-xs font-bold text-slate-600 dark:text-slate-400">In the queue</div>
              </div>

              <div className="rounded-xl border border-amber-200/80 bg-white p-4 shadow-sm dark:border-amber-900/70 dark:bg-slate-900">
                <div className="flex items-center justify-between text-amber-700 dark:text-amber-300">
                  <Utensils className="h-5 w-5" aria-hidden="true" />
                  <span className="text-[10px] font-black uppercase tracking-[0.14em]">Cook</span>
                </div>
                <div className="mt-3 text-3xl font-black tabular-nums text-slate-950 dark:text-slate-100">
                  {stats.preparing}
                </div>
                <div className="mt-1 text-xs font-bold text-slate-600 dark:text-slate-400">Being prepared</div>
              </div>
            </div>
          </section>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white/90 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Food &amp; drinks</div>
              <div className="mt-1.5 text-2xl font-black tabular-nums text-slate-900 dark:text-slate-100">
                ₹{stats.todayFoodRevenue.toFixed(0)}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 shadow-sm dark:border-amber-900/60 dark:bg-amber-950/25">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">Cigarettes</div>
              <div className="mt-1.5 text-2xl font-black tabular-nums text-amber-950 dark:text-amber-200">
                ₹{stats.todayCigaretteRevenue.toFixed(0)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white/90 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Cash today</div>
              <div className="mt-1.5 text-2xl font-black tabular-nums text-slate-900 dark:text-slate-100">
                ₹{stats.cashRevenue.toFixed(0)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white/90 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">UPI today</div>
              <div className="mt-1.5 text-2xl font-black tabular-nums text-slate-900 dark:text-slate-100">
                ₹{stats.upiRevenue.toFixed(0)}
              </div>
            </div>
          </section>
        </>
      )}
    </StaffShell>
  );
}
