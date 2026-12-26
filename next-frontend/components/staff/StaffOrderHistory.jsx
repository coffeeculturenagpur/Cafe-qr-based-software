"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, History, MoreVertical, Printer, Search, SlidersHorizontal, X } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { authHeaders } from "../../lib/auth";
import { getCafeWithCache } from "../../lib/cafeClient";
import { useClientAuth } from "../../lib/useClientAuth";
import { isCigaretteOrder } from "../../lib/staffOrderFilters";
import { buildReceiptHtml, openPrintWindow } from "../../lib/receiptHtml";
import { executeThermalPrint, getPrinterPreferences, PRINTER_MODES } from "../../lib/thermalPrint";
import { Button } from "../ui/Button";
import { Card, CardContent } from "../ui/Card";
import { Input } from "../ui/Input";
import { StaffShell } from "../StaffShell";
import { MobilePrintModal } from "./MobilePrintModal";
import { AppLoading } from "../AppLoading";
import { formatDatetimeLocal, startOfLocalDay } from "../../lib/datetimeLocal";
import { getCigaretteSalePrice } from "../../lib/cigaretteMenu";

function cigaretteHistoryTotal(order) {
  return (order?.items || []).reduce(
    (sum, item) => sum + getCigaretteSalePrice(item) * Number(item?.qty || 0),
    0
  );
}

function historyOrderTotal(order) {
  return isCigaretteOrder(order)
    ? cigaretteHistoryTotal(order)
    : Number(order?.totalAmount || 0);
}

function orderTimestampMs(order) {
  const raw = order?.paidAt || order?.createdAt || order?.updatedAt;
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
}

