"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/api";
import {
  filterKitchenLiveOrders,
  isKitchenLiveOrder,
} from "../../lib/staffOrderFilters";
import {
  maybeNotifyBrowser,
  playSuccess,
  requestNotificationPermission,
  startKitchenOrderAlertLoop,
  stopKitchenOrderAlertLoop,
} from "../../lib/sounds";
import { motion, useReducedMotion } from "framer-motion";
import StaffAlertBanner from "../../components/StaffAlertBanner";
import { StaffShell } from "../../components/StaffShell";
import SoundControl from "../../components/SoundControl";
import { authHeaders } from "../../lib/auth";
import { useClientAuth } from "../../lib/useClientAuth";
import { useMounted } from "../../lib/useMounted";
import { connectCafeSocket } from "../../lib/socket";
import { Button } from "../../components/ui/Button";
import { Card, CardContent } from "../../components/ui/Card";
import { Input, Textarea } from "../../components/ui/Input";
import { AppLoading } from "../../components/AppLoading";
import { getCafeUpdateSignalKey, getCafeWithCache } from "../../lib/cafeClient";
import { getMenuUpdateSignalKey } from "../../lib/menuClient";
import { getOrderStatusPalette } from "../../lib/orderStatusPalette";
import { groupOrdersByTable } from "../../lib/orderGrouping";
import {
  formatOrderAcceptedAt,
  formatOrderAcceptToServe,
  formatOrderServedAt,
} from "../../lib/orderTiming";
import { TableStatusPad } from "../../components/staff/TableStatusPad";
import { MobileTableOrderingSheet } from "../../components/staff/MobileTableOrderingSheet";
import { MobilePrintModal } from "../../components/staff/MobilePrintModal";
import {
  PRINTER_MODES,
  getPrinterPreferences,
  executeThermalPrint,
} from "../../lib/thermalPrint";
import {
  ChevronDown,
  AlertTriangle,
  ClipboardList,
  QrCode,
  X,
  Check,
  Printer,
  Receipt,
  StickyNote,
  CheckCircle2,
  Activity,
  ArrowUpRight,
  BellRing,
  IndianRupee,
  ListChecks,
  RefreshCw,
  Utensils,
} from "lucide-react";
import {
  buildQuickOrderCategoryLookup,
  canonicalizeQuickOrderCategory,
  resolveQuickOrderCategories,
} from "../../lib/quickOrderCategories";
import { escapeHtml } from "../../lib/receiptHtml";
import { isCigaretteMenuItem } from "../../lib/cigaretteMenu";

function formatKitchenPhone(phone) {
  const s = String(phone || "").trim();
  if (!s) return "—";
  if (s.startsWith("manual-table-")) return "Walk-in (no phone on file)";
  if (s.startsWith("manual-walk-in")) return "Walk-in (no phone on file)";
  return s;
}

function formatKitchenTableLabel(value) {
  const tableNumber = Number(value || 0);
  return tableNumber > 0 ? `Table ${tableNumber}` : "Walk-in";
}

function lineItemLabel(item) {
  const name = String(item?.name || "").trim();
  return name || "Menu item";
}

function lineItemTotal(item) {
  return Number(item?.price || 0) * Number(item?.qty || 0);
}

function formatMenuItemMeta(item) {
  const category = String(item?.category || "").trim();
  const price = Number(item?.price || 0).toFixed(0);
  return category ? `${category} - Rs ${price}` : `Rs ${price}`;
}

function sanitizePhoneInput(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 10);
}

function kitchenActionButtonClass(kind) {
  const shared =
    "min-h-[42px] w-full min-w-0 justify-center whitespace-normal border text-center font-black leading-tight tracking-[0.02em] shadow-sm";
  if (kind === "edit") {
    return `${shared} border-slate-300 bg-white text-slate-900 hover:bg-slate-100`;
  }
  if (kind === "accepted") {
    return `${shared} border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100`;
  }
  if (kind === "paid") {
    return `${shared} border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100`;
  }
  if (kind === "rejected") {
    return `${shared} border-red-200 bg-red-50 text-red-800 hover:bg-red-100`;
  }
  if (kind === "print") {
    return `${shared} border-slate-300 bg-white text-slate-900 hover:bg-slate-100`;
  }
  return shared;
}

function upsertOrder(list, order) {
  const orderId = String(order?._id || "");
  const idx = list.findIndex((x) => String(x?._id || "") === orderId);
  if (idx === -1) return [order, ...list];
  const copy = list.slice();
  copy[idx] = order;
  return copy;
}

function createEmptyOrderDraft(defaultStatus = "pending") {
  return {
    tableNumber: "",
    customerName: "",
    phone: "",
    notes: "",
    paymentMode: "cash",
    status: defaultStatus,
    items: [],
  };
}

function buildDraftFromOrder(order) {
  return {
    tableNumber: order?.tableNumber ? String(order.tableNumber) : "",
    customerName: order?.customerName || "",
    phone: order?.phone || "",
    notes: order?.notes || "",
    paymentMode: order?.paymentMode || "cash",
    status: order?.status || "pending",
    items: Array.isArray(order?.items)
      ? order.items
          .map((item) => ({
            menuItemId: item?.menuItemId ? String(item.menuItemId) : "",
            qty: Number(item?.qty || 1),
          }))
          .filter((item) => item.menuItemId)
      : [],
  };
}

