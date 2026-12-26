"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, MoreVertical, Receipt } from "lucide-react";
import { getOrderStatusPalette } from "../../lib/orderStatusPalette";

const DEFAULT_TABLE_COUNT = 0;

function toPositiveNumber(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 1) return null;
  return Math.trunc(numeric);
}

function getOrderRunningAmount(order) {
  const explicitTotal = Number(order?.totalAmount);
  if (Number.isFinite(explicitTotal) && explicitTotal > 0) return explicitTotal;
  const subtotal = Number(order?.subtotalAmount);
  if (Number.isFinite(subtotal) && subtotal > 0) return subtotal;
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.reduce(
    (sum, item) => sum + Number(item?.price || 0) * Number(item?.qty || 0),
    0
  );
}

function buildTableStatusMap(groups) {
  const map = new Map();

  for (const group of Array.isArray(groups) ? groups : []) {
    const tableNumber = toPositiveNumber(group?.tableNumber);
    if (!tableNumber) continue;
    const orders = Array.isArray(group.orders) ? group.orders : [];
    const runningTotal = orders.reduce((sum, order) => sum + getOrderRunningAmount(order), 0);
    map.set(tableNumber, {
      tableKey: group.tableKey || String(tableNumber),
      orderCount: orders.length,
      orders,
      runningTotal,
      manualOrderCount: orders.filter((order) => order?.source === "manual").length,
    });
  }

  return map;
}

function getTableStatus(group) {
  const statuses = Array.isArray(group?.orders)
    ? group.orders.map((order) => String(order?.status || "").toLowerCase().trim())
    : [];

  if (statuses.includes("pending")) return "pending";
  if (statuses.some((s) => ["accepted", "preparing", "baking", "ready", "served"].includes(s))) {
    return "accepted";
  }
  return statuses[0] || "";
}

const FREE_STYLE_LIGHT = { backgroundColor: "#f8fafc", borderColor: "#e2e8f0", color: "#334155" };
const FREE_STYLE_DARK = { backgroundColor: "#0f172a", borderColor: "#1e293b", color: "#94a3b8" };
const FREE_LEGEND_LIGHT = { backgroundColor: "#f8fafc", borderColor: "#cbd5e1", color: "#475569" };
const FREE_LEGEND_DARK = { backgroundColor: "#0f172a", borderColor: "#334155", color: "#94a3b8" };