function formatOrderTime(order) {
  const raw = order?.createdAt || order?.paidAt;
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function HistoryOrderCard({ order, isMenuOpen, onToggleMenu, onCloseMenu, onPrint }) {
  const cigarette = isCigaretteOrder(order);
  const manual = String(order.source || "").toLowerCase() === "manual";
  const tableLabel = Number(order.tableNumber || 0) > 0 ? `Table ${order.tableNumber}` : "Walk-in";
  const timeLabel = formatOrderTime(order);
  const total = historyOrderTotal(order);

  return (
    <Card className="relative min-w-0 border border-slate-200/90 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      <CardContent className="p-4">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0 flex flex-wrap items-center gap-2 pt-0.5">
            <span className="font-black text-slate-900 dark:text-slate-100">
              #{String(order._id).slice(-6).toUpperCase()}
            </span>
            <span className="text-xs font-bold text-slate-500">· {tableLabel}</span>
          </div>
          <div className="relative flex shrink-0 items-center gap-1.5">
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${cigarette ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
                {cigarette ? "Cigarette" : "Food"}
              </span>
              <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${manual ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900"}`}>
                {manual ? "Manual" : "QR"}
              </span>
              <span className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                String(order.status || "").toLowerCase() === "rejected"
                  ? "bg-red-100 text-red-700"
                  : "bg-emerald-100 text-emerald-800"
              }`}>
                {order.status}
              </span>
            </div>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToggleMenu();
              }}
              aria-label={`Options for order ${String(order._id).slice(-6).toUpperCase()}`}
              aria-expanded={isMenuOpen}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
            {isMenuOpen ? (
              <div
                role="menu"
                onClick={(event) => event.stopPropagation()}
                className="absolute right-0 top-8 z-30 min-w-[8rem] rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMenu();
                    onPrint(order);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold text-slate-800 transition hover:bg-orange-50 hover:text-orange-700 dark:text-slate-100 dark:hover:bg-orange-950/40 dark:hover:text-orange-300"
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Print</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{timeLabel}</span>
          {order.paymentMode ? (
            <span className="ml-auto font-bold uppercase text-slate-600 dark:text-slate-300">
              {String(order.paymentMode)}
            </span>
          ) : null}
        </div>

        {!cigarette && (order.customerName || order.phone) ? (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-700 dark:text-slate-300">
            <span><span className="font-semibold text-slate-500">Customer:</span> {order.customerName || "-"}</span>
            {order.phone ? <span><span className="font-semibold text-slate-500">Phone:</span> {order.phone}</span> : null}
          </div>
        ) : null}

        {Array.isArray(order.items) && order.items.length > 0 ? (
          <div className="mt-2 break-words rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
            {order.items.map((item) => `${item.name} ×${item.qty}`).join(" · ")}
          </div>
        ) : null}

        {order.notes ? (
          <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
            <span className="font-bold uppercase tracking-wide text-amber-700">Note: </span>
            <span className="break-words">{order.notes}</span>
          </div>
        ) : null}

        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-sm font-black text-slate-900 dark:border-slate-800 dark:text-slate-100">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total</span>
          <span className="tabular-nums">₹{total.toFixed(2)}</span>
        </div>
      </CardContent>
    </Card>
  );
}

export default function StaffOrderHistory({ title, backHref, roleGate, dashboardLabel = "Back to dashboard", showPaymentNotes = false }) {
  const { token, user, ready: authReady } = useClientAuth();
  const autoLoadedRef = useRef("");
  const [cafeIdOverride, setCafeIdOverride] = useState("");
  const cafeId = useMemo(() => cafeIdOverride || user?.cafeId || "", [cafeIdOverride, user?.cafeId]);

  const [searchQuery, setSearchQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [minTotal, setMinTotal] = useState("");
  const [maxTotal, setMaxTotal] = useState("");
  const [status, setStatus] = useState("");
  /** @type {"all" | "food" | "cigarette"} */
  const [orderType, setOrderType] = useState("all");
  const [orders, setOrders] = useState([]);
  const [cafeInfo, setCafeInfo] = useState(null);
  const [openMenuOrderId, setOpenMenuOrderId] = useState("");
  const [printModalOrder, setPrintModalOrder] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [paidNotes, setPaidNotes] = useState([]);

  const completedOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders
      .filter((order) => ["paid", "rejected"].includes(String(order?.status || "").trim().toLowerCase()))
      .filter((order) => {
        if (!q) return true;
        const idShort = String(order?._id || "").slice(-6).toLowerCase();
        const tableStr = Number(order?.tableNumber || 0) > 0 ? `table ${order.tableNumber}` : "walk-in";
        const itemNames = Array.isArray(order?.items)
          ? order.items.map((it) => it?.name || "").join(" ")
          : "";
        return [
          idShort,
          tableStr,
          String(order?.tableNumber || ""),
          order?.customerName,
          order?.phone,
          order?.status,
          itemNames,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(q));
      })
      .slice()
      .sort((a, b) => orderTimestampMs(b) - orderTimestampMs(a));
  }, [orders, searchQuery]);

  const regularRevenue = useMemo(
    () => completedOrders.filter((o) => !isCigaretteOrder(o)).reduce((sum, order) => sum + historyOrderTotal(order), 0),
    [completedOrders]
  );
  const cigaretteRevenue = useMemo(
    () => completedOrders.filter(isCigaretteOrder).reduce((sum, order) => sum + historyOrderTotal(order), 0),
    [completedOrders]
  );
  const totalRevenue = regularRevenue + cigaretteRevenue;

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (orderType !== "all") count += 1;
    if (minTotal !== "") count += 1;
    if (maxTotal !== "") count += 1;
    if (status.trim()) count += 1;
    return count;
  }, [orderType, minTotal, maxTotal, status]);

  useEffect(() => {
    if (!showPaymentNotes || !cafeId || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(`chef-customer-notes:${cafeId}`);
      const notes = raw ? JSON.parse(raw) : [];
      setPaidNotes(Array.isArray(notes) ? notes.filter((note) => note?.status === "paid") : []);
    } catch {
      setPaidNotes([]);
    }
  }, [cafeId, showPaymentNotes]);

  useEffect(() => {
    if (!authReady) return;
    if (!token) {
      window.location.href = backHref || "/login";
      return;
    }
    if (roleGate && user?.role && user.role !== roleGate && user.role !== "super_admin") {
      window.location.href = backHref || "/";
    }
  }, [authReady, token, roleGate, user?.role, backHref]);

  useEffect(() => {
    const now = new Date();
    const start = startOfLocalDay(now);
    setFrom(formatDatetimeLocal(start));
    setTo(formatDatetimeLocal(now));
  }, []);

  const load = async (overrides = null) => {
    if (!cafeId) return;
    setLoading(true);
    setError("");
    try {
      const f = overrides?.from ?? from;
      const t = overrides?.to ?? to;
      const min = overrides?.minTotal ?? minTotal;
      const max = overrides?.maxTotal ?? maxTotal;
      const st = overrides?.status ?? status;
      const ot = overrides?.orderType ?? orderType;
      const qs = new URLSearchParams();
      if (f) qs.set("from", new Date(f).toISOString());
      if (t) qs.set("to", new Date(t).toISOString());
      if (min !== "") qs.set("minTotal", String(min));
      if (max !== "") qs.set("maxTotal", String(max));
      if (st.trim()) qs.set("status", st.trim());
      qs.set("scope", "history");
      qs.set("orderType", ot || "all");
      const q = qs.toString();
      const [list, cafeData] = await Promise.all([
        apiFetch(`/api/orders/${cafeId}${q ? `?${q}` : ""}`, {
          headers: { ...(token ? authHeaders() : {}) },
        }),
        getCafeWithCache(cafeId).catch(() => null),
      ]);
      setOrders(Array.isArray(list) ? list : []);
      if (cafeData) setCafeInfo(cafeData);
    } catch (e) {
      setError(e.message || "Failed to load");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authReady || !cafeId || !from || !to) return;
    const key = `${cafeId}:${from}:${to}:${orderType}`;
    if (autoLoadedRef.current === key) return;
    autoLoadedRef.current = key;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, cafeId, from, to, orderType]);

  const applyDatePreset = (daysBack) => {
    const now = new Date();
    const start = startOfLocalDay(now);
    if (daysBack > 0) start.setDate(start.getDate() - daysBack);
    const nextFrom = formatDatetimeLocal(start);
    const nextTo = formatDatetimeLocal(now);
    setFrom(nextFrom);
    setTo(nextTo);
    load({ from: nextFrom, to: nextTo });
  };

  const resetFilters = () => {
    const now = new Date();
    const start = startOfLocalDay(now);
    const nextFrom = formatDatetimeLocal(start);
    const nextTo = formatDatetimeLocal(now);
    setFrom(nextFrom);
    setTo(nextTo);
    setMinTotal("");
    setMaxTotal("");
    setStatus("");
    setOrderType("all");
    setSearchQuery("");
    setFiltersOpen(false);
    load({ from: nextFrom, to: nextTo, minTotal: "", maxTotal: "", status: "", orderType: "all" });
  };

  const printOrderInBrowser = (order) => {
    const isCig = isCigaretteOrder(order);
    const html = buildReceiptHtml(order, cafeInfo, {
      title: isCig ? "Cigarette Bill" : "Final Bill",
      tag: "Customer Copy",
      billType: isCig ? "Counter cigarette sale" : "Order history receipt",
    });
    return openPrintWindow(html);
  };

  const handlePrintHistoryOrder = async (order) => {
    if (!order) return;
    const prefs = getPrinterPreferences();
    if (prefs.mode === PRINTER_MODES.BROWSER) {
      printOrderInBrowser(order);
      return;
    }
    if (prefs.mode === PRINTER_MODES.ASK) {
      setPrintModalOrder(order);
      return;
    }
    try {
      const res = await executeThermalPrint(order, cafeInfo, {
        mode: prefs.mode,
        paperSize: prefs.paperSize,
        billType: "customer",
        webhookUrl: prefs.webhookUrl,
      });
      if (res.status === "browser_fallback") {
        printOrderInBrowser(order);
      } else if (res.status === "need_prompt") {
        setPrintModalOrder(order);
      }
    } catch (e) {
      setError(e?.message || "Direct print unavailable; choose a print option.");
      setPrintModalOrder(order);
    }
  };

  const navConfig = roleGate === "kitchen"
    ? {
        variant: "kitchen",
        onRefresh: () => load(),
        refreshLabel: "Refresh",
        historyHref: "/kitchen/history",
        cafeInfo,
      }
    : {
        variant: "history",
        dashboardHref: backHref || "/",
        backLabel: dashboardLabel,
        onRefresh: () => load(),
        refreshLabel: "Refresh",
        cafeInfo,
      };

  const titleIcon = (
    <History className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />
  );

  if (!authReady || !token || (roleGate && user?.role && user.role !== roleGate && user.role !== "super_admin")) {
    return (
      <StaffShell title={title} titleIcon={titleIcon} contentClassName="mx-auto max-w-5xl">
        <AppLoading label="Loading" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={navConfig}
      title={title}
      titleIcon={titleIcon}
      contentClassName="mx-auto max-w-5xl space-y-4 pb-10"
    >
      {!user?.cafeId && (
        <Card className="border border-orange-100 shadow-sm">
          <CardContent className="p-4">
            <div className="text-sm font-semibold text-slate-800">Venue</div>
            <div className="mt-2 flex gap-2">
              <Input
                value={cafeIdOverride}
                onChange={(e) => setCafeIdOverride(e.target.value)}
                placeholder="cafeId (ObjectId)"
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Horizontal Search + Filter Bar */}
      <div id="staff-history-filters" className="relative space-y-2">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white/95 p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900/95">
          <div className="relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order #, table, name, phone, item..."
              aria-label="Search order history"
              className="h-10 w-full rounded-lg bg-slate-100/80 pl-9 pr-8 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-400/50 dark:bg-slate-800 dark:text-slate-100"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setFiltersOpen((prev) => !prev)}
            aria-expanded={filtersOpen}
            aria-label="Filter orders"
            className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
              filtersOpen || activeFilterCount > 0
                ? "border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/50 dark:text-orange-300"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            {activeFilterCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-md bg-orange-600 px-1 text-[10px] font-black text-white">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Collapsible Compact Filter Drawer */}
        {filtersOpen && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-lg dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyDatePreset(0)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-orange-50 hover:border-orange-200"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => applyDatePreset(1)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-orange-50 hover:border-orange-200"
                >
                  Last 2 days
                </button>
                <button
                  type="button"
                  onClick={() => applyDatePreset(7)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-orange-50 hover:border-orange-200"
                >
                  Last 7 days
                </button>
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-bold text-slate-500 hover:text-red-600"
              >
                Reset
              </button>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">From</div>
                <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 h-9 text-xs" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">To</div>
                <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 h-9 text-xs" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Order type</div>
                <select
                  className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-300/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value)}
                >
                  <option value="all">All orders</option>
                  <option value="food">Food only</option>
                  <option value="cigarette">Cigarettes only</option>
                </select>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Status</div>
                <Input
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  placeholder="paid, rejected"
                  className="mt-1 h-9 text-xs"
                />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Min total (INR)</div>
                <Input value={minTotal} onChange={(e) => setMinTotal(e.target.value)} placeholder="0" className="mt-1 h-9 text-xs" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Max total (INR)</div>
                <Input value={maxTotal} onChange={(e) => setMaxTotal(e.target.value)} placeholder="optional" className="mt-1 h-9 text-xs" />
              </div>
              <div className="sm:col-span-2 flex items-end justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setFiltersOpen(false)}>
                  Close
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setFiltersOpen(false);
                    load();
                  }}
                  disabled={!cafeId || loading}
                >
                  {loading ? "Loading…" : "Apply filters"}
                </Button>
              </div>
            </div>
          </div>
        )}

        {error && <div className="text-sm font-semibold text-red-700">{error}</div>}
      </div>

      {/* Compact Horizontal Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white/85 px-4 py-2.5 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900/85">
        <div className="font-bold text-slate-800 dark:text-slate-200">
          {completedOrders.length} {completedOrders.length === 1 ? "order" : "orders"} (newest first)
        </div>
        <div className="flex flex-wrap items-center gap-3 font-semibold text-slate-600 dark:text-slate-400">
          <span>Food: <strong className="text-slate-900 dark:text-slate-100">₹{regularRevenue.toFixed(0)}</strong></span>
          <span>Cigarettes: <strong className="text-amber-800 dark:text-amber-300">₹{cigaretteRevenue.toFixed(0)}</strong></span>
          <span>Total: <strong className="text-emerald-700 dark:text-emerald-400">₹{totalRevenue.toFixed(0)}</strong></span>
        </div>
      </div>

      {/* Time-Ordered Orders List */}
      {openMenuOrderId ? (
        <div
          className="fixed inset-0 z-20"
          aria-hidden="true"
          onClick={() => setOpenMenuOrderId("")}
        />
      ) : null}
      <div className="space-y-3">
        {loading && completedOrders.length === 0 ? (
          <AppLoading label="Loading orders" />
        ) : completedOrders.length > 0 ? (
          completedOrders.map((order) => (
            <HistoryOrderCard
              key={order._id}
              order={order}
              isMenuOpen={openMenuOrderId === String(order._id)}
              onToggleMenu={() =>
                setOpenMenuOrderId((prev) =>
                  prev === String(order._id) ? "" : String(order._id)
                )
              }
              onCloseMenu={() => setOpenMenuOrderId("")}
              onPrint={handlePrintHistoryOrder}
            />
          ))
        ) : cafeId ? (
          <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400">
            No orders match your search or filters.
          </div>
        ) : null}
      </div>

      {showPaymentNotes && paidNotes.length > 0 ? (
        <Card className="border border-emerald-100 shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900">Paid payment notes</div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                {paidNotes.length} paid
              </div>
            </div>
            <div className="mt-3 space-y-2">
              {paidNotes.map((note) => (
                <div key={note.id} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2 font-bold text-slate-900">
                    <span>{note.customerName}{note.phone ? ` · ${note.phone}` : ""}</span>
                    <span>₹{Number(note.amountDue || 0).toFixed(2)}</span>
                  </div>
                  <div className="mt-1 text-slate-700">{note.note}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <MobilePrintModal
        isOpen={Boolean(printModalOrder)}
        onClose={() => setPrintModalOrder(null)}
        pendingOrder={printModalOrder}
        pendingBillType="customer"
        cafeInfo={cafeInfo}
        onDirectPrintBrowser={(order) => printOrderInBrowser(order)}
      />
    </StaffShell>
  );
}

