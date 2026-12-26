"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/api";
import { isOrderInLocalToday, ordersTodayQueryString } from "../../lib/staffOrderRange";
import { filterWaiterLiveOrders, isWaiterLiveOrder } from "../../lib/staffOrderFilters";
import { maybeNotifyBrowser, playSuccess, playWaiterReady, requestNotificationPermission } from "../../lib/sounds";
import { motion, useReducedMotion } from "framer-motion";
import { authHeaders } from "../../lib/auth";
import { useClientAuth } from "../../lib/useClientAuth";
import { useMounted } from "../../lib/useMounted";
import { StaffShell } from "../../components/StaffShell";
import SoundControl from "../../components/SoundControl";
import { connectCafeSocket } from "../../lib/socket";
import { Button } from "../../components/ui/Button";
import { Card, CardContent } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { AppLoading } from "../../components/AppLoading";
import { groupOrdersByTable } from "../../lib/orderGrouping";
import { getOrderStatusPalette } from "../../lib/orderStatusPalette";
import { formatOrderAcceptedAt, formatOrderAcceptToServe, formatOrderServedAt } from "../../lib/orderTiming";
import { TableStatusPad } from "../../components/staff/TableStatusPad";
import { CigarettePanel } from "../../components/staff/CigarettePanel";
import { MobilePrintModal } from "../../components/staff/MobilePrintModal";
import {
  PRINTER_MODES,
  getPrinterPreferences,
  executeThermalPrint,
} from "../../lib/thermalPrint";
import { escapeHtml } from "../../lib/receiptHtml";
import { getCafeWithCache } from "../../lib/cafeClient";
import { ChevronDown, X, Printer } from "lucide-react";

function upsertOrder(list, order) {
  const idx = list.findIndex((x) => x._id === order._id);
  if (idx === -1) return [order, ...list];
  const copy = list.slice();
  copy[idx] = order;
  return copy;
}

function getOrderTotal(order, cafeInfo) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const lineSum = items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0), 0);
  const hasServerPricing = typeof order?.subtotalAmount === "number" && typeof order?.taxAmount === "number";
  const taxRate = Number(cafeInfo?.taxPercent || 0);
  const subtotal = hasServerPricing ? Number(order.subtotalAmount) : Number(order?.totalAmount || lineSum);
  const discount = typeof order?.discountAmount === "number" ? Number(order.discountAmount) : 0;
  const tax = hasServerPricing ? Number(order.taxAmount || 0) : subtotal * (taxRate / 100);
  return hasServerPricing ? Number(order?.totalAmount || 0) : Math.max(0, subtotal + tax - discount);
}

function waiterActionButtonClass(kind) {
  const shared = "min-h-[42px] w-full justify-center border font-black tracking-[0.02em] shadow-sm";
  if (kind === "served") {
    return `${shared} border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100`;
  }
  if (kind === "paid") {
    return `${shared} border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100`;
  }
  if (kind === "rejected") {
    return `${shared} border-red-200 bg-red-50 text-red-800 hover:bg-red-100`;
  }
  if (kind === "pdf") {
    return `${shared} border-slate-300 bg-white text-slate-900 hover:bg-slate-100`;
  }
  return shared;
}