export default function KitchenPage() {
  const { token, user, ready: authReady } = useClientAuth();
  const role = user?.role || "";
  const mounted = useMounted();
  const reducedMotion = useReducedMotion();

  const [cafeIdOverride, setCafeIdOverride] = useState("");
  const cafeId = useMemo(
    () => {
      const raw = cafeIdOverride || user?.cafeId || "";
      const normalized = typeof raw === "string" ? raw : String(raw);
      return normalized.trim();
    },
    [cafeIdOverride, user?.cafeId],
  );

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [quickOrderError, setQuickOrderError] = useState("");
  const [socketState, setSocketState] = useState("disconnected");
  const [cafeInfo, setCafeInfo] = useState(null);
  const [alertMsg, setAlertMsg] = useState("");
  const [alertVariant, setAlertVariant] = useState("warn");
  const [menuItems, setMenuItems] = useState([]);
  const [cigarettePrincipalBalance, setCigarettePrincipalBalance] = useState(null);
  const [lowStockReminders, setLowStockReminders] = useState([]);
  const [popularMenuItems, setPopularMenuItems] = useState([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState("");
  const [tableFilter, setTableFilter] = useState("");
  /** @type {"all" | "manual" | "qr"} */
  const [sourceFilter, setSourceFilter] = useState("all");
  const [editorOpen, setEditorOpen] = useState(false);
  const [menuSearch, setMenuSearch] = useState("");
  const [quickOrderCategory, setQuickOrderCategory] = useState("All");
  const [quickOrderCategoryModal, setQuickOrderCategoryModal] = useState("");
  const [lastCreatedOrder, setLastCreatedOrder] = useState(null);
  const [lastConfirmedQuickOrder, setLastConfirmedQuickOrder] = useState(null);
  const [editorMode, setEditorMode] = useState("create");
  const [editingOrderId, setEditingOrderId] = useState("");
  const [orderDraft, setOrderDraft] = useState(() => createEmptyOrderDraft());
  const [quickOrderDraft, setQuickOrderDraft] = useState(() => createEmptyOrderDraft());
  const [customerSuggestions, setCustomerSuggestions] = useState([]);
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
  const [isCustomerSelected, setIsCustomerSelected] = useState(false);
  const [quickOrderItemSearch, setQuickOrderItemSearch] = useState("");
  const [editorSaving, setEditorSaving] = useState(false);
  const [expandedTables, setExpandedTables] = useState({});
  const [selectedTableKey, setSelectedTableKey] = useState("");
  const [emptyKotTableNumber, setEmptyKotTableNumber] = useState(null);
  const [blinkingTables, setBlinkingTables] = useState({});
  const [mobileOrderingTable, setMobileOrderingTable] = useState(null);
  const [mobileOrderingStatus, setMobileOrderingStatus] = useState("free");
  const [mobileOrderingOpen, setMobileOrderingOpen] = useState(false);
  const [mobilePrintModalOpen, setMobilePrintModalOpen] = useState(false);
  const [mobilePrintOrder, setMobilePrintOrder] = useState(null);
  const [mobilePrintBillType, setMobilePrintBillType] = useState("customer");
  const [postPrintPromptOrder, setPostPrintPromptOrder] = useState(null);
  const [shiftTableSource, setShiftTableSource] = useState(null);
  const [shiftTableBusy, setShiftTableBusy] = useState(false);
  const tableCardRefs = useRef({});
  const pendingAlertOrderIdsRef = useRef(new Set());
  const alertTimeoutRef = useRef(null);

  const showAlert = useCallback((message, variant = "warn", duration = 8000) => {
    setAlertMsg(message);
    setAlertVariant(variant);
    window.clearTimeout(alertTimeoutRef.current);
    alertTimeoutRef.current = window.setTimeout(() => setAlertMsg(""), duration);
  }, []);

  const menuById = useMemo(
    () => new Map(menuItems.map((item) => [String(item._id), item])),
    [menuItems],
  );

  const filteredOrders = useMemo(() => {
    let list = orders;
    const query = tableFilter.trim().toLowerCase();
    if (query) {
      list = list.filter((order) => {
        const tableValue = String(order?.tableNumber || "");
        const customerValue = String(order?.customerName || "").toLowerCase();
        const phoneValue = String(order?.phone || "").toLowerCase();
        return (
          tableValue.includes(query) ||
          customerValue.includes(query) ||
          phoneValue.includes(query)
        );
      });
    }
    if (sourceFilter === "manual")
      list = list.filter((o) => o.source === "manual");
    if (sourceFilter === "qr") list = list.filter((o) => o.source !== "manual");
    return list;
  }, [orders, tableFilter, sourceFilter]);

  const filteredMenuItems = useMemo(() => {
    const query = menuSearch.trim().toLowerCase();
    if (!query) return menuItems;
    return menuItems.filter((item) =>
      [item?.name, item?.category, item?.description]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }, [menuItems, menuSearch]);

  const quickOrderCategoryLookup = useMemo(() => {
    return buildQuickOrderCategoryLookup(resolveQuickOrderCategories(cafeInfo));
  }, [cafeInfo?.quickOrderCategories]);

  const quickOrderShortcutItems = useMemo(() => {
    const seen = new Set();
    const result = [];
    const pushItem = (item, source, score = 0) => {
      if (!item?._id) return;
      const id = String(item._id);
      if (seen.has(id)) return;
      seen.add(id);
      result.push({
        ...item,
        menuItemId: id,
        shortcutSource: source,
        shortcutScore: score,
      });
    };

    const quickOrderCategoryOrder = resolveQuickOrderCategories(cafeInfo);
    const categoryItems = menuItems
      .map((item) => ({
        ...item,
        quickOrderCategory: canonicalizeQuickOrderCategory(item?.category, quickOrderCategoryLookup),
      }))
      .filter((item) => item.quickOrderCategory)
      .slice()
      .sort((left, right) => {
        const leftCategoryIndex = quickOrderCategoryOrder.indexOf(left.quickOrderCategory);
        const rightCategoryIndex = quickOrderCategoryOrder.indexOf(right.quickOrderCategory);
        if (leftCategoryIndex !== rightCategoryIndex) return leftCategoryIndex - rightCategoryIndex;
        return String(left?.name || "").localeCompare(String(right?.name || ""));
      });
    categoryItems.forEach((item, index) => pushItem(item, "Category", 2000 - index));

    const adminIds = Array.isArray(cafeInfo?.quickOrderItemIds)
      ? cafeInfo.quickOrderItemIds.map((id) => String(id || "")).filter(Boolean)
      : [];
    adminIds.forEach((id, index) => {
      const menuItem = menuById.get(id);
      if (menuItem) pushItem(menuItem, "Admin", 1000 - index);
    });

    menuItems
      .filter((item) => item?.isSpecial)
      .forEach((item, index) => pushItem(item, "Star", 500 - index));

    popularMenuItems.forEach((item, index) => {
      const menuItem = menuById.get(String(item?.menuItemId || ""));
      if (menuItem)
        pushItem(
          menuItem,
          "Popular",
          Number(item?.totalQty || item?.quantity || 0) - index,
        );
    });

    return result
      .sort((left, right) => right.shortcutScore - left.shortcutScore)
  }, [cafeInfo?.quickOrderItemIds, menuById, menuItems, popularMenuItems]);

  const cigaretteShortcutBuckets = useMemo(() => {
    const buckets = { 25: [], 30: [] };
    const cigar25Ids = Array.isArray(cafeInfo?.quickOrderCigarette25Ids)
      ? cafeInfo.quickOrderCigarette25Ids.map((id) => String(id || "")).filter(Boolean)
      : [];
    const cigar30Ids = Array.isArray(cafeInfo?.quickOrderCigarette30Ids)
      ? cafeInfo.quickOrderCigarette30Ids.map((id) => String(id || "")).filter(Boolean)
      : [];

    cigar25Ids.forEach((id, index) => {
      const menuItem = menuById.get(id);
      if (!menuItem || buckets[25].some((existing) => existing.menuItemId === id)) return;
      buckets[25].push({
        ...menuItem,
        menuItemId: id,
        shortcutSource: "Admin",
        shortcutScore: 1000 - index,
      });
    });
    cigar30Ids.forEach((id, index) => {
      const menuItem = menuById.get(id);
      if (!menuItem || buckets[30].some((existing) => existing.menuItemId === id)) return;
      buckets[30].push({
        ...menuItem,
        menuItemId: id,
        shortcutSource: "Admin",
        shortcutScore: 1000 - index,
      });
    });
    return buckets;
  }, [cafeInfo?.quickOrderCigarette25Ids, cafeInfo?.quickOrderCigarette30Ids, menuById]);

  const regularShortcutItems = useMemo(() => {
    const cigaretteIds = new Set([
      ...cigaretteShortcutBuckets[25].map((item) => item.menuItemId),
      ...cigaretteShortcutBuckets[30].map((item) => item.menuItemId),
    ]);
    return quickOrderShortcutItems.filter((item) => !cigaretteIds.has(item.menuItemId));
  }, [cigaretteShortcutBuckets, quickOrderShortcutItems]);

  const quickOrderCategoryTabs = useMemo(() => {
    const configured = resolveQuickOrderCategories(cafeInfo);
    const configuredKeys = new Set(configured.map((category) => category.toLowerCase()));
    const cigaretteCategories = menuItems
      .map((item) => String(item?.category || "").trim())
      .filter((category) => category && /cigaret/i.test(category))
      .filter((category, index, list) => list.findIndex((entry) => entry.toLowerCase() === category.toLowerCase()) === index)
      .filter((category) => !configuredKeys.has(category.toLowerCase()));
    return ["All", ...configured, ...cigaretteCategories];
  }, [cafeInfo?.quickOrderCategories, menuItems]);

  // All-categories map: every category from the full menu, including cigarettes.
  const allCategoryItemsMap = useMemo(() => {
    const excluded = new Set(["uncategorized"]);
    const grouped = new Map();
    for (const item of menuItems) {
      const raw = String(item?.category || "").trim();
      const key = raw || "Uncategorized";
      if (excluded.has(key.toLowerCase())) continue;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push({ ...item, menuItemId: String(item._id || "") });
    }
    return grouped;
  }, [menuItems]);

  const allQuickOrderCategories = useMemo(() => {
    const entries = [];
    const seen = new Set();
    const orderedCategories = [...quickOrderCategoryTabs.slice(1), ...allCategoryItemsMap.keys()];
    for (const name of orderedCategories) {
      const key = name.toLowerCase();
      if (seen.has(key) || !allCategoryItemsMap.has(name)) continue;
      seen.add(key);
      entries.push({ name, count: allCategoryItemsMap.get(name).length });
    }
    return entries;
  }, [allCategoryItemsMap, quickOrderCategoryTabs]);

  const quickOrderGridItems = useMemo(() => {
    const popularity = new Map(
      popularMenuItems.map((entry, index) => [
        String(entry?.menuItemId || ""),
        Number(entry?.totalQty || entry?.quantity || 0) * 1000 - index,
      ]),
    );
    const categoryItems = quickOrderCategory === "All"
      ? menuItems.map((item) => ({ ...item, menuItemId: String(item?._id || "") }))
      : allCategoryItemsMap.get(quickOrderCategory) || [];
    const query = quickOrderItemSearch.trim().toLowerCase();

    const rankedItems = categoryItems
      .filter((item) => {
        if (!query) return true;
        return [item?.name, item?.category, item?.description]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query));
      })
      .slice()
      .sort((left, right) => {
        if (quickOrderCategory === "All") {
          const scoreDiff = (popularity.get(String(right?._id || right?.menuItemId || "")) || 0) -
            (popularity.get(String(left?._id || left?.menuItemId || "")) || 0);
          if (scoreDiff) return scoreDiff;
        }
        return 0;
      });

    // The default view shows the complete menu, with most-ordered items first.
    // Searching or choosing a category narrows the same full item set.
    return rankedItems;
  }, [allCategoryItemsMap, menuItems, popularMenuItems, quickOrderCategory, quickOrderItemSearch]);

  const selectedCategoryModalItems = useMemo(() => {
    if (!quickOrderCategoryModal) return [];
    return allCategoryItemsMap.get(quickOrderCategoryModal) || [];
  }, [quickOrderCategoryModal, allCategoryItemsMap]);

  useEffect(() => {
    if (quickOrderCategoryModal && !allCategoryItemsMap.has(quickOrderCategoryModal)) {
      setQuickOrderCategoryModal("");
    }
  }, [quickOrderCategoryModal, allCategoryItemsMap]);

  const quickOrderItemsByCategory = useMemo(() => {
    return regularShortcutItems.reduce((acc, item) => {
      const category = canonicalizeQuickOrderCategory(item?.category, quickOrderCategoryLookup) || "Uncategorized";
      if (!acc.has(category)) acc.set(category, []);
      acc.get(category).push(item);
      return acc;
    }, new Map());
  }, [regularShortcutItems, quickOrderCategoryLookup]);

  const visibleRegularShortcutItems = useMemo(() => {
    if (quickOrderCategory === "All") return regularShortcutItems;
    return regularShortcutItems.filter((item) => {
      const category = canonicalizeQuickOrderCategory(item?.category, quickOrderCategoryLookup) || "Uncategorized";
      return category === quickOrderCategory;
    });
  }, [quickOrderCategory, quickOrderCategoryLookup, regularShortcutItems]);

  const visibleRegularShortcutGroups = useMemo(() => {
    if (quickOrderCategory !== "All") {
      return [[quickOrderCategory, quickOrderItemsByCategory.get(quickOrderCategory) || []]];
    }

    return quickOrderCategoryTabs
      .filter((category) => category !== "All")
      .map((category) => [category, quickOrderItemsByCategory.get(category) || []])
      .filter(([, items]) => items.length > 0);
  }, [quickOrderCategory, quickOrderCategoryTabs, quickOrderItemsByCategory]);

  useEffect(() => {
    if (quickOrderCategory !== "All" && !allCategoryItemsMap.has(quickOrderCategory)) {
      setQuickOrderCategory("All");
    }
  }, [allCategoryItemsMap, quickOrderCategory]);

  const draftItemsDetailed = useMemo(() => {
    return orderDraft.items
      .map((item, index) => {
        const menuItem = menuById.get(String(item.menuItemId));
        if (!menuItem) return null;
        const qty = Math.max(1, Number(item.qty || 1));
        return {
          index,
          menuItemId: String(item.menuItemId),
          qty,
          menuItem,
          lineTotal: Number(menuItem?.price || 0) * qty,
        };
      })
      .filter(Boolean);
  }, [menuById, orderDraft.items]);

  const quickOrderDraftItemsDetailed = useMemo(() => {
    return quickOrderDraft.items
      .map((item, index) => {
        const menuItem = menuById.get(String(item.menuItemId));
        if (!menuItem) return null;
        const qty = Math.max(1, Number(item.qty || 1));
        return {
          index,
          menuItemId: String(item.menuItemId),
          qty,
          menuItem,
          lineTotal: Number(menuItem?.price || 0) * qty,
        };
      })
      .filter(Boolean);
  }, [menuById, quickOrderDraft.items]);

  const groupedFilteredOrders = useMemo(
    () => groupOrdersByTable(filteredOrders),
    [filteredOrders],
  );
  const groupedOrders = useMemo(() => groupOrdersByTable(orders), [orders]);
  const walkInGroup = useMemo(() => groupedOrders.find((group) => group.tableKey === "walk-in") || null, [groupedOrders]);
  const selectedGroup = useMemo(
    () =>
      groupedOrders.find((group) => group.tableKey === selectedTableKey) ||
      null,
    [groupedOrders, selectedTableKey],
  );

  const draftEstimate = useMemo(() => {
    const lineSubtotal = orderDraft.items.reduce((sum, line) => {
      const menuItem = menuById.get(String(line.menuItemId));
      return sum + Number(menuItem?.price || 0) * Number(line.qty || 0);
    }, 0);
    const taxPct = Number(cafeInfo?.taxPercent || 0);
    const discountType = cafeInfo?.discountType || "percent";
    const discountValue = Number(cafeInfo?.discountValue || 0);

    let discountAmount = 0;
    let afterDiscount = lineSubtotal;
    if (discountType === "percent") {
      discountAmount = Math.min(
        lineSubtotal,
        lineSubtotal * (Math.min(Math.max(discountValue, 0), 100) / 100),
      );
      afterDiscount = lineSubtotal - discountAmount;
    } else {
      discountAmount = Math.min(lineSubtotal, Math.max(discountValue, 0));
      afterDiscount = lineSubtotal - discountAmount;
    }
    const taxAmount = afterDiscount * (taxPct / 100);
    const total = afterDiscount + taxAmount;

    return { subtotal: lineSubtotal, discountAmount, taxAmount, total };
  }, [cafeInfo, menuById, orderDraft.items]);

  const quickOrderEstimate = useMemo(() => {
    const lineSubtotal = quickOrderDraft.items.reduce((sum, line) => {
      const menuItem = menuById.get(String(line.menuItemId));
      return sum + Number(menuItem?.price || 0) * Number(line.qty || 0);
    }, 0);
    const taxPct = Number(cafeInfo?.taxPercent || 0);
    const discountType = cafeInfo?.discountType || "percent";
    const discountValue = Number(cafeInfo?.discountValue || 0);

    let discountAmount = 0;
    let afterDiscount = lineSubtotal;
    if (discountType === "percent") {
      discountAmount = Math.min(lineSubtotal, lineSubtotal * (Math.min(Math.max(discountValue, 0), 100) / 100));
      afterDiscount = lineSubtotal - discountAmount;
    } else {
      discountAmount = Math.min(lineSubtotal, Math.max(discountValue, 0));
      afterDiscount = lineSubtotal - discountAmount;
    }
    const taxAmount = afterDiscount * (taxPct / 100);
    const total = afterDiscount + taxAmount;

    return { subtotal: lineSubtotal, discountAmount, taxAmount, total };
  }, [cafeInfo, menuById, quickOrderDraft.items]);

  /** Orders always fetched; cafe + menu use session cache unless forceStatic (e.g. Refresh). */
  const loadKitchenData = useCallback(
    async (options = {}) => {
      const { forceStatic = false } = options;
      if (!cafeId) {
        setMenuItems([]);
        setCafeInfo(null);
        return;
      }
      setLoading(true);
      setMenuLoading(true);
      setError("");
      setMenuError("");
      try {
        const [liveList, cafeData, menuData, popularItemsData, cigarettePrincipal, kitchenStocksData] =
          await Promise.all([
            // Use server-time scoped query so the reset is independent of device clock.
            apiFetch(`/api/orders/${cafeId}?scope=kitchen_live`, {
              headers: { ...(token ? authHeaders() : {}) },
            }),
            getCafeWithCache(cafeId, { force: forceStatic }),
            // The customer menu deliberately excludes counter-only cigarettes.
            // Kitchen needs the authenticated staff menu so cigarette items appear
            // in the Menu items category grid as well as the cigarette counter.
            apiFetch(`/api/menu/${cafeId}/staff`, {
              headers: { ...(token ? authHeaders() : {}) },
            }),
            apiFetch(`/api/orders/${cafeId}/popular-items`, {
              headers: { ...(token ? authHeaders() : {}) },
            }).catch(() => []),
            apiFetch(`/api/menu/cigarette-principal/${cafeId}`, {
              headers: { ...(token ? authHeaders() : {}) },
            }).catch(() => null),
            apiFetch(`/api/menu/kitchen-stocks/${cafeId}`, {
              headers: { ...(token ? authHeaders() : {}) },
            }).catch(() => null),
          ]);
        const normalizedLiveList = Array.isArray(liveList) ? liveList : [];
        setOrders(filterKitchenLiveOrders(normalizedLiveList));
        setCafeInfo(cafeData || null);
        setMenuItems(Array.isArray(menuData) ? menuData : []);
        setCigarettePrincipalBalance(
          cigarettePrincipal && Number.isFinite(Number(cigarettePrincipal.totalBalance ?? cigarettePrincipal.principalBalance))
            ? Number(cigarettePrincipal.totalBalance ?? cigarettePrincipal.principalBalance)
            : null,
        );
        setLowStockReminders(
          Array.isArray(kitchenStocksData?.lowStockReminders) ? kitchenStocksData.lowStockReminders : [],
        );
        setPopularMenuItems(
          Array.isArray(popularItemsData) ? popularItemsData : [],
        );
      } catch (e) {
        setError(e.message || "Failed to load kitchen data");
        setMenuError(e.message || "Failed to load menu");
        setPopularMenuItems([]);
      } finally {
        setLoading(false);
        setMenuLoading(false);
      }
    },
    [cafeId, token],
  );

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

  useEffect(() => {
    if (authReady && token && cafeId) loadKitchenData();
  }, [authReady, token, cafeId, loadKitchenData]);

  useEffect(() => {
    if (!cafeId || typeof window === "undefined") return;

    const cafeUpdateKey = getCafeUpdateSignalKey(cafeId);
    const menuUpdateKey = getMenuUpdateSignalKey(cafeId);
    const handleStorage = (event) => {
      if (event.storageArea !== window.localStorage) return;
      if (event.key !== cafeUpdateKey && event.key !== menuUpdateKey) return;
      loadKitchenData({ forceStatic: true });
    };

    window.addEventListener("storage", handleStorage);
    const refreshCafeTableCount = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const freshCafe = await getCafeWithCache(cafeId, { force: true });
        setCafeInfo((current) => ({ ...(current || {}), ...(freshCafe || {}) }));
      } catch {
        // Keep the last known table count if a background refresh fails.
      }
    };
    const refreshTimer = window.setInterval(refreshCafeTableCount, 60000);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.clearInterval(refreshTimer);
    };
  }, [cafeId, loadKitchenData]);

  useEffect(() => {
    // IMPORTANT: kitchen sockets must join the role room, which requires an auth token.
    // If we connect before the token is available, the server will treat this socket as a guest
    // and it won't receive kitchen-only events like NEW_ORDER.
    if (!cafeId || !token) return;

    const syncPendingAlertLoop = () => {
      if (pendingAlertOrderIdsRef.current.size > 0) {
        startKitchenOrderAlertLoop();
      } else {
        stopKitchenOrderAlertLoop();
      }
    };

    const socket = connectCafeSocket(cafeId);
    setSocketState("connecting");

    socket.on("connect", () => setSocketState("connected"));
    socket.on("disconnect", () => setSocketState("disconnected"));
    socket.on("connect_error", (err) => {
      const message = err?.message ? String(err.message) : "Socket connect failed";
      setSocketState(`connect_error: ${message}`);
    });
    socket.on("JOIN_ERROR", (payload) => {
      const message = payload?.message ? String(payload.message) : "Join failed";
      setSocketState(`join_error: ${message}`);
    });

    const merge = (order) => {
      const orderId = String(order?._id || "");
      const normalizedStatus = String(order?.status || "").toLowerCase();
      if (normalizedStatus === "paid" && (String(order?.orderType || "").toLowerCase() === "cigarette" || (order?.items || []).some((it) => isCigaretteMenuItem(menuById.get(String(it?.menuItemId)) || it, cafeInfo)))) {
        apiFetch(`/api/menu/cigarette-principal/${cafeId}`, {
          headers: { ...(token ? authHeaders() : {}) },
        })
          .then((balance) => setCigarettePrincipalBalance(Number(balance?.totalBalance ?? balance?.principalBalance ?? 0)))
          .catch(() => {});
      }
      if (normalizedStatus !== "pending") {
        pendingAlertOrderIdsRef.current.delete(orderId);
      }
      if (!isKitchenLiveOrder(order)) {
        pendingAlertOrderIdsRef.current.delete(orderId);
        syncPendingAlertLoop();
        setOrders((prev) => prev.filter((o) => String(o?._id || "") !== orderId));
        return;
      }
      const tableNumber = Number(order?.tableNumber || 0);
      if (tableNumber > 0) {
        setBlinkingTables((prev) => ({ ...prev, [tableNumber]: true }));
      }
      syncPendingAlertLoop();
      setOrders((prev) => upsertOrder(prev, order));
    };
    const onNewOrder = (order) => {
      if (!isKitchenLiveOrder(order)) return;
      const isManualOrder = order?.source === "manual";
      if (
        !isManualOrder &&
        String(order?.status || "").toLowerCase() === "pending" &&
        order?._id
      ) {
        pendingAlertOrderIdsRef.current.add(String(order._id));
      } else if (isManualOrder && order?._id) {
        pendingAlertOrderIdsRef.current.delete(String(order._id));
      }
      syncPendingAlertLoop();
      const line =
        order?.items?.map((i) => `${i.name}×${i.qty}`).join(", ") || "";
      showAlert(
        `New order · ${formatKitchenTableLabel(order.tableNumber)}${line ? ` · ${line.slice(0, 80)}` : ""}`,
        "warn",
      );
      if (!isManualOrder) {
        maybeNotifyBrowser("New kitchen order", formatKitchenTableLabel(order.tableNumber));
      }
      merge(order);
    };
    const onKitchenStocksUpdated = (snapshot) => {
      if (Array.isArray(snapshot?.lowStockReminders)) {
        setLowStockReminders(snapshot.lowStockReminders);
      }
    };
    socket.on("NEW_ORDER", onNewOrder);
    socket.on("ORDER_UPDATED", merge);
    socket.on("KITCHEN_STOCKS_UPDATED", onKitchenStocksUpdated);

    return () => {
      pendingAlertOrderIdsRef.current.clear();
      stopKitchenOrderAlertLoop();
      socket.off("NEW_ORDER", onNewOrder);
      socket.off("ORDER_UPDATED", merge);
      socket.off("KITCHEN_STOCKS_UPDATED", onKitchenStocksUpdated);
      socket.off("JOIN_ERROR");
      socket.disconnect();
    };
  }, [cafeId, token, showAlert]);

  useEffect(() => {
    if (selectedTableKey && !selectedGroup) {
      setSelectedTableKey("");
    }
  }, [selectedGroup, selectedTableKey]);

  const setStatus = async (orderId, status) => {
    setLoading(true);
    setError("");
    try {
      const updated = await apiFetch(`/api/orders/${orderId}`, {
        method: "PUT",
        headers: { ...(token ? authHeaders() : {}) },
        body: JSON.stringify({ status }),
      });
      setOrders((prev) => {
        const updatedId = String(updated?._id || "");
        const next = prev.map((o) =>
          String(o?._id || "") === updatedId ? updated : o,
        );
        return filterKitchenLiveOrders(next);
      });
      if (String(status).toLowerCase() === "paid") {
        showAlert(
          `${formatKitchenTableLabel(updated?.tableNumber)} order marked paid and moved to history.`,
          "success",
        );
      }
      if (String(status).toLowerCase() === "paid" && (String(updated?.orderType || "").toLowerCase() === "cigarette" || (updated?.items || []).some((it) => isCigaretteMenuItem(menuById.get(String(it?.menuItemId)) || it, cafeInfo)))) {
        const balance = await apiFetch(`/api/menu/cigarette-principal/${cafeId}`, {
          headers: { ...(token ? authHeaders() : {}) },
        });
        setCigarettePrincipalBalance(Number(balance?.totalBalance ?? balance?.principalBalance ?? 0));
      }
      if (String(updated?.status || status).toLowerCase() !== "pending") {
        pendingAlertOrderIdsRef.current.delete(String(orderId));
        if (pendingAlertOrderIdsRef.current.size > 0) {
          startKitchenOrderAlertLoop();
        } else {
          stopKitchenOrderAlertLoop();
        }
      }
      playSuccess();
    } catch (e) {
      setError(e.message || "Failed to update order");
    } finally {
      setLoading(false);
    }
  };

  const handleMarkTablePaid = async (tableSelection) => {
    const tableNumber = Number(tableSelection?.tableNumber || 0);
    if (!tableNumber) return;
    const tableGroup = groupedOrders.find((g) => Number(g.tableNumber) === tableNumber);
    const activeOrders = (tableGroup?.orders || []).filter(
      (order) => !["paid", "rejected"].includes(String(order?.status || "").toLowerCase()),
    );
    if (activeOrders.length === 0) return;

    for (const order of activeOrders) {
      // eslint-disable-next-line no-await-in-loop
      await setStatus(order._id, "paid");
    }
    setBlinkingTables((prev) => ({ ...prev, [tableNumber]: false }));
  };

  const handleShiftTable = async (toTableNumber) => {
    const fromTableNumber = Number(shiftTableSource?.tableNumber || 0);
    const targetNumber = Number(toTableNumber || 0);
    if (!fromTableNumber || !targetNumber || fromTableNumber === targetNumber) return;

    setShiftTableBusy(true);
    setError("");
    try {
      const result = await apiFetch("/api/orders/shift-table", {
        method: "POST",
        headers: { ...(token ? authHeaders() : {}) },
        body: JSON.stringify({ cafeId, fromTableNumber, toTableNumber: targetNumber }),
      });
      const movedOrders = Array.isArray(result?.orders) ? result.orders : [];
      if (movedOrders.length > 0) {
        setOrders((prev) => {
          let next = prev;
          for (const moved of movedOrders) {
            next = upsertOrder(next, moved);
          }
          return filterKitchenLiveOrders(next);
        });
      } else {
        setOrders((prev) =>
          prev.map((o) =>
            Number(o?.tableNumber) === fromTableNumber ? { ...o, tableNumber: targetNumber } : o
          )
        );
      }
      if (Number(selectedTableKey) === fromTableNumber) {
        setSelectedTableKey(String(targetNumber));
      }
      if (Number(quickOrderDraft.tableNumber) === fromTableNumber) {
        setQuickOrderDraft((prev) => ({ ...prev, tableNumber: String(targetNumber) }));
      }
      setShiftTableSource(null);
      showAlert(`Shifted Table ${fromTableNumber} bill to Table ${targetNumber}.`, "success");
      playSuccess();
    } catch (e) {
      setError(e.message || "Failed to shift table bill");
    } finally {
      setShiftTableBusy(false);
    }
  };

  const handleRemoveOrderItem = async (order, itemIndex) => {
    if (!order?._id) return;
    const currentItems = Array.isArray(order.items) ? order.items : [];
    if (itemIndex < 0 || itemIndex >= currentItems.length) return;
    const removedItem = currentItems[itemIndex];

    if (currentItems.length <= 1) {
      const confirmed = typeof window !== "undefined"
        ? window.confirm(`Remove "${removedItem?.name || "last item"}" and reject this order?`)
        : false;
      if (confirmed) {
        await setStatus(order._id, "rejected");
      }
      return;
    }

    const nextItems = currentItems
      .filter((_, idx) => idx !== itemIndex)
      .map((it) => ({ menuItemId: it.menuItemId, qty: Number(it.qty || 1) }));

    setLoading(true);
    setError("");
    try {
      const updated = await apiFetch(`/api/orders/${order._id}`, {
        method: "PUT",
        headers: { ...(token ? authHeaders() : {}) },
        body: JSON.stringify({ items: nextItems }),
      });
      setOrders((prev) => filterKitchenLiveOrders(upsertOrder(prev, updated)));
      showAlert(`Removed ${removedItem?.name || "item"} and recalculated bill.`, "info", 4000);
      playSuccess();
    } catch (e) {
      setError(e.message || "Failed to remove item");
    } finally {
      setLoading(false);
    }
  };

  const openNewOrderEditor = () => {
    setEditorOpen(true);
    setEditorMode("create");
    setMenuSearch("");
    setEditingOrderId("");
    setOrderDraft(createEmptyOrderDraft("pending"));
  };

  const openEditOrderEditor = (order) => {
    setEditorOpen(true);
    setEditorMode("edit");
    setMenuSearch("");
    setEditingOrderId(order?._id || "");
    setOrderDraft(buildDraftFromOrder(order));
  };

  const closeOrderEditor = () => {
    setEditorOpen(false);
    setMenuSearch("");
    setEditorMode("create");
    setEditingOrderId("");
    setOrderDraft(createEmptyOrderDraft("pending"));
  };

  const addQuickOrderItem = (menuItemId) => {
    const resolvedMenuItemId = menuItemId ? String(menuItemId) : "";
    if (!resolvedMenuItemId) return;
    if (lastConfirmedQuickOrder) {
      setLastConfirmedQuickOrder(null);
      setQuickOrderDraft({
        ...createEmptyOrderDraft("pending"),
        items: [{ menuItemId: resolvedMenuItemId, qty: 1 }],
      });
      return;
    }
    setQuickOrderDraft((prev) => {
      const existingIndex = prev.items.findIndex((item) => String(item.menuItemId) === resolvedMenuItemId);
      if (existingIndex >= 0) {
        return {
          ...prev,
          items: prev.items.map((item, itemIndex) =>
            itemIndex === existingIndex ? { ...item, qty: Math.max(1, Number(item.qty || 1)) + 1 } : item
          ),
        };
      }
      return {
        ...prev,
        items: [...prev.items, { menuItemId: resolvedMenuItemId, qty: 1 }],
      };
    });
  };

  const updateQuickOrderItem = (index, patch) => {
    if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
    setQuickOrderDraft((prev) => ({
      ...prev,
      items: prev.items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }));
  };

  const removeQuickOrderItem = (index) => {
    if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
    setQuickOrderDraft((prev) => ({
      ...prev,
      items: prev.items.filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  useEffect(() => {
    if (isCustomerSelected) {
      setCustomerSuggestions([]);
      setCustomerSearchLoading(false);
      return undefined;
    }
    const query = String(quickOrderDraft.customerName || "").trim();
    if (!cafeId || query.length < 2) {
      setCustomerSuggestions([]);
      setCustomerSearchLoading(false);
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCustomerSearchLoading(true);
      try {
        const params = new URLSearchParams({ cafeId, q: query });
        const data = await apiFetch(`/api/customers/search?${params.toString()}`, {
          headers: { ...(token ? authHeaders() : {}) },
        });
        if (!cancelled) {
          const list = Array.isArray(data?.customers) ? data.customers : [];
          setCustomerSuggestions(list);
          if (list.length > 0) setShowCustomerSuggestions(true);
        }
      } catch {
        if (!cancelled) setCustomerSuggestions([]);
      } finally {
        if (!cancelled) setCustomerSearchLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cafeId, quickOrderDraft.customerName, token, isCustomerSelected]);

  const clearQuickOrderDraft = () => {
    setLastConfirmedQuickOrder(null);
    setQuickOrderDraft(createEmptyOrderDraft("pending"));
    setQuickOrderError("");
    setCustomerSuggestions([]);
    setShowCustomerSuggestions(false);
    setIsCustomerSelected(false);
  };

  const printReceiptBrowser = (order, billType = "customer") => {
    if (!order) return false;
    const isChefBill = billType === "chef";
    const isBoth = billType === "both";
    const printBodyClass = isChefBill
      ? "chef-only"
      : isBoth
      ? "sequential-print"
      : "customer-only";
    const cafeName = cafeInfo?.name || "Coffee Culture";
    const billLogo = new URL("/tcc-logo.png", window.location.origin).href;
    const taxRate = Number(cafeInfo?.taxPercent || 0);
    const discountType = cafeInfo?.discountType || "percent";
    const discountValue = Number(cafeInfo?.discountValue || 0);

    const rawItems = Array.isArray(order?.items) ? order.items : [];
    const items = rawItems.map((it) => {
      const name = it.name || menuById?.get(String(it.menuItemId || it._id || ""))?.name || "Item";
      const price = Number(it.price || menuById?.get(String(it.menuItemId || it._id || ""))?.price || 0);
      const qty = Number(it.qty || 1);
      return { ...it, name, price, qty };
    });
    const tableLabel = Number(order?.tableNumber || 0) > 0 ? `Table ${order.tableNumber}` : "Walk-in";
    const orderIdShort = String(order?._id || "").slice(-6).toUpperCase();
    const orderId = String(order?._id || "").slice(-8).toUpperCase();
    const payMode = String(order?.paymentMode || "cash").toUpperCase();
    
    const createdAt = order.createdAt ? new Date(order.createdAt).toLocaleString() : new Date().toLocaleString();
    const updatedAt = order.updatedAt ? new Date(order.updatedAt).toLocaleString() : createdAt;
    
    // Pricing
    const hasServerPricing = typeof order?.subtotalAmount === "number" && typeof order?.taxAmount === "number";
    const lineSum = items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);
    const subtotal = hasServerPricing ? Number(order.subtotalAmount) : lineSum;
    const tax = hasServerPricing ? Number(order.taxAmount) : (subtotal * taxRate) / 100;
    const discount = hasServerPricing
      ? Number(order.discountAmount || 0)
      : discountType === "fixed"
        ? discountValue
        : (subtotal * discountValue) / 100;
    const total = hasServerPricing ? Number(order.totalAmount || 0) : Math.max(0, subtotal + tax - discount);
    const orderNote = typeof order?.notes === "string" ? order.notes.trim() : "";
    const safeCafeName = escapeHtml(cafeName);
    const safeOrderIdShort = escapeHtml(orderIdShort);
    const safeTableText = escapeHtml(order.tableNumber || "Walk-in");
    const safeCustomerName = escapeHtml(order.customerName || "Guest");
    const safeRawPhone = escapeHtml(order.phone || "No phone number");
    const safeCustomerPhone = escapeHtml(formatKitchenPhone(order.phone));
    const safeCreatedAt = escapeHtml(createdAt);
    const safeUpdatedAt = escapeHtml(updatedAt);
    const safeOrderNote = escapeHtml(orderNote);
    const safePayMode = escapeHtml(payMode);
    const safeOrderStatus = escapeHtml(String(order.status || "pending").toUpperCase());

    const itemsRows = items.map(it => `
      <tr>
        <td class="item-name">${escapeHtml(String(it.name || "Item"))}</td>
        <td class="qty">${Number(it.qty || 1)}</td>
        <td class="price">INR ${(Number(it.price || 0) * Number(it.qty || 1)).toFixed(2)}</td>
      </tr>
    `).join("");

    const kitchenRowsHtml = items.map(it => `
      <tr>
        <td style="padding: 6px 0; font-size: 18px; font-weight: bold; width: 80%;">${escapeHtml(String(it.name || "Item"))}</td>
        <td style="padding: 6px 0; text-align: right; font-size: 18px; font-weight: bold; width: 20%; white-space: nowrap;">x ${Number(it.qty || 1)}</td>
      </tr>
    `).join("");

    const html = `
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>${isBoth ? `Print Bills #${safeOrderIdShort}` : isChefBill ? `KOT #${safeOrderIdShort}` : `Receipt #${safeOrderIdShort}`}</title>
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
              font-size: 13px;
              line-height: 1.35;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }

            body, body * { font-weight: 700 !important; color: #000 !important; }
            body {
              width: 74mm;
              margin: 0 auto;
              padding: 2mm 0;
            }

            @media print {
              .no-print {
                display: none !important;
              }
            }

            h1 {
              margin: 0;
              font-size: 17px;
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
              font-size: 16px;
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
              font-size: 12px;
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
              font-size: 15px;
              font-weight: 700;
            }

            .note-box {
              margin-top: 8px;
              padding-top: 6px;
              border-top: 1px dashed #111827;
            }

            .note-title {
              font-size: 12px;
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
              font-size: 12px;
            }

            .tag {
              display: inline-block;
              border: 1px solid #111827;
              padding: 2px 8px;
              font-size: 12px;
              font-weight: bold;
              letter-spacing: 1px;
              text-transform: uppercase;
              margin-top: 4px;
            }

            .kitchen-header {
              font-size: 20px;
              font-weight: bold;
              text-transform: uppercase;
              letter-spacing: 1px;
            }

            body.chef-only .customer-copy,
            body.customer-only .kitchen-copy {
              display: none;
            }

            body.chef-only .kitchen-copy,
            body.sequential-print .kitchen-copy {
              page-break-before: auto;
              margin-top: 0;
              padding-top: 2mm;
              border-top: 0;
            }
          </style>
        </head>
        <body class="${printBodyClass}">
          ${isBoth ? `
            <div class="no-print" style="position: sticky; top: 0; background: #0f172a; color: #fff; padding: 10px 14px; margin: -2mm -2mm 12px -2mm; border-radius: 8px; font-family: system-ui, -apple-system, sans-serif; font-size: 12px; display: flex; align-items: center; justify-content: space-between; box-shadow: 0 4px 12px rgba(0,0,0,0.18); z-index: 9999;">
              <div>
                <div style="font-weight: 800; font-size: 13px;" id="step-label">Step 1: Printing KOT...</div>
                <div style="font-size: 11px; opacity: 0.8; margin-top: 2px;">Customer bill will print next automatically.</div>
              </div>
              <div style="display: flex; gap: 6px;">
                <button id="btn-next" onclick="triggerCustomerPrint()" style="background: #ea580c; color: #fff; border: 0; padding: 5px 12px; border-radius: 6px; font-size: 11px; font-weight: bold; cursor: pointer;">Next: Customer Bill</button>
              </div>
            </div>
          ` : ""}

          <!-- ═══════════ KITCHEN COPY (KOT) ═══════════ -->
          <section id="kot-section" class="kitchen-copy">
            <div class="center">
              <img class="logo" src="${billLogo}" alt="The Coffee Culture logo" />
              <div class="kitchen-header">Kitchen Order (KOT)</div>
              <span class="tag">Chef Copy</span>
            </div>
            <div class="meta">
              <div>Order: #${safeOrderIdShort}</div>
              <div>Table: ${safeTableText}</div>
              <div>Customer: ${safeCustomerName}</div>
              <div>Phone: ${safeRawPhone}</div>
              <div>Time: ${escapeHtml(new Date().toLocaleTimeString())}</div>
            </div>
            <div class="divider"></div>
            <table>
              <thead>
                <tr>
                  <th style="font-size: 14px; font-weight: bold; width: 80%;">Item</th>
                  <th style="font-size: 14px; font-weight: bold; text-align: right; width: 20%;">Qty</th>
                </tr>
              </thead>
              <tbody>
                ${kitchenRowsHtml}
              </tbody>
            </table>
            <div class="divider"></div>
            ${safeOrderNote ? `
              <div class="note-box">
                <div class="note-title">Order note</div>
                <div class="note-text">${safeOrderNote}</div>
              </div>
              <div class="divider"></div>
            ` : ""}
            <div class="center" style="font-size:12px; margin-top: 6px;">— Prepare promptly —</div>
          </section>

          <!-- ═══════════ CUSTOMER COPY ═══════════ -->
          <section id="customer-section" class="customer-copy" ${isBoth ? 'style="display: none;"' : ""}>
          <img class="logo" src="${billLogo}" alt="The Coffee Culture logo" />
          <div class="cafe-name">${safeCafeName}</div>
          <h1>Final Bill</h1>
          <div class="center"><span class="tag">Customer Copy</span></div>
          <div class="meta">
            <div>Order: #${safeOrderIdShort}</div>
            <div>Table: ${safeTableText}</div>
            <div>Customer: ${safeCustomerName}</div>
            <div>Phone: ${safeCustomerPhone}</div>
            <div>Opened: ${safeCreatedAt}</div>
            <div>Last updated: ${safeUpdatedAt}</div>
            <div>Bill type: Customer final bill</div>
          </div>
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
            <div>Payment: ${safePayMode}</div>
            <div>Status: ${safeOrderStatus}</div>
            <div>Thank you for visiting!</div>
          </div>
          </section>

          ${isBoth ? `
          <script>
            var currentStep = 1;

            function triggerKotPrint() {
              currentStep = 1;
              document.title = ${JSON.stringify(`KOT #${orderIdShort}`)};
              var kotEl = document.getElementById("kot-section");
              var custEl = document.getElementById("customer-section");
              var labelEl = document.getElementById("step-label");
              var btnNext = document.getElementById("btn-next");
              if (kotEl) kotEl.style.display = "block";
              if (custEl) custEl.style.display = "none";
              if (labelEl) labelEl.textContent = "Step 1 of 2: Printing KOT...";
              if (btnNext) {
                btnNext.textContent = "Next: Customer Bill";
                btnNext.onclick = triggerCustomerPrint;
              }
              setTimeout(function() {
                window.print();
              }, 200);
            }

            function triggerCustomerPrint() {
              currentStep = 2;
              document.title = ${JSON.stringify(`Final Bill #${orderIdShort}`)};
              var kotEl = document.getElementById("kot-section");
              var custEl = document.getElementById("customer-section");
              var labelEl = document.getElementById("step-label");
              var btnNext = document.getElementById("btn-next");
              if (kotEl) kotEl.style.display = "none";
              if (custEl) custEl.style.display = "block";
              if (labelEl) labelEl.textContent = "Step 2 of 2: Printing Customer Bill...";
              if (btnNext) {
                btnNext.textContent = "Close";
                btnNext.onclick = function() { window.close(); };
              }
              setTimeout(function() {
                window.print();
              }, 300);
            }

            window.onafterprint = function() {
              if (currentStep === 1) {
                setTimeout(function() {
                  triggerCustomerPrint();
                }, 400);
              } else if (currentStep === 2) {
                setTimeout(function() {
                  window.close();
                }, 500);
              }
            };

            window.onload = function() {
              triggerKotPrint();
            };
          <\/script>
          ` : `
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() { window.close(); }, 800);
            };
          <\/script>
          `}
        </body>
      </html>
    `;

    const w = window.open("", "_blank", "width=420,height=680,scrollbars=yes");
    if (!w) {
      alert("Pop-up blocked! Please allow pop-ups for this site and try again.");
      return false;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    return true;
  };

  const maybeOpenPostPrintPrompt = (order) => {
    const normalized = String(order?.status || "").toLowerCase().trim();
    if (!order?._id || normalized === "paid" || normalized === "rejected") return;
    setPostPrintPromptOrder(order);
  };

  const printReceipt = async (order, billType = "customer") => {
    if (!order) return false;
    const prefs = getPrinterPreferences();

    if (prefs.mode === PRINTER_MODES.BROWSER) {
      const ok = printReceiptBrowser(order, billType);
      if (ok) maybeOpenPostPrintPrompt(order);
      return ok;
    }

    if (prefs.mode === PRINTER_MODES.ASK) {
      setMobilePrintOrder(order);
      setMobilePrintBillType(billType);
      setMobilePrintModalOpen(true);
      return true;
    }

    try {
      const res = await executeThermalPrint(order, cafeInfo, {
        mode: prefs.mode,
        paperSize: prefs.paperSize,
        billType,
        webhookUrl: prefs.webhookUrl,
      });

      if (res.status === "browser_fallback") {
        const ok = printReceiptBrowser(order, billType);
        if (ok) maybeOpenPostPrintPrompt(order);
        return ok;
      }
      if (res.status === "need_prompt") {
        setMobilePrintOrder(order);
        setMobilePrintBillType(billType);
        setMobilePrintModalOpen(true);
        return true;
      }

      showAlert(
        `Print job sent via ${prefs.mode === PRINTER_MODES.BLUETOOTH ? "Bluetooth" : prefs.mode.toUpperCase()}!`,
        "info",
        3500
      );
      maybeOpenPostPrintPrompt(order);
      return true;
    } catch (err) {
      console.warn("Thermal print error, opening printer modal:", err);
      setMobilePrintOrder(order);
      setMobilePrintBillType(billType);
      setMobilePrintModalOpen(true);
      return false;
    }
  };

  const buildOrderPayloadFromDraft = (draft) => {
    const rawTableNumber = String(draft.tableNumber || "").trim();
    const parsedTableNumber = rawTableNumber ? Number(rawTableNumber) : null;
    const maxTableNumber = Number(cafeInfo?.numberOfTables || 0);
    const customerName = String(draft.customerName || "").trim();
    const phone = String(draft.phone || "").trim();
    if (rawTableNumber && (!Number.isInteger(parsedTableNumber) || parsedTableNumber < 1)) {
      return { error: "Table number must be a whole number starting at 1" };
    }
    if (rawTableNumber && (!maxTableNumber || parsedTableNumber > maxTableNumber)) {
      return { error: `Table number must be between 1 and ${maxTableNumber || 0}` };
    }
    if (!Array.isArray(draft.items) || draft.items.length === 0) {
      return { error: "Add at least one item to the order" };
    }

    const cigaretteLines = draft.items.filter((item) =>
      isCigaretteMenuItem(menuById.get(String(item.menuItemId)), cafeInfo),
    );
    const isCigaretteOrder = cigaretteLines.length === draft.items.length;
    // A mixed cart is a kitchen order. Pure cigarette carts remain counter
    // tickets so the cigarette panel can keep handling those separately.
    if (!isCigaretteOrder) {
      if (!customerName) return { error: "Customer name is required for a manual order" };
      if (phone && !/^\d{10}$/.test(phone)) return { error: "Enter a valid 10-digit phone number" };
    }

    return {
      payload: {
        orderType: isCigaretteOrder ? "cigarette" : "food",
        tableNumber: parsedTableNumber,
        customerName: isCigaretteOrder ? "" : customerName,
        phone: isCigaretteOrder ? "" : phone,
        notes: String(draft.notes || "").trim(),
        paymentMode: draft.paymentMode,
        status: draft.status,
        items: draft.items.map((item) => ({
          menuItemId: item.menuItemId,
          qty: Number(item.qty || 1),
        })),
      },
    };
  };

  const updateDraftField = (field, value) => {
    setOrderDraft((prev) => ({ ...prev, [field]: value }));
  };

  const toggleTableExpanded = (tableKey) => {
    setExpandedTables((prev) => ({ ...prev, [tableKey]: !prev[tableKey] }));
  };

  const openTableOrders = useCallback((tableSelection) => {
    const tableKey = tableSelection?.tableKey;
    const tableNumber = Number(tableSelection?.tableNumber || 0);
    const hasOrders = Boolean(
      tableSelection?.hasOrders ||
      (Array.isArray(tableSelection?.orders) && tableSelection.orders.length > 0),
    );
    if (!tableKey || !hasOrders) return;

    setEmptyKotTableNumber(null);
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
    }, 160);
  }, []);

  const openKotModal = useCallback(
    (tableSelection) => {
      const tableNumber = Number(tableSelection?.tableNumber || 0);
      if (!tableNumber) return;
      const existingGroup = groupedOrders.find((g) => Number(g.tableNumber) === tableNumber);
      if (existingGroup && existingGroup.orders.length > 0) {
        openTableOrders({ ...existingGroup, hasOrders: true });
        return;
      }
      setSelectedTableKey("");
      setEmptyKotTableNumber(tableNumber);
      setBlinkingTables((prev) => ({ ...prev, [tableNumber]: false }));
    },
    [groupedOrders, openTableOrders],
  );

  const handleDialPadTableSelect = useCallback(
    (tableSelection) => {
      const tableNumber = Number(tableSelection?.tableNumber || 0);
      const isMobile = typeof window !== "undefined" && window.innerWidth < 1024;
      const existingGroup = groupedOrders.find((g) => Number(g.tableNumber) === tableNumber);
      const lockedOrder = existingGroup?.orders?.[0] || null;

      if (isMobile) {
        if (tableNumber > 0) {
          setMobileOrderingTable(tableNumber);
          setMobileOrderingStatus(tableSelection?.status || "free");
          setMobileOrderingOpen(true);
          setBlinkingTables((prev) => ({ ...prev, [tableNumber]: false }));
        }
      } else {
        if (tableNumber > 0) {
          if (
            Number(quickOrderDraft.tableNumber) === tableNumber &&
            tableSelection?.hasOrders
          ) {
            openTableOrders(tableSelection);
            return;
          }

          if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
          setQuickOrderDraft((prev) => ({
            ...prev,
            tableNumber: String(tableNumber),
            customerName: lockedOrder ? (lockedOrder.customerName || "") : "",
            phone: lockedOrder ? (lockedOrder.phone || "") : "",
          }));
          setIsCustomerSelected(Boolean(lockedOrder));
          setBlinkingTables((prev) => ({ ...prev, [tableNumber]: false }));
        }
      }
    },
    [groupedOrders, openTableOrders, lastConfirmedQuickOrder, quickOrderDraft.tableNumber],
  );

  const handleMobileOrderCreated = (updated) => {
    if (isKitchenLiveOrder(updated)) {
      setOrders((prev) => upsertOrder(prev, updated));
    }
    setLastCreatedOrder(updated);
  };

  const mobileSelectedTableExistingOrders = useMemo(() => {
    if (!mobileOrderingTable) return [];
    const group = groupedOrders.find(
      (g) => Number(g.tableNumber) === Number(mobileOrderingTable),
    );
    return group?.orders || [];
  }, [groupedOrders, mobileOrderingTable]);

  const desktopSelectedTableGroup = useMemo(() => {
    const num = Number(quickOrderDraft.tableNumber || 0);
    if (!num) return null;
    return groupedOrders.find((g) => Number(g.tableNumber) === num) || null;
  }, [groupedOrders, quickOrderDraft.tableNumber]);
  const desktopLockedOrder = desktopSelectedTableGroup?.orders?.[0] || null;

  useEffect(() => {
    if (!desktopLockedOrder) return;
    setQuickOrderDraft((prev) => ({
      ...prev,
      customerName: desktopLockedOrder.customerName || prev.customerName,
      phone: desktopLockedOrder.phone || "",
    }));
    setIsCustomerSelected(true);
  }, [desktopLockedOrder?._id, desktopLockedOrder?.customerName, desktopLockedOrder?.phone]);

  const addDraftItem = (menuItemId) => {
    const resolvedMenuItemId = menuItemId
      ? String(menuItemId)
      : filteredMenuItems[0]?._id
        ? String(filteredMenuItems[0]._id)
        : menuItems[0]?._id
          ? String(menuItems[0]._id)
          : "";
    if (!resolvedMenuItemId) return;
    setOrderDraft((prev) => {
      const existingIndex = prev.items.findIndex(
        (item) => String(item.menuItemId) === resolvedMenuItemId,
      );
      if (existingIndex >= 0) {
        return {
          ...prev,
          items: prev.items.map((item, itemIndex) =>
            itemIndex === existingIndex
              ? { ...item, qty: Math.max(1, Number(item.qty || 1)) + 1 }
              : item,
          ),
        };
      }
      return {
        ...prev,
        items: [...prev.items, { menuItemId: resolvedMenuItemId, qty: 1 }],
      };
    });
  };

  const updateDraftItem = (index, patch) => {
    setOrderDraft((prev) => ({
      ...prev,
      items: prev.items.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        return { ...item, ...patch };
      }),
    }));
  };

  const removeDraftItem = (index) => {
    setOrderDraft((prev) => ({
      ...prev,
      items: prev.items.filter((_, itemIndex) => itemIndex !== index),
    }));
  };

  const submitOrderDraft = async (event) => {
    event.preventDefault();
    const result = buildOrderPayloadFromDraft(orderDraft);
    if (result.error) {
      setError(result.error);
      return;
    }

    setEditorSaving(true);
    setError("");
    try {
      const payload = result.payload;

      const updated =
        editorMode === "edit" && editingOrderId
          ? await apiFetch(`/api/orders/${editingOrderId}`, {
              method: "PUT",
              headers: { ...(token ? authHeaders() : {}) },
              body: JSON.stringify(payload),
            })
          : await apiFetch("/api/orders/staff", {
              method: "POST",
              headers: { ...(token ? authHeaders() : {}) },
              body: JSON.stringify(payload),
            });

      if (isKitchenLiveOrder(updated)) {
        setOrders((prev) => upsertOrder(prev, updated));
      } else {
        const updatedId = String(updated?._id || "");
        setOrders((prev) =>
          prev.filter((order) => String(order?._id || "") !== updatedId),
        );
      }
      closeOrderEditor();
    } catch (e) {
      setError(e.message || "Failed to save order");
    } finally {
      setEditorSaving(false);
    }
  };

  const submitQuickOrderPreview = async () => {
    const result = buildOrderPayloadFromDraft(quickOrderDraft);
    if (result.error) {
      setQuickOrderError(result.error);
      return;
    }

    setEditorSaving(true);
    setQuickOrderError("");
    try {
      const updated = await apiFetch("/api/orders/staff", {
        method: "POST",
        headers: { ...(token ? authHeaders() : {}) },
        body: JSON.stringify(result.payload),
      });

      if (isKitchenLiveOrder(updated)) {
        setOrders((prev) => upsertOrder(prev, updated));
      } else {
        const updatedId = String(updated?._id || "");
        setOrders((prev) =>
          prev.filter((order) => String(order?._id || "") !== updatedId),
        );
      }
      // Store the completed order so chef can print the bill
      setLastCreatedOrder(updated);
      setLastConfirmedQuickOrder(updated);
    } catch (e) {
      setQuickOrderError(e.message || "Failed to create quick order");
    } finally {
      setEditorSaving(false);
    }
  };

  const motionInitial =
    mounted && !reducedMotion ? { opacity: 0, y: 10 } : false;

  if (!authReady || !token || (role && role !== "kitchen" && role !== "super_admin")) {
    return (
      <StaffShell
        title="Chef dashboard"
        titleIcon={<Utensils className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      >
        <AppLoading label="Authenticating" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={{
        variant: "kitchen",
        onRefresh: () => loadKitchenData({ forceStatic: true }),
        refreshLabel: "Refresh",
        historyHref: "/kitchen/history",
        cafeInfo,
        onOpenPrinterSettings: () => {
          setMobilePrintOrder(null);
          setMobilePrintBillType("customer");
          setMobilePrintModalOpen(true);
        },
      }}
      title="Chef dashboard"
      titleIcon={<Utensils className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />}
      wide
      contentClassName="w-full max-w-none pb-10"
    >
      <div className="space-y-6">
        {lowStockReminders.length > 0 ? (
          <div
            role="status"
            className="rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-amber-950 shadow-sm dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Low Stock Refill Reminders ({lowStockReminders.length})</span>
              </div>
              <Link
                href="/kitchen/stocks"
                className="text-xs font-black text-orange-700 hover:underline dark:text-orange-300"
              >
                Manage Stocks →
              </Link>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {lowStockReminders.map((rem) => (
                <span
                  key={rem.key}
                  className="inline-flex items-center rounded-md border border-amber-200 bg-white/90 px-2.5 py-1 text-xs font-bold text-amber-900 dark:border-amber-800/60 dark:bg-slate-900 dark:text-amber-200"
                >
                  {rem.message} ({rem.unitsRemaining} {rem.unitLabel})
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {/* ── Mobile View: Default Tables View directly on open ── */}
        <div className="block lg:hidden">
          <TableStatusPad
            title="Tables"
            subtitle="Tap to order · Hold occupied table to shift · ⋮ for KOT & Paid."
            totalTables={cafeInfo?.numberOfTables}
            groups={groupedOrders}
            expandedTables={expandedTables}
            onSelectTable={handleDialPadTableSelect}
            onOpenKot={openKotModal}
            onMarkTablePaid={handleMarkTablePaid}
            onHoldShiftTable={(selection) => setShiftTableSource(selection)}
            blinkingTableNumbers={blinkingTables}
            selectedTableNumber={selectedGroup?.tableNumber}
          />
        </div>


        {/* ── Last Created Order / Success Notification Banner ── */}
        {lastCreatedOrder && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 shadow-sm ring-1 ring-emerald-100/60 backdrop-blur-sm flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800 shrink-0">
                <Check className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-emerald-950">Order Taken Successfully!</div>
                <div className="text-xs font-medium text-emerald-700">
                  Order #{String(lastCreatedOrder._id || "").slice(-6).toUpperCase()} • Table {lastCreatedOrder.tableNumber || "Walk-in"} • Total: Rs {Number(lastCreatedOrder.totalAmount || lastCreatedOrder.subtotalAmount || 0).toFixed(0)}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                className="border-emerald-200 text-emerald-800 hover:bg-emerald-100/70"
                onClick={() => setLastCreatedOrder(null)}
              >
                Dismiss
              </Button>
            </div>
          </div>
        )}

        {/* ── Desktop Top Row: Table Dial Pad (Left) & Checkout Panel (Right) ── */}
        <div className="hidden lg:grid min-w-0 items-start gap-4 overflow-x-hidden sm:gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(24rem,0.95fr)]">
          {/* Table Dial Pad */}
          <div className="min-w-0">
            <TableStatusPad
              title="Tables"
              subtitle="Tap to order · Hold occupied table to shift · ⋮ for KOT & Paid."
              totalTables={cafeInfo?.numberOfTables}
              groups={groupedOrders}
              expandedTables={expandedTables}
              onSelectTable={handleDialPadTableSelect}
              onOpenKot={openKotModal}
              onMarkTablePaid={handleMarkTablePaid}
              onHoldShiftTable={(selection) => setShiftTableSource(selection)}
              blinkingTableNumbers={blinkingTables}
              selectedTableNumber={quickOrderDraft.tableNumber ? Number(quickOrderDraft.tableNumber) : (selectedGroup?.tableNumber || null)}
            />
          </div>

          {/* Desktop Checkout Panel */}
          <div className="min-w-0 rounded-2xl border border-slate-200/90 bg-white/95 p-4 shadow-lg shadow-slate-200/40 ring-1 ring-slate-100/80 backdrop-blur-sm dark:border-white/[0.06] dark:bg-slate-900/95 dark:ring-white/[0.04]">
            {quickOrderError && (
              <div
                className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
                role="alert"
              >
                {quickOrderError}
              </div>
            )}

            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <div className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                    Current order
                  </div>
                  {quickOrderDraft.tableNumber ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-orange-100 px-2.5 py-0.5 text-xs font-black text-orange-900 dark:bg-orange-950/60 dark:text-orange-300">
                      Table {quickOrderDraft.tableNumber}
                      <button
                        type="button"
                        onClick={() => setQuickOrderDraft((prev) => ({
                          ...prev,
                          tableNumber: "",
                          customerName: desktopLockedOrder ? "" : prev.customerName,
                          phone: desktopLockedOrder ? "" : prev.phone,
                        }))}
                        className="text-orange-700 hover:text-red-600 dark:text-orange-400"
                        title="Clear table (switch to walk-in)"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ) : (
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                      Walk-in
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-lg font-black text-slate-900 dark:text-slate-100">
                  Checkout
                </div>
              </div>

              <div className="flex items-center gap-2">
                {desktopSelectedTableGroup && desktopSelectedTableGroup.orders.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openTableOrders(desktopSelectedTableGroup)}
                    className="h-8 text-xs font-bold"
                  >
                    View active ({desktopSelectedTableGroup.orders.length})
                  </Button>
                )}
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:border-emerald-500/20 dark:bg-emerald-950/30 dark:text-emerald-400">
                  {quickOrderDraftItemsDetailed.reduce((sum, item) => sum + item.qty, 0)} item
                  {quickOrderDraftItemsDetailed.reduce((sum, item) => sum + item.qty, 0) === 1 ? "" : "s"}
                </div>
              </div>
            </div>

            {/* Confirmed Order Banner */}
            {lastConfirmedQuickOrder && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 shadow-sm dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                <span className="flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Order #{String(lastConfirmedQuickOrder._id || "").slice(-6).toUpperCase()} Confirmed!
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                  Ready to print
                </span>
              </div>
            )}

            {/* Form Fields: Table, Customer Name, Phone, Notes */}
            <div className="mt-3 space-y-2.5">
              {desktopLockedOrder && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-1.5 text-[11px] font-semibold text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  Table {quickOrderDraft.tableNumber} is reserved for <strong>{desktopLockedOrder.customerName || "current guest"}</strong> — new items will consolidate into their active bill until paid.
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Table # <span className="font-normal normal-case">(optional)</span>
                  <Input
                    className="mt-1 h-9 text-sm"
                    value={quickOrderDraft.tableNumber}
                    onChange={(e) => {
                      if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
                      const nextTableVal = e.target.value;
                      const nextGroup = groupedOrders.find(
                        (g) => Number(g.tableNumber) === Number(nextTableVal || 0),
                      );
                      const nextLocked = nextGroup?.orders?.[0] || null;
                      setQuickOrderDraft((prev) => ({
                        ...prev,
                        tableNumber: nextTableVal,
                        customerName: nextLocked ? (nextLocked.customerName || "") : (desktopLockedOrder ? "" : prev.customerName),
                        phone: nextLocked ? (nextLocked.phone || "") : (desktopLockedOrder ? "" : prev.phone),
                      }));
                      setIsCustomerSelected(Boolean(nextLocked));
                    }}
                    placeholder="Table #"
                    type="number"
                    min="1"
                    max={cafeInfo?.numberOfTables || undefined}
                  />
                </label>

                <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Phone <span className="font-normal normal-case">(optional)</span>
                  <Input
                    className={`mt-1 h-9 text-sm ${desktopLockedOrder ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" : ""}`}
                    value={quickOrderDraft.phone}
                    readOnly={Boolean(desktopLockedOrder)}
                    onChange={(e) => {
                      if (desktopLockedOrder) return;
                      if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
                      setQuickOrderDraft((prev) => ({ ...prev, phone: sanitizePhoneInput(e.target.value) }));
                    }}
                    placeholder="10-digit phone"
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={10}
                  />
                </label>
              </div>

              <div className="relative">
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Customer name <span className="text-red-600">*</span>
                  <Input
                    className={`mt-1 h-9 text-sm ${desktopLockedOrder ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" : ""}`}
                    value={quickOrderDraft.customerName}
                    readOnly={Boolean(desktopLockedOrder)}
                    onChange={(e) => {
                      if (desktopLockedOrder) return;
                      if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
                      setIsCustomerSelected(false);
                      setShowCustomerSuggestions(true);
                      setQuickOrderDraft((prev) => ({ ...prev, customerName: e.target.value }));
                    }}
                    onFocus={() => {
                      if (desktopLockedOrder) return;
                      if (!isCustomerSelected && customerSuggestions.length > 0) {
                        setShowCustomerSuggestions(true);
                      }
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowCustomerSuggestions(false), 200);
                    }}
                    placeholder="Enter or search customer"
                    required
                  />
                </label>
                {!desktopLockedOrder && showCustomerSuggestions && !isCustomerSelected && (customerSearchLoading || customerSuggestions.length > 0) && (
                  <div className="relative z-30">
                    <div className="absolute inset-x-0 top-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                      {customerSearchLoading ? (
                        <div className="px-3 py-2 text-xs text-slate-500">Searching customers...</div>
                      ) : (
                        customerSuggestions.map((customer) => (
                          <button
                            key={customer.id}
                            type="button"
                            className="block w-full border-b border-slate-100 px-3 py-2 text-left last:border-0 hover:bg-orange-50 dark:border-slate-800 dark:hover:bg-slate-800"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setIsCustomerSelected(true);
                              setShowCustomerSuggestions(false);
                              setCustomerSuggestions([]);
                              setQuickOrderDraft((prev) => ({
                                ...prev,
                                customerName: customer.name || "",
                                phone: customer.phone || prev.phone,
                              }));
                            }}
                          >
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{customer.name}</div>
                            <div className="text-xs text-slate-500">{customer.phone}</div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <label className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Order notes <span className="font-normal normal-case">(optional)</span>
                <Input
                  className="mt-1 h-9 text-sm"
                  value={quickOrderDraft.notes || ""}
                  onChange={(e) => {
                    if (lastConfirmedQuickOrder) setLastConfirmedQuickOrder(null);
                    setQuickOrderDraft((prev) => ({ ...prev, notes: e.target.value }));
                  }}
                  placeholder="Special instructions / notes"
                />
              </label>
            </div>

            {/* Selected Items List */}
            <div className="mt-3 flex flex-col rounded-2xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800/80 dark:bg-slate-950/50">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  Selected items ({quickOrderDraftItemsDetailed.length})
                </div>
                {quickOrderDraftItemsDetailed.length > 0 && (
                  <button
                    type="button"
                    onClick={clearQuickOrderDraft}
                    className="text-xs font-semibold text-slate-500 transition hover:text-red-600 dark:text-slate-400"
                  >
                    Clear items
                  </button>
                )}
              </div>

              {quickOrderDraftItemsDetailed.length ? (
                <div className="mt-2.5 max-h-48 space-y-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
                  {quickOrderDraftItemsDetailed.map((item) => (
                    <div
                      key={`${item.menuItemId}-${item.index}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                          {item.menuItem.name}
                        </div>
                        <div className="text-[11px] tabular-nums font-semibold text-orange-700 dark:text-orange-400">
                          ₹{item.lineTotal.toFixed(0)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <div className="inline-flex h-8 items-stretch overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
                          <button
                            type="button"
                            className="flex w-7 items-center justify-center border-r border-slate-200 bg-slate-50 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                            onClick={() => updateQuickOrderItem(item.index, { qty: Math.max(1, item.qty - 1) })}
                          >
                            -
                          </button>
                          <span className="flex w-8 items-center justify-center text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {item.qty}
                          </span>
                          <button
                            type="button"
                            className="flex w-7 items-center justify-center border-l border-slate-200 bg-slate-50 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                            onClick={() => updateQuickOrderItem(item.index, { qty: item.qty + 1 })}
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeQuickOrderItem(item.index)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-6 text-center">
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    No items added yet
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                    Tap items in Quick Order below to add to this bill.
                  </div>
                </div>
              )}
            </div>

            {/* Total & Action Buttons */}
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-orange-100 bg-orange-50/70 p-3 dark:border-orange-500/20 dark:bg-orange-950/20">
              <div className="text-sm">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Total</div>
                <div className="text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">
                  ₹{quickOrderEstimate.total.toFixed(2)}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {lastConfirmedQuickOrder ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => printReceipt(lastConfirmedQuickOrder, "chef")}
                      iconLeft={<Printer className="h-3.5 w-3.5" />}
                    >
                      Print KOT
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => printReceipt(lastConfirmedQuickOrder, "customer")}
                      iconLeft={<Receipt className="h-3.5 w-3.5" />}
                    >
                      Print Bill
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => printReceipt(lastConfirmedQuickOrder, "both")}
                    >
                      Both
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={clearQuickOrderDraft}
                    >
                      New
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      onClick={submitQuickOrderPreview}
                      disabled={editorSaving || !quickOrderDraftItemsDetailed.length}
                    >
                      {editorSaving
                        ? "Saving..."
                        : desktopLockedOrder
                          ? "Add to bill"
                          : "Confirm order"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={clearQuickOrderDraft}
                      disabled={editorSaving}
                    >
                      Clear
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ── Desktop Bottom Row: Quick Order Section (below both Table Dial Pad & Checkout) ── */}
        <section className="hidden lg:block min-w-0 max-w-full rounded-2xl border border-dashed border-orange-200/70 bg-white/55 p-4 shadow-sm backdrop-blur-sm sm:p-5 dark:border-white/[0.06] dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xl font-black text-slate-900 dark:text-slate-100">Quick order</div>
              <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Tap a category to browse and add items to the bill.
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                {quickOrderGridItems.length} item{quickOrderGridItems.length === 1 ? "" : "s"}
              </div>
              {cigarettePrincipalBalance !== null && menuItems.some((item) => isCigaretteMenuItem(item, cafeInfo)) ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold tabular-nums text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
                  INR {cigarettePrincipalBalance.toFixed(2)} balance
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <aside className="min-w-0 max-w-full rounded-2xl border border-slate-200 bg-white/80 p-2 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="px-2 pb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">Categories</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:block lg:space-y-1">
                <button
                  type="button"
                  onClick={() => { setQuickOrderCategory("All"); setQuickOrderItemSearch(""); }}
                  className={`min-h-14 w-full rounded-xl px-2 py-2 text-center text-xs font-bold leading-snug transition sm:px-3 sm:text-sm lg:min-h-0 lg:text-left ${quickOrderCategory === "All" ? "bg-orange-500 text-white shadow-sm" : "text-slate-600 hover:bg-orange-50 hover:text-orange-800 dark:text-slate-300 dark:hover:bg-orange-950/30 dark:hover:text-orange-300"}`}
                >
                  All items
                  <span className={`ml-1 text-xs font-semibold ${quickOrderCategory === "All" ? "text-orange-100" : "text-slate-400"}`}>({menuItems.length})</span>
                </button>
                {allQuickOrderCategories.map((cat) => (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => setQuickOrderCategory(cat.name)}
                    className={`min-h-14 w-full rounded-xl px-2 py-2 text-center text-xs font-semibold leading-snug transition sm:px-3 sm:text-sm lg:min-h-0 lg:text-left ${quickOrderCategory === cat.name ? "bg-orange-500 text-white shadow-sm" : "text-slate-600 hover:bg-orange-50 hover:text-orange-800 dark:text-slate-300 dark:hover:bg-orange-950/30 dark:hover:text-orange-300"}`}
                  >
                    <span className="break-words">{cat.name}</span>
                    <span className={`ml-1 text-xs ${quickOrderCategory === cat.name ? "text-orange-100" : "text-slate-400"}`}>({cat.count})</span>
                  </button>
                ))}
              </div>
            </aside>

            <div className="min-w-0">
              <Input
                value={quickOrderItemSearch}
                onChange={(e) => setQuickOrderItemSearch(e.target.value)}
                placeholder="Search items by name, category, or description"
                aria-label="Search quick order items"
              />
              <div className="mt-3 max-h-[min(78vh,52rem)] overflow-y-auto pr-1 [scrollbar-width:thin]">
                {menuLoading ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 sm:gap-5">
                    {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-52 animate-pulse rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800/50" />)}
                  </div>
                ) : quickOrderGridItems.length ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 sm:gap-5">
                    {quickOrderGridItems.map((item) => {
                      const selectedQty = quickOrderDraft.items.find((line) => String(line.menuItemId) === String(item._id || item.menuItemId))?.qty;
                      return (
                        <button
                          key={item._id || item.menuItemId}
                          type="button"
                          onClick={() => addQuickOrderItem(item._id || item.menuItemId)}
                          className={`group flex min-h-52 flex-col justify-between rounded-2xl border p-5 text-left shadow-sm transition active:scale-[0.98] ${selectedQty ? "border-orange-400 bg-orange-50 ring-1 ring-orange-200 dark:bg-orange-950/20" : "border-slate-200 bg-white hover:border-orange-300 hover:bg-orange-50/60 dark:border-slate-800 dark:bg-slate-900/80 dark:hover:border-orange-500/50"}`}
                        >
                          <div>
                            <div className="line-clamp-2 text-xl font-bold leading-snug text-slate-900 group-hover:text-orange-800 dark:text-slate-100 dark:group-hover:text-orange-300">{item.name}</div>
                            <div className="mt-2 line-clamp-1 text-base text-slate-500 dark:text-slate-400">{item.category || "Menu item"}</div>
                          </div>
                          <div className="mt-5 flex items-center justify-between gap-3">
                            <span className="text-xl font-black tabular-nums text-orange-700 dark:text-orange-400">Rs {Number(item.price || 0).toFixed(0)}</span>
                            <span className="flex h-12 min-w-12 items-center justify-center rounded-lg bg-orange-500 px-3 text-lg font-black text-white">{selectedQty ? `×${selectedQty}` : "+"}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">No items match your search.</div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── Category item popup ── */}
        {quickOrderCategoryModal ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 px-3 py-5 backdrop-blur-sm sm:px-6"
            role="dialog"
            aria-modal="true"
            aria-label={`${quickOrderCategoryModal} items`}
            onClick={(e) => { if (e.target === e.currentTarget) setQuickOrderCategoryModal(""); }}
          >
            <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              {/* Modal header */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 dark:border-slate-800/60">
                <div className="min-w-0">
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Category</div>
                  <div className="mt-1 break-words text-xl font-black leading-tight text-slate-900 dark:text-slate-100">
                    {quickOrderCategoryModal}
                  </div>
                  <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {selectedCategoryModalItems.length} item{selectedCategoryModalItems.length === 1 ? "" : "s"} available
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickOrderCategoryModal("")}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Modal item list */}
              <div className="max-h-[58vh] overflow-y-auto px-4 py-4 [scrollbar-width:thin]">
                {menuLoading ? (
                  <div className="space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="h-16 animate-pulse rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800/50" />
                    ))}
                  </div>
                ) : selectedCategoryModalItems.length ? (
                  <div className="space-y-2">
                    {selectedCategoryModalItems.map((item) => {
                      const draftQty = quickOrderDraftItemsDetailed.find(
                        (d) => d.menuItemId === item.menuItemId,
                      )?.qty;
                      return (
                        <button
                          key={item.menuItemId}
                          type="button"
                          onClick={() => addQuickOrderItem(item.menuItemId)}
                          className="flex min-h-[4.5rem] w-full items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-left shadow-sm transition hover:border-orange-200 hover:bg-orange-50/80 active:scale-[0.99] dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-orange-500/40 dark:hover:bg-orange-950/15"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="break-words text-base font-bold leading-snug text-slate-900 dark:text-slate-100">
                              {item.name}
                            </div>
                            <div className="mt-1 text-sm font-semibold tabular-nums text-slate-600 dark:text-slate-400">
                              Rs {Number(item.price || 0).toFixed(0)}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {draftQty ? (
                              <span className="rounded-lg bg-orange-100 px-2.5 py-1 text-xs font-bold text-orange-800 dark:bg-orange-950/60 dark:text-orange-400">
                                ×{draftQty}
                              </span>
                            ) : null}
                            <span className="rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-black text-white shadow-sm">
                              Add
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-850 dark:bg-slate-950 dark:text-slate-400">
                    No items found in this category.
                  </div>
                )}
              </div>

              {/* Modal footer */}
              <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-orange-50/60 px-5 py-4 dark:border-slate-800 dark:bg-orange-950/20">
                <div className="text-sm text-slate-700">
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Bill total</div>
                  <div className="font-black tabular-nums text-slate-900 dark:text-slate-200">Rs {quickOrderEstimate.total.toFixed(0)}</div>
                </div>
                <Button type="button" variant="outline" onClick={() => setQuickOrderCategoryModal("")}>
                  Done
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="rounded-2xl border border-slate-200/90 bg-white/70 p-4 shadow-sm ring-1 ring-slate-100/80 backdrop-blur-sm dark:border-white/[0.06] dark:bg-slate-900/75 dark:ring-white/[0.04]">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="w-full max-w-md space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Search live queue
              </div>
              <Input
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Table number, customer name, or phone"
              />
            </div>
            <div className="flex flex-col gap-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Order source
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "all", label: "All" },
                  {
                    id: "manual",
                    label: "Walk-in / manual",
                    icon: ClipboardList,
                  },
                  { id: "qr", label: "QR / guest", icon: QrCode },
                ].map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSourceFilter(id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      sourceFilter === id
                        ? "border-orange-400 bg-orange-50 text-orange-900 shadow-sm"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    {Icon ? (
                      <Icon
                        className="h-3.5 w-3.5 shrink-0 opacity-80"
                        aria-hidden
                      />
                    ) : null}
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span>
              <strong className="text-slate-800">Ready</strong> = hand off to
              service.
            </span>
            <span>Updates sync automatically.</span>
            <span className="font-medium text-slate-800">
              Showing {groupedFilteredOrders.length} table cards for{" "}
              {filteredOrders.length} active orders
              {tableFilter || sourceFilter !== "all" ? " (filtered)" : ""}.
            </span>
          </div>
        </div>

        {!user?.cafeId && (
          <Card className="border border-orange-100 shadow-xl">
            <CardContent>
              <div className="font-bold">Cafe scope</div>
              <div className="mt-1 text-sm text-gray-600">
                Enter a cafeId to view orders.
              </div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input
                  value={cafeIdOverride}
                  onChange={(e) => setCafeIdOverride(e.target.value)}
                  placeholder="cafeId (ObjectId)"
                />
                <Button
                  variant="outline"
                  onClick={() => loadKitchenData()}
                  disabled={!cafeIdOverride || loading}
                >
                  Load
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {alertMsg && (
          <div
            className={
              alertVariant === "success"
                ? "fixed left-1/2 top-4 z-[60] w-[min(92vw,560px)] -translate-x-1/2"
                : ""
            }
          >
            <StaffAlertBanner message={alertMsg} variant={alertVariant} />
          </div>
        )}

        {error && <div className="text-red-700 font-semibold">{error}</div>}
        {menuError && (
          <div className="text-red-700 font-semibold">{menuError}</div>
        )}

        {walkInGroup ? (
          <section className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-orange-50 p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs font-black uppercase tracking-[0.2em] text-amber-700">Walk-in orders</div>
                <div className="mt-1 text-sm text-slate-600">Manual orders without a table number</div>
              </div>
              <div className="rounded-lg bg-amber-100 px-3 py-1 text-xs font-black text-amber-900">{walkInGroup.orders.length + " active"}</div>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {walkInGroup.orders.map((order) => (
                <button key={order._id} type="button" onClick={() => openTableOrders({ tableKey: "walk-in", tableNumber: 0, hasOrders: true })} className="rounded-xl border border-amber-200 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-lg font-black text-slate-950">{order.customerName || "Walk-in customer"}</div>
                      <div className="mt-1 text-xs font-semibold text-slate-500">{order.phone || "No phone number"}</div>
                    </div>
                    <span className="shrink-0 rounded-md bg-amber-100 px-2 py-1 text-[10px] font-black uppercase tracking-wide text-amber-900">Walk-in</span>
                  </div>
                  <div className="mt-3 text-xs text-slate-600">{(Array.isArray(order.items) ? order.items : []).map((item) => item.name + " ×" + item.qty).join(" · ")}</div>
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                    <span className="text-xs font-bold text-slate-500">Order #{String(order._id).slice(-6).toUpperCase()}</span>
                    <span className="font-black text-slate-950">Rs {Number(order.totalAmount || 0).toFixed(0)}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {false && (
          <div className="grid grid-cols-1 items-start gap-2.5 xl:grid-cols-2 2xl:grid-cols-3">
            {groupedFilteredOrders.map((group) => {
              const latestOrder = group.latestOrder;
              const groupedStatus =
                group.orders.find(
                  (order) =>
                    String(order?.status || "").toLowerCase() === "pending",
                )?.status || latestOrder?.status;
              const statusPalette = getOrderStatusPalette(groupedStatus);
              const needsAttention = group.orders.some(
                (order) =>
                  String(order?.status || "").toLowerCase() === "pending",
              );
              const manualCount = group.orders.filter(
                (order) => order.source === "manual",
              ).length;
              const qrCount = group.orders.length - manualCount;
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
                  className={`min-w-0 ${needsAttention ? "kitchen-order-attention" : ""}`}
                >
                  <Card
                    className={`overflow-hidden shadow-md transition ${statusPalette.cardClassName || ""}`}
                    style={statusPalette.cardStyle}
                  >
                    <CardContent
                      className="p-0"
                      style={statusPalette.bodyStyle}
                    >
                      <button
                        type="button"
                        onClick={() => toggleTableExpanded(group.tableKey)}
                        className="flex w-full flex-wrap items-start justify-between gap-2 border-b border-slate-200/80 px-2.5 py-2 text-left sm:px-3"
                        style={statusPalette.headerStyle}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={`text-[18px] font-black leading-none ${statusPalette.titleClassName || "text-slate-900"}`}
                            >
                              {formatKitchenTableLabel(group.tableNumber)}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-700">
                              {group.orders.length} orders
                            </span>
                            {manualCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                                <ClipboardList
                                  className="h-3 w-3"
                                  aria-hidden
                                />
                                {manualCount} manual
                              </span>
                            )}
                            {qrCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-900">
                                <QrCode className="h-3 w-3" aria-hidden />
                                {qrCount} qr
                              </span>
                            )}
                          </div>
                          <div
                            className={`mt-0.5 space-y-0 text-[11px] ${statusPalette.mutedTextClassName || "text-slate-600"}`}
                          >
                            <div
                              className={`break-words font-extrabold ${statusPalette.textClassName || "text-slate-800"}`}
                            >
                              {group.customerNames.length
                                ? group.customerNames.join(", ")
                                : "Guest"}
                            </div>
                            <div
                              className={`text-[11px] font-semibold ${statusPalette.mutedTextClassName || "text-slate-500"}`}
                            >
                              {group.phones.length
                                ? group.phones
                                    .map((phone) => formatKitchenPhone(phone))
                                    .join(" • ")
                                : "-"}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <div
                            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide shadow-sm ${statusPalette.pillClassName || ""}`}
                            style={statusPalette.pillStyle}
                          >
                            {statusPalette.label || statusPalette.normalized || groupedStatus}
                          </div>
                          <span className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                            <ChevronDown
                              className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                            />
                            {isExpanded ? "Hide" : "Show"}
                          </span>
                        </div>
                      </button>

                      {isExpanded ? (
                        <div className="space-y-1.5 px-2 pb-2 pt-1.5 sm:px-2.5">
                          {group.orders.map((o) => {
                            const orderPalette = getOrderStatusPalette(
                              o.status,
                            );
                            return (
                              <div
                                key={o._id}
                                className="rounded-md border border-slate-200 bg-white/60 p-2"
                              >
                                <div className="flex flex-wrap items-start justify-between gap-1.5">
                                  <div className="min-w-0">
                                    <div
                                      className={`text-[14px] font-black leading-tight ${orderPalette.titleClassName || "text-slate-900"}`}
                                    >
                                      Order #{String(o._id).slice(-6)}
                                    </div>
                                    <div
                                      className={`mt-0.5 text-[11px] font-bold leading-tight ${orderPalette.mutedTextClassName || "text-slate-600"}`}
                                    >
                                      {o.customerName || "Guest"} •{" "}
                                      {formatKitchenPhone(o.phone)}
                                    </div>
                                  </div>
                                  <div
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${orderPalette.pillClassName || ""}`}
                                    style={orderPalette.pillStyle}
                                  >
                                    {orderPalette.label || orderPalette.normalized || o.status}
                                  </div>
                                </div>

                                <div className="mt-1.5 max-h-[5.5rem] space-y-1 overflow-y-auto overscroll-contain rounded-md border p-1.5 text-[12px] [scrollbar-gutter:stable]">
                                  {(Array.isArray(o.items) ? o.items : []).map(
                                    (it, idx) => (
                                      <div
                                        key={idx}
                                        className="flex items-start justify-between gap-2 border-b border-slate-100/90 pb-1 last:border-0 last:pb-0"
                                      >
                                        <span className="min-w-0 flex-1 break-words leading-snug text-slate-900">
                                          <span className="font-extrabold">
                                            {lineItemLabel(it)}
                                          </span>
                                          <span className="font-semibold text-slate-600">
                                            {" "}
                                            x {Number(it?.qty || 0)}
                                          </span>
                                        </span>
                                        <span className="shrink-0 tabular-nums font-extrabold text-slate-900">
                                          Rs {lineItemTotal(it).toFixed(0)}
                                        </span>
                                      </div>
                                    ),
                                  )}
                                </div>

                                {o.paymentMode && (
                                  <div
                                    className={`mt-1.5 text-[11px] font-extrabold ${orderPalette.textClassName || "text-slate-700"}`}
                                  >
                                    Payment:{" "}
                                    {String(o.paymentMode).toUpperCase()}
                                  </div>
                                )}
                                <div
                                  className={`mt-1 text-[11px] font-semibold ${orderPalette.mutedTextClassName || "text-slate-600"}`}
                                >
                                  A: {formatOrderAcceptedAt(o)} | S:{" "}
                                  {formatOrderServedAt(o)} | A-S:{" "}
                                  {formatOrderAcceptToServe(o)}
                                </div>

                                {o.notes ? (
                                  <div className="mt-1.5 max-h-20 overflow-y-auto rounded-md border border-amber-200/90 bg-amber-50/90 px-2 py-1.5 text-[11px] text-amber-950">
                                    <div className="text-[10px] font-extrabold uppercase tracking-wide text-amber-800">
                                      Note
                                    </div>
                                    <div className="mt-0.5 whitespace-pre-wrap break-words font-semibold">
                                      {o.notes}
                                    </div>
                                  </div>
                                ) : null}

                                {(() => {
                                  const lineSum = (
                                    Array.isArray(o.items) ? o.items : []
                                  ).reduce(
                                    (s, it) =>
                                      s +
                                      Number(it.price || 0) *
                                        Number(it.qty || 0),
                                    0,
                                  );
                                  const hasServerPricing =
                                    typeof o.subtotalAmount === "number" &&
                                    typeof o.taxAmount === "number";
                                  const subtotal = hasServerPricing
                                    ? Number(o.subtotalAmount)
                                    : Number(o.totalAmount || lineSum);
                                  const discount =
                                    typeof o.discountAmount === "number"
                                      ? Number(o.discountAmount)
                                      : 0;
                                  const taxRate = Number(
                                    cafeInfo?.taxPercent || 0,
                                  );
                                  const taxAmount = hasServerPricing
                                    ? Number(o.taxAmount)
                                    : subtotal * (taxRate / 100);
                                  const totalFinal = hasServerPricing
                                    ? Number(o.totalAmount || 0)
                                    : subtotal + taxAmount;
                                  return (
                                    <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 rounded-md border px-2 py-1.5 text-[11px]">
                                      <div className="font-semibold text-slate-700">
                                        Subtotal
                                      </div>
                                      <div className="text-right tabular-nums font-bold text-slate-800">
                                        Rs {subtotal.toFixed(0)}
                                      </div>
                                      {discount > 0 && (
                                        <>
                                          <div className="font-semibold text-slate-700">
                                            Discount
                                          </div>
                                          <div className="text-right tabular-nums font-bold text-slate-800">
                                            - Rs {discount.toFixed(0)}
                                          </div>
                                        </>
                                      )}
                                      <div className="font-semibold text-slate-700">
                                        Tax{" "}
                                        {!hasServerPricing && taxRate
                                          ? `(${taxRate}%)`
                                          : ""}
                                      </div>
                                      <div className="text-right tabular-nums font-bold text-slate-800">
                                        Rs {taxAmount.toFixed(0)}
                                      </div>
                                      <div className="border-t border-slate-100 pt-1 font-extrabold text-slate-900">
                                        Total
                                      </div>
                                      <div className="border-t border-slate-100 pt-1 text-right tabular-nums font-extrabold text-slate-900">
                                        Rs {totalFinal.toFixed(0)}
                                      </div>
                                    </div>
                                  );
                                })()}

                                <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold"
                                    type="button"
                                    onClick={() => openEditOrderEditor(o)}
                                    disabled={loading || editorSaving}
                                  >
                                    Edit
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold"
                                    onClick={() => setStatus(o._id, "accepted")}
                                    disabled={loading || orderPalette.normalized === "accepted"}
                                  >
                                    Order Accepted
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                                    onClick={() => setStatus(o._id, "paid")}
                                    disabled={loading}
                                  >
                                    Mark Paid
                                  </Button>
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    className="w-full justify-center px-1.5 py-1 text-[11px] font-extrabold"
                                    onClick={() => setStatus(o._id, "rejected")}
                                    disabled={loading}
                                  >
                                    Reject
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

            {false &&
              filteredOrders.map((o) => {
                const isManual = o.source === "manual";
                const statusPalette = getOrderStatusPalette(o.status);
                const needsAttention = statusPalette.normalized === "pending";
                return (
                  <motion.div
                    key={o._id}
                    initial={motionInitial}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className={`min-w-0 ${needsAttention ? "kitchen-order-attention" : ""}`}
                  >
                    <Card
                      className={`overflow-hidden shadow-lg transition ${statusPalette.cardClassName || ""}`}
                      style={statusPalette.cardStyle}
                    >
                      <CardContent
                        className="p-0"
                        style={statusPalette.bodyStyle}
                      >
                        <div
                          className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5"
                          style={statusPalette.headerStyle}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-extrabold ${statusPalette.titleClassName || "text-slate-900"}`}
                              >
                                {formatKitchenTableLabel(o.tableNumber)}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                  isManual
                                    ? "bg-amber-100 text-amber-900"
                                    : "bg-slate-200/80 text-slate-700"
                                }`}
                              >
                                {isManual ? (
                                  <>
                                    <ClipboardList
                                      className="h-3 w-3"
                                      aria-hidden
                                    />
                                    Manual
                                  </>
                                ) : (
                                  <>
                                    <QrCode className="h-3 w-3" aria-hidden />
                                    QR
                                  </>
                                )}
                              </span>
                            </div>
                            <div
                              className={`mt-1.5 space-y-0.5 text-sm ${statusPalette.mutedTextClassName || "text-slate-600"}`}
                            >
                              <div
                                className={`break-words font-medium ${statusPalette.textClassName || "text-slate-800"}`}
                              >
                                {o.customerName || "Guest"}
                              </div>
                              <div
                                className={`text-xs ${statusPalette.mutedTextClassName || "text-slate-500"}`}
                              >
                                {formatKitchenPhone(o.phone)}
                              </div>
                            </div>
                          </div>
                          <div
                            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide shadow-sm ${statusPalette.pillClassName || ""}`}
                            style={statusPalette.pillStyle}
                          >
                            {statusPalette.normalized || o.status}
                          </div>
                        </div>

                        <div className="px-4 pb-3 pt-3 sm:px-5">
                          <div
                            className={`max-h-[min(22rem,50vh)] space-y-2 overflow-y-auto overscroll-contain rounded-xl border p-3 text-sm [scrollbar-gutter:stable] ${statusPalette.panelClassName || "border-slate-100"} ${statusPalette.panelTextClassName || "text-slate-900"}`}
                            style={statusPalette.panelStyle}
                          >
                            {(Array.isArray(o.items) ? o.items : []).map(
                              (it, idx) => (
                                <div
                                  key={idx}
                                  className={`flex items-start justify-between gap-3 border-b border-slate-100/90 pb-2 last:border-0 last:pb-0 ${statusPalette.panelTextClassName || "text-slate-900"}`}
                                >
                                  <span className="min-w-0 flex-1 break-words leading-snug text-slate-800">
                                    <span className="font-semibold">
                                      {lineItemLabel(it)}
                                    </span>
                                    <span className="text-slate-500">
                                      {" "}
                                      × {Number(it?.qty || 0)}
                                    </span>
                                  </span>
                                  <span className="shrink-0 tabular-nums font-medium text-slate-900">
                                    ₹{lineItemTotal(it).toFixed(2)}
                                  </span>
                                </div>
                              ),
                            )}
                          </div>

                          {o.paymentMode && (
                            <div
                              className={`mt-3 text-xs font-semibold ${statusPalette.textClassName || "text-slate-600"}`}
                            >
                              Payment: {String(o.paymentMode).toUpperCase()}
                            </div>
                          )}

                          {o.notes ? (
                            <div className="mt-3 max-h-40 overflow-y-auto rounded-xl border border-amber-200/90 bg-amber-50/90 px-3 py-2 text-sm text-amber-950">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                                Order note
                              </div>
                              <div className="mt-1 whitespace-pre-wrap break-words">
                                {o.notes}
                              </div>
                            </div>
                          ) : null}

                          {(() => {
                            const lineSum = (
                              Array.isArray(o.items) ? o.items : []
                            ).reduce(
                              (s, it) =>
                                s + Number(it.price || 0) * Number(it.qty || 0),
                              0,
                            );
                            const hasServerPricing =
                              typeof o.subtotalAmount === "number" &&
                              typeof o.taxAmount === "number";
                            const subtotal = hasServerPricing
                              ? Number(o.subtotalAmount)
                              : Number(o.totalAmount || lineSum);
                            const discount =
                              typeof o.discountAmount === "number"
                                ? Number(o.discountAmount)
                                : 0;
                            const taxRate = Number(cafeInfo?.taxPercent || 0);
                            const taxAmount = hasServerPricing
                              ? Number(o.taxAmount)
                              : subtotal * (taxRate / 100);
                            const totalFinal = hasServerPricing
                              ? Number(o.totalAmount || 0)
                              : subtotal + taxAmount;
                            return (
                              <div
                                className={`mt-3 space-y-1 rounded-xl border px-3 py-2 text-sm ${statusPalette.panelClassName || "border-slate-100"} ${statusPalette.panelTextClassName || "text-slate-900"}`}
                                style={statusPalette.panelStyle}
                              >
                                <div
                                  className={`flex justify-between ${statusPalette.panelMutedTextClassName || "text-slate-600"}`}
                                >
                                  <span>Subtotal</span>
                                  <span className="tabular-nums">
                                    ₹{subtotal.toFixed(2)}
                                  </span>
                                </div>
                                {discount > 0 && (
                                  <div
                                    className={`flex justify-between ${statusPalette.panelMutedTextClassName || "text-slate-600"}`}
                                  >
                                    <span>Discount</span>
                                    <span className="tabular-nums">
                                      − ₹{discount.toFixed(2)}
                                    </span>
                                  </div>
                                )}
                                <div
                                  className={`flex justify-between ${statusPalette.panelMutedTextClassName || "text-slate-600"}`}
                                >
                                  <span>
                                    Tax{" "}
                                    {!hasServerPricing && taxRate
                                      ? `(${taxRate}%)`
                                      : ""}
                                  </span>
                                  <span className="tabular-nums">
                                    ₹{taxAmount.toFixed(2)}
                                  </span>
                                </div>
                                <div
                                  className={`flex justify-between border-t border-slate-100 pt-1 font-extrabold ${statusPalette.panelTextClassName || "text-slate-900"}`}
                                >
                                  <span>Total</span>
                                  <span className="tabular-nums">
                                    ₹{totalFinal.toFixed(2)}
                                  </span>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <Button
                              variant="outline"
                              className="w-full justify-center"
                              type="button"
                              onClick={() => openEditOrderEditor(o)}
                              disabled={loading || editorSaving}
                            >
                              Edit order
                            </Button>
                            <Button
                              variant="outline"
                              className="w-full justify-center"
                              onClick={() => setStatus(o._id, "accepted")}
                              disabled={loading}
                            >
                              Order Accepted
                            </Button>
                            <Button
                              variant="outline"
                              className="w-full justify-center"
                              onClick={() => setStatus(o._id, "paid")}
                              disabled={loading}
                            >
                              Mark Paid
                            </Button>
                            <Button
                              variant="danger"
                              className="w-full justify-center"
                              onClick={() => setStatus(o._id, "rejected")}
                              disabled={loading}
                            >
                              Reject
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </motion.div>
                );
              })}
          </div>
        )}

        {!loading && cafeId && groupedFilteredOrders.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-4 py-8 text-center text-slate-700 dark:border-slate-850 dark:bg-slate-900/50 dark:text-slate-400">
            {tableFilter || sourceFilter !== "all"
              ? "No orders match your search or source filter. Try clearing filters or refresh."
              : "No active orders on the board yet."}
          </div>
        )}
        {selectedGroup ? (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-2 sm:p-4 backdrop-blur-[2px]">
            <button
              type="button"
              aria-label="Close table orders"
              className="absolute inset-0"
              onClick={() => setSelectedTableKey("")}
            />
            <div className="relative z-10 max-h-[94vh] w-full max-w-5xl overflow-hidden rounded-xl border border-slate-200/90 bg-gradient-to-br from-white via-orange-50/30 to-slate-50 shadow-[0_30px_90px_-30px_rgba(15,23,42,0.45)]">
              <div className="border-b border-slate-200/90 bg-white/85 px-4 sm:px-5 py-4 sm:py-5 backdrop-blur-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.28em] text-orange-700">
                      KOT &amp; Billing
                    </div>
                    <div className="mt-1 text-2xl font-black tracking-tight text-slate-950">
                      {formatKitchenTableLabel(selectedGroup.tableNumber)}
                    </div>
                    <div className="mt-2 text-sm text-slate-600">
                      {selectedGroup.customerNames.length
                        ? selectedGroup.customerNames.join(", ")
                        : "Guest"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-orange-300 bg-orange-50 text-xs font-bold text-orange-900 hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-200"
                      onClick={() => {
                        const tblNum = selectedGroup.tableNumber;
                        setSelectedTableKey("");
                        setMobileOrderingTable(tblNum);
                        setMobileOrderingStatus("occupied");
                        setMobileOrderingOpen(true);
                      }}
                    >
                      + Add Items
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setSelectedTableKey("")}
                      iconLeft={<X className="h-4 w-4" />}
                    >
                      Close
                    </Button>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <div className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-900">
                    {selectedGroup.orders.length} active orders
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
                    {selectedGroup.phones.length
                      ? selectedGroup.phones
                          .map((phone) => formatKitchenPhone(phone))
                          .join(" • ")
                      : "No phone"}
                  </div>
                </div>
              </div>
              <div className="max-h-[calc(90vh-124px)] overflow-y-auto p-3 sm:p-4">
                <div className="grid grid-cols-1 gap-3">
                  {selectedGroup.orders.map((o, index) => {
                    const orderPalette = getOrderStatusPalette(o.status);
                    const normalizedOrderStatus = orderPalette.normalized;
                    const canPrintChefBill = !["rejected"].includes(normalizedOrderStatus);
                    const canPrintCustomerBill = !["rejected"].includes(normalizedOrderStatus);
                    const itemCount = (
                      Array.isArray(o.items) ? o.items : []
                    ).reduce((sum, item) => sum + Number(item?.qty || 0), 0);
                    return (
                      <div
                        key={o._id}
                        className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_18px_45px_-32px_rgba(15,23,42,0.5)]"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.18em] text-orange-900">
                                Customer {index + 1}
                              </div>
                              <div className="text-[15px] font-black leading-tight text-slate-950">
                                Order #{String(o._id).slice(-6)}
                              </div>
                              {o.source === "manual" && (
                                <div className="rounded-md border border-amber-200 bg-amber-100 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-amber-900">
                                  Manual
                                </div>
                              )}
                              <div
                                className={`rounded-md border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${orderPalette.pillClassName || ""}`}
                                style={orderPalette.pillStyle}
                              >
                                {orderPalette.label || orderPalette.normalized || o.status}
                              </div>
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-slate-600">
                              <span className="font-semibold text-slate-900">
                                {o.customerName || "Guest"}
                              </span>
                              <span>{formatKitchenPhone(o.phone)}</span>
                              <span>{itemCount} items</span>
                            </div>
                          </div>
                        </div>

                        <div className="p-3">
                          <div className="overflow-hidden rounded-xl border border-slate-200">
                            <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 bg-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                              <span>Item</span>
                              <span>Qty</span>
                              <span>Total</span>
                              <span className="sr-only">Action</span>
                            </div>
                            <div className="divide-y divide-slate-100">
                              {(Array.isArray(o.items) ? o.items : []).map(
                                (it, idx) => (
                                  <div
                                    key={idx}
                                    className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2 px-3 py-2 text-[13px]"
                                  >
                                    <div className="min-w-0">
                                      <div className="break-words font-bold text-slate-900">
                                        {lineItemLabel(it)}
                                      </div>
                                      <div className="mt-0.5 text-[11px] text-slate-500">
                                        Rs {Number(it?.price || 0).toFixed(0)}{" "}
                                        each
                                      </div>
                                    </div>
                                    <div className="text-right font-semibold text-slate-700">
                                      {Number(it?.qty || 0)}
                                    </div>
                                    <div className="text-right font-black tabular-nums text-slate-900">
                                      Rs {lineItemTotal(it).toFixed(0)}
                                    </div>
                                    <button
                                      type="button"
                                      disabled={loading}
                                      onClick={() => handleRemoveOrderItem(o, idx)}
                                      aria-label={`Remove ${lineItemLabel(it)} from order`}
                                      title="Remove item"
                                      className="inline-flex h-7 items-center justify-center rounded-md border border-red-200 bg-red-50 px-2 text-[11px] font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                ),
                              )}
                            </div>
                          </div>

                          <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_13rem]">
                            <div className="space-y-2">
                              {o.paymentMode ? (
                                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[13px] text-emerald-950">
                                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">
                                    Payment
                                  </div>
                                  <div className="mt-1 font-bold">
                                    {String(o.paymentMode).toUpperCase()}
                                  </div>
                                </div>
                              ) : null}
                              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[13px] text-slate-800">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-600">
                                  Accepted to Served
                                </div>
                                <div className="mt-1 font-bold">
                                  {formatOrderAcceptToServe(o)}
                                </div>
                              </div>
                              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[12px] text-slate-800">
                                <div>
                                  <span className="font-semibold">
                                    Accepted:
                                  </span>{" "}
                                  {formatOrderAcceptedAt(o)}
                                </div>
                                <div>
                                  <span className="font-semibold">Served:</span>{" "}
                                  {formatOrderServedAt(o)}
                                </div>
                              </div>
                              {o.notes ? (
                                <div className="rounded-xl border border-amber-200/90 bg-amber-50/90 px-3 py-2 text-[13px] text-amber-950">
                                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-800">
                                    Order Note
                                  </div>
                                  <div className="mt-1 whitespace-pre-wrap break-words font-semibold leading-snug">
                                    {o.notes}
                                  </div>
                                </div>
                              ) : null}
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5">
                              {(() => {
                                const lineSum = (
                                  Array.isArray(o.items) ? o.items : []
                                ).reduce(
                                  (s, it) =>
                                    s +
                                    Number(it.price || 0) * Number(it.qty || 0),
                                  0,
                                );
                                const hasServerPricing =
                                  typeof o.subtotalAmount === "number" &&
                                  typeof o.taxAmount === "number";
                                const subtotal = hasServerPricing
                                  ? Number(o.subtotalAmount)
                                  : Number(o.totalAmount || lineSum);
                                const discount =
                                  typeof o.discountAmount === "number"
                                    ? Number(o.discountAmount)
                                    : 0;
                                const taxRate = Number(
                                  cafeInfo?.taxPercent || 0,
                                );
                                const taxAmount = hasServerPricing
                                  ? Number(o.taxAmount)
                                  : subtotal * (taxRate / 100);
                                const totalFinal = hasServerPricing
                                  ? Number(o.totalAmount || 0)
                                  : subtotal + taxAmount;
                                return (
                                  <div className="space-y-1.5 text-[13px]">
                                    <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                                      Bill Summary
                                    </div>
                                    <div className="flex items-center justify-between text-slate-600">
                                      <span>Subtotal</span>
                                      <span className="font-bold tabular-nums text-slate-900">
                                        Rs {subtotal.toFixed(0)}
                                      </span>
                                    </div>
                                    {discount > 0 ? (
                                      <div className="flex items-center justify-between text-slate-600">
                                        <span>Discount</span>
                                        <span className="font-bold tabular-nums text-slate-900">
                                          - Rs {discount.toFixed(0)}
                                        </span>
                                      </div>
                                    ) : null}
                                    <div className="flex items-center justify-between text-slate-600">
                                      <span>
                                        Tax{" "}
                                        {!hasServerPricing && taxRate
                                          ? `(${taxRate}%)`
                                          : ""}
                                      </span>
                                      <span className="font-bold tabular-nums text-slate-900">
                                        Rs {taxAmount.toFixed(0)}
                                      </span>
                                    </div>
                                    <div className="border-t border-slate-200 pt-1.5">
                                      <div className="flex items-center justify-between">
                                        <span className="font-extrabold text-slate-950">
                                          Total
                                        </span>
                                        <span className="font-black tabular-nums text-slate-950">
                                          Rs {totalFinal.toFixed(0)}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          </div>

                          <div className="mt-3 rounded-xl border border-slate-200/90 bg-white p-2.5 sm:p-3">
                            <div className="mb-2 px-1 text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-500">
                              Order status
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                className={kitchenActionButtonClass("accepted")}
                                onClick={() => setStatus(o._id, "accepted")}
                                disabled={loading || normalizedOrderStatus !== "pending"}
                                aria-label="Mark order as accepted"
                              >
                                {normalizedOrderStatus === "accepted" ? "Order Accepted ✓" : "Order Accepted"}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className={kitchenActionButtonClass("paid")}
                                onClick={() => setStatus(o._id, "paid")}
                                disabled={loading || normalizedOrderStatus === "paid"}
                                aria-label="Mark order as paid"
                              >
                                Mark Paid
                              </Button>
                            </div>

                            <div className="my-3 border-t border-slate-100" />
                            <div className="mb-2 px-1 text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-500">
                              Order tools
                            </div>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                              <Button
                                variant="outline"
                                size="sm"
                                className={kitchenActionButtonClass("edit")}
                                type="button"
                                onClick={() => openEditOrderEditor(o)}
                                disabled={loading || editorSaving}
                              >
                                Edit order
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                className={kitchenActionButtonClass("rejected")}
                                onClick={() => setStatus(o._id, "rejected")}
                                disabled={loading}
                                aria-label="Reject order"
                              >
                                Reject
                              </Button>
                              {canPrintCustomerBill && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className={kitchenActionButtonClass("print")}
                                  onClick={() => printReceipt(o, "customer")}
                                  disabled={loading}
                                >
                                  <Printer className="mr-1.5 h-3.5 w-3.5" />
                                  Print Customer
                                </Button>
                              )}
                              {canPrintChefBill && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className={kitchenActionButtonClass("print")}
                                  onClick={() => printReceipt(o, "chef")}
                                  disabled={loading}
                                >
                                  <Printer className="mr-1.5 h-3.5 w-3.5" />
                                  Print KOT
                                </Button>
                              )}
                              {canPrintChefBill && canPrintCustomerBill && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className={kitchenActionButtonClass("print")}
                                  onClick={() => printReceipt(o, "both")}
                                  disabled={loading}
                                >
                                  <Printer className="mr-1.5 h-3.5 w-3.5" />
                                  Print Both
                                </Button>
                              )}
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

        {!selectedGroup && emptyKotTableNumber ? (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-[2px]">
            <button
              type="button"
              aria-label="Close KOT modal"
              className="absolute inset-0"
              onClick={() => setEmptyKotTableNumber(null)}
            />
            <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-orange-700 dark:text-orange-400">
                    KOT &amp; Billing
                  </div>
                  <div className="mt-1 text-2xl font-black text-slate-950 dark:text-slate-100">
                    Table {emptyKotTableNumber}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEmptyKotTableNumber(null)}
                  iconLeft={<X className="h-4 w-4" />}
                >
                  Close
                </Button>
              </div>
              <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/80 p-5 text-center dark:border-slate-700 dark:bg-slate-950/50">
                <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  No active orders on Table {emptyKotTableNumber}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Place an order for this table to view its KOT items and billing options.
                </div>
                <Button
                  type="button"
                  className="mt-4"
                  onClick={() => {
                    const tblNum = emptyKotTableNumber;
                    setEmptyKotTableNumber(null);
                    if (typeof window !== "undefined" && window.innerWidth < 1024) {
                      setMobileOrderingTable(tblNum);
                      setMobileOrderingStatus("free");
                      setMobileOrderingOpen(true);
                    } else {
                      setQuickOrderDraft((prev) => ({ ...prev, tableNumber: String(tblNum) }));
                    }
                  }}
                >
                  + Add Items
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {editorOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]">
          <button
            type="button"
            aria-label="Close order editor"
            className="min-w-0 flex-1 cursor-default"
            onClick={closeOrderEditor}
          />
          <div className="flex h-[100dvh] max-h-[100dvh] w-full min-w-0 max-w-none flex-col border-l border-slate-200/80 bg-white shadow-[-12px_0_40px_-8px_rgba(15,23,42,0.18)] sm:max-w-3xl lg:max-w-5xl">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="min-w-0 pr-2">
                <div className="font-bold text-slate-900">
                  {editorMode === "edit" ? "Edit order" : "Manual order"}
                </div>
                <div className="mt-1 text-sm text-slate-600">
                  Add walk-in orders with one-tap item picking, then adjust
                  quantities only where needed.
                </div>
              </div>
              <Button
                variant="outline"
                onClick={closeOrderEditor}
                disabled={editorSaving}
              >
                Close
              </Button>
            </div>

            <form
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
              onSubmit={submitOrderDraft}
            >
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-5 py-5">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Input
                    value={orderDraft.tableNumber}
                    onChange={(e) =>
                      updateDraftField("tableNumber", e.target.value)
                    }
                    placeholder="Table number"
                    type="number"
                    min="1"
                    max={cafeInfo?.numberOfTables || undefined}
                  />
                  <Input
                    value={orderDraft.customerName}
                    onChange={(e) =>
                      updateDraftField("customerName", e.target.value)
                    }
                    placeholder="Customer name *"
                    required
                  />
                  <Input
                    value={orderDraft.phone}
                    onChange={(e) => updateDraftField("phone", sanitizePhoneInput(e.target.value))}
                    placeholder="Phone number *"
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    minLength={10}
                    maxLength={10}
                    required
                  />
                  <select
                    value={orderDraft.paymentMode}
                    onChange={(e) =>
                      updateDraftField("paymentMode", e.target.value)
                    }
                    className="w-full rounded-2xl border border-slate-200 bg-white/90 p-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/70"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                  </select>
                  <select
                    value={orderDraft.status}
                    onChange={(e) => updateDraftField("status", e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 bg-white/90 p-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/70"
                  >
                    <option value="pending">Pending</option>
                    <option value="accepted">Order Accepted</option>
                  </select>
                </div>

                <Textarea
                  value={orderDraft.notes}
                  onChange={(e) => updateDraftField("notes", e.target.value)}
                  placeholder="Order notes"
                  rows={3}
                />

                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        Manual order
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Tap dishes to add them instantly. Use the summary to
                        adjust quantities.
                      </div>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                      {draftItemsDetailed.length} item
                      {draftItemsDetailed.length === 1 ? "" : "s"} selected
                    </div>
                  </div>

                  <div className="mt-3">
                    <Input
                      value={menuSearch}
                      onChange={(e) => setMenuSearch(e.target.value)}
                      placeholder="Search menu items by name, category, or description"
                    />
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Menu list is cached briefly (same as admin). Use{" "}
                      <strong>Refresh</strong> above to reload menu and pricing
                      from the server.
                    </p>
                  </div>

                  <div className="mt-4 grid gap-3 xl:grid-cols-[minmax(0,1.3fr)_minmax(320px,0.9fr)]">
                    <div className="min-h-[18rem] max-h-[min(52vh,34rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200/90 bg-white p-3">
                      {menuLoading ? (
                        <div className="text-sm text-slate-500">
                          Loading menu...
                        </div>
                      ) : null}
                      {!menuLoading && filteredMenuItems.length === 0 ? (
                        <div className="text-sm text-slate-500">
                          No menu items match this search.
                        </div>
                      ) : null}
                      <div className="grid gap-3 md:grid-cols-2">
                        {filteredMenuItems.map((menuItem) => {
                          const existingLine = draftItemsDetailed.find(
                            (entry) =>
                              entry.menuItemId === String(menuItem._id),
                          );
                          return (
                            <button
                              key={menuItem._id}
                              type="button"
                              onClick={() => addDraftItem(menuItem._id)}
                              className={`rounded-2xl border p-3 text-left shadow-sm transition ${
                                existingLine
                                  ? "border-orange-300 bg-orange-50 ring-1 ring-orange-200"
                                  : "border-slate-200 bg-slate-50/40 hover:border-orange-200 hover:bg-orange-50/50"
                              }`}
                            >
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div className="min-w-0 flex-1">
                                  <div className="break-words text-sm font-semibold leading-snug text-slate-900">
                                    {menuItem.name}
                                  </div>
                                  <div className="mt-1 break-words text-xs text-slate-500">
                                    {formatMenuItemMeta(menuItem)}
                                  </div>
                                  {menuItem.description ? (
                                    <div className="mt-2 break-words text-xs leading-snug text-slate-500">
                                      {menuItem.description}
                                    </div>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center justify-between gap-2 sm:block sm:text-right">
                                  <div className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white">
                                    + Add
                                  </div>
                                  {existingLine ? (
                                    <div className="text-xs font-semibold text-orange-700 sm:mt-2">
                                      Qty {existingLine.qty}
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex min-h-[18rem] max-h-[min(52vh,34rem)] flex-col rounded-xl border border-slate-200/90 bg-white p-3">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            Selected items
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            Adjust quantities only if needed.
                          </div>
                        </div>
                        {draftItemsDetailed.length ? (
                          <div className="text-xs font-semibold text-slate-500">
                            {draftItemsDetailed.reduce(
                              (sum, item) => sum + item.qty,
                              0,
                            )}{" "}
                            pcs
                          </div>
                        ) : null}
                      </div>

                      <div className="mt-3 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
                        {draftItemsDetailed.map((item) => (
                          <div
                            key={`${item.menuItemId}-${item.index}`}
                            className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3"
                          >
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0 flex-1">
                                <div className="break-words text-sm font-semibold leading-snug text-slate-900">
                                  {item.menuItem.name}
                                </div>
                                <div className="mt-1 break-words text-xs text-slate-500">
                                  {formatMenuItemMeta(item.menuItem)}
                                </div>
                              </div>
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                className="w-full sm:w-auto"
                                onClick={() => removeDraftItem(item.index)}
                              >
                                Remove
                              </Button>
                            </div>

                            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3">
                              <div className="inline-flex h-11 items-stretch overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                                <button
                                  type="button"
                                  className="flex w-11 items-center justify-center border-r border-slate-200 bg-slate-50 text-lg font-semibold text-slate-700 transition hover:bg-slate-100 active:bg-slate-200"
                                  aria-label="Decrease quantity"
                                  onClick={() =>
                                    updateDraftItem(item.index, {
                                      qty: Math.max(1, item.qty - 1),
                                    })
                                  }
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  inputMode="numeric"
                                  value={item.qty}
                                  onChange={(e) => {
                                    const n = Number(e.target.value);
                                    updateDraftItem(item.index, {
                                      qty:
                                        Number.isFinite(n) && n >= 1
                                          ? Math.floor(n)
                                          : 1,
                                    });
                                  }}
                                  className="w-16 border-0 bg-white px-1 text-center text-base font-semibold tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-orange-200/90"
                                />
                                <button
                                  type="button"
                                  className="flex w-11 items-center justify-center border-l border-slate-200 bg-slate-50 text-lg font-semibold text-slate-700 transition hover:bg-slate-100 active:bg-slate-200"
                                  aria-label="Increase quantity"
                                  onClick={() =>
                                    updateDraftItem(item.index, {
                                      qty: item.qty + 1,
                                    })
                                  }
                                >
                                  +
                                </button>
                              </div>
                              <div className="text-sm font-bold tabular-nums text-slate-900">
                                Rs {item.lineTotal.toFixed(2)}
                              </div>
                            </div>
                          </div>
                        ))}

                        {!draftItemsDetailed.length ? (
                          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-8 text-center text-sm text-slate-500">
                            Start tapping menu items on the left to build the
                            order.
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 rounded-2xl border border-orange-100 bg-orange-50/70 p-4 text-sm text-slate-700 sm:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">
                      Subtotal
                    </div>
                    <div className="mt-1 font-bold text-slate-900">
                      ₹{draftEstimate.subtotal.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">
                      Discount
                    </div>
                    <div className="mt-1 font-bold text-slate-900">
                      ₹{draftEstimate.discountAmount.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">
                      Tax
                    </div>
                    <div className="mt-1 font-bold text-slate-900">
                      ₹{draftEstimate.taxAmount.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">
                      Estimated total
                    </div>
                    <div className="mt-1 font-bold text-slate-900">
                      ₹{draftEstimate.total.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="shrink-0 border-t border-slate-200 bg-white px-5 py-4 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.12)]">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    disabled={editorSaving || menuLoading || !menuItems.length}
                  >
                    {editorSaving
                      ? "Saving..."
                      : editorMode === "edit"
                        ? "Save order changes"
                        : "Create manual order"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={closeOrderEditor}
                    disabled={editorSaving}
                  >
                    Cancel
                  </Button>
                  {editorMode === "edit" ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={openNewOrderEditor}
                      disabled={editorSaving}
                    >
                      New order instead
                    </Button>
                  ) : null}
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ── Mobile Counter Ordering Sheet ── */}
      <MobileTableOrderingSheet
        isOpen={mobileOrderingOpen}
        onClose={() => setMobileOrderingOpen(false)}
        tableNumber={mobileOrderingTable}
        tableStatus={mobileOrderingStatus}
        existingOrders={mobileSelectedTableExistingOrders}
        menuItems={menuItems}
        cafeInfo={cafeInfo}
        token={token}
        onOrderCreated={handleMobileOrderCreated}
        onPrintReceipt={(order, billType) => printReceipt(order, billType)}
        onOpenTableOrders={(tblNum) => {
          const targetTable = Number(tblNum || mobileOrderingTable || 0);
          const group = groupedOrders.find((g) => Number(g.tableNumber) === targetTable);
          setMobileOrderingOpen(false);
          if (group) {
            openTableOrders(group);
          } else {
            openTableOrders({
              tableKey: String(targetTable),
              tableNumber: targetTable,
              hasOrders: true,
            });
          }
        }}
        onUpdateOrderStatus={(orderId, status) => setStatus(orderId, status)}
        onMarkOrderPaid={(orderId) => setStatus(orderId, "paid")}
        onRejectOrder={(orderId) => setStatus(orderId, "rejected")}
        onRemoveOrderItem={(order, idx) => handleRemoveOrderItem(order, idx)}
      />

      {shiftTableSource ? (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shift-table-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-orange-700 dark:text-orange-400">
                  Shift Table Bill
                </div>
                <h2
                  id="shift-table-modal-title"
                  className="mt-1 text-lg font-black text-slate-950 dark:text-slate-100"
                >
                  Move Table {shiftTableSource.tableNumber} to another table
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShiftTableSource(null)}
                disabled={shiftTableBusy}
                aria-label="Close shift table dialog"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Select a free destination table to transfer the entire active bill and update reservation status.
            </p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {Array.from(
                { length: Math.max(Number(cafeInfo?.numberOfTables || 0), 6) },
                (_, idx) => idx + 1,
              ).map((targetNum) => {
                const isSource = targetNum === Number(shiftTableSource.tableNumber);
                const isOccupied = groupedOrders.some(
                  (g) => Number(g.tableNumber) === targetNum && g.orders.length > 0,
                );
                const disabled = isSource || isOccupied || shiftTableBusy;
                return (
                  <button
                    key={targetNum}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleShiftTable(targetNum)}
                    className={`flex flex-col items-center justify-center rounded-xl border px-3 py-3 text-center transition ${
                      isSource
                        ? "border-orange-300 bg-orange-50 text-orange-800 opacity-75 dark:border-orange-800 dark:bg-orange-950/30 dark:text-orange-300"
                        : isOccupied
                          ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 opacity-60 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-500"
                          : "border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:border-emerald-400 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200 dark:hover:bg-emerald-950/60"
                    }`}
                  >
                    <span className="text-base font-black">Table {targetNum}</span>
                    <span className="mt-0.5 text-[10px] font-bold uppercase tracking-wider">
                      {isSource ? "Current" : isOccupied ? "Reserved" : "Free"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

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
        onDirectPrintBrowser={(order, billType) => printReceiptBrowser(order, billType)}
        onPrintComplete={(order) => maybeOpenPostPrintPrompt(order)}
      />

      {postPrintPromptOrder ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="post-print-payment-title"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-orange-700 dark:text-orange-400">
                  Print Completed
                </div>
                <h2
                  id="post-print-payment-title"
                  className="mt-1 text-lg font-black text-slate-950 dark:text-slate-100"
                >
                  Confirm Payment Status
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPostPrintPromptOrder(null)}
                aria-label="Close payment prompt"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {formatKitchenTableLabel(postPrintPromptOrder.tableNumber)} •{" "}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {postPrintPromptOrder.customerName || "Guest"}
              </span>{" "}
              •{" "}
              <span className="font-black text-slate-950 dark:text-white">
                ₹{Number(postPrintPromptOrder.totalAmount || postPrintPromptOrder.subtotalAmount || 0).toFixed(0)}
              </span>
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Mark as paid to unreserve this table, or keep it unpaid to leave the table reserved.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={loading}
                onClick={() => setPostPrintPromptOrder(null)}
              >
                Mark as Unpaid
              </Button>
              <Button
                type="button"
                disabled={loading}
                className="bg-emerald-600 text-white hover:bg-emerald-700"
                onClick={async () => {
                  const targetOrder = postPrintPromptOrder;
                  setPostPrintPromptOrder(null);
                  await setStatus(targetOrder._id, "paid");
                }}
              >
                Mark as Paid
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}
