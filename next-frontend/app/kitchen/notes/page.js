"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import { getCafeWithCache } from "../../../lib/cafeClient";
import { useClientAuth } from "../../../lib/useClientAuth";
import { AppLoading } from "../../../components/AppLoading";
import { StaffShell } from "../../../components/StaffShell";
import { Button } from "../../../components/ui/Button";
import { Input, Textarea } from "../../../components/ui/Input";

function sanitizePhoneInput(value) {
  return String(value || "").replace(/\D+/g, "").slice(0, 10);
}

export default function KitchenNotesPage() {
  const { token, user, ready: authReady } = useClientAuth();
  const role = user?.role || "";
  const cafeId = useMemo(() => String(user?.cafeId || "").trim(), [user?.cafeId]);

  const [cafeInfo, setCafeInfo] = useState(null);
  const [customerNotes, setCustomerNotes] = useState([]);
  const [notesHydrated, setNotesHydrated] = useState(false);
  const [noteDraft, setNoteDraft] = useState({
    customerName: "",
    phone: "",
    amountDue: "",
    note: "",
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [topUpDrafts, setTopUpDrafts] = useState({});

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

  const loadCafeAndNotes = useCallback(
    async (force = false) => {
      if (!cafeId) return;
      try {
        const data = await getCafeWithCache(cafeId, { force });
        setCafeInfo(data || null);
      } catch {
        // Non-fatal; notes persist locally per cafe.
      }
      try {
        const saved = window.localStorage.getItem(`chef-customer-notes:${cafeId}`);
        setCustomerNotes(saved ? JSON.parse(saved) : []);
      } catch {
        setCustomerNotes([]);
      } finally {
        setNotesHydrated(true);
      }
    },
    [cafeId],
  );

  useEffect(() => {
    if (authReady && token && cafeId) {
      loadCafeAndNotes(false);
    }
  }, [authReady, token, cafeId, loadCafeAndNotes]);

  useEffect(() => {
    if (!notesHydrated || !cafeId) return;
    try {
      window.localStorage.setItem(`chef-customer-notes:${cafeId}`, JSON.stringify(customerNotes));
    } catch {
      // Ignore storage quota errors
    }
  }, [cafeId, customerNotes, notesHydrated]);

  const addCustomerNote = (event) => {
    event.preventDefault();
    const customerName = noteDraft.customerName.trim();
    const note = noteDraft.note.trim();
    if (!customerName || !note) return;

    setCustomerNotes((previous) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        customerName,
        phone: noteDraft.phone.trim(),
        amountDue: Math.max(0, Number(noteDraft.amountDue || 0)),
        note,
        status: "open",
        createdAt: new Date().toISOString(),
      },
      ...previous,
    ]);
    setNoteDraft({ customerName: "", phone: "", amountDue: "", note: "" });
  };

  const toggleCustomerNoteStatus = (id) => {
    setCustomerNotes((previous) =>
      previous.map((entry) =>
        entry.id === id
          ? { ...entry, status: entry.status === "paid" ? "open" : "paid" }
          : entry,
      ),
    );
  };

  const addAmountToNote = (id) => {
    const delta = Number(topUpDrafts[id] || 0);
    if (!Number.isFinite(delta) || delta <= 0) return;
    setCustomerNotes((previous) =>
      previous.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              amountDue: Number((Number(entry.amountDue || 0) + delta).toFixed(2)),
              status: "open",
            }
          : entry,
      ),
    );
    setTopUpDrafts((prev) => ({ ...prev, [id]: "" }));
  };

  const removeCustomerNote = (id) => {
    setCustomerNotes((previous) => previous.filter((entry) => entry.id !== id));
  };

  const openNotesCount = useMemo(
    () => customerNotes.filter((entry) => entry.status !== "paid").length,
    [customerNotes],
  );
  const totalOutstanding = useMemo(
    () =>
      customerNotes
        .filter((entry) => entry.status !== "paid")
        .reduce((sum, entry) => sum + Number(entry.amountDue || 0), 0),
    [customerNotes],
  );

  const visibleNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customerNotes.filter((entry) => {
      if (statusFilter === "open" && entry.status === "paid") return false;
      if (statusFilter === "paid" && entry.status !== "paid") return false;
      if (!q) return true;
      return (
        String(entry.customerName || "").toLowerCase().includes(q) ||
        String(entry.phone || "").toLowerCase().includes(q) ||
        String(entry.note || "").toLowerCase().includes(q)
      );
    });
  }, [customerNotes, searchQuery, statusFilter]);

  if (!authReady || !token || (role && role !== "kitchen" && role !== "super_admin")) {
    return (
      <StaffShell
        title="Notes"
        titleIcon={<StickyNote className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      >
        <AppLoading label="Authenticating" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={{
        variant: "kitchen",
        onRefresh: () => loadCafeAndNotes(true),
        refreshLabel: "Refresh",
        historyHref: "/kitchen/history",
        cafeInfo,
      }}
      title="Notes"
      titleIcon={<StickyNote className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      wide
      contentClassName="w-full max-w-5xl mx-auto pb-10 space-y-5"
    >
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(20rem,0.85fr)_minmax(0,1.45fr)]">
        <form
          onSubmit={addCustomerNote}
          className="rounded-xl border border-slate-200 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-orange-600 dark:bg-orange-950/30 dark:text-orange-400">
              <StickyNote className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                Add udhari / note
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Log unpaid bills or monthly running tabs for regular customers.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3.5">
            <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Customer name <span className="text-red-600">*</span>
              <Input
                className="mt-1.5"
                value={noteDraft.customerName}
                onChange={(e) =>
                  setNoteDraft((previous) => ({ ...previous, customerName: e.target.value }))
                }
                placeholder="Customer name"
                required
              />
            </label>

            <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Phone number <span className="font-normal normal-case">(optional)</span>
              <Input
                className="mt-1.5"
                value={noteDraft.phone}
                onChange={(e) =>
                  setNoteDraft((previous) => ({
                    ...previous,
                    phone: sanitizePhoneInput(e.target.value),
                  }))
                }
                placeholder="10-digit phone number"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={10}
              />
            </label>

            <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Outstanding balance (₹) <span className="font-normal normal-case">(optional)</span>
              <Input
                className="mt-1.5"
                value={noteDraft.amountDue}
                onChange={(e) =>
                  setNoteDraft((previous) => ({ ...previous, amountDue: e.target.value }))
                }
                placeholder="0.00"
                type="number"
                min="0"
                step="0.01"
              />
            </label>

            <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Details / Note <span className="text-red-600">*</span>
              <Textarea
                className="mt-1.5 min-h-[7rem]"
                value={noteDraft.note}
                onChange={(e) =>
                  setNoteDraft((previous) => ({ ...previous, note: e.target.value }))
                }
                placeholder="Example: Monthly customer — will settle balance at month end."
                required
              />
            </label>

            <Button type="submit" className="w-full">
              Save udhari note
            </Button>
          </div>
        </form>

        <section className="rounded-xl border border-slate-200 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                Udhari / Credit ledger
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Open balances stay active until marked paid.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-black text-orange-900 dark:border-orange-500/20 dark:bg-orange-950/30 dark:text-orange-300">
                {openNotesCount} open
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-black text-red-800 dark:border-red-500/20 dark:bg-red-950/30 dark:text-red-300">
                Due: ₹{totalOutstanding.toFixed(0)}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer, phone, or note..."
                className="pl-9 py-2 text-sm"
              />
            </div>
            <div className="flex items-center gap-1.5">
              {[
                ["all", "All"],
                ["open", "Open"],
                ["paid", "Paid"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                    statusFilter === key
                      ? "border-orange-500 bg-orange-50 text-orange-800 dark:border-orange-500/50 dark:bg-orange-950/40 dark:text-orange-300"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {visibleNotes.length ? (
              visibleNotes.map((entry) => (
                <article
                  key={entry.id}
                  className={`rounded-xl border p-4 ${
                    entry.status === "paid"
                      ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/20 dark:bg-emerald-950/15"
                      : "border-orange-200 bg-orange-50/40 dark:border-orange-500/20 dark:bg-orange-950/15"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-base font-black text-slate-900 dark:text-slate-100">
                          {entry.customerName}
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                            entry.status === "paid"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                              : "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300"
                          }`}
                        >
                          {entry.status === "paid" ? "Paid" : "Open due"}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {entry.phone || "No phone number"} ·{" "}
                        {new Date(entry.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Outstanding balance
                      </div>
                      <div className="text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">
                        ₹{Number(entry.amountDue || 0).toFixed(2)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg bg-white/80 px-3 py-2 text-sm leading-relaxed text-slate-700 dark:bg-slate-950/50 dark:text-slate-300">
                    {entry.note}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Input
                        value={topUpDrafts[entry.id] || ""}
                        onChange={(e) =>
                          setTopUpDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))
                        }
                        placeholder="+ Add ₹"
                        type="number"
                        min="1"
                        step="0.01"
                        className="w-24 py-1.5 text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => addAmountToNote(entry.id)}
                        disabled={!Number(topUpDrafts[entry.id] || 0)}
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" />
                        Add due
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => toggleCustomerNoteStatus(entry.id)}
                      >
                        <CheckCircle2 className="mr-1.5 h-4 w-4" />
                        {entry.status === "paid" ? "Mark open" : "Mark paid"}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => removeCustomerNote(entry.id)}
                      >
                        <Trash2 className="mr-1.5 h-4 w-4" /> Delete
                      </Button>
                    </div>
                  </div>
                </article>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 px-5 py-14 text-center dark:border-slate-700">
                <StickyNote className="mx-auto h-8 w-8 text-slate-400" />
                <div className="mt-3 text-sm font-bold text-slate-700 dark:text-slate-200">
                  No udhari / customer notes yet
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Add a regular customer or unpaid balance on the left to track dues.
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </StaffShell>
  );
}