export default function WaiterPage() {
  const { token, user, ready: authReady } = useClientAuth();
  const role = user?.role || "";
  const mounted = useMounted();
  const reducedMotion = useReducedMotion();

  const [cafeIdOverride, setCafeIdOverride] = useState("");
  const cafeId = useMemo(() => cafeIdOverride || user?.cafeId || "", [cafeIdOverride, user?.cafeId]);

  const [orders, setOrders] = useState([]);
  const [todayOrders, setTodayOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [socketState, setSocketState] = useState("disconnected");
  const [readyNotice, setReadyNotice] = useState(null);
  const [cafeInfo, setCafeInfo] = useState(null);
  const [expandedTables, setExpandedTables] = useState({});
  const [selectedTableKey, setSelectedTableKey] = useState("");
  const [blinkingTables, setBlinkingTables] = useState({});
  const [activeTab, setActiveTab] = useState("tables");
  const [mobilePrintModalOpen, setMobilePrintModalOpen] = useState(false);
  const [mobilePrintOrder, setMobilePrintOrder] = useState(null);
  const [mobilePrintBillType, setMobilePrintBillType] = useState("customer");
  const tableCardRefs = useRef({});

  const stats = useMemo(() => {
    const total = orders.length;
    const ready = orders.filter((o) => o.status === "ready").length;
    const served = orders.filter((o) => o.status === "served").length;
    const todayTotalOrders = todayOrders.length;
    const todayRevenue = todayOrders
      .filter((o) => String(o?.status || "").toLowerCase() !== "rejected")
      .reduce((sum, order) => sum + getOrderTotal(order, cafeInfo), 0);
    return { total, ready, served, todayTotalOrders, todayRevenue };
  }, [orders, todayOrders, cafeInfo]);

  const groupedOrders = useMemo(() => groupOrdersByTable(orders), [orders]);
  const selectedGroup = useMemo(
    () => groupedOrders.find((group) => group.tableKey === selectedTableKey) || null,
    [groupedOrders, selectedTableKey]
  );

  useEffect(() => {
    if (!authReady) return;
    if (!token) {
      window.location.href = "/waiter/login";
      return;
    }
    if (role && role !== "staff" && role !== "super_admin") {
      window.location.href = "/waiter/login";
    }
  }, [authReady, token, role]);

  const load = useCallback(async () => {
    if (!cafeId || !token) return;
    setLoading(true);
    setError("");
    try {
      const qs = ordersTodayQueryString();
      const list = await apiFetch(`/api/orders/${cafeId}?${qs}`, { headers: { ...authHeaders() } });
      const normalizedList = Array.isArray(list) ? list : [];
      setTodayOrders(normalizedList);
      setOrders(filterWaiterLiveOrders(normalizedList));
    } catch (e) {
      setError(e.message || "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, [cafeId, token]);

  useEffect(() => {
    if (authReady && token && cafeId) load();
  }, [authReady, token, cafeId, load]);

  useEffect(() => {
    let cancelled = false;
    const loadCafe = async () => {
      if (!cafeId || !authReady || !token) return;
      try {
        const data = await getCafeWithCache(cafeId);
        if (!cancelled) setCafeInfo(data || null);
      } catch {
        if (!cancelled) setCafeInfo(null);
      }
    };
    loadCafe();
    return () => {
      cancelled = true;
    };
  }, [cafeId, authReady, token]);

  useEffect(() => {
    if (!cafeId) return;

    const socket = connectCafeSocket(cafeId);
    setSocketState("connecting");

    socket.on("connect", () => setSocketState("connected"));
    socket.on("disconnect", () => setSocketState("disconnected"));

    const onOrder = (order) => {
      if (!isOrderInLocalToday(order)) return;
      setTodayOrders((prev) => upsertOrder(prev, order));
      if (!isWaiterLiveOrder(order)) {
        setOrders((prev) => prev.filter((o) => o._id !== order._id));
        return;
      }
      const tableNumber = Number(order?.tableNumber || 0);
      if (tableNumber > 0) {
        setBlinkingTables((prev) => ({ ...prev, [tableNumber]: true }));
      }
      setOrders((prev) => upsertOrder(prev, order));
    };

    socket.on("NEW_ORDER", onOrder);
    socket.on("ORDER_UPDATED", onOrder);
    socket.on("ORDER_READY", (order) => {
      onOrder(order);
      playWaiterReady();
      maybeNotifyBrowser("Order ready to serve", `Table ${order?.tableNumber}`);
      setReadyNotice({
        id: order?._id,
        tableNumber: order?.tableNumber,
        customerName: order?.customerName,
      });
      setTimeout(() => setReadyNotice(null), 6000);
    });
    socket.on("ORDER_PAID", onOrder);

    return () => {
      socket.off("NEW_ORDER", onOrder);
      socket.off("ORDER_UPDATED", onOrder);
      socket.off("ORDER_READY");
      socket.off("ORDER_PAID", onOrder);
      socket.disconnect();
    };
  }, [cafeId]);

  useEffect(() => {
    if (selectedTableKey && !selectedGroup) {
      setSelectedTableKey("");
    }
  }, [selectedGroup, selectedTableKey]);

  const setStatus = async (orderId, status, options = {}) => {
    const { playSoundOnSuccess = true } = options;
    setLoading(true);
    setError("");
    try {
      const updated = await apiFetch(`/api/orders/${orderId}`, {
        method: "PUT",
        headers: { ...(token ? authHeaders() : {}) },
        body: JSON.stringify({ status }),
      });
      setOrders((prev) => {
        const next = upsertOrder(prev, updated);
        return filterWaiterLiveOrders(next);
      });
      setTodayOrders((prev) => upsertOrder(prev, updated));
      if (playSoundOnSuccess) playSuccess();
    } catch (e) {
      setError(e.message || "Failed to update order");
    } finally {
      setLoading(false);
    }
  };

  const handleStatusAction = (orderId, status) => {
    playSuccess();
    setStatus(orderId, status, { playSoundOnSuccess: false });
  };

  const toggleTableExpanded = (tableKey) => {
    setExpandedTables((prev) => ({ ...prev, [tableKey]: !prev[tableKey] }));
  };

  const openTableOrders = useCallback((tableSelection) => {
    const tableKey = tableSelection?.tableKey;
    const tableNumber = Number(tableSelection?.tableNumber || 0);
    if (!tableKey || !tableSelection?.hasOrders) return;

    setSelectedTableKey(tableKey);
    setExpandedTables((prev) => ({ ...prev, [tableKey]: true }));
    if (tableNumber > 0) {
      setBlinkingTables((prev) => ({ ...prev, [tableNumber]: false }));
    }

    window.setTimeout(() => {
      const node = tableCardRefs.current?.[tableKey];
      if (node && typeof node.scrollIntoView === "function") {
        node.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 120);
  }, []);

  const downloadReceiptPdfBrowser = (order) => {
    const itemsRows = (Array.isArray(order.items) ? order.items : [])
      .map(
        (it) => `
          <tr>
            <td class="item-name">${escapeHtml(it.name || "Item")}</td>
            <td class="qty">${Number(it.qty || 0)}</td>
            <td class="price">INR ${(Number(it.price || 0) * Number(it.qty || 0)).toFixed(2)}</td>
          </tr>
        `
      )
      .join("");

    const orderIdShort = String(order._id || "").slice(-6);
    const createdAt = order.createdAt ? new Date(order.createdAt).toLocaleString() : new Date().toLocaleString();
    const updatedAt = order.updatedAt ? new Date(order.updatedAt).toLocaleString() : createdAt;
    const hasLaterAdditions =
      Boolean(order.updatedAt && order.createdAt) &&
      new Date(order.updatedAt).getTime() - new Date(order.createdAt).getTime() > 60 * 1000;
    const lineSum = (Array.isArray(order.items) ? order.items : []).reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);
    const hasServerPricing = typeof order.subtotalAmount === "number" && typeof order.taxAmount === "number";
    const taxRate = Number(cafeInfo?.taxPercent || 0);
    const discountType = cafeInfo?.discountType || "percent";
    const discountValue = Number(cafeInfo?.discountValue || 0);
    const subtotal = hasServerPricing ? Number(order.subtotalAmount) : Number(order.totalAmount || lineSum);
    const tax = hasServerPricing ? Number(order.taxAmount) : (subtotal * taxRate) / 100;
    const discount = hasServerPricing
      ? Number(order.discountAmount || 0)
      : discountType === "fixed"
        ? discountValue
        : (subtotal * discountValue) / 100;
    const total = hasServerPricing ? Number(order.totalAmount || 0) : Math.max(0, subtotal + tax - discount);
    const cafeName = cafeInfo?.name || "QRDine";
    const billLogo = new URL("/tcc-logo.png", window.location.origin).href;
    const orderNote = typeof order?.notes === "string" ? order.notes.trim() : "";
    const safeOrderIdShort = escapeHtml(orderIdShort);
    const safeCafeName = escapeHtml(cafeName);
    const safeTableNumber = escapeHtml(order.tableNumber || "Walk-in");
    const safeCustomerName = escapeHtml(order.customerName || "Guest");
    const safePhone = escapeHtml(order.phone || "-");
    const safeCreatedAt = escapeHtml(createdAt);
    const safeUpdatedAt = escapeHtml(updatedAt);
    const safeOrderNote = escapeHtml(orderNote);
    const safePayment = escapeHtml(String(order.paymentMode || "cash").toUpperCase());
    const safeStatus = escapeHtml(String(order.status || "pending").toUpperCase());

    const html = `
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Receipt #${safeOrderIdShort}</title>
          <style>
            @page {
              size: 80mm auto;
              margin: 3mm;
            }

            * {
              box-sizing: border-box;
            }

            html, body {
              margin: 0;
              padding: 0;
              background: #fff;
              color: #111827;
              font-family: "Courier New", Courier, monospace;
              font-size: 11px;
              line-height: 1.35;
              font-weight: 700;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }

            body, body * {
              font-weight: 700 !important;
              color: #000 !important;
            }

            body {
              width: 74mm;
              margin: 0 auto;
              padding: 2mm 0;
            }

            h1 {
              margin: 0;
              font-size: 15px;
              text-align: center;
              letter-spacing: 0.04em;
            }

            .center {
              text-align: center;
            }

            .logo {
              display: block;
              width: 220px;
              height: 130px;
              margin: 0 auto 8px;
              object-fit: contain;
            }

            .cafe-name {
              margin-bottom: 4px;
              font-size: 14px;
              font-weight: 700;
              text-align: center;
              text-transform: uppercase;
              word-break: break-word;
            }

            .meta {
              margin-top: 8px;
            }

            .meta div {
              margin: 1px 0;
              word-break: break-word;
            }

            .divider {
              margin: 8px 0;
              border-top: 1px dashed #111827;
            }

            table {
              width: 100%;
              border-collapse: collapse;
              table-layout: fixed;
            }

            th, td {
              padding: 4px 0;
              vertical-align: top;
            }

            th {
              font-size: 10px;
              text-transform: uppercase;
              letter-spacing: 0.04em;
              text-align: left;
              border-bottom: 1px dashed #111827;
            }

            .item-name {
              width: 58%;
              padding-right: 6px;
              word-break: break-word;
            }

            .qty {
              width: 12%;
              text-align: center;
            }

            .price {
              width: 30%;
              text-align: right;
              white-space: nowrap;
            }

            .summary {
              margin-top: 8px;
            }

            .line {
              display: flex;
              align-items: flex-start;
              justify-content: space-between;
              gap: 12px;
              margin-top: 4px;
            }

            .line span:first-child {
              flex: 1 1 auto;
            }

            .line span:last-child {
              flex: 0 0 auto;
              white-space: nowrap;
              text-align: right;
            }

            .total {
              margin-top: 6px;
              padding-top: 6px;
              border-top: 1px dashed #111827;
              font-size: 13px;
              font-weight: 700;
            }

            .note-box {
              margin-top: 8px;
              padding-top: 6px;
              border-top: 1px dashed #111827;
            }

            .note-title {
              font-size: 10px;
              font-weight: 700;
              text-transform: uppercase;
              letter-spacing: 0.04em;
            }

            .note-text {
              margin-top: 3px;
              word-break: break-word;
              white-space: pre-wrap;
            }

            .footer {
              margin-top: 10px;
              padding-top: 6px;
              border-top: 1px dashed #111827;
              text-align: center;
              font-size: 10px;
            }

            @media print {
              html, body {
                width: 80mm;
              }

              body {
                width: 74mm;
              }
            }
          </style>
        </head>
        <body>
          <img class="logo" src="${billLogo}" alt="The Coffee Culture logo" />
          <div class="cafe-name">${safeCafeName}</div>
          <h1>Final Bill</h1>
          <div class="center">--------------------------------</div>
          <div class="meta">
            <div>Order: #${safeOrderIdShort}</div>
            <div>Table: ${safeTableNumber}</div>
            <div>Customer: ${safeCustomerName}</div>
            <div>Phone: ${safePhone}</div>
            <div>Opened: ${safeCreatedAt}</div>
            <div>Last updated: ${safeUpdatedAt}</div>
            <div>Bill type: Combined final bill</div>
          </div>
          ${hasLaterAdditions ? `
            <div class="note-box">
              <div class="note-title">Order activity</div>
              <div class="note-text">This bill includes items added later by the same guest on this table.</div>
            </div>
          ` : ""}
          <div class="divider"></div>
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th class="qty">Qty</th>
                <th class="price">Total</th>
              </tr>
            </thead>
            <tbody>
              ${itemsRows}
            </tbody>
          </table>
          <div class="summary">
            <div class="line">
              <span>Subtotal</span>
              <span>INR ${subtotal.toFixed(2)}</span>
            </div>
            <div class="line">
              <span>Tax (${taxRate.toFixed(2)}%)</span>
              <span>INR ${tax.toFixed(2)}</span>
            </div>
            <div class="line">
              <span>Discount (${discountType === "fixed" ? "INR" : `${discountValue.toFixed(2)}%`})</span>
              <span>INR ${discount.toFixed(2)}</span>
            </div>
            <div class="line total">
              <span>Total</span>
              <span>INR ${total.toFixed(2)}</span>
            </div>
          </div>
          ${safeOrderNote ? `
            <div class="note-box">
              <div class="note-title">Order note</div>
              <div class="note-text">${safeOrderNote}</div>
            </div>
          ` : ""}
          <div class="footer">
            <div>Payment: ${safePayment}</div>
            <div>Status: ${safeStatus}</div>
            <div>Generated by Coffee Culture</div>
          </div>
        </body>
      </html>
    `;

    const receiptWindow = window.open("", "_blank", "width=420,height=720");
    if (!receiptWindow) return;
    receiptWindow.onload = () => {
      receiptWindow.focus();
      receiptWindow.print();
    };
    receiptWindow.document.open();
    receiptWindow.document.write(html);
    receiptWindow.document.close();
  };

  const downloadReceiptPdf = async (order) => {
    if (!order) return;
    const prefs = getPrinterPreferences();

    if (prefs.mode === PRINTER_MODES.BROWSER) {
      downloadReceiptPdfBrowser(order);
      return;
    }

    if (prefs.mode === PRINTER_MODES.ASK) {
      setMobilePrintOrder(order);
      setMobilePrintBillType("customer");
      setMobilePrintModalOpen(true);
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
        downloadReceiptPdfBrowser(order);
        return;
      }
      if (res.status === "need_prompt") {
        setMobilePrintOrder(order);
        setMobilePrintBillType("customer");
        setMobilePrintModalOpen(true);
        return;
      }
    } catch (err) {
      console.warn("Thermal print error, opening modal:", err);
      setMobilePrintOrder(order);
      setMobilePrintBillType("customer");
      setMobilePrintModalOpen(true);
    }
  };

  const motionInitial = mounted && !reducedMotion ? { opacity: 0, y: 10 } : false;

  if (!authReady || !token || (role && role !== "staff" && role !== "super_admin")) {
    return (
      <StaffShell title="Waiter dashboard" subtitle="Loading…">
        <AppLoading label="Authenticating" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={{
        variant: "waiter",
        onRefresh: load,
        historyHref: "/waiter/history",
      }}
      badge={
        <span className="inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-orange-700 shadow">
          Waiter Operations
        </span>
      }
      title="Waiter dashboard"
      subtitle="Track ready orders and update service status."
      actions={
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setMobilePrintOrder(null);
              setMobilePrintBillType("customer");
              setMobilePrintModalOpen(true);
            }}
            className="h-9 px-3 gap-1.5 text-xs font-bold border-orange-300 dark:border-orange-800 text-orange-800 dark:text-orange-200 hover:bg-orange-50 dark:hover:bg-orange-950/40"
            title="Printer Settings (Bluetooth / RawBT / Browser)"
          >
            <Printer className="h-4 w-4" />
            <span className="hidden sm:inline">Printer</span>
          </Button>
          <SoundControl />
        </div>
      }
      contentClassName="mx-auto w-full max-w-6xl"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{stats.todayTotalOrders}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Today's Orders</div>
            </div>
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">INR {stats.todayRevenue.toFixed(0)}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Today's Revenue</div>
            </div>
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{stats.total}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Total</div>
            </div>
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{stats.ready}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Ready</div>
            </div>
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{stats.served}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Served</div>
            </div>
          </div>
          <Button variant="outline" onClick={load} disabled={!cafeId || loading} className="min-w-[110px]">
            Refresh
          </Button>
          <div className="min-w-0 text-sm text-slate-600">
            Socket: <span className="font-semibold">{socketState}</span>
          </div>
          <Link
            href="/waiter/history"
            className="inline-flex items-center rounded-full border border-orange-200 bg-white px-4 py-2 text-sm font-semibold text-orange-800 shadow-sm hover:bg-orange-50"
          >
            History
          </Link>
          <Button
            type="button"
            variant="outline"
            className="min-w-[140px] text-xs sm:text-sm"
            onClick={() => requestNotificationPermission()}
          >
            Enable alerts
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("tables")}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              activeTab === "tables"
                ? "bg-orange-600 text-white shadow"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Tables
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("cigarettes")}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              activeTab === "cigarettes"
                ? "bg-amber-700 text-white shadow"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Cigarettes
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
          <span>Paid orders move to History automatically.</span>
          <span>Prepared = Ready.</span>
          <span>Cigarettes are counter-only (not on QR menu).</span>
        </div>

        {activeTab === "cigarettes" ? (
          <CigarettePanel cafeId={cafeId} token={token} cafeInfo={cafeInfo} canCreate canMarkPaid />
        ) : (
          <>
        {readyNotice && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 shadow">
            Order ready for Table {readyNotice.tableNumber}{" "}
            {readyNotice.customerName ? `(${readyNotice.customerName})` : ""}
          </div>
        )}

        {!user?.cafeId && (
          <Card className="border border-orange-100 shadow-xl">
            <CardContent>
              <div className="font-bold">Cafe scope</div>
              <div className="mt-1 text-sm text-gray-600">Enter a cafeId to view orders.</div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input
                  value={cafeIdOverride}
                  onChange={(e) => setCafeIdOverride(e.target.value)}
                  placeholder="cafeId (ObjectId)"
                />
                <Button variant="outline" onClick={load} disabled={!cafeIdOverride || loading}>
                  Load
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {error && <div className="text-red-700 font-semibold">{error}</div>}

        <TableStatusPad
          title="Table dial pad"
          subtitle="Blinking tables have new activity. Click a table number to open its orders in a popup."
          totalTables={cafeInfo?.numberOfTables}
          groups={groupedOrders}
          expandedTables={expandedTables}
          onSelectTable={openTableOrders}
          blinkingTableNumbers={blinkingTables}
          selectedTableNumber={selectedGroup?.tableNumber}
        />

        {false && <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2 2xl:grid-cols-3">
          {groupedOrders.map((group) => {
            const latestOrder = group.latestOrder;
            const groupedStatus =
              group.orders.find((order) => String(order?.status || "").toLowerCase() === "ready")?.status ||
              latestOrder?.status;
            const statusPalette = getOrderStatusPalette(groupedStatus);
            const isExpanded = Boolean(expandedTables[group.tableKey]);
            return (
            <motion.div
              key={group.tableKey}
              ref={(node) => {
                if (node) tableCardRefs.current[group.tableKey] = node;
              }}
              initial={motionInitial}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
            >
              <Card className={`shadow-md ${statusPalette.cardClassName || ""}`} style={statusPalette.cardStyle}>
                <CardContent style={statusPalette.bodyStyle}>
                  <button
                    type="button"
                    onClick={() => toggleTableExpanded(group.tableKey)}
                    className={`flex w-full flex-wrap items-start justify-between gap-2 px-2.5 py-2 text-left ${
                      String(groupedStatus || "").toLowerCase() === "ready" ? "kitchen-order-attention rounded-xl p-1" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`text-[18px] font-black leading-none ${statusPalette.titleClassName || "text-slate-900"}`}>Table {group.tableNumber}</div>
                      <div className={`break-words text-[11px] font-extrabold ${statusPalette.mutedTextClassName || "text-gray-600"}`}>
                        {group.customerNames.length ? group.customerNames.join(", ") : "Guest"}
                      </div>
                      <div className={`mt-1 text-xs ${statusPalette.mutedTextClassName || "text-slate-500"}`}>
                        {group.orders.length} orders • {group.phones.length ? group.phones.join(" • ") : "No phone"}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-extrabold uppercase ${statusPalette.pillClassName || ""}`}
                        style={statusPalette.pillStyle}
                      >
                        {statusPalette.normalized || groupedStatus}
                      </div>
                      <div className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase ${statusPalette.mutedTextClassName || "text-slate-500"}`}>
                        <ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                        {isExpanded ? "Hide orders" : "Show orders"}
                      </div>
                    </div>
                  </button>

                  {isExpanded ? (
                    <div className="mt-2 space-y-2 px-2 pb-2 sm:px-2.5">
                      {group.orders.map((o) => {
                        const orderPalette = getOrderStatusPalette(o.status);
                        return (
                          <div key={o._id} className="rounded-md border border-slate-200 bg-white/60 p-2">
                            <div className="flex flex-wrap items-start justify-between gap-1.5">
                              <div className="min-w-0">
                                <div className={`text-[14px] font-black leading-tight ${orderPalette.titleClassName || "text-slate-900"}`}>Order #{String(o._id).slice(-6)}</div>
                                <div className={`break-words text-[11px] font-bold leading-tight ${orderPalette.mutedTextClassName || "text-gray-600"}`}>
                                  {o.customerName || "Guest"} - {o.phone || "-"}
                                </div>
                              </div>
                              <div
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${orderPalette.pillClassName || ""}`}
                                style={orderPalette.pillStyle}
                              >
                                {orderPalette.normalized || o.status}
                              </div>
                            </div>

                            <div
                              className={`mt-1.5 max-h-[5.5rem] space-y-1 overflow-y-auto rounded-md border p-1.5 text-[12px] ${orderPalette.panelClassName || "border-slate-100"} ${orderPalette.panelTextClassName || "text-slate-900"}`}
                              style={orderPalette.panelStyle}
                            >
                              {o.items.map((it, idx) => (
                                <div key={idx} className="flex items-start justify-between gap-2">
                                  <span className="min-w-0 break-words font-extrabold text-slate-900">
                                    {it.name} <span className="font-semibold text-slate-600">x {it.qty}</span>
                                  </span>
                                  <span className="shrink-0 font-extrabold text-slate-900">INR {(it.price * it.qty).toFixed(2)}</span>
                                </div>
                              ))}
                            </div>

                            {o.paymentMode && (
                              <div className={`mt-1.5 text-[11px] font-extrabold ${orderPalette.textClassName || "text-slate-700"}`}>
                                Payment: {String(o.paymentMode).toUpperCase()}
                              </div>
                            )}
                            <div className={`mt-1 text-[11px] font-semibold ${orderPalette.mutedTextClassName || "text-slate-600"}`}>
                              Accepted-at: {formatOrderAcceptedAt(o)} | Served-at: {formatOrderServedAt(o)} | Accept-Serve: {formatOrderAcceptToServe(o)}
                            </div>

                            {o.notes ? (
                              <div className="mt-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                                <div className="text-[10px] font-extrabold uppercase tracking-wide text-amber-700">Order note</div>
                                <div className="mt-0.5 break-words font-semibold leading-snug">{o.notes}</div>
                              </div>
                            ) : null}

                            {(() => {
                              const lineSum = o.items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);
                              const hasServerPricing = typeof o.subtotalAmount === "number" && typeof o.taxAmount === "number";
                              const subtotal = hasServerPricing ? Number(o.subtotalAmount) : Number(o.totalAmount || lineSum);
                              const discount = typeof o.discountAmount === "number" ? Number(o.discountAmount) : 0;
                              const taxRate = Number(cafeInfo?.taxPercent || 0);
                              const taxAmount = hasServerPricing ? Number(o.taxAmount) : subtotal * (taxRate / 100);
                              const totalFinal = hasServerPricing ? Number(o.totalAmount || 0) : subtotal + taxAmount;
                              return (
                                <div
                                  className={`mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 rounded-md border px-2 py-1.5 text-[11px] ${orderPalette.panelClassName || "border-slate-100"} ${orderPalette.panelTextClassName || "text-slate-900"}`}
                                  style={orderPalette.panelStyle}
                                >
                                  <div className={`font-semibold ${orderPalette.panelMutedTextClassName || "text-slate-600"}`}>
                                    <span>Subtotal</span>
                                  </div>
                                  <div className={`text-right font-bold ${orderPalette.panelMutedTextClassName || "text-slate-600"}`}>INR {subtotal.toFixed(2)}</div>
                                  {discount > 0 && (
                                    <div className={`font-semibold ${orderPalette.panelMutedTextClassName || "text-slate-600"}`}>
                                      <span>Discount</span>
                                    </div>
                                  )}
                                  {discount > 0 && (
                                    <div className={`text-right font-bold ${orderPalette.panelMutedTextClassName || "text-slate-600"}`}>- INR {discount.toFixed(2)}</div>
                                  )}
                                  <div className={`font-semibold ${orderPalette.panelMutedTextClassName || "text-slate-600"}`}>
                                    <span>Tax {!hasServerPricing && taxRate ? `(${taxRate}%)` : ""}</span>
                                  </div>
                                  <div className={`text-right font-bold ${orderPalette.panelMutedTextClassName || "text-slate-600"}`}>INR {taxAmount.toFixed(2)}</div>
                                  <div className={`font-extrabold ${orderPalette.panelTextClassName || "text-slate-900"}`}>
                                    <span>Total</span>
                                  </div>
                                  <div className={`text-right font-extrabold ${orderPalette.panelTextClassName || "text-slate-900"}`}>INR {totalFinal.toFixed(2)}</div>
                                </div>
                              );
                            })()}

                            <div className="mt-1.5 grid grid-cols-2 gap-1 sm:grid-cols-4">
                              <Button size="sm" className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold" variant="outline" onClick={() => handleStatusAction(o._id, "served")} disabled={loading}>
                                Served
                              </Button>
                              <Button size="sm" className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold" variant="outline" onClick={() => handleStatusAction(o._id, "paid")} disabled={loading}>
                                Paid
                              </Button>
                              <Button size="sm" className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold" variant="outline" onClick={() => handleStatusAction(o._id, "rejected")} disabled={loading}>
                                Reject
                              </Button>
                              <Button size="sm" className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold" variant="outline" onClick={() => downloadReceiptPdf(o)} disabled={loading}>
                                PDF
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </motion.div>
            );
          })}

          {false && orders.map((o) => {
            const statusPalette = getOrderStatusPalette(o.status);
            return (
            <motion.div key={o._id} initial={motionInitial} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
              <Card className={`shadow-lg ${statusPalette.cardClassName || ""}`} style={statusPalette.cardStyle}>
                <CardContent style={statusPalette.bodyStyle}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`font-extrabold ${statusPalette.titleClassName || "text-slate-900"}`}>Table {o.tableNumber}</div>
                      <div className={`break-words text-sm ${statusPalette.mutedTextClassName || "text-gray-600"}`}>
                        {o.customerName} - {o.phone}
                      </div>
                    </div>
                    <div
                      className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase ${statusPalette.pillClassName || ""}`}
                      style={statusPalette.pillStyle}
                    >
                      {statusPalette.normalized || o.status}
                    </div>
                  </div>

                  <div
                    className={`mt-3 space-y-2 rounded-2xl border px-4 py-3 text-sm ${statusPalette.panelClassName || "border-slate-100"} ${statusPalette.panelTextClassName || "text-slate-900"}`}
                    style={statusPalette.panelStyle}
                  >
                    {o.items.map((it, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-3">
                        <span className="min-w-0 break-words">
                          {it.name} x {it.qty}
                        </span>
                        <span className="shrink-0">INR {(it.price * it.qty).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>

                  {o.paymentMode && (
                    <div className={`mt-2 text-xs font-semibold ${statusPalette.textClassName || "text-slate-600"}`}>
                      Payment: {String(o.paymentMode).toUpperCase()}
                    </div>
                  )}

                  {o.notes ? (
                    <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Order note</div>
                      <div className="mt-1 break-words">{o.notes}</div>
                    </div>
                  ) : null}

                  {(() => {
                    const lineSum = o.items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);
                    const hasServerPricing = typeof o.subtotalAmount === "number" && typeof o.taxAmount === "number";
                    const subtotal = hasServerPricing ? Number(o.subtotalAmount) : Number(o.totalAmount || lineSum);
                    const discount = typeof o.discountAmount === "number" ? Number(o.discountAmount) : 0;
                    const taxRate = Number(cafeInfo?.taxPercent || 0);
                    const taxAmount = hasServerPricing ? Number(o.taxAmount) : subtotal * (taxRate / 100);
                    const totalFinal = hasServerPricing ? Number(o.totalAmount || 0) : subtotal + taxAmount;
                    return (
                      <div
                        className={`mt-3 space-y-1 rounded-2xl border px-4 py-3 text-sm ${statusPalette.panelClassName || "border-slate-100"} ${statusPalette.panelTextClassName || "text-slate-900"}`}
                        style={statusPalette.panelStyle}
                      >
                        <div className={`flex justify-between ${statusPalette.panelMutedTextClassName || "text-slate-600"}`}>
                          <span>Subtotal</span>
                          <span>INR {subtotal.toFixed(2)}</span>
                        </div>
                        {discount > 0 && (
                          <div className={`flex justify-between ${statusPalette.panelMutedTextClassName || "text-slate-600"}`}>
                            <span>Discount</span>
                            <span>- INR {discount.toFixed(2)}</span>
                          </div>
                        )}
                        <div className={`flex justify-between ${statusPalette.panelMutedTextClassName || "text-slate-600"}`}>
                          <span>Tax {!hasServerPricing && taxRate ? `(${taxRate}%)` : ""}</span>
                          <span>INR {taxAmount.toFixed(2)}</span>
                        </div>
                        <div className={`flex justify-between font-extrabold ${statusPalette.panelTextClassName || "text-slate-900"}`}>
                          <span>Total</span>
                          <span>INR {totalFinal.toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => handleStatusAction(o._id, "served")} disabled={loading}>
                      Served
                    </Button>
                    <Button variant="outline" onClick={() => handleStatusAction(o._id, "paid")} disabled={loading}>
                      Paid
                    </Button>
                    <Button variant="outline" onClick={() => handleStatusAction(o._id, "rejected")} disabled={loading}>
                      Reject
                    </Button>
                    <Button variant="outline" onClick={() => downloadReceiptPdf(o)} disabled={loading}>
                      Download PDF
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
            );
          })}
        </div>}

        {!loading && cafeId && groupedOrders.length === 0 && <div className="text-gray-700">No orders yet.</div>}
        {selectedGroup ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]">
            <button type="button" aria-label="Close table orders" className="absolute inset-0" onClick={() => setSelectedTableKey("")} />
            <div className="relative z-10 max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-[2rem] border border-slate-200/90 bg-gradient-to-br from-white via-sky-50/30 to-slate-50 shadow-[0_30px_90px_-30px_rgba(15,23,42,0.45)]">
              <div className="border-b border-slate-200/90 bg-white/85 px-5 py-5 backdrop-blur-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.28em] text-sky-700">Service Order View</div>
                    <div className="mt-1 text-2xl font-black tracking-tight text-slate-950">Table {selectedGroup.tableNumber}</div>
                    <div className="mt-2 text-sm text-slate-600">
                      {selectedGroup.customerNames.length ? selectedGroup.customerNames.join(", ") : "Guest"}
                    </div>
                  </div>
                  <Button variant="outline" onClick={() => setSelectedTableKey("")} iconLeft={<X className="h-4 w-4" />}>
                    Close
                  </Button>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <div className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-900">
                    {selectedGroup.orders.length} active orders
                  </div>
                  <div className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
                    {selectedGroup.phones.length ? selectedGroup.phones.join(" • ") : "No phone"}
                  </div>
                </div>
              </div>
              <div className="max-h-[calc(90vh-124px)] overflow-y-auto p-3 sm:p-4">
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {selectedGroup.orders.map((o, index) => {
                  const orderPalette = getOrderStatusPalette(o.status);
                  const itemCount = (Array.isArray(o.items) ? o.items : []).reduce((sum, item) => sum + Number(item?.qty || 0), 0);
                  return (
                    <div key={o._id} className="overflow-hidden rounded-[1.25rem] border border-slate-200/90 bg-white shadow-[0_18px_45px_-32px_rgba(15,23,42,0.5)]">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.18em] text-sky-900">
                              Customer {index + 1}
                            </div>
                            <div className="text-[15px] font-black leading-tight text-slate-950">Order #{String(o._id).slice(-6)}</div>
                            <div className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${orderPalette.pillClassName || ""}`} style={orderPalette.pillStyle}>
                              {orderPalette.normalized || o.status}
                            </div>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-slate-600">
                            <span className="font-semibold text-slate-900">{o.customerName || "Guest"}</span>
                            <span>{o.phone || "-"}</span>
                            <span>{itemCount} items</span>
                          </div>
                        </div>
                      </div>

                      <div className="p-3">
                        <div className="overflow-hidden rounded-xl border border-slate-200">
                          <div className="grid grid-cols-[1fr_auto_auto] gap-2 bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                            <span>Item</span>
                            <span>Qty</span>
                            <span>Total</span>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {o.items.map((it, idx) => (
                              <div key={idx} className="grid grid-cols-[1fr_auto_auto] gap-2 px-3 py-2 text-[13px]">
                                <div className="min-w-0">
                                  <div className="break-words font-bold text-slate-900">{it.name}</div>
                                  <div className="mt-0.5 text-[11px] text-slate-500">INR {Number(it.price || 0).toFixed(2)} each</div>
                                </div>
                                <div className="text-right font-semibold text-slate-700">{it.qty}</div>
                                <div className="text-right font-black tabular-nums text-slate-900">INR {(it.price * it.qty).toFixed(2)}</div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_12rem]">
                          <div className="space-y-2">
                            {o.paymentMode ? (
                              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[13px] text-emerald-950">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">Payment</div>
                                <div className="mt-1 font-bold">{String(o.paymentMode).toUpperCase()}</div>
                              </div>
                            ) : null}
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[13px] text-slate-800">
                              <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-600">Accepted to Served</div>
                              <div className="mt-1 font-bold">{formatOrderAcceptToServe(o)}</div>
                            </div>
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[12px] text-slate-800">
                              <div><span className="font-semibold">Accepted:</span> {formatOrderAcceptedAt(o)}</div>
                              <div><span className="font-semibold">Served:</span> {formatOrderServedAt(o)}</div>
                            </div>
                            {o.notes ? (
                              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-700">Order Note</div>
                                <div className="mt-1 break-words font-semibold leading-snug">{o.notes}</div>
                              </div>
                            ) : null}
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5">
                            {(() => {
                              const lineSum = o.items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);
                              const hasServerPricing = typeof o.subtotalAmount === "number" && typeof o.taxAmount === "number";
                              const subtotal = hasServerPricing ? Number(o.subtotalAmount) : Number(o.totalAmount || lineSum);
                              const discount = typeof o.discountAmount === "number" ? Number(o.discountAmount) : 0;
                              const taxRate = Number(cafeInfo?.taxPercent || 0);
                              const taxAmount = hasServerPricing ? Number(o.taxAmount) : subtotal * (taxRate / 100);
                              const totalFinal = hasServerPricing ? Number(o.totalAmount || 0) : subtotal + taxAmount;
                              return (
                                <div className="space-y-1.5 text-[13px]">
                                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">Bill Summary</div>
                                  <div className="flex items-center justify-between text-slate-600">
                                    <span>Subtotal</span>
                                    <span className="font-bold tabular-nums text-slate-900">INR {subtotal.toFixed(2)}</span>
                                  </div>
                                  {discount > 0 ? (
                                    <div className="flex items-center justify-between text-slate-600">
                                      <span>Discount</span>
                                      <span className="font-bold tabular-nums text-slate-900">- INR {discount.toFixed(2)}</span>
                                    </div>
                                  ) : null}
                                  <div className="flex items-center justify-between text-slate-600">
                                    <span>Tax {!hasServerPricing && taxRate ? `(${taxRate}%)` : ""}</span>
                                    <span className="font-bold tabular-nums text-slate-900">INR {taxAmount.toFixed(2)}</span>
                                  </div>
                                  <div className="border-t border-slate-200 pt-1.5">
                                    <div className="flex items-center justify-between">
                                      <span className="font-extrabold text-slate-950">Total</span>
                                      <span className="font-black tabular-nums text-slate-950">INR {totalFinal.toFixed(2)}</span>
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        </div>

                        <div className="mt-3 rounded-xl border border-slate-200/90 bg-white p-2">
                          <div className="mb-2 px-1 text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-500">
                            Quick Actions
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                          <Button size="sm" className={waiterActionButtonClass("served")} variant="outline" onClick={() => handleStatusAction(o._id, "served")} disabled={loading}>
                            Served
                          </Button>
                          <Button size="sm" className={waiterActionButtonClass("paid")} variant="outline" onClick={() => handleStatusAction(o._id, "paid")} disabled={loading}>
                            Paid
                          </Button>
                          <Button size="sm" className={waiterActionButtonClass("rejected")} variant="outline" onClick={() => handleStatusAction(o._id, "rejected")} disabled={loading}>
                            Reject
                          </Button>
                          <Button size="sm" className={waiterActionButtonClass("pdf")} variant="outline" onClick={() => downloadReceiptPdf(o)} disabled={loading}>
                            PDF
                          </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
                </div>
              </div>
            </div>
          </div>
        ) : null}
          </>
        )}
      </div>

      {/* ── Mobile Printer Setup / Direct Print Modal ── */}
      <MobilePrintModal
        isOpen={mobilePrintModalOpen}
        onClose={() => {
          setMobilePrintModalOpen(false);
          setMobilePrintOrder(null);
        }}
        pendingOrder={mobilePrintOrder}
        pendingBillType={mobilePrintBillType}
        cafeInfo={cafeInfo}
        onDirectPrintBrowser={(order) => {
          downloadReceiptPdfBrowser(order);
        }}
      />
    </StaffShell>
  );
}