function useIsDarkMode() {
  const [isDark, setIsDark] = useState(false);
  useEffect(() => {
    const el = document.documentElement;
    setIsDark(el.classList.contains("dark"));
    const observer = new MutationObserver(() => {
      setIsDark(el.classList.contains("dark"));
    });
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

export function TableStatusPad({
  title = "Table status",
  subtitle = "Each table changes color by its current status.",
  totalTables = 0,
  groups = [],
  expandedTables = {},
  onSelectTable,
  onOpenKot,
  onMarkTablePaid,
  onHoldShiftTable,
  blinkingTableNumbers = {},
  selectedTableNumber = null,
}) {
  const isDark = useIsDarkMode();
  const [openMenuTable, setOpenMenuTable] = useState(null);
  const holdTimerRef = useRef(null);
  const holdTriggeredRef = useRef(false);
  const holdStartRef = useRef(null);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
  };
  const activeTables = useMemo(() => buildTableStatusMap(groups), [groups]);
  const highestActiveTable = activeTables.size ? Math.max(...activeTables.keys()) : 0;
  const displayCount = Math.max(DEFAULT_TABLE_COUNT, toPositiveNumber(totalTables) || 0, highestActiveTable);

  useEffect(() => {
    if (openMenuTable === null) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpenMenuTable(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuTable]);

  useEffect(() => {
    return () => clearHoldTimer();
  }, []);

  if (!displayCount) return null;

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white/85 p-3 shadow-sm ring-1 ring-slate-100/80 backdrop-blur-sm sm:p-4 dark:border-white/[0.06] dark:bg-slate-900/85 dark:ring-white/[0.04]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-900">{title}</div>
          {subtitle ? <div className="mt-1 text-xs text-slate-500">{subtitle}</div> : null}
        </div>
        <div className="text-xs font-medium text-slate-500">
          {activeTables.size} active of {displayCount} tables
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
        {[
          ["pending", "Pending"],
          ["accepted", "Order Accepted"],
          ["free", "Free"],
        ].map(([status, label]) => {
          const palette = status === "free" ? null : getOrderStatusPalette(status);
          return (
            <div
              key={status}
              className="inline-flex items-center gap-2 rounded-lg border px-3 py-1"
              style={
                palette
                  ? {
                      backgroundColor: palette.bodyStyle?.backgroundColor,
                      borderColor: palette.pillStyle?.borderColor || palette.bodyStyle?.backgroundColor,
                      color: palette.titleClassName === "text-stone-950" ? "#111827" : "#ffffff",
                    }
                  : (isDark ? FREE_LEGEND_DARK : FREE_LEGEND_LIGHT)
              }
            >
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-current opacity-80" />
              <span>{label}</span>
            </div>
          );
        })}
      </div>

      {openMenuTable !== null && (
        <div
          className="fixed inset-0 z-20"
          aria-hidden="true"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            setOpenMenuTable(null);
          }}
        />
      )}
      <div className="mx-auto mt-4 grid w-full max-w-full grid-cols-2 gap-3 sm:gap-4">
        {Array.from({ length: displayCount }, (_, index) => {
          const tableNumber = index + 1;
          const entry = activeTables.get(tableNumber);
          const isActive = Boolean(entry);
          const isExpanded = Boolean(entry?.tableKey && expandedTables?.[entry.tableKey]);
          const tableStatus = isActive ? getTableStatus(entry) : "free";
          const palette = isActive ? getOrderStatusPalette(tableStatus) : null;
          const isDarkTextStatus = tableStatus === "accepted";
          const isBlinking = Boolean(blinkingTableNumbers?.[tableNumber]);
          const isSelected = Number(selectedTableNumber) === tableNumber;
          const hasManualOrders = Number(entry?.manualOrderCount || 0) > 0;
          const runningTotal = Number(entry?.runningTotal || 0);
          const isMenuOpen = openMenuTable === tableNumber;

          const selectPayload = {
            tableKey: entry?.tableKey || String(tableNumber),
            tableNumber,
            status: tableStatus,
            hasOrders: isActive,
          };

          return (
            <div
              key={tableNumber}
              role="button"
              tabIndex={0}
              onPointerDown={(event) => {
                if (!isActive || !onHoldShiftTable) return;
                if (event.pointerType === "mouse" && event.button !== 0) return;
                clearHoldTimer();
                holdTriggeredRef.current = false;
                holdStartRef.current = { x: event.clientX, y: event.clientY };
                holdTimerRef.current = window.setTimeout(() => {
                  holdTriggeredRef.current = true;
                  holdTimerRef.current = null;
                  setOpenMenuTable(null);
                  onHoldShiftTable(selectPayload);
                }, 500);
              }}
              onPointerMove={(event) => {
                if (!holdTimerRef.current || !holdStartRef.current) return;
                const dx = Math.abs(event.clientX - holdStartRef.current.x);
                const dy = Math.abs(event.clientY - holdStartRef.current.y);
                if (dx > 10 || dy > 10) {
                  clearHoldTimer();
                }
              }}
              onPointerUp={clearHoldTimer}
              onPointerLeave={clearHoldTimer}
              onPointerCancel={clearHoldTimer}
              onContextMenu={(event) => {
                if (isActive && onHoldShiftTable) event.preventDefault();
              }}
              onClick={(event) => {
                clearHoldTimer();
                if (holdTriggeredRef.current) {
                  holdTriggeredRef.current = false;
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                setOpenMenuTable(null);
                if (onSelectTable) onSelectTable(selectPayload);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setOpenMenuTable(null);
                  if (onSelectTable) onSelectTable(selectPayload);
                }
              }}
              className={[
                "relative flex min-h-[124px] cursor-pointer select-none flex-col justify-between rounded-xl border p-3 text-center transition sm:min-h-[138px] sm:p-3.5",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300/80 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900",
                isActive ? "shadow-[0_12px_30px_-14px_rgba(15,23,42,0.35)]" : "shadow-sm",
                isExpanded ? "ring-2 ring-slate-900/20 ring-offset-2" : "",
                isSelected ? "ring-4 ring-orange-500 ring-offset-2 scale-[1.02] shadow-md dark:ring-orange-400 dark:ring-offset-slate-900" : "",
                isMenuOpen ? "z-30" : "",
                isBlinking ? "animate-pulse" : "",
                !isActive ? "hover:border-slate-300 hover:bg-white dark:hover:border-slate-600 dark:hover:bg-slate-800" : "",
              ].join(" ")}
              style={
                isActive
                  ? {
                      backgroundColor: palette?.bodyStyle?.backgroundColor,
                      borderColor: palette?.pillStyle?.borderColor || palette?.bodyStyle?.backgroundColor,
                      color: isDarkTextStatus ? "#111827" : "#ffffff",
                    }
                  : (isDark ? FREE_STYLE_DARK : FREE_STYLE_LIGHT)
              }
              aria-pressed={isExpanded}
            >
              <div className="flex flex-1 flex-col items-center justify-center pt-1">
                <span className="text-3xl font-black leading-none sm:text-[2.2rem]">{tableNumber}</span>
                {hasManualOrders && (
                  <span className="mt-1.5 rounded-md bg-amber-100 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-amber-900">
                    Manual
                  </span>
                )}
                <span className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.2em] opacity-90 sm:text-[11px]">
                  {tableStatus === "accepted" ? "Order Accepted" : tableStatus}
                </span>
                {isActive && (
                  <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] opacity-75 sm:text-[10px]">
                    {entry.orderCount} order{entry.orderCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>

              <div className="mt-2 flex w-full items-end justify-between gap-2 pt-1">
                <span
                  className={`inline-flex items-center rounded-lg px-2 py-0.5 text-xs font-black tabular-nums sm:text-sm ${
                    isActive
                      ? isDarkTextStatus
                        ? "bg-black/10 text-stone-950"
                        : "bg-black/20 text-white"
                      : "text-slate-400 dark:text-slate-500"
                  }`}
                >
                  ₹{runningTotal.toFixed(0)}
                </span>

                <button
                  type="button"
                  aria-label={`Table ${tableNumber} KOT options`}
                  aria-expanded={isMenuOpen}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpenMenuTable((prev) => (prev === tableNumber ? null : tableNumber));
                  }}
                  className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                    isActive
                      ? isDarkTextStatus
                        ? "bg-black/10 text-stone-950 hover:bg-black/20"
                        : "bg-black/20 text-white hover:bg-black/30"
                      : "bg-slate-200/70 text-slate-600 hover:bg-slate-300/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  }`}
                >
                  <MoreVertical className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {isMenuOpen && (
                <div
                  role="menu"
                  aria-label={`Table ${tableNumber} menu`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                  className="absolute inset-x-2 bottom-12 z-30 space-y-0.5 rounded-xl border border-slate-200 bg-white p-1.5 text-left text-slate-900 shadow-2xl ring-1 ring-black/5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <div className="px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">
                    Table {tableNumber}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenMenuTable(null);
                      if (onOpenKot) {
                        onOpenKot(selectPayload);
                      } else if (onSelectTable) {
                        onSelectTable(selectPayload);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-black text-orange-700 transition hover:bg-orange-50 dark:text-orange-300 dark:hover:bg-orange-950/40"
                  >
                    <Receipt className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>KOT</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!isActive}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenMenuTable(null);
                      if (isActive && onMarkTablePaid) {
                        onMarkTablePaid(selectPayload);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-black text-emerald-700 transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Paid</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
