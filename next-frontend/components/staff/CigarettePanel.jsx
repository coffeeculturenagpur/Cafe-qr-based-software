"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { authHeaders } from "../../lib/auth";
import { connectCafeSocket } from "../../lib/socket";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

/**
 * Daily cigarette principal & previous-day rollover management panel.
 * Cigarette orders are placed through the Chef Dashboard and auto-deduct on payment.
 */
export function CigarettePanel({
  cafeId,
  token,
  canManagePrincipal = false,
  canResetPrincipal = false,
  id,
  className = "",
  variant = "checkout",
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [socketState, setSocketState] = useState("disconnected");
  const [principalBalance, setPrincipalBalance] = useState(0);
  const [previousDayBalance, setPreviousDayBalance] = useState(0);
  const [rolloverDateIst, setRolloverDateIst] = useState("");
  const [principalDraft, setPrincipalDraft] = useState("");

  const applySnapshot = useCallback((snapshot) => {
    const nextPrincipal = Number(snapshot?.principalBalance || 0);
    const nextPrevious = Number(snapshot?.previousDayBalance || 0);
    setPrincipalBalance(nextPrincipal);
    setPreviousDayBalance(nextPrevious);
    setRolloverDateIst(String(snapshot?.rolloverDateIst || ""));
    setPrincipalDraft(String(nextPrincipal));
  }, []);

  const load = useCallback(async () => {
    if (!cafeId || !token) return;
    setLoading(true);
    setError("");
    try {
      const snapshot = await apiFetch(`/api/menu/cigarette-principal/${cafeId}`, {
        headers: { ...authHeaders() },
      });
      applySnapshot(snapshot);
    } catch (e) {
      setError(e.message || "Failed to load cigarette balances");
    } finally {
      setLoading(false);
    }
  }, [cafeId, token, applySnapshot]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!cafeId || !token) return undefined;
    const socket = connectCafeSocket(cafeId);
    const onConnect = () => setSocketState("connected");
    const onDisconnect = () => setSocketState("disconnected");
    const onOrderPaid = () => {
      load();
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("ORDER_PAID", onOrderPaid);
    if (socket.connected) onConnect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("ORDER_PAID", onOrderPaid);
      socket.disconnect();
    };
  }, [cafeId, token, load]);

  const savePrincipalBalance = async (nextValue = Number(principalDraft)) => {
    const nextPrincipalBalance = Number(nextValue);
    if (!Number.isFinite(nextPrincipalBalance) || nextPrincipalBalance < 0) {
      setError("Enter a valid principal balance");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const result = await apiFetch(`/api/menu/cigarette-principal/${cafeId}`, {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify({ principalBalance: nextPrincipalBalance }),
      });
      applySnapshot(result);
      setSuccess(
        nextPrincipalBalance === 0
          ? "Daily principal amount reset to zero"
          : "Daily principal amount saved",
      );
    } catch (e) {
      setError(e.message || "Failed to save principal amount");
    } finally {
      setSaving(false);
    }
  };

  const resetPrincipalBalance = async () => {
    setPrincipalDraft("0");
    await savePrincipalBalance(0);
  };

  const totalBalance = Number((principalBalance + previousDayBalance).toFixed(2));
  const isAdminVariant = variant === "admin";

  return (
    <div
      id={id}
      className={`space-y-4 ${className} ${
        isAdminVariant ? "rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm" : ""
      }`}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-3 ${
          isAdminVariant ? "rounded-lg border border-amber-200 bg-white/80 px-3 py-2" : ""
        }`}
      >
        <div>
          <h2
            className={`text-lg font-bold ${
              isAdminVariant ? "text-amber-900" : "text-slate-900 dark:text-slate-100"
            }`}
          >
            {isAdminVariant ? "Cigarette filling" : "Cigarette filling"}
          </h2>
          <p className={`text-sm ${isAdminVariant ? "text-amber-800" : "text-slate-500 dark:text-slate-400"}`}>
            Cigarette orders are placed from the Chef Dashboard and auto-deduct when paid (Previous Day Amount first, then Principal Amount). Socket:{" "}
            <span className="font-semibold">{socketState}</span>
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
          <span
            className={`w-full rounded-lg border px-4 py-2 text-center text-base font-bold tabular-nums shadow-sm sm:w-auto ${
              isAdminVariant
                ? "border-orange-200 bg-orange-100 text-orange-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
            }`}
          >
            INR {totalBalance.toFixed(2)} total balance
          </span>
          <Button type="button" variant="outline" onClick={load} disabled={loading || !cafeId}>
            Refresh
          </Button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      ) : null}
      {success ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
          {success}
        </div>
      ) : null}

      <div
        className={`rounded-xl border p-4 shadow-sm space-y-4 ${
          isAdminVariant
            ? "border-amber-200 bg-white"
            : "border-slate-200 bg-white/95 dark:border-slate-800 dark:bg-slate-900/90"
        }`}
      >
        <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Previous Day Amount
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Read-only carryover rolled over at 00:00 IST. Deducted first before today&apos;s principal.
              </div>
            </div>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              Read-only
            </span>
          </div>
          <Input
            aria-label="Previous Day Amount"
            className="mt-2.5 cursor-not-allowed bg-slate-100 font-bold tabular-nums text-slate-700 dark:bg-slate-900 dark:text-slate-300"
            value={`INR ${previousDayBalance.toFixed(2)}`}
            readOnly
            disabled
          />
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/25">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-amber-950 dark:text-amber-200">
                Daily Principal Amount
              </div>
              <div className="mt-0.5 text-xs text-amber-800 dark:text-amber-300/90">
                Resets automatically to 0 at 00:00 IST after rolling over remaining balance.
                {rolloverDateIst ? ` Current IST day: ${rolloverDateIst}.` : ""}
              </div>
            </div>
            <div className="text-lg font-black tabular-nums text-amber-950 dark:text-amber-100">
              INR {principalBalance.toFixed(2)}
            </div>
          </div>

          {canManagePrincipal ? (
            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-amber-200 pt-3 dark:border-amber-900/50">
              <label className="min-w-[12rem] flex-1 text-xs font-bold uppercase tracking-wide text-amber-900 dark:text-amber-200">
                Principal Amount (INR)
                <Input
                  aria-label="Daily cigarette principal amount"
                  className="mt-1 bg-white dark:bg-slate-900"
                  type="number"
                  min="0"
                  step="0.01"
                  value={principalDraft}
                  onChange={(e) => setPrincipalDraft(e.target.value)}
                />
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => savePrincipalBalance(Number(principalDraft))}
              >
                {saving ? "Saving..." : "Save principal"}
              </Button>
              {canResetPrincipal ? (
                <Button
                  type="button"
                  variant="outline"
                  className="border-red-200 text-red-700"
                  disabled={saving}
                  onClick={resetPrincipalBalance}
                >
                  {saving ? "Resetting..." : "Reset principal"}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
