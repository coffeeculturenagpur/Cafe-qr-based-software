"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Boxes, Plus, Search, Trash2, X } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { authHeaders } from "../../lib/auth";
import { connectCafeSocket } from "../../lib/socket";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

const GROUP_TABS = [
  ["all", "All"],
  ["low", "Low Stock"],
  ["beverage", "Beverages & Direct"],
  ["ingredient", "Ingredients"],
  ["consumable", "Consumables"],
];

/**
 * Kitchen Stocks pack-to-unit inventory & recipe auto-deduction panel.
 */
export function KitchenStocksPanel({
  cafeId,
  token,
  canManagePrincipal = false,
  className = "",
  variant = "kitchen",
}) {
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [eggPerOmeletteDraft, setEggPerOmeletteDraft] = useState("2");
  const [items, setItems] = useState([]);
  const [lowStockReminders, setLowStockReminders] = useState([]);
  const [groupFilter, setGroupFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [packInputs, setPackInputs] = useState({});
  const [thresholdInputs, setThresholdInputs] = useState({});
  const [newItemName, setNewItemName] = useState("");
  const [newItemQty, setNewItemQty] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteUnitsInput, setDeleteUnitsInput] = useState("");
  const [deleteModalError, setDeleteModalError] = useState("");

  const applySnapshot = useCallback((snapshot) => {
    if (!snapshot) return;
    const nextItems = Array.isArray(snapshot.items) ? snapshot.items : [];
    setEggPerOmeletteDraft(String(Number(snapshot.eggPerOmelette || 2)));
    setItems(nextItems);
    setLowStockReminders(
      Array.isArray(snapshot.lowStockReminders) ? snapshot.lowStockReminders : [],
    );
    setThresholdInputs((prev) => {
      const next = { ...prev };
      for (const item of nextItems) {
        if (next[item.key] === undefined) {
          next[item.key] = String(item.lowStockThreshold ?? 0);
        }
      }
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    if (!cafeId || !token) return;
    setLoading(true);
    setError("");
    try {
      const snapshot = await apiFetch(`/api/menu/kitchen-stocks/${cafeId}`, {
        headers: { ...authHeaders() },
      });
      applySnapshot(snapshot);
    } catch (e) {
      setError(e.message || "Failed to load kitchen stocks");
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
    const onStocksUpdated = (snapshot) => applySnapshot(snapshot);
    const onOrderPaid = () => load();

    socket.on("KITCHEN_STOCKS_UPDATED", onStocksUpdated);
    socket.on("ORDER_PAID", onOrderPaid);
    return () => {
      socket.off("KITCHEN_STOCKS_UPDATED", onStocksUpdated);
      socket.off("ORDER_PAID", onOrderPaid);
      socket.disconnect();
    };
  }, [cafeId, token, applySnapshot, load]);

  const saveEggPerOmelette = async () => {
    const nextEggs = Number(eggPerOmeletteDraft);
    if (!Number.isFinite(nextEggs) || nextEggs < 0.5) {
      setError("Egg count per omelette must be at least 0.5");
      return;
    }
    setSavingKey("egg_omelette");
    setError("");
    setSuccess("");
    try {
      const snapshot = await apiFetch(`/api/menu/kitchen-stocks/${cafeId}/principal`, {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify({ eggPerOmelette: nextEggs }),
      });
      applySnapshot(snapshot);
      setSuccess("Eggs per omelette recipe setting saved");
    } catch (e) {
      setError(e.message || "Failed to save eggs per omelette");
    } finally {
      setSavingKey("");
    }
  };

  const patchStockItem = async (payload, successMsg) => {
    setSavingKey(payload.key);
    setError("");
    setSuccess("");
    try {
      const snapshot = await apiFetch(`/api/menu/kitchen-stocks/${cafeId}/item`, {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify(payload),
      });
      applySnapshot(snapshot);
      if (payload.addPacks) {
        setPackInputs((prev) => ({ ...prev, [payload.key]: "" }));
      }
      if (successMsg) setSuccess(successMsg);
    } catch (e) {
      setError(e.message || "Failed to update stock item");
    } finally {
      setSavingKey("");
    }
  };

  const openDeleteModal = (item) => {
    if (!item?.key) return;
    setDeleteTarget(item);
    setDeleteUnitsInput("");
    setDeleteModalError("");
  };

  const closeDeleteModal = () => {
    if (deleteTarget && savingKey === deleteTarget.key) return;
    setDeleteTarget(null);
    setDeleteUnitsInput("");
    setDeleteModalError("");
  };

  const handlePartialDeleteUnits = async (e) => {
    e.preventDefault();
    if (!deleteTarget?.key) return;
    const raw = String(deleteUnitsInput || "").trim();
    const parsed = raw === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setDeleteModalError("Enter a positive number of units to remove");
      return;
    }

    setSavingKey(deleteTarget.key);
    setDeleteModalError("");
    setError("");
    setSuccess("");
    try {
      const snapshot = await apiFetch(`/api/menu/kitchen-stocks/${cafeId}/item`, {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify({ key: deleteTarget.key, deductUnits: parsed }),
      });
      applySnapshot(snapshot);
      const removedLabel = Math.min(Number(deleteTarget.unitsRemaining || 0), parsed);
      setSuccess(
        `Removed ${Number(removedLabel.toFixed(2))} ${deleteTarget.unitLabel} from ${deleteTarget.name}`,
      );
      setDeleteTarget(null);
      setDeleteUnitsInput("");
    } catch (err) {
      setDeleteModalError(err.message || "Failed to remove stock units");
    } finally {
      setSavingKey("");
    }
  };

  const handleDeleteAllStockItem = async () => {
    if (!deleteTarget?.key) return;
    setSavingKey(deleteTarget.key);
    setDeleteModalError("");
    setError("");
    setSuccess("");
    try {
      const snapshot = await apiFetch(
        `/api/menu/kitchen-stocks/${cafeId}/item/${encodeURIComponent(deleteTarget.key)}`,
        {
          method: "DELETE",
          headers: { ...authHeaders() },
        },
      );
      applySnapshot(snapshot);
      setSuccess(`Removed ${deleteTarget.name} from Kitchen Stocks`);
      setDeleteTarget(null);
      setDeleteUnitsInput("");
    } catch (err) {
      setDeleteModalError(err.message || "Failed to delete stock item");
    } finally {
      setSavingKey("");
    }
  };

  const handleCreateStockItem = async (e) => {
    e.preventDefault();
    const cleanName = String(newItemName || "").trim();
    if (!cleanName) {
      setError("Please enter a stock item name");
      return;
    }
    const rawQty = String(newItemQty || "").trim();
    const parsedQty = rawQty === "" ? Number.NaN : Number(rawQty);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setError("Please enter a valid non-negative quantity");
      return;
    }

    setSavingKey("create");
    setError("");
    setSuccess("");
    try {
      const snapshot = await apiFetch(`/api/menu/kitchen-stocks/${cafeId}/item`, {
        method: "POST",
        headers: { ...authHeaders() },
        body: JSON.stringify({ name: cleanName, quantity: parsedQty }),
      });
      applySnapshot(snapshot);
      setNewItemName("");
      setNewItemQty("");
      setGroupFilter("all");
      setSearchQuery("");
      setSuccess(`Added ${cleanName} (${parsedQty} units) to Kitchen Stocks`);
    } catch (err) {
      setError(err.message || "Failed to add stock item");
    } finally {
      setSavingKey("");
    }
  };

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (groupFilter === "low" && !item.isLowStock) return false;
      if (!["all", "low"].includes(groupFilter) && item.group !== groupFilter) return false;
      if (!q) return true;
      return (
        String(item.name || "").toLowerCase().includes(q) ||
        String(item.packDescription || "").toLowerCase().includes(q)
      );
    });
  }, [items, groupFilter, searchQuery]);

  const isAdminVariant = variant === "admin";

  return (
    <section
      aria-label="Kitchen Stocks"
      className={`space-y-4 ${className} ${
        isAdminVariant ? "rounded-xl border border-orange-200 bg-orange-50/30 p-4 shadow-sm" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
            <Boxes className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Kitchen Stocks
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pack-to-unit ingredient tracking, auto-deduction on completed orders, and low-stock refill alerts.
            </p>
          </div>
        </div>
        <div className="flex w-full flex-col gap-2">
          {canManagePrincipal ? (
            <form onSubmit={handleCreateStockItem} className="flex w-full flex-col gap-2">
              <div className="grid w-full grid-cols-4 gap-2">
                <div className="col-span-3 min-w-0">
                  <Input
                    type="text"
                    placeholder="New item name..."
                    aria-label="New stock item name"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    disabled={savingKey === "create" || !cafeId}
                    className="py-2 text-sm"
                  />
                </div>
                <div className="col-span-1 min-w-0">
                  <Input
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Qty"
                    aria-label="Initial stock quantity"
                    value={newItemQty}
                    onChange={(e) => setNewItemQty(e.target.value)}
                    disabled={savingKey === "create" || !cafeId}
                    className="py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid w-full grid-cols-2 gap-2">
                <Button
                  type="submit"
                  className="h-10 w-full py-0"
                  disabled={savingKey === "create" || !cafeId}
                >
                  <Plus className="h-4 w-4" />
                  {savingKey === "create" ? "Adding..." : "Add"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 w-full py-0"
                  onClick={load}
                  disabled={loading || !cafeId}
                >
                  Refresh
                </Button>
              </div>
            </form>
          ) : (
            <div>
              <Button
                type="button"
                variant="outline"
                className="h-10 py-0"
                onClick={load}
                disabled={loading || !cafeId}
              >
                Refresh
              </Button>
            </div>
          )}
        </div>
      </div>

      {lowStockReminders.length > 0 ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50/90 p-3.5 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-red-700 dark:text-red-300">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Low-Stock Refill Reminders ({lowStockReminders.length})</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {lowStockReminders.map((rem) => (
              <span
                key={rem.key}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white/90 px-2.5 py-1 text-xs font-bold text-red-800 dark:border-red-800/60 dark:bg-slate-900 dark:text-red-200"
              >
                {rem.message} ({rem.unitsRemaining} {rem.unitLabel})
              </span>
            ))}
          </div>
        </div>
      ) : null}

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

      {/* Inventory & Pack Conversion Section */}
      <div className="rounded-xl border border-slate-200 bg-white/95 p-4 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search stock item..."
              className="pl-9 py-2 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {GROUP_TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setGroupFilter(key)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                  groupFilter === key
                    ? "border-orange-500 bg-orange-50 text-orange-800 dark:border-orange-500/50 dark:bg-orange-950/40 dark:text-orange-300"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {key === "low" ? `${label} (${lowStockReminders.length})` : label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {visibleItems.map((item) => {
            const busy = savingKey === item.key;
            const addPackVal = packInputs[item.key] ?? "";
            const thresholdVal = thresholdInputs[item.key] ?? String(item.lowStockThreshold ?? 0);

            return (
              <div
                key={item.key}
                className={`rounded-xl border p-3.5 transition ${
                  item.isLowStock
                    ? "border-red-200 bg-red-50/40 dark:border-red-900/50 dark:bg-red-950/20"
                    : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-black text-slate-900 dark:text-slate-100">
                        {item.name}
                      </span>
                      {item.isLowStock ? (
                        <span className="rounded-md bg-red-100 px-2 py-0.5 text-[10px] font-extrabold uppercase text-red-700 dark:bg-red-950/60 dark:text-red-300">
                          Low Stock
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {item.packDescription}
                    </div>
                  </div>
                  <div className="flex items-start gap-2 shrink-0">
                    <div className="text-right">
                      <div className="text-sm font-black tabular-nums text-slate-950 dark:text-white">
                        {item.unitsRemaining} {item.unitLabel}
                      </div>
                      <div className="text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                        {item.packsRemaining} {item.packName}
                        {item.packsRemaining === 1 ? "" : "s"}
                        {item.key === "sandwich_bread"
                          ? ` (${Number((item.unitsRemaining / 2).toFixed(1))} sandwiches)`
                          : ""}
                      </div>
                    </div>
                    {canManagePrincipal ? (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Delete ${item.name}`}
                        title={`Delete ${item.name}`}
                        onClick={() => openDeleteModal(item)}
                        className="rounded-lg border border-red-200 bg-red-50/70 p-1.5 text-red-600 transition hover:bg-red-100 disabled:opacity-50 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-400 dark:hover:bg-red-900/50"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {item.supportsFriesPackSizes ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">Pack size:</span>
                    {[
                      [1.5, "1.5 kg (8 plates)"],
                      [2.5, "2.5 kg (13 plates)"],
                    ].map(([kg, label]) => (
                      <button
                        key={kg}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          patchStockItem(
                            { key: item.key, friesPackSizeKg: kg },
                            `Fries pack size set to ${label}`,
                          )
                        }
                        className={`rounded-md border px-2 py-1 text-[11px] font-bold transition ${
                          Number(item.friesPackSizeKg || 1.5) === kg
                            ? "border-orange-500 bg-orange-50 text-orange-800 dark:border-orange-500/60 dark:bg-orange-950/40 dark:text-orange-300"
                            : "border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ) : null}

                {item.key === "egg" && canManagePrincipal ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-2 font-semibold text-slate-600 dark:text-slate-300">
                      <span>Eggs / omelette:</span>
                      <Input
                        aria-label="Eggs per omelette"
                        className="w-20 py-1 text-xs"
                        type="number"
                        min="0.5"
                        step="0.5"
                        value={eggPerOmeletteDraft}
                        onChange={(e) => setEggPerOmeletteDraft(e.target.value)}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={savingKey === "egg_omelette"}
                      onClick={saveEggPerOmelette}
                    >
                      {savingKey === "egg_omelette" ? "Saving..." : "Save"}
                    </Button>
                  </div>
                ) : null}

                {canManagePrincipal ? (
                  <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                    <div className="flex items-end gap-1.5 flex-1 min-w-[10rem]">
                      <label className="flex-1 text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Add {item.packName}s (+{item.unitsPerPack} {item.unitLabel})
                        <Input
                          type="number"
                          min="0"
                          step="0.5"
                          placeholder="Qty"
                          value={addPackVal}
                          onChange={(e) =>
                            setPackInputs((prev) => ({ ...prev, [item.key]: e.target.value }))
                          }
                          className="mt-1 py-1.5 text-xs"
                        />
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy || !Number(addPackVal)}
                        onClick={() =>
                          patchStockItem(
                            { key: item.key, addPacks: Number(addPackVal) },
                            `Added ${addPackVal} ${item.packName}(s) to ${item.name}`,
                          )
                        }
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" />
                        Add
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          patchStockItem(
                            { key: item.key, addPacks: 1 },
                            `Added 1 ${item.packName} (+${item.unitsPerPack} ${item.unitLabel}) to ${item.name}`,
                          )
                        }
                      >
                        +1
                      </Button>
                    </div>

                    <div className="flex items-end gap-1.5">
                      <label className="w-20 text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Alert ≤
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          value={thresholdVal}
                          onChange={(e) =>
                            setThresholdInputs((prev) => ({
                              ...prev,
                              [item.key]: e.target.value,
                            }))
                          }
                          className="mt-1 py-1.5 text-xs"
                        />
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          patchStockItem(
                            { key: item.key, lowStockThreshold: Number(thresholdVal) },
                            `Updated low-stock alert for ${item.name}`,
                          )
                        }
                      >
                        Set
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {deleteTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-stock-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={closeDeleteModal}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="delete-stock-modal-title"
                  className="text-base font-black text-slate-900 dark:text-slate-100"
                >
                  Remove {deleteTarget.name}
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Current stock:{" "}
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {deleteTarget.unitsRemaining} {deleteTarget.unitLabel}
                  </span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close delete modal"
                onClick={closeDeleteModal}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handlePartialDeleteUnits} className="mt-4 space-y-3">
              <label className="block text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Units to remove ({deleteTarget.unitLabel})
                <Input
                  type="number"
                  min="0"
                  step="any"
                  autoFocus
                  placeholder={`Enter ${deleteTarget.unitLabel} to deduct...`}
                  aria-label="Units to remove"
                  value={deleteUnitsInput}
                  onChange={(e) => {
                    setDeleteUnitsInput(e.target.value);
                    if (deleteModalError) setDeleteModalError("");
                  }}
                  disabled={savingKey === deleteTarget.key}
                  className="mt-1.5 py-2 text-sm"
                />
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Use <strong>Delete</strong> to subtract only those units (clamped at 0), or{" "}
                <strong>Delete All</strong> to completely remove this stock item.
              </p>

              {deleteModalError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {deleteModalError}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closeDeleteModal}
                  disabled={savingKey === deleteTarget.key}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingKey === deleteTarget.key}
                >
                  {savingKey === deleteTarget.key ? "Updating..." : "Delete"}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleDeleteAllStockItem}
                  disabled={savingKey === deleteTarget.key}
                >
                  Delete All
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
