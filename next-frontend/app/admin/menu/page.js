"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
} from "recharts";
import { apiFetch, getApiBaseUrl, sanitizeHttpUrl } from "../../../lib/api";
import { getEnvCustomerAppUrl } from "../../../lib/customerAppUrl";
import { TableQrCode } from "../../../components/admin/TableQrCode";
import { isOrderInLocalToday, ordersTodayQueryString } from "../../../lib/staffOrderRange";
import { filterAdminLiveOrders, isAdminLiveOrder } from "../../../lib/staffOrderFilters";
import { formatOrderAcceptedAt, formatOrderAcceptToServe, formatOrderServedAt } from "../../../lib/orderTiming";
import Link from "next/link";
import { authHeaders, getToken } from "../../../lib/auth";
import { useClientAuth } from "../../../lib/useClientAuth";
import { connectCafeSocket } from "../../../lib/socket";
import { Button } from "../../../components/ui/Button";
import { Card, CardContent } from "../../../components/ui/Card";
import { Input, Textarea } from "../../../components/ui/Input";
import { StaffShell } from "../../../components/StaffShell";
import SoundControl from "../../../components/SoundControl";
import { AppLoading } from "../../../components/AppLoading";
import { primeCafeCache } from "../../../lib/cafeClient";
import { invalidateMenuCache, primeMenuCache } from "../../../lib/menuClient";
import { CigarettePanel } from "../../../components/staff/CigarettePanel";
import { KitchenStocksPanel } from "../../../components/staff/KitchenStocksPanel";
import { filterCigaretteMenuItems, resolveCigaretteCategories } from "../../../lib/cigaretteMenu";

function upsertById(list, item) {
  const idx = list.findIndex((x) => x._id === item._id);
  if (idx === -1) return [item, ...list];
  const copy = list.slice();
  copy[idx] = item;
  return copy;
}

function normalizeImageList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((value) => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
}

function getUploadedImageUrl(data) {
  return (
    data?.url ||
    data?.secure_url ||
    data?.imageUrl ||
    data?.image ||
    ""
  );
}

function formatCurrency(value) {
  return `INR ${Number(value || 0).toFixed(0)}`;
}

function formatDayLabel(value) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function buildCustomerDirectory(orderList) {
  const uniqueCustomers = new Map();

  for (const order of Array.isArray(orderList) ? orderList : []) {
    const name = String(order?.customerName || order?.name || "").trim();
    const phone = String(order?.phone || "").trim();
    if (!name && !phone) continue;

    const phoneKey = phone.replace(/\D/g, "");
    const nameKey = name.toLowerCase();
    const key = phoneKey || (nameKey ? `name:${nameKey}` : "");
    if (!key || uniqueCustomers.has(key)) continue;

    uniqueCustomers.set(key, {
      name: name || "Guest",
      phone: phone || "-",
    });
  }

  return Array.from(uniqueCustomers.values()).sort((a, b) => {
    const phoneCompare = a.phone.localeCompare(b.phone, "en", { numeric: true, sensitivity: "base" });
    if (phoneCompare !== 0) return phoneCompare;
    return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  });
}

function escapeCsvValue(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function SectionHeader({ title, description, actions = null, collapsed, onToggle }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="font-bold text-slate-900">{title}</div>
        {description ? <div className="mt-1 text-sm text-slate-600">{description}</div> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400/70"
        >
          <ChevronDown className={`h-5 w-5 transition-transform duration-200 ${collapsed ? "-rotate-90" : "rotate-0"}`} />
        </button>
      </div>
    </div>
  );
}

export default function AdminMenuPage() {
  const { user, ready: authReady } = useClientAuth();
  const role = user?.role;

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [itemSearch, setItemSearch] = useState("");

  const [adminCafeId, setAdminCafeId] = useState("");

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState("Beverages");
  const [customCategory, setCustomCategory] = useState("");
  const [type, setType] = useState("veg");
  const [isSpecial, setIsSpecial] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const [csvFile, setCsvFile] = useState(null);
  const [csvUploading, setCsvUploading] = useState(false);
  const [csvError, setCsvError] = useState("");
  const [csvSuccess, setCsvSuccess] = useState("");
  const [csvErrors, setCsvErrors] = useState([]);
  const [csvPreview, setCsvPreview] = useState([]);
  const [csvPreviewErrors, setCsvPreviewErrors] = useState([]);
  const [csvPreviewLoading, setCsvPreviewLoading] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", description: "", price: "", category: "", type: "veg", image: "", isSpecial: false });
  const [specialActionId, setSpecialActionId] = useState("");

  const defaultCategories = [
    "Beverages",
    "Water",
    "Soft Drinks",
    "Juices",
    "Milkshakes",
    "Smoothies",
    "Mocktails",
    "Coffee",
    "Tea",
    "Hot Chocolate",
    "Breakfast",
    "Bakery",
    "Breads",
    "Snacks",
    "Starters",
    "Soups",
    "Salads",
    "Sandwiches",
    "Burgers",
    "Wraps",
    "Pasta",
    "Pizza",
    "Noodles",
    "Rice Bowls",
    "Main Course",
    "Grill",
    "BBQ",
    "Seafood",
    "Veg Specials",
    "Non-Veg Specials",
    "Thali",
    "Combos",
    "Kids Menu",
    "Desserts",
    "Ice Cream",
    "Cakes",
    "Pastries",
    "Sides",
    "Dips",
    "Cigarettes",
  ];
  const [menuCategories, setMenuCategories] = useState(defaultCategories);
  const [newCigaretteItemName, setNewCigaretteItemName] = useState("");
  const [newCigaretteItemPrice, setNewCigaretteItemPrice] = useState("");
  const [newCigaretteItemCategory, setNewCigaretteItemCategory] = useState("Cigarettes");
  const [cigarettePriceDrafts, setCigarettePriceDrafts] = useState({});

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem("qrdine:menuCategories");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        setMenuCategories(parsed);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem("qrdine:menuCategories", JSON.stringify(menuCategories));
    } catch {
      // ignore
    }
  }, [menuCategories]);

  const addCategoryIfNew = (value) => {
    const next = String(value || "").trim();
    if (!next) return;
    setMenuCategories((prev) => (prev.includes(next) ? prev : [...prev, next]));
  };

  const listUrl = useMemo(() => {
    const qs = adminCafeId ? `?cafeId=${encodeURIComponent(adminCafeId)}` : "";
    return `/api/admin/menu${qs}`;
  }, [adminCafeId]);

  const stats = useMemo(() => {
    const total = items.length;
    const available = items.filter((i) => i.isAvailable).length;
    const categories = new Set(items.map((i) => i.category)).size;
    return { total, available, categories };
  }, [items]);

  const visibleItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) =>
      [it.name, it.category, it.description, it.type]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q))
    );
  }, [items, itemSearch]);

  const [windowOrigin, setWindowOrigin] = useState(() =>
    typeof window !== "undefined" ? window.location.origin : ""
  );
  const [qrApiBaseUrl, setQrApiBaseUrl] = useState("");

  const [tables, setTables] = useState([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tableError, setTableError] = useState("");
  const [tableCount, setTableCount] = useState("");
  const [manualTableNumber, setManualTableNumber] = useState("");
  const [manualTableLoading, setManualTableLoading] = useState(false);
  const [manualTableError, setManualTableError] = useState("");
  const [manualTableSuccess, setManualTableSuccess] = useState("");

  const [staffUsername, setStaffUsername] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffRole, setStaffRole] = useState("kitchen");
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState("");
  const [staffSuccess, setStaffSuccess] = useState("");

  const [staffList, setStaffList] = useState([]);
  const [staffListLoading, setStaffListLoading] = useState(false);
  const [staffListError, setStaffListError] = useState("");

  const [cafeInfo, setCafeInfo] = useState(null);
  const [cafeForm, setCafeForm] = useState({
    name: "",
    address: "",
    logoUrl: "",
    brandImageUrl: "",
    upiQrUrl: "",
    customerOrderBaseUrl: "",
    taxPercent: "",
    discountType: "percent",
    discountValue: "",
    primaryColor: "",
    accentColor: "",
    latitude: "",
    longitude: "",
    serviceRadiusMeters: "",
    quickOrderItemIds: [],
    quickOrderCigarette25Ids: [],
    quickOrderCigarette30Ids: [],
    quickOrderCategories: [],
    cigaretteCategories: [],
    showcaseHighlights: [],
    showcaseCommunityNotes: [],
    showcaseCommunityShots: [],
  });
  const [quickOrderPickerId, setQuickOrderPickerId] = useState("");
  const [quickOrderCigarette25PickerId, setQuickOrderCigarette25PickerId] = useState("");
  const [quickOrderCigarette30PickerId, setQuickOrderCigarette30PickerId] = useState("");
  const [newQuickOrderCategoryName, setNewQuickOrderCategoryName] = useState("");
  const [newCigaretteCategoryName, setNewCigaretteCategoryName] = useState("");
  const cigaretteMenuItems = useMemo(
    () => filterCigaretteMenuItems(items, cafeForm),
    [items, cafeForm]
  );
  const [showcaseUploading, setShowcaseUploading] = useState(false);
  const [cafeLoading, setCafeLoading] = useState(false);
  const [cafeError, setCafeError] = useState("");
  const [cafeSuccess, setCafeSuccess] = useState("");
  const [cafeLogoUploading, setCafeLogoUploading] = useState(false);
  const [cafeBrandUploading, setCafeBrandUploading] = useState(false);
  const [cafeUpiUploading, setCafeUpiUploading] = useState(false);
  const [cafeUpiUploaded, setCafeUpiUploaded] = useState(false);
  const [nonSmokingShots, setNonSmokingShots] = useState([]);
  const [nonSmokingUrlInput, setNonSmokingUrlInput] = useState("");
  const [nonSmokingUploading, setNonSmokingUploading] = useState(false);
  const [nonSmokingSaving, setNonSmokingSaving] = useState(false);
  const [nonSmokingError, setNonSmokingError] = useState("");
  const [nonSmokingSuccess, setNonSmokingSuccess] = useState("");
  const cafeFormRef = useRef(cafeForm);
  const quickOrderSaveQueueRef = useRef(Promise.resolve(true));

  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState("");
  const [ordersSocket, setOrdersSocket] = useState("disconnected");
  const [customerDirectoryOpen, setCustomerDirectoryOpen] = useState(false);
  const [customerDirectory, setCustomerDirectory] = useState([]);
  const [customerDirectoryLoading, setCustomerDirectoryLoading] = useState(false);
  const [customerDirectoryError, setCustomerDirectoryError] = useState("");
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
  const [analyticsDays, setAnalyticsDays] = useState("30");

  const currentStarMenuItem = useMemo(() => {
    const starId = String(analytics?.starItem?._id || "").trim();
    if (!starId) return null;
    return items.find((item) => String(item?._id || "") === starId) || null;
  }, [analytics?.starItem?._id, items]);
  const quickOrderRegularItems = useMemo(() => {
    const ids = Array.isArray(cafeForm.quickOrderItemIds)
      ? cafeForm.quickOrderItemIds.map((id) => String(id)).filter(Boolean)
      : [];
    return ids.map((id) => items.find((item) => String(item?._id || "") === id)).filter(Boolean);
  }, [cafeForm.quickOrderItemIds, items]);
  const quickOrderCigarette25Items = useMemo(() => {
    const ids = Array.isArray(cafeForm.quickOrderCigarette25Ids)
      ? cafeForm.quickOrderCigarette25Ids.map((id) => String(id)).filter(Boolean)
      : [];
    return ids.map((id) => items.find((item) => String(item?._id || "") === id)).filter(Boolean);
  }, [cafeForm.quickOrderCigarette25Ids, items]);
  const quickOrderCigarette30Items = useMemo(() => {
    const ids = Array.isArray(cafeForm.quickOrderCigarette30Ids)
      ? cafeForm.quickOrderCigarette30Ids.map((id) => String(id)).filter(Boolean)
      : [];
    return ids.map((id) => items.find((item) => String(item?._id || "") === id)).filter(Boolean);
  }, [cafeForm.quickOrderCigarette30Ids, items]);
  const cigaretteBalanceTotal = useMemo(
    () => filterCigaretteMenuItems(items, cafeForm).reduce((sum, item) => sum + Number(item?.remainingAmount ?? (Number(item?.principalAmount || 0) + Number(item?.profitAmount || 0))), 0),
    [items, cafeForm]
  );
  const [collapsedSections, setCollapsedSections] = useState({
    pickCafe: true,
    overview: true,
    quickActions: true,
    quickOrders: true,
    cigarettes: true,
    branding: true,
    nonSmoking: true,
    liveOrders: true,
    tables: true,
    staffCreate: true,
    staffList: true,
    menuCreate: true,
    menuItems: true,
  });

  const toggleSection = useCallback((key) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const analyticsTotals = useMemo(() => {
    const byDay = Array.isArray(analytics?.byDay) ? analytics.byDay : [];
    const totalOrders = byDay.reduce((sum, day) => sum + Number(day?.orders || 0), 0);
    const totalRevenue = byDay.reduce((sum, day) => sum + Number(day?.revenue || 0), 0);
    const openOrders = Array.isArray(analytics?.statusBreakdown)
      ? analytics.statusBreakdown.reduce((sum, row) => {
        const status = String(row?._id || "").toLowerCase();
          if (status === "paid" || status === "cancelled" || status === "rejected") return sum;
          return sum + Number(row?.count || 0);
        }, 0)
      : 0;
    return { totalOrders, totalRevenue, openOrders };
  }, [analytics]);

  const tablesCafeId = useMemo(
    () => (role === "super_admin" ? adminCafeId : user?.cafeId || ""),
    [role, adminCafeId, user?.cafeId]
  );

  const staffCafeId = tablesCafeId;

  const cafeIdForAdmin = tablesCafeId;
  const isCafeAssetUploading =
    showcaseUploading || cafeLogoUploading || cafeBrandUploading || cafeUpiUploading || nonSmokingUploading;

  const customerDirectoryOpenRef = useRef(false);

  const effectiveCustomerBase = useMemo(() => {
    const rawFromForm = (cafeForm.customerOrderBaseUrl || "").trim().replace(/\/$/, "");
    const safeFromForm = rawFromForm ? sanitizeHttpUrl(rawFromForm, { allowRelative: false }).replace(/\/$/, "") : "";
    if (safeFromForm) return safeFromForm;
    const env = getEnvCustomerAppUrl();
    const safeEnv = env ? sanitizeHttpUrl(env, { allowRelative: false }).replace(/\/$/, "") : "";
    if (safeEnv) return safeEnv;
    return sanitizeHttpUrl(windowOrigin || "", { allowRelative: false }).replace(/\/$/, "");
  }, [cafeForm.customerOrderBaseUrl, windowOrigin]);

  const requireLogin = useCallback((redirectOnFail = true) => {
    const token = getToken();
    if (!token) {
      if (redirectOnFail) window.location.href = "/admin/login";
      return false;
    }
    if (role && role !== "cafe_admin" && role !== "super_admin") {
      if (redirectOnFail) window.location.href = "/admin/login";
      return false;
    }
    return true;
  }, [role]);

  const load = useCallback(async (redirectOnFail = true) => {
    if (!requireLogin(redirectOnFail)) return;
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch(listUrl, { headers: { ...authHeaders() } });
      setItems(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e.message || "Failed to load menu");
    } finally {
      setLoading(false);
    }
  }, [listUrl, requireLogin]);

  const loadAnalytics = useCallback(async () => {
    if (!requireLogin(false)) return;
    if (!cafeIdForAdmin) {
      setAnalytics(null);
      return;
    }
    setAnalyticsLoading(true);
    setAnalyticsError("");
    try {
      const days = Math.min(90, Math.max(7, Number(analyticsDays || 30)));
      const from = new Date();
      from.setDate(from.getDate() - days);
      from.setHours(0, 0, 0, 0);

      const qs = new URLSearchParams({
        from: from.toISOString(),
        to: new Date().toISOString(),
      });

      qs.set("scope", "history");
      const orders = await apiFetch(`/api/orders/${encodeURIComponent(cafeIdForAdmin)}?${qs.toString()}`, {
        headers: { ...authHeaders() },
      });

      const byDayMap = new Map();
      const statusMap = new Map();
      const topItemsMap = new Map();
      let paidRevenueTotal = 0;
      let paidCigaretteProfitTotal = 0;

      for (const order of Array.isArray(orders) ? orders : []) {
        const createdAt = order?.createdAt ? new Date(order.createdAt) : null;
        if (!createdAt || Number.isNaN(createdAt.getTime())) continue;

        const dayKey = createdAt.toISOString().slice(0, 10);
        const revenue = Number(order?.totalAmount || 0);
        const status = String(order?.status || "unknown");
        const isRejected = status.toLowerCase() === "rejected";

        const currentDay = byDayMap.get(dayKey) || { _id: dayKey, revenue: 0, orders: 0 };
        if (!isRejected) {
          currentDay.revenue += revenue;
        }
        currentDay.orders += 1;
        byDayMap.set(dayKey, currentDay);

        statusMap.set(status, (statusMap.get(status) || 0) + 1);

        if (status.toLowerCase() === "paid") {
          paidRevenueTotal += revenue;
          if (String(order?.orderType || "").toLowerCase() === "cigarette") {
            const legacyProfit = (Array.isArray(order?.items) ? order.items : []).reduce(
              (sum, item) => sum + (Number(item?.price || 0) - Number(item?.costPrice || 0)) * Number(item?.qty || 0),
              0
            );
            paidCigaretteProfitTotal += Number(order?.profitAmount ?? legacyProfit);
          }
        }

        if (!isRejected) {
          for (const item of Array.isArray(order?.items) ? order.items : []) {
            const itemId = String(item?.menuItemId || item?.name || "").trim();
            const itemName = String(item?.name || "Menu item").trim() || "Menu item";
            const qty = Math.max(0, Number(item?.qty || 0));
            const lineRevenue = Math.max(0, Number(item?.price || 0) * qty);
            if (!itemId || qty <= 0) continue;

            const currentItem = topItemsMap.get(itemId) || {
              _id: itemId,
              name: itemName,
              qty: 0,
              revenue: 0,
              orders: 0,
            };

            currentItem.qty += qty;
            currentItem.revenue += lineRevenue;
            currentItem.orders += 1;
            topItemsMap.set(itemId, currentItem);
          }
        }
      }

      const byDay = Array.from(byDayMap.values()).sort((a, b) => a._id.localeCompare(b._id));
      const statusBreakdown = Array.from(statusMap.entries()).map(([_id, count]) => ({ _id, count }));
      const topItems = Array.from(topItemsMap.values())
        .sort((a, b) => {
          if (b.qty !== a.qty) return b.qty - a.qty;
          if (b.revenue !== a.revenue) return b.revenue - a.revenue;
          return a.name.localeCompare(b.name);
        })
        .slice(0, 5);

      setAnalytics({
        byDay,
        statusBreakdown,
        paidRevenueTotal,
        paidCigaretteProfitTotal,
        topItems,
        starItem: topItems[0] || null,
        rangeDays: days,
      });
    } catch (e) {
      setAnalyticsError(e.message || "Failed to load analytics");
    } finally {
      setAnalyticsLoading(false);
    }
  }, [analyticsDays, cafeIdForAdmin, requireLogin]);

  const loadTables = useCallback(async () => {
    if (!requireLogin(false)) return;
    if (!tablesCafeId) {
      setTables([]);
      return;
    }
    setTablesLoading(true);
    setTableError("");
    try {
      const qs = role === "super_admin" ? `?cafeId=${encodeURIComponent(tablesCafeId)}` : "";
      const data = await apiFetch(`/api/admin/tables${qs}`, { headers: { ...authHeaders() } });
      setTables(Array.isArray(data) ? data : []);
    } catch (e) {
      setTableError(e.message || "Failed to load tables");
    } finally {
      setTablesLoading(false);
    }
  }, [requireLogin, role, tablesCafeId]);

  const generateTables = async () => {
    if (!requireLogin(false)) return;
    if (!tablesCafeId && role === "super_admin") {
      setTableError("cafeId is required");
      return;
    }
    setTablesLoading(true);
    setTableError("");
    try {
      const body = {};
      if (role === "super_admin") body.cafeId = tablesCafeId;
      if (tableCount) body.numberOfTables = Number(tableCount);
      const data = await apiFetch("/api/admin/tables/generate", {
        method: "POST",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setTables(Array.isArray(data.tables) ? data.tables : []);
    } catch (e) {
      setTableError(e.message || "Failed to generate tables");
    } finally {
      setTablesLoading(false);
    }
  };

  const addTableManual = async (event) => {
    event.preventDefault();
    if (!requireLogin(false)) return;
    if (!tablesCafeId && role === "super_admin") {
      setManualTableError("cafeId is required");
      return;
    }
    const number = Number(manualTableNumber);
    if (!number || number < 1) {
      setManualTableError("Table number must be >= 1");
      return;
    }
    setManualTableLoading(true);
    setManualTableError("");
    setManualTableSuccess("");
    try {
      const body = { tableNumber: number };
      if (role === "super_admin") body.cafeId = tablesCafeId;
      await apiFetch("/api/admin/tables", {
        method: "POST",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setManualTableNumber("");
      setManualTableSuccess(`Added table ${number}`);
      loadTables();
    } catch (e) {
      setManualTableError(e.message || "Failed to add table");
    } finally {
      setManualTableLoading(false);
    }
  };

  const deleteTable = async (tableId, tableNumber) => {
    if (!requireLogin(false)) return;
    const ok = window.confirm(`Delete table ${tableNumber}? This removes its QR.`);
    if (!ok) return;
    setTablesLoading(true);
    setTableError("");
    try {
      const qs = role === "super_admin" ? `?cafeId=${encodeURIComponent(tablesCafeId)}` : "";
      await apiFetch(`/api/admin/tables/${tableId}${qs}`, {
        method: "DELETE",
        headers: { ...authHeaders() },
      });
      setTables((prev) => prev.filter((t) => t._id !== tableId));
    } catch (e) {
      setTableError(e.message || "Failed to delete table");
    } finally {
      setTablesLoading(false);
    }
  };

  const deleteAllTables = async () => {
    if (!requireLogin(false)) return;
    if (!tablesCafeId && role === "super_admin") {
      setTableError("cafeId is required");
      return;
    }
    const ok = window.confirm("Delete ALL table QRs? This removes every table seat.");
    if (!ok) return;
    setTablesLoading(true);
    setTableError("");
    try {
      const qs = role === "super_admin" ? `?cafeId=${encodeURIComponent(tablesCafeId)}` : "";
      await apiFetch(`/api/admin/tables${qs}`, {
        method: "DELETE",
        headers: { ...authHeaders() },
      });
      setTables([]);
    } catch (e) {
      setTableError(e.message || "Failed to delete tables");
    } finally {
      setTablesLoading(false);
    }
  };

  const uploadCafeImage = async (file, setter, setUploading) => {
    if (!file) return;
    if (!requireLogin(false)) return;
    setUploading(true);
    setCafeError("");
    try {
      const baseUrl = getApiBaseUrl();
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`${baseUrl}/api/admin/media/image`, {
        method: "POST",
        headers: {
          ...(authHeaders() || {}),
        },
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || "Upload failed");
      const uploadedUrl = getUploadedImageUrl(data);
      if (!uploadedUrl) throw new Error("Upload succeeded but no image URL was returned");
      setter(uploadedUrl);
      return uploadedUrl;
    } catch (e) {
      setCafeError(e.message || "Image upload failed");
      throw e;
    } finally {
      setUploading(false);
    }
  };

  const loadCafe = useCallback(async () => {
    if (!requireLogin(false)) return;
    if (!cafeIdForAdmin) {
      setCafeInfo(null);
      return;
    }
    setCafeLoading(true);
    setCafeError("");
    try {
      const qs = role === "super_admin" ? `?cafeId=${encodeURIComponent(cafeIdForAdmin)}` : "";
      const data = await apiFetch(`/api/admin/cafe${qs}`, { headers: { ...authHeaders() } });
      setCafeInfo(data || null);
      setCafeForm({
        name: data?.name || "",
        address: data?.address || "",
        logoUrl: data?.logoUrl || "",
        brandImageUrl: data?.brandImageUrl || "",
        upiQrUrl: data?.upiQrUrl || "",
        customerOrderBaseUrl: typeof data?.customerOrderBaseUrl === "string" ? data.customerOrderBaseUrl : "",
        taxPercent: typeof data?.taxPercent === "number" ? String(data.taxPercent) : "",
        discountType: data?.discountType || "percent",
        discountValue:
          typeof data?.discountValue === "number"
            ? String(data.discountValue)
            : typeof data?.discountPercent === "number"
              ? String(data.discountPercent)
              : "",
        primaryColor: data?.primaryColor || "",
        accentColor: data?.accentColor || "",
        latitude: typeof data?.latitude === "number" ? String(data.latitude) : "",
        longitude: typeof data?.longitude === "number" ? String(data.longitude) : "",
        serviceRadiusMeters:
          typeof data?.serviceRadiusMeters === "number" ? String(data.serviceRadiusMeters) : "",
        showcaseHighlights: Array.isArray(data?.showcaseHighlights)
          ? data.showcaseHighlights.map((it) => ({
              name: it?.name || "",
              note: it?.note || "",
              tag: it?.tag || "",
              price: typeof it?.price === "number" ? String(it.price) : "",
              image: it?.image || "",
            }))
          : [],
        showcaseCommunityNotes: Array.isArray(data?.showcaseCommunityNotes)
          ? data.showcaseCommunityNotes.map((it) => ({
              quote: it?.quote || "",
              name: it?.name || "",
              tag: it?.tag || "",
            }))
          : [],
        showcaseCommunityShots: Array.isArray(data?.showcaseCommunityShots)
          ? data.showcaseCommunityShots.map((s) => s || "")
          : [],
        quickOrderItemIds: Array.isArray(data?.quickOrderItemIds)
          ? data.quickOrderItemIds.map((id) => String(id || "")).filter(Boolean)
          : [],
        quickOrderCigarette25Ids: Array.isArray(data?.quickOrderCigarette25Ids)
          ? data.quickOrderCigarette25Ids.map((id) => String(id || "")).filter(Boolean)
          : [],
        quickOrderCigarette30Ids: Array.isArray(data?.quickOrderCigarette30Ids)
          ? data.quickOrderCigarette30Ids.map((id) => String(id || "")).filter(Boolean)
          : [],
        quickOrderCategories: Array.isArray(data?.quickOrderCategories)
          ? data.quickOrderCategories.map((c) => String(c || "").trim()).filter(Boolean)
          : [],
        cigaretteCategories: Array.isArray(data?.cigaretteCategories)
          ? data.cigaretteCategories.map((c) => String(c || "").trim()).filter(Boolean)
          : [],
      });
      setNonSmokingShots(Array.isArray(data?.showcaseNonSmokingShots) ? normalizeImageList(data.showcaseNonSmokingShots) : []);
      setQuickOrderPickerId("");
      setQuickOrderCigarette25PickerId("");
      setQuickOrderCigarette30PickerId("");
    } catch (e) {
      setCafeError(e.message || "Failed to load cafe");
    } finally {
      setCafeLoading(false);
    }
  }, [cafeIdForAdmin, requireLogin, role]);

  useEffect(() => {
    cafeFormRef.current = cafeForm;
  }, [cafeForm]);

  const publishCafeUpdate = useCallback((nextCafe) => {
    const resolvedCafeId = String(nextCafe?._id || cafeIdForAdmin || "").trim();
    if (!resolvedCafeId || !nextCafe) return;
    primeCafeCache(resolvedCafeId, nextCafe, { broadcast: true });
  }, [cafeIdForAdmin]);

  const publishMenuUpdate = useCallback((nextItems) => {
    const resolvedCafeId = String(cafeIdForAdmin || "").trim();
    if (!resolvedCafeId) return;
    if (Array.isArray(nextItems)) {
      primeMenuCache(resolvedCafeId, nextItems, { broadcast: true });
      return;
    }
    invalidateMenuCache(resolvedCafeId, { broadcast: true });
  }, [cafeIdForAdmin]);

  const loadOrders = useCallback(async () => {
    if (!tablesCafeId) return;
    if (!requireLogin(false)) return;
    setOrdersLoading(true);
    setOrdersError("");
    try {
      const qs = ordersTodayQueryString();
      const data = await apiFetch(`/api/orders/${tablesCafeId}?${qs}`, {
        headers: { ...authHeaders() },
      });
      const list = Array.isArray(data) ? data : [];
      setOrders(filterAdminLiveOrders(list));
    } catch (e) {
      setOrdersError(e.message || "Failed to load orders");
    } finally {
      setOrdersLoading(false);
    }
  }, [requireLogin, tablesCafeId]);

  const loadCustomerDirectory = useCallback(async () => {
    if (!tablesCafeId) return;
    if (!requireLogin(false)) return;
    setCustomerDirectoryLoading(true);
    setCustomerDirectoryError("");
    try {
      const qs = new URLSearchParams({ scope: "history" }).toString();
      const data = await apiFetch(`/api/orders/${tablesCafeId}?${qs}`, {
        headers: { ...authHeaders() },
      });
      setCustomerDirectory(buildCustomerDirectory(data));
    } catch (e) {
      setCustomerDirectoryError(e.message || "Failed to load customers");
    } finally {
      setCustomerDirectoryLoading(false);
    }
  }, [requireLogin, tablesCafeId]);

  const toggleCustomerDirectory = async () => {
    if (customerDirectoryOpen) {
      setCustomerDirectoryOpen(false);
      return;
    }
    setCustomerDirectoryOpen(true);
    if (customerDirectory.length === 0) {
      await loadCustomerDirectory();
    }
  };

  const exportCustomerDirectory = async () => {
    if (!tablesCafeId || typeof window === "undefined") return;

    let rows = customerDirectory;
    if (rows.length === 0) {
      if (!requireLogin(false)) return;
      setCustomerDirectoryLoading(true);
      setCustomerDirectoryError("");
      try {
        const qs = new URLSearchParams({ scope: "history" }).toString();
        const data = await apiFetch(`/api/orders/${tablesCafeId}?${qs}`, {
          headers: { ...authHeaders() },
        });
        rows = buildCustomerDirectory(data);
        setCustomerDirectory(rows);
        setCustomerDirectoryOpen(true);
      } catch (e) {
        setCustomerDirectoryError(e.message || "Failed to export customers");
        return;
      } finally {
        setCustomerDirectoryLoading(false);
      }
    }

    if (rows.length === 0) {
      setCustomerDirectoryError("No customer data available to export yet.");
      return;
    }

    const header = ["Customer Name", "Mobile Number"];
    const csvLines = [
      header.map(escapeCsvValue).join(","),
      ...rows.map((row) => [row.name, row.phone].map(escapeCsvValue).join(",")),
    ];
    const csvContent = `\uFEFF${csvLines.join("\r\n")}`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `customers-${tablesCafeId}-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const saveCafe = async (event) => {
    event.preventDefault();
    if (!requireLogin(false)) return;
    if (isCafeAssetUploading) {
      setCafeError("Please wait for all image uploads to finish before saving.");
      return;
    }
    if (!cafeIdForAdmin) {
      setCafeError("cafeId is required");
      return;
    }
    setCafeLoading(true);
    setCafeError("");
    setCafeSuccess("");
    try {
      const normalizedCommunityShots = normalizeImageList(cafeForm.showcaseCommunityShots);
      const body = {
        name: cafeForm.name,
        address: cafeForm.address,
        logoUrl: cafeForm.logoUrl,
        brandImageUrl: cafeForm.brandImageUrl,
        upiQrUrl: cafeForm.upiQrUrl,
        customerOrderBaseUrl: (cafeForm.customerOrderBaseUrl || "").trim(),
        taxPercent: cafeForm.taxPercent === "" ? 0 : Number(cafeForm.taxPercent),
        discountType: cafeForm.discountType || "percent",
        discountValue: cafeForm.discountValue === "" ? 0 : Number(cafeForm.discountValue),
        primaryColor: cafeForm.primaryColor,
        accentColor: cafeForm.accentColor,
        latitude: cafeForm.latitude === "" ? null : Number(cafeForm.latitude),
        longitude: cafeForm.longitude === "" ? null : Number(cafeForm.longitude),
        serviceRadiusMeters: cafeForm.serviceRadiusMeters === "" ? 0 : Number(cafeForm.serviceRadiusMeters),
        quickOrderItemIds: (cafeForm.quickOrderItemIds || []).map((id) => String(id || "")).filter(Boolean),
        quickOrderCigarette25Ids: (cafeForm.quickOrderCigarette25Ids || []).map((id) => String(id || "")).filter(Boolean),
        quickOrderCigarette30Ids: (cafeForm.quickOrderCigarette30Ids || []).map((id) => String(id || "")).filter(Boolean),
        quickOrderCategories: (cafeForm.quickOrderCategories || []).map((c) => String(c || "").trim()).filter(Boolean),
        cigaretteCategories: (cafeForm.cigaretteCategories || []).map((c) => String(c || "").trim()).filter(Boolean),
        showcaseHighlights: (cafeForm.showcaseHighlights || []).map((it) => ({
          name: it?.name || "",
          note: it?.note || "",
          tag: it?.tag || "",
          price: it?.price === "" || typeof it?.price === "undefined" ? 0 : Number(it.price || 0),
          image: it?.image || "",
        })),
        showcaseCommunityNotes: (cafeForm.showcaseCommunityNotes || []).map((it) => ({
          quote: it?.quote || "",
          name: it?.name || "",
          tag: it?.tag || "",
        })),
        showcaseCommunityShots: normalizedCommunityShots,
      };
      if (role === "super_admin") body.cafeId = cafeIdForAdmin;
      const updated = await apiFetch("/api/admin/cafe", {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setCafeInfo(updated);
      publishCafeUpdate(updated);
      setCafeSuccess("Cafe branding updated.");
    } catch (e) {
      setCafeError(e.message || "Failed to update cafe");
    } finally {
      setCafeLoading(false);
    }
  };

  const uploadImage = async (file) => {
    if (!file) return;
    if (!requireLogin(false)) return;
    setImageUploading(true);
    setError("");
    try {
      const baseUrl = getApiBaseUrl();
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`${baseUrl}/api/admin/media/image`, {
        method: "POST",
        headers: {
          ...(authHeaders() || {}),
        },
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || "Upload failed");
      setImageUrl(data.url || "");
    } catch (e) {
      setError(e.message || "Image upload failed");
    } finally {
      setImageUploading(false);
    }
  };

  const updateHighlight = (idx, patch) => {
    setCafeForm((prev) => {
      const next = [...(prev.showcaseHighlights || [])];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, showcaseHighlights: next };
    });
  };

  const addHighlight = () => {
    setCafeForm((prev) => ({
      ...prev,
      showcaseHighlights: [
        ...(prev.showcaseHighlights || []),
        { name: "", note: "", tag: "", price: "", image: "" },
      ],
    }));
  };

  const removeHighlight = (idx) => {
    setCafeForm((prev) => ({
      ...prev,
      showcaseHighlights: (prev.showcaseHighlights || []).filter((_, i) => i !== idx),
    }));
  };

  const saveQuickOrderFields = useCallback((nextFields) => {
    if (!requireLogin(false)) return false;
    if (!cafeIdForAdmin) {
      setCafeError("cafeId is required");
      return false;
    }

    const nextForm = { ...cafeFormRef.current, ...nextFields };
    cafeFormRef.current = nextForm;
    setCafeForm((prev) => ({ ...prev, ...nextFields }));

    const pendingSave = quickOrderSaveQueueRef.current.then(async () => {
      setCafeLoading(true);
      setCafeError("");
      setCafeSuccess("");
      try {
        const body = {
          quickOrderItemIds: (nextForm.quickOrderItemIds || []).map((id) => String(id || "")).filter(Boolean),
          quickOrderCigarette25Ids: (nextForm.quickOrderCigarette25Ids || []).map((id) => String(id || "").trim()).filter(Boolean),
          quickOrderCigarette30Ids: (nextForm.quickOrderCigarette30Ids || []).map((id) => String(id || "").trim()).filter(Boolean),
          quickOrderCategories: (nextForm.quickOrderCategories || []).map((c) => String(c || "").trim()).filter(Boolean),
          cigaretteCategories: (nextForm.cigaretteCategories || []).map((c) => String(c || "").trim()).filter(Boolean),
        };
        if (role === "super_admin") body.cafeId = cafeIdForAdmin;

        const updated = await apiFetch("/api/admin/cafe", {
          method: "PATCH",
          headers: { ...authHeaders() },
          body: JSON.stringify(body),
        });

        setCafeInfo(updated);
        const syncedFields = {
          quickOrderItemIds: Array.isArray(updated?.quickOrderItemIds)
            ? updated.quickOrderItemIds.map((id) => String(id || "")).filter(Boolean)
            : [],
          quickOrderCigarette25Ids: Array.isArray(updated?.quickOrderCigarette25Ids)
            ? updated.quickOrderCigarette25Ids.map((id) => String(id || "")).filter(Boolean)
            : [],
          quickOrderCigarette30Ids: Array.isArray(updated?.quickOrderCigarette30Ids)
            ? updated.quickOrderCigarette30Ids.map((id) => String(id || "")).filter(Boolean)
            : [],
          quickOrderCategories: Array.isArray(updated?.quickOrderCategories)
            ? updated.quickOrderCategories.map((c) => String(c || "").trim()).filter(Boolean)
            : [],
          cigaretteCategories: Array.isArray(updated?.cigaretteCategories)
            ? updated.cigaretteCategories.map((c) => String(c || "").trim()).filter(Boolean)
            : [],
        };
        cafeFormRef.current = { ...cafeFormRef.current, ...syncedFields };
        setCafeForm((prev) => ({ ...prev, ...syncedFields }));
        publishCafeUpdate(updated);
        setCafeSuccess("Quick order shortcuts updated.");
        return true;
      } catch (e) {
        setCafeError(e.message || "Failed to update quick order shortcuts");
        return false;
      } finally {
        setCafeLoading(false);
      }
    });

    quickOrderSaveQueueRef.current = pendingSave.catch(() => false);
    return pendingSave;
  }, [cafeIdForAdmin, publishCafeUpdate, requireLogin, role]);

  const normalizeCategoryName = (value) => String(value || "").trim();

  const addQuickOrderCategory = () => {
    const nextName = normalizeCategoryName(newQuickOrderCategoryName);
    if (!nextName) return;
    const current = (cafeForm.quickOrderCategories || []).map((c) => normalizeCategoryName(c));
    if (current.some((name) => name.toLowerCase() === nextName.toLowerCase())) {
      setCafeError(`Category “${nextName}” already exists.`);
      return;
    }
    const nextCategories = [...current, nextName];
    saveQuickOrderFields({ quickOrderCategories: nextCategories }).then((saved) => {
      if (saved) setNewQuickOrderCategoryName("");
    });
  };

  const removeQuickOrderCategory = (categoryName) => {
    const nextCategories = (cafeForm.quickOrderCategories || []).filter(
      (category) => normalizeCategoryName(category) !== normalizeCategoryName(categoryName),
    );
    saveQuickOrderFields({ quickOrderCategories: nextCategories });
  };

  const moveQuickOrderCategory = (index, direction) => {
    const current = [...(cafeForm.quickOrderCategories || [])];
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= current.length) return;
    const nextCategories = [...current];
    const tmp = nextCategories[targetIndex];
    nextCategories[targetIndex] = nextCategories[index];
    nextCategories[index] = tmp;
    saveQuickOrderFields({ quickOrderCategories: nextCategories });
  };

  const addQuickOrderShortcut = () => {
    const resolvedId = String(quickOrderPickerId || "").trim();
    if (!resolvedId) return;
    const next = new Set((cafeForm.quickOrderItemIds || []).map((id) => String(id)).filter(Boolean));
    next.add(resolvedId);
    saveQuickOrderFields({ quickOrderItemIds: Array.from(next) }).then((saved) => {
      if (saved) setQuickOrderPickerId("");
    });
  };

  const removeQuickOrderShortcut = (menuItemId) => {
    const resolvedId = String(menuItemId || "").trim();
    if (!resolvedId) return;
    saveQuickOrderFields({
      quickOrderItemIds: (cafeForm.quickOrderItemIds || []).filter((id) => String(id) !== resolvedId),
    });
  };

  const addQuickOrderCigaretteShortcut = (bucket, pickerId) => {
    const resolvedId = String(pickerId || "").trim();
    if (!resolvedId) return;
    const key = bucket === "25" ? "quickOrderCigarette25Ids" : "quickOrderCigarette30Ids";
    const next = new Set((cafeForm[key] || []).map((id) => String(id)).filter(Boolean));
    next.add(resolvedId);
    saveQuickOrderFields({ [key]: Array.from(next) }).then((saved) => {
      if (!saved) return;
      if (bucket === "25") setQuickOrderCigarette25PickerId("");
      else setQuickOrderCigarette30PickerId("");
    });
  };

  const removeQuickOrderCigaretteShortcut = (bucket, menuItemId) => {
    const resolvedId = String(menuItemId || "").trim();
    if (!resolvedId) return;
    const key = bucket === "25" ? "quickOrderCigarette25Ids" : "quickOrderCigarette30Ids";
    saveQuickOrderFields({
      [key]: (cafeForm[key] || []).filter((id) => String(id) !== resolvedId),
    });
  };

  const updateCommunityNote = (idx, patch) => {
    setCafeForm((prev) => {
      const next = [...(prev.showcaseCommunityNotes || [])];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, showcaseCommunityNotes: next };
    });
  };

  const addCommunityNote = () => {
    setCafeForm((prev) => ({
      ...prev,
      showcaseCommunityNotes: [
        ...(prev.showcaseCommunityNotes || []),
        { quote: "", name: "", tag: "" },
      ],
    }));
  };

  const removeCommunityNote = (idx) => {
    setCafeForm((prev) => ({
      ...prev,
      showcaseCommunityNotes: (prev.showcaseCommunityNotes || []).filter((_, i) => i !== idx),
    }));
  };

  const updateCommunityShot = (idx, value) => {
    setCafeForm((prev) => {
      const next = [...(prev.showcaseCommunityShots || [])];
      next[idx] = value;
      return { ...prev, showcaseCommunityShots: next };
    });
  };

  const addCommunityShot = () => {
    setCafeForm((prev) => ({
      ...prev,
      showcaseCommunityShots: [...(prev.showcaseCommunityShots || []), ""],
    }));
  };

  const removeCommunityShot = (idx) => {
    setCafeForm((prev) => ({
      ...prev,
      showcaseCommunityShots: (prev.showcaseCommunityShots || []).filter((_, i) => i !== idx),
    }));
  };

  const addNonSmokingUrl = () => {
    const nextUrl = String(nonSmokingUrlInput || "").trim();
    if (!nextUrl) return;
    setNonSmokingShots((prev) => [...prev, nextUrl]);
    setNonSmokingUrlInput("");
    setNonSmokingError("");
    setNonSmokingSuccess("");
  };

  const removeNonSmokingShot = (idx) => {
    setNonSmokingShots((prev) => prev.filter((_, i) => i !== idx));
    setNonSmokingError("");
    setNonSmokingSuccess("");
  };

  const uploadNonSmokingFiles = async (files) => {
    const selectedFiles = Array.from(files || []).filter(Boolean);
    if (selectedFiles.length === 0) return;
    setNonSmokingUploading(true);
    setNonSmokingError("");
    setNonSmokingSuccess("");
    try {
      const uploadedUrls = [];
      for (const file of selectedFiles) {
        const uploadedUrl = await uploadCafeImage(file, () => {}, () => {});
        if (uploadedUrl) uploadedUrls.push(uploadedUrl);
      }
      setNonSmokingShots((prev) => [...prev, ...uploadedUrls]);
      if (uploadedUrls.length > 0) {
        setNonSmokingSuccess(`${uploadedUrls.length} non-smoking image${uploadedUrls.length === 1 ? "" : "s"} uploaded. Save gallery to publish them.`);
      }
    } catch (e) {
      setNonSmokingError(e.message || "Failed to upload non-smoking images");
    } finally {
      setNonSmokingUploading(false);
    }
  };

  const saveNonSmokingGallery = async () => {
    if (!requireLogin(false)) return;
    if (!cafeIdForAdmin) {
      setNonSmokingError("cafeId is required");
      return;
    }
    if (nonSmokingUploading) {
      setNonSmokingError("Please wait for uploads to finish before saving the gallery.");
      return;
    }

    setNonSmokingSaving(true);
    setNonSmokingError("");
    setNonSmokingSuccess("");
    try {
      const normalizedShots = normalizeImageList(nonSmokingShots);
      const body = {
        showcaseNonSmokingShots: normalizedShots,
      };
      if (role === "super_admin") body.cafeId = cafeIdForAdmin;
      const data = await apiFetch("/api/admin/cafe", {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      const savedShots = Array.isArray(data?.showcaseNonSmokingShots) ? normalizeImageList(data.showcaseNonSmokingShots) : [];
      const debug = data?.__debugNonSmoking;
      const debugSummary = debug
        ? ` Sent: ${normalizedShots.length}, received: ${debug.receivedLen}, kept: ${debug.filteredLen}.`
        : ` Sent: ${normalizedShots.length}.`;
      setNonSmokingShots(savedShots);
      setCafeInfo((prev) => ({
        ...(prev || {}),
        showcaseNonSmokingShots: savedShots,
      }));
      setNonSmokingSuccess(`Non-smoking gallery saved. Images: ${savedShots.length}.${debugSummary}`);
      if (normalizedShots.length > 0 && savedShots.length === 0) {
        setNonSmokingError("The gallery save completed, but the backend did not persist any non-smoking image URLs.");
      }
    } catch (e) {
      setNonSmokingError(e.message || "Failed to save non-smoking gallery");
    } finally {
      setNonSmokingSaving(false);
    }
  };

  const uploadMenuCsv = async (event) => {
    event.preventDefault();
    if (!requireLogin(false)) return;
    if (!csvFile) {
      setCsvError("Please choose a CSV file");
      return;
    }
    if (role === "super_admin" && !adminCafeId) {
      setCsvError("cafeId is required for super admin");
      return;
    }
    setCsvUploading(true);
    setCsvError("");
    setCsvSuccess("");
    setCsvErrors([]);
    try {
      const baseUrl = getApiBaseUrl();
      if (!baseUrl) throw new Error("Missing NEXT_PUBLIC_API_BASE_URL");
      const formData = new FormData();
      formData.append("file", csvFile);
      if (role === "super_admin" && adminCafeId) formData.append("cafeId", adminCafeId);
      const qs = role === "super_admin" && adminCafeId ? `?cafeId=${encodeURIComponent(adminCafeId)}` : "";
      const res = await fetch(`${baseUrl}/api/admin/menu/bulk-upload${qs}`, {
        method: "POST",
        headers: {
          ...(authHeaders() || {}),
        },
        body: formData,
      });
      const data = await res.json().catch(() => ({ message: `HTTP ${res.status} error` }));
      if (!res.ok) throw new Error(data?.message || data?.error || "CSV upload failed");
      setCsvSuccess(`Uploaded ${data.created || 0} created, ${data.updated || 0} updated (of ${data.total || 0})`);
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        setCsvErrors(data.errors);
      }
      setCsvFile(null);
      publishMenuUpdate();
      load();
    } catch (e) {
      setCsvError(e.message || "CSV upload failed");
    } finally {
      setCsvUploading(false);
    }
  };

  const splitCsvLine = (line) => {
    const out = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === "\"") {
        if (inQuotes && line[i + 1] === "\"") {
          current += "\"";
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
        continue;
      }
      if (ch === "," && !inQuotes) {
        out.push(current);
        current = "";
        continue;
      }
      current += ch;
    }
    out.push(current);
    return out.map((v) => v.trim());
  };

  const handleCsvFileChange = async (file) => {
    setCsvFile(file);
    setCsvPreview([]);
    setCsvPreviewErrors([]);
    if (!file) return;
    if (role === "super_admin" && !adminCafeId) {
      setCsvPreviewErrors([{ row: 0, message: "cafeId is required for super admin" }]);
      return;
    }
    setCsvPreviewLoading(true);
    try {
      const baseUrl = getApiBaseUrl();
      if (!baseUrl) throw new Error("Missing NEXT_PUBLIC_API_BASE_URL");
      const formData = new FormData();
      formData.append("file", file);
      if (role === "super_admin" && adminCafeId) formData.append("cafeId", adminCafeId);
      const qs = role === "super_admin" && adminCafeId ? `?cafeId=${encodeURIComponent(adminCafeId)}` : "";
      const res = await fetch(`${baseUrl}/api/admin/menu/bulk-preview${qs}`, {
        method: "POST",
        headers: {
          ...(authHeaders() || {}),
        },
        body: formData,
      });
      const data = await res.json().catch(() => ({ message: `HTTP ${res.status} error` }));
      if (!res.ok) throw new Error(data?.message || data?.error || "Preview failed");
      setCsvPreview(Array.isArray(data.preview) ? data.preview : []);
      setCsvPreviewErrors(Array.isArray(data.errors) ? data.errors : []);
    } catch (e) {
      setCsvPreviewErrors([{ row: 0, message: e.message || "Preview failed" }]);
    } finally {
      setCsvPreviewLoading(false);
    }
  };

  const deleteAllMenuItems = async () => {
    if (!requireLogin(false)) return;
    if (role === "super_admin" && !adminCafeId) {
      setError("cafeId is required for super admin");
      return;
    }
    const ok = window.confirm("Delete ALL menu items? This cannot be undone.");
    if (!ok) return;
    setLoading(true);
    setError("");
    try {
      const qs = role === "super_admin" ? `?cafeId=${encodeURIComponent(adminCafeId)}` : "";
      await apiFetch(`/api/admin/menu/all${qs}`, {
        method: "DELETE",
        headers: { ...authHeaders() },
      });
      setItems([]);
      publishMenuUpdate([]);
    } catch (e) {
      setError(e.message || "Failed to delete all menu items");
    } finally {
      setLoading(false);
    }
  };

  const downloadCsvTemplate = () => {
    const header = "name,price,category,description,type,image,isSpecial,isAvailable";
    const sample = "House Espresso,180,Coffee,Short espresso shot,veg,https://example.com/espresso.jpg,false,true";
    const blob = new Blob([`${header}\n${sample}\n`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "menu-template.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const loadStaff = useCallback(async () => {
    if (!requireLogin(false)) return;
    if (!staffCafeId) {
      setStaffList([]);
      return;
    }
    setStaffListLoading(true);
    setStaffListError("");
    try {
      const qs = role === "super_admin" ? `?cafeId=${encodeURIComponent(staffCafeId)}` : "";
      const data = await apiFetch(`/api/admin/users${qs}`, { headers: { ...authHeaders() } });
      setStaffList(Array.isArray(data) ? data : []);
    } catch (e) {
      setStaffListError(e.message || "Failed to load staff");
    } finally {
      setStaffListLoading(false);
    }
  }, [requireLogin, role, staffCafeId]);

  const resetStaffPassword = async (id) => {
    const newPassword = window.prompt("Enter a new password for this account:");
    if (!newPassword) return;
    setStaffListLoading(true);
    setStaffListError("");
    try {
      await apiFetch(`/api/admin/users/${id}/password`, {
        method: "PATCH",
        headers: { ...authHeaders() },
        body: JSON.stringify({ password: newPassword }),
      });
      setStaffListLoading(false);
      loadStaff();
    } catch (e) {
      setStaffListError(e.message || "Failed to reset password");
      setStaffListLoading(false);
    }
  };

  const deleteStaff = async (id) => {
    const ok = window.confirm("Delete this staff account?");
    if (!ok) return;
    setStaffListLoading(true);
    setStaffListError("");
    try {
      await apiFetch(`/api/admin/users/${id}`, {
        method: "DELETE",
        headers: { ...authHeaders() },
      });
      setStaffList((prev) => prev.filter((u) => u.id !== id));
    } catch (e) {
      setStaffListError(e.message || "Failed to delete staff");
    } finally {
      setStaffListLoading(false);
    }
  };

  const createStaff = async (event) => {
    event.preventDefault();
    if (!requireLogin(false)) return;
    setStaffLoading(true);
    setStaffError("");
    setStaffSuccess("");
    try {
      const body = {
        username: staffUsername || undefined,
        email: staffEmail || undefined,
        password: staffPassword,
        role: staffRole,
      };
      if (role === "super_admin") {
        if (!adminCafeId) {
          setStaffError("cafeId is required for super admin");
          setStaffLoading(false);
          return;
        }
        body.cafeId = adminCafeId;
      }

      const created = await apiFetch("/api/admin/users", {
        method: "POST",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setStaffUsername("");
      setStaffEmail("");
      setStaffPassword("");
      setStaffRole("kitchen");
      setStaffSuccess(`Created ${created.role} account for ${created.username || created.email}`);
    } catch (e) {
      setStaffError(e.message || "Failed to create staff");
    } finally {
      setStaffLoading(false);
    }
  };

  useEffect(() => {
    setQrApiBaseUrl(getApiBaseUrl() || "");
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") setWindowOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    load();
  }, [authReady, load]);

  useEffect(() => {
    if (!authReady) return;
    if (!getToken()) {
      window.location.href = "/admin/login";
      return;
    }
    if (role && role !== "cafe_admin" && role !== "super_admin") {
      window.location.href = "/admin/login";
    }
  }, [authReady, role]);

  useEffect(() => {
    if (tablesCafeId) loadTables();
  }, [loadTables, tablesCafeId]);

  useEffect(() => {
    if (cafeIdForAdmin) loadCafe();
  }, [cafeIdForAdmin, loadCafe]);

  useEffect(() => {
    if (cafeIdForAdmin) {
      loadAnalytics();
      return;
    }
    setAnalytics(null);
  }, [analyticsDays, cafeIdForAdmin, loadAnalytics]);

  useEffect(() => {
    if (staffCafeId) loadStaff();
  }, [loadStaff, staffCafeId]);

  useEffect(() => {
    if (tablesCafeId) loadOrders();
  }, [loadOrders, tablesCafeId]);

  useEffect(() => {
    customerDirectoryOpenRef.current = customerDirectoryOpen;
  }, [customerDirectoryOpen]);

  useEffect(() => {
    if (!authReady || !tablesCafeId || !getToken()) return;
    const socket = connectCafeSocket(tablesCafeId);
    setOrdersSocket("connecting");

    socket.on("connect", () => setOrdersSocket("connected"));
    socket.on("disconnect", () => setOrdersSocket("disconnected"));

    const onOrder = (payload) => {
      if (!payload?._id) return;
      if (!isOrderInLocalToday(payload)) return;
      setOrders((prev) => {
        if (!isAdminLiveOrder(payload)) {
          return prev.filter((o) => o._id !== payload._id);
        }
        const idx = prev.findIndex((o) => o._id === payload._id);
        if (idx === -1) return [payload, ...prev];
        const copy = prev.slice();
        copy[idx] = payload;
        return copy;
      });
      setCustomerDirectory((prev) => {
        if (!customerDirectoryOpenRef.current) return prev;
        return buildCustomerDirectory([payload, ...prev]);
      });
    };

    socket.on("NEW_ORDER", onOrder);
    socket.on("ORDER_UPDATED", onOrder);
    socket.on("ORDER_READY", onOrder);
    socket.on("ORDER_PAID", onOrder);

    return () => {
      socket.off("NEW_ORDER", onOrder);
      socket.off("ORDER_UPDATED", onOrder);
      socket.off("ORDER_READY", onOrder);
      socket.off("ORDER_PAID", onOrder);
      socket.disconnect();
    };
  }, [authReady, tablesCafeId]);

  const createItem = async (e) => {
    e.preventDefault();
    if (!requireLogin(false)) return;
    setLoading(true);
    setError("");
    try {
      const resolvedCategory = category === "__custom__" ? customCategory.trim() : category;
      if (!resolvedCategory) {
        setError("Please choose or enter a category.");
        setLoading(false);
        return;
      }
      addCategoryIfNew(resolvedCategory);
      const body = {
        name,
        description,
        price: Number(price),
        category: resolvedCategory,
        type,
        image: imageUrl || "",
        isAvailable: true,
        isSpecial,
      };
      if (role === "super_admin" && adminCafeId) body.cafeId = adminCafeId;

      const data = await apiFetch("/api/admin/menu", {
        method: "POST",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setName("");
      setDescription("");
      setPrice("");
      setCategory("Beverages");
      setCustomCategory("");
      setType("veg");
      setImageUrl("");
      setIsSpecial(false);
      setItems((prev) => {
        const nextItems = upsertById(prev, data);
        publishMenuUpdate(nextItems);
        return nextItems;
      });
    } catch (e2) {
      setError(e2.message || "Failed to create item");
    } finally {
      setLoading(false);
    }
  };

  const startEdit = (item) => {
    setEditingId(item._id);
    setEditForm({
      name: item.name || "",
      description: item.description || "",
      price: String(item.price ?? ""),
      category: item.category || "",
      type: item.type || "veg",
      image: item.image || "",
      isSpecial: Boolean(item.isSpecial),
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditForm({ name: "", description: "", price: "", category: "", type: "veg", image: "" });
  };

  const saveEdit = async () => {
    if (!editingId) return;
    if (!requireLogin(false)) return;
    setLoading(true);
    setError("");
    try {
      const resolvedCategory = String(editForm.category || "").trim();
      if (!resolvedCategory) {
        setError("Please choose or enter a category.");
        setLoading(false);
        return;
      }
      addCategoryIfNew(resolvedCategory);
      const body = {
        name: editForm.name,
        description: editForm.description,
        price: Number(editForm.price),
        category: resolvedCategory,
        type: editForm.type,
        image: editForm.image || "",
        isSpecial: editForm.isSpecial,
      };
      if (role === "super_admin" && adminCafeId) body.cafeId = adminCafeId;

      const data = await apiFetch(`/api/admin/menu/${editingId}`, {
        method: "PUT",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setItems((prev) => {
        const nextItems = prev.map((x) => (x._id === data._id ? data : x));
        publishMenuUpdate(nextItems);
        return nextItems;
      });
      cancelEdit();
    } catch (e) {
      setError(e.message || "Failed to update item");
    } finally {
      setLoading(false);
    }
  };

  const markStarItemAsSpecial = async () => {
    const starItem = currentStarMenuItem;
    if (!starItem?._id) return;
    if (!requireLogin(false)) return;
    setSpecialActionId(String(starItem._id));
    setError("");
    try {
      const body = {
        name: starItem.name,
        description: starItem.description || "",
        price: Number(starItem.price),
        category: starItem.category || "",
        type: starItem.type || "veg",
        image: starItem.image || "",
        isSpecial: true,
      };
      if (role === "super_admin" && adminCafeId) body.cafeId = adminCafeId;

      const updated = await apiFetch(`/api/admin/menu/${starItem._id}`, {
        method: "PUT",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });

      setItems((prev) => {
        const nextItems = prev.map((item) => (item._id === updated._id ? updated : item));
        publishMenuUpdate(nextItems);
        return nextItems;
      });
    } catch (e) {
      setError(e.message || "Failed to mark the star item as special");
    } finally {
      setSpecialActionId("");
    }
  };

  const deleteItem = async (id) => {
    if (!requireLogin(false)) return;
    const ok = window.confirm("Delete this menu item?");
    if (!ok) return;
    setLoading(true);
    setError("");
    try {
      await apiFetch(`/api/admin/menu/${id}`, {
        method: "DELETE",
        headers: { ...authHeaders() },
      });
      setItems((prev) => {
        const nextItems = prev.filter((x) => x._id !== id);
        publishMenuUpdate(nextItems);
        return nextItems;
      });
    } catch (e) {
      setError(e.message || "Failed to delete item");
    } finally {
      setLoading(false);
    }
  };

  const toggleAvailability = async (id) => {
    if (!requireLogin()) return;
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch(`/api/admin/menu/${id}/toggle`, {
        method: "PATCH",
        headers: { ...authHeaders() },
      });
      setItems((prev) => {
        const nextItems = prev.map((x) => (x._id === data._id ? data : x));
        publishMenuUpdate(nextItems);
        return nextItems;
      });
    } catch (e) {
      setError(e.message || "Failed to toggle availability");
    } finally {
      setLoading(false);
    }
  };

  const addCigaretteItem = async () => {
    const name = String(newCigaretteItemName || "").trim();
    const category = String(newCigaretteItemCategory || "Cigarettes").trim() || "Cigarettes";
    const priceNumber = Number(newCigaretteItemPrice);
    if (!name) {
      setError("Enter a cigarette name first.");
      return;
    }
    if (!Number.isFinite(priceNumber) || priceNumber <= 0) {
      setError("Enter a valid cigarette price greater than zero.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const body = {
        name,
        description: "",
        price: priceNumber,
        category,
        type: "veg",
        image: "",
        isAvailable: true,
        isSpecial: false,
      };
      if (role === "super_admin" && adminCafeId) body.cafeId = adminCafeId;
      const created = await apiFetch("/api/admin/menu", {
        method: "POST",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setItems((prev) => {
        const nextItems = upsertById(prev, created);
        publishMenuUpdate(nextItems);
        return nextItems;
      });
      setNewCigaretteItemName("");
      setNewCigaretteItemPrice("");
      setNewCigaretteItemCategory(resolveCigaretteCategories(cafeForm)[0] || "Cigarettes");
      setCafeSuccess("Cigarette item added to the menu.");
    } catch (e) {
      setError(e.message || "Failed to add cigarette item");
    } finally {
      setLoading(false);
    }
  };

  const updateCigarettePrice = async (menuItem) => {
    const itemId = menuItem?._id;
    if (!itemId) return;
    const priceValue = Number(cigarettePriceDrafts[itemId] ?? menuItem?.price ?? 0);
    if (!Number.isFinite(priceValue) || priceValue <= 0) {
      setError("Enter a valid cigarette price greater than zero.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const body = {
        name: menuItem.name || "",
        description: menuItem.description || "",
        price: priceValue,
        category: menuItem.category || "Cigarettes",
        type: menuItem.type || "veg",
        image: menuItem.image || "",
        isSpecial: Boolean(menuItem.isSpecial),
      };
      if (role === "super_admin" && adminCafeId) body.cafeId = adminCafeId;
      const updated = await apiFetch(`/api/admin/menu/${itemId}`, {
        method: "PUT",
        headers: { ...authHeaders() },
        body: JSON.stringify(body),
      });
      setItems((prev) => {
        const nextItems = prev.map((item) => (item._id === updated._id ? updated : item));
        publishMenuUpdate(nextItems);
        return nextItems;
      });
      setCigarettePriceDrafts((prev) => ({ ...prev, [itemId]: String(priceValue) }));
      setCafeSuccess("Cigarette price updated.");
    } catch (e) {
      setError(e.message || "Failed to update cigarette price");
    } finally {
      setLoading(false);
    }
  };

  if (!authReady || !getToken() || (role && role !== "cafe_admin" && role !== "super_admin")) {
    return (
      <StaffShell title="Menu management" subtitle="Loading session…" contentClassName="mx-auto max-w-6xl">
        <AppLoading label="Loading" />
      </StaffShell>
    );
  }

  return (
    <StaffShell
      staffNav={{
        variant: role === "super_admin" ? "super_admin" : "admin",
        onRefresh: () => load(false),
      }}
      badge={
        <span className="inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-orange-700 shadow">
          Admin Dashboard
        </span>
      }
      title="Cafe admin dashboard"
      subtitle="Track revenue, orders, staff, tables, and menu updates from one simpler workspace."
      actions={
        <>
          <SoundControl />
          <div className="flex flex-wrap gap-3">
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{formatCurrency(analytics?.paidRevenueTotal)}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Paid Revenue</div>
            </div>
            <div className="rounded-2xl border border-emerald-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-emerald-700">{formatCurrency(cigaretteBalanceTotal)}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Cigarette Balance</div>
            </div>
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{analyticsTotals.totalOrders}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Orders</div>
            </div>
            <div className="rounded-2xl border border-orange-100 bg-white/80 px-4 py-3 text-center shadow-sm">
              <div className="text-xl font-bold text-slate-900">{stats.total}</div>
              <div className="text-xs uppercase tracking-wide text-slate-500">Menu Items</div>
            </div>
          </div>
        </>
      }
      contentClassName="mx-auto max-w-6xl space-y-8"
    >
        {role === "super_admin" && (
          <Card id="admin-pick-cafe" className="border border-orange-100 shadow-xl">
            <CardContent>
              <SectionHeader
                title="Super Admin: choose a cafeId"
                description="Provide a cafeId to scope listing and writes."
                collapsed={collapsedSections.pickCafe}
                onToggle={() => toggleSection("pickCafe")}
              />
              {!collapsedSections.pickCafe && (
                <div className="mt-4 flex gap-2">
                  <Input value={adminCafeId} onChange={(e) => setAdminCafeId(e.target.value)} placeholder="cafeId (ObjectId)" />
                  <Button variant="outline" onClick={load} disabled={loading}>Load</Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.3fr_0.7fr]">
          <Card id="admin-overview" className="border border-orange-100 shadow-xl">
            <CardContent>
              <SectionHeader
                title="Business overview"
                description={`Revenue and order trends for the last ${analytics?.rangeDays || Number(analyticsDays)} days.`}
                actions={(
                  <>
                    <select
                      value={analyticsDays}
                      onChange={(e) => setAnalyticsDays(e.target.value)}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="7">Last 7 days</option>
                      <option value="30">Last 30 days</option>
                      <option value="90">Last 90 days</option>
                    </select>
                    <Button variant="outline" onClick={loadAnalytics} disabled={analyticsLoading || !cafeIdForAdmin}>
                      Refresh
                    </Button>
                  </>
                )}
                collapsed={collapsedSections.overview}
                onToggle={() => toggleSection("overview")}
              />

              {!collapsedSections.overview && (
                <>
                  {analyticsError && <div className="mt-3 text-red-700 font-semibold">{analyticsError}</div>}

                  {!cafeIdForAdmin ? (
                    <div className="mt-6 text-sm text-slate-600">Select a cafe to load revenue analytics.</div>
                  ) : analyticsLoading ? (
                    <div className="mt-6 text-sm text-slate-600">Loading analytics...</div>
                  ) : !analytics?.byDay?.length && !analytics?.statusBreakdown?.length ? (
                    <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
                      No orders were found in this date range, so revenue and order charts are empty.
                    </div>
                  ) : (
                    <div className="mt-6 space-y-6">
                      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
                        <div className="rounded-2xl border border-orange-100 bg-white/90 p-4">
                          <div className="text-xs uppercase tracking-wide text-slate-500">Paid revenue</div>
                          <div className="mt-2 text-2xl font-extrabold text-slate-900">
                            {formatCurrency(analytics?.paidRevenueTotal)}
                          </div>
                        </div>
                        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
                          <div className="text-xs uppercase tracking-wide text-emerald-700">Cigarette balance</div>
                          <div className="mt-2 text-2xl font-extrabold text-emerald-700">
                            {formatCurrency(cigaretteBalanceTotal)}
                          </div>
                        </div>
                        <div className="rounded-2xl border border-orange-100 bg-white/90 p-4">
                          <div className="text-xs uppercase tracking-wide text-slate-500">Total revenue</div>
                          <div className="mt-2 text-2xl font-extrabold text-slate-900">
                            {formatCurrency(analyticsTotals.totalRevenue)}
                          </div>
                        </div>
                        <div className="rounded-2xl border border-orange-100 bg-white/90 p-4">
                          <div className="text-xs uppercase tracking-wide text-slate-500">Orders</div>
                          <div className="mt-2 text-2xl font-extrabold text-slate-900">{analyticsTotals.totalOrders}</div>
                        </div>
                        <div className="rounded-2xl border border-orange-100 bg-white/90 p-4">
                          <div className="text-xs uppercase tracking-wide text-slate-500">Open orders</div>
                          <div className="mt-2 text-2xl font-extrabold text-slate-900">{analyticsTotals.openOrders}</div>
                        </div>
                      </div>

                      <div className="h-72 min-w-0 w-full rounded-2xl border border-slate-100 bg-white p-3">
                        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
                          <LineChart data={(analytics?.byDay || []).map((day) => ({ ...day, day: formatDayLabel(day._id) }))}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                            <YAxis tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Line
                              type="monotone"
                              dataKey="revenue"
                              stroke="#ea580c"
                              strokeWidth={2}
                              dot={false}
                              name="Revenue"
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>

                      <div className="h-60 min-w-0 w-full rounded-2xl border border-slate-100 bg-white p-3">
                        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
                          <BarChart data={analytics?.statusBreakdown || []}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="_id" tick={{ fontSize: 11 }} />
                            <YAxis tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Bar dataKey="count" fill="#0d9488" name="Orders" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>

                      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
                        <div className="rounded-2xl border border-amber-100 bg-gradient-to-br from-amber-50 via-white to-orange-50 p-5">
                          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">Suggested star item</div>
                          {analytics?.starItem ? (
                            <>
                              <div className="mt-3 text-2xl font-extrabold text-slate-900">{analytics.starItem.name}</div>
                              <div className="mt-2 flex flex-wrap gap-2 text-sm text-slate-600">
                                <span className="rounded-full border border-amber-200 bg-white px-3 py-1">
                                  Sold {analytics.starItem.qty} plates
                                </span>
                                <span className="rounded-full border border-amber-200 bg-white px-3 py-1">
                                  Revenue {formatCurrency(analytics.starItem.revenue)}
                                </span>
                                <span className="rounded-full border border-amber-200 bg-white px-3 py-1">
                                  In {analytics.starItem.orders} orders
                                </span>
                              </div>
                              <div className="mt-3 text-sm text-slate-600">
                                This is your current best-seller in the selected date range, so it is the best candidate to mark as a special item.
                              </div>
                              <div className="mt-4">
                                <Button
                                  type="button"
                                  onClick={markStarItemAsSpecial}
                                  disabled={!currentStarMenuItem?._id || currentStarMenuItem?.isSpecial || specialActionId === String(currentStarMenuItem?._id || "")}
                                >
                                  {currentStarMenuItem?.isSpecial
                                    ? "Already marked special"
                                    : specialActionId === String(currentStarMenuItem?._id || "")
                                      ? "Marking..."
                                      : "Mark as special"}
                                </Button>
                              </div>
                              {!currentStarMenuItem?._id ? (
                                <div className="mt-3 text-xs text-slate-500">
                                  This item is visible in order history but is not available in the current menu editor list.
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <div className="mt-3 text-sm text-slate-600">
                              No item sales data is available for this date range yet.
                            </div>
                          )}
                        </div>

                        <div className="rounded-2xl border border-slate-100 bg-white p-5">
                          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Top selling items</div>
                          {(analytics?.topItems || []).length ? (
                            <div className="mt-4 space-y-3">
                              {(analytics?.topItems || []).map((item, index) => (
                                <div key={item._id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3">
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold text-slate-900">
                                      #{index + 1} {item.name}
                                    </div>
                                    <div className="mt-1 text-xs text-slate-500">
                                      {item.qty} sold across {item.orders} orders
                                    </div>
                                  </div>
                                  <div className="shrink-0 text-sm font-semibold text-slate-700">
                                    {formatCurrency(item.revenue)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="mt-3 text-sm text-slate-600">
                              Top-selling items will appear here once orders are placed.
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <Card className="border border-orange-100 shadow-xl">
            <CardContent>
              <SectionHeader
                title="Quick actions"
                description="Jump straight to the area you need instead of scanning the whole page."
                collapsed={collapsedSections.quickActions}
                onToggle={() => toggleSection("quickActions")}
              />

              {!collapsedSections.quickActions && (
                <>
                  <div className="mt-5 grid gap-3">
                    <Link href="/admin/menu#admin-cigarettes" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Cigarettes counter
                    </Link>
                    <Link href="/admin/menu#admin-live-orders" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Live orders
                    </Link>
                    <Link href="/admin/menu#admin-menu-editor" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Menu items
                    </Link>
                    <Link href="/admin/menu#admin-tables" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Table QR codes
                    </Link>
                    <Link href="/admin/menu#admin-staff-create" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Staff accounts
                    </Link>
                    <Link href="/admin/menu#admin-branding" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Branding and settings
                    </Link>
                    <Link href="/admin/history" className="rounded-2xl border border-orange-100 bg-white/90 px-4 py-3 font-semibold text-slate-900 transition hover:bg-orange-50">
                      Order history
                    </Link>
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs uppercase tracking-wide text-slate-500">Tables</div>
                      <div className="mt-1 text-xl font-extrabold text-slate-900">{tables.length}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs uppercase tracking-wide text-slate-500">Staff</div>
                      <div className="mt-1 text-xl font-extrabold text-slate-900">{staffList.length}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs uppercase tracking-wide text-slate-500">Available items</div>
                      <div className="mt-1 text-xl font-extrabold text-slate-900">{stats.available}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="text-xs uppercase tracking-wide text-slate-500">Live today</div>
                      <div className="mt-1 text-xl font-extrabold text-slate-900">{orders.length}</div>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <Card id="admin-quick-orders" className="border border-orange-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Quick order shortcuts"
              description="Manage regular shortcuts plus fixed cigarette buckets for 25 and 30 rupees."
              actions={(
                <div className="text-sm font-semibold text-orange-700">
                  {quickOrderRegularItems.length + quickOrderCigarette25Items.length + quickOrderCigarette30Items.length} selected
                </div>
              )}
              collapsed={collapsedSections.quickOrders}
              onToggle={() => toggleSection("quickOrders")}
            />

            {!collapsedSections.quickOrders && (
              <>
                {!cafeIdForAdmin ? (
                  <div className="mt-4 text-sm text-gray-600">Provide a cafeId to manage quick order shortcuts.</div>
                ) : (
                  <div className="mt-4 space-y-4">
                    <div className="rounded-2xl border border-orange-100 bg-white/80 p-4 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900">Quick order categories</div>
                          <div className="mt-1 text-xs text-slate-500">Manage the ordered list of category tabs shown in the kitchen quick order grid.</div>
                        </div>
                        <div className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800">
                          {(cafeForm.quickOrderCategories || []).length} category{(cafeForm.quickOrderCategories || []).length === 1 ? "" : "s"}
                        </div>
                      </div>
                      <div className="mt-3 grid gap-3 md:grid-cols-[1fr,auto]">
                        <Input
                          placeholder="New category name"
                          value={newQuickOrderCategoryName}
                          onChange={(e) => setNewQuickOrderCategoryName(e.target.value)}
                          className="w-full"
                        />
                        <Button
                          type="button"
                          onClick={addQuickOrderCategory}
                          disabled={!String(newQuickOrderCategoryName || "").trim()}
                        >
                          Add category
                        </Button>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(cafeForm.quickOrderCategories || []).length ? (
                          (cafeForm.quickOrderCategories || []).map((category, index) => (
                            <div
                              key={`${category}-${index}`}
                              className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
                            >
                              <span className="max-w-[12rem] truncate">{category}</span>
                              <button
                                type="button"
                                onClick={() => moveQuickOrderCategory(index, -1)}
                                disabled={index === 0}
                                className="text-slate-500 transition hover:text-slate-900 disabled:opacity-40"
                                aria-label={`Move ${category} up`}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                onClick={() => moveQuickOrderCategory(index, 1)}
                                disabled={index === (cafeForm.quickOrderCategories || []).length - 1}
                                className="text-slate-500 transition hover:text-slate-900 disabled:opacity-40"
                                aria-label={`Move ${category} down`}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                onClick={() => removeQuickOrderCategory(category)}
                                className="text-slate-400 transition hover:text-red-600"
                                aria-label={`Remove ${category}`}
                              >
                                ×
                              </button>
                            </div>
                          ))
                        ) : (
                          <div className="text-xs text-slate-500">No quick order categories configured yet.</div>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-orange-100 bg-white/80 p-4 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900">Regular shortcuts</div>
                          <div className="mt-1 text-xs text-slate-500">These show in the scrollable regular row on the kitchen screen.</div>
                        </div>
                        <div className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800">
                          {quickOrderRegularItems.length} item{quickOrderRegularItems.length === 1 ? "" : "s"}
                        </div>
                      </div>
                      <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center">
                        <select
                          value={quickOrderPickerId}
                          onChange={(e) => setQuickOrderPickerId(e.target.value)}
                          className="w-full rounded-2xl border border-slate-200 bg-white/90 px-3 py-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/60"
                        >
                          <option value="">Select a menu item</option>
                          {items.map((item) => (
                            <option key={item._id} value={item._id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                        <Button type="button" onClick={addQuickOrderShortcut} disabled={!quickOrderPickerId}>
                          Add regular
                        </Button>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {quickOrderRegularItems.length ? (
                          quickOrderRegularItems.map((item) => (
                            <div key={item._id} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
                              <span className="max-w-[12rem] truncate">{item.name}</span>
                              <button
                                type="button"
                                onClick={() => removeQuickOrderShortcut(item._id)}
                                className="text-slate-400 transition hover:text-red-600"
                                aria-label={`Remove ${item.name} from regular shortcuts`}
                              >
                                Ã—
                              </button>
                            </div>
                          ))
                        ) : (
                          <div className="text-xs text-slate-500">No regular shortcuts selected.</div>
                        )}
                      </div>
                    </div>

                    {[
                      {
                        key: "25",
                        title: "Cigarettes Â· 25 Rs",
                        count: quickOrderCigarette25Items.length,
                        pickerId: quickOrderCigarette25PickerId,
                        setPickerId: setQuickOrderCigarette25PickerId,
                        items: quickOrderCigarette25Items,
                      },
                      {
                        key: "30",
                        title: "Cigarettes Â· 30 Rs",
                        count: quickOrderCigarette30Items.length,
                        pickerId: quickOrderCigarette30PickerId,
                        setPickerId: setQuickOrderCigarette30PickerId,
                        items: quickOrderCigarette30Items,
                      },
                    ].map((bucket) => (
                      <div key={bucket.key} className="rounded-2xl border border-orange-100 bg-white/80 p-4 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900">{bucket.title}</div>
                            <div className="mt-1 text-xs text-slate-500">Fixed cigarette partition used by the kitchen shortcut strip.</div>
                          </div>
                          <div className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800">
                            {bucket.count} item{bucket.count === 1 ? "" : "s"}
                          </div>
                        </div>
                        <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center">
                          <select
                            value={bucket.pickerId}
                            onChange={(e) => bucket.setPickerId(e.target.value)}
                            className="w-full rounded-2xl border border-slate-200 bg-white/90 px-3 py-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/60"
                          >
                            <option value="">Select a menu item</option>
                            {items.map((item) => (
                              <option key={item._id} value={item._id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                          <Button type="button" onClick={() => addQuickOrderCigaretteShortcut(bucket.key, bucket.pickerId)} disabled={!bucket.pickerId}>
                            Add to {bucket.key} Rs
                          </Button>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {bucket.items.length ? (
                            bucket.items.map((item) => (
                              <div key={item._id} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
                                <span className="max-w-[12rem] truncate">{item.name}</span>
                                <button
                                  type="button"
                                  onClick={() => removeQuickOrderCigaretteShortcut(bucket.key, item._id)}
                                  className="text-slate-400 transition hover:text-red-600"
                                  aria-label={`Remove ${item.name} from ${bucket.title}`}
                                >
                                  Ã—
                                </button>
                              </div>
                            ))
                          ) : (
                            <div className="text-xs text-slate-500">No items in this partition.</div>
                          )}
                        </div>
                      </div>
                    ))}

                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card id="admin-branding" className="border border-orange-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Cafe branding"
              description="Update cafe name, branding, and UPI QR."
              actions={(
                <Button variant="outline" onClick={loadCafe} disabled={cafeLoading || !cafeIdForAdmin}>
                  Refresh branding
                </Button>
              )}
              collapsed={collapsedSections.branding}
              onToggle={() => toggleSection("branding")}
            />

            {!collapsedSections.branding && (
              <>
                {!cafeIdForAdmin ? (
                  <div className="mt-4 text-sm text-gray-600">Provide a cafeId to edit branding.</div>
                ) : (
                  <form className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3" onSubmit={saveCafe}>
                <Input
                  value={cafeForm.name}
                  onChange={(e) => setCafeForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Cafe name"
                  required
                />
                <Input
                  value={cafeForm.address}
                  onChange={(e) => setCafeForm((p) => ({ ...p, address: e.target.value }))}
                  placeholder="Address"
                />
                <div className="md:col-span-2 space-y-1">
                  <div className="text-xs font-semibold text-slate-600">Public ordering URL (table QR links)</div>
                  <Input
                    value={cafeForm.customerOrderBaseUrl}
                    onChange={(e) => setCafeForm((p) => ({ ...p, customerOrderBaseUrl: e.target.value }))}
                    placeholder="https://order.yourdomain.com"
                  />
                  <p className="text-xs text-slate-500">
                    Saved value overrides <code className="rounded bg-slate-100 px-1">NEXT_PUBLIC_CUSTOMER_APP_URL</code> and this
                    page&apos;s origin. Use a stable custom domain so printed QRs keep working if you move hosting.
                  </p>
                </div>
                <div className="space-y-2">
                  <Input
                    value={cafeForm.logoUrl}
                    onChange={(e) => setCafeForm((p) => ({ ...p, logoUrl: e.target.value }))}
                    placeholder="Logo URL"
                  />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => uploadCafeImage(e.target.files?.[0], (url) => setCafeForm((p) => ({ ...p, logoUrl: url })), setCafeLogoUploading)}
                    className="text-sm text-slate-600"
                  />
                  {cafeLogoUploading && <div className="text-xs text-slate-500">Uploading logo...</div>}
                </div>
                <div className="space-y-2">
                  <Input
                    value={cafeForm.brandImageUrl}
                    onChange={(e) => setCafeForm((p) => ({ ...p, brandImageUrl: e.target.value }))}
                    placeholder="Brand image URL"
                  />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => uploadCafeImage(e.target.files?.[0], (url) => setCafeForm((p) => ({ ...p, brandImageUrl: url })), setCafeBrandUploading)}
                    className="text-sm text-slate-600"
                  />
                  {cafeBrandUploading && <div className="text-xs text-slate-500">Uploading brand image...</div>}
                </div>
                <div className="space-y-2">
                  <Input
                    value={cafeForm.upiQrUrl}
                    onChange={(e) => setCafeForm((p) => ({ ...p, upiQrUrl: e.target.value }))}
                    placeholder="UPI payment QR URL"
                  />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      setCafeUpiUploaded(false);
                      uploadCafeImage(
                        e.target.files?.[0],
                        (url) => {
                          setCafeForm((p) => ({ ...p, upiQrUrl: url }));
                          setCafeUpiUploaded(Boolean(url));
                        },
                        setCafeUpiUploading
                      );
                    }}
                    className="text-sm text-slate-600"
                  />
                  {cafeUpiUploading && <div className="text-xs text-slate-500">Uploading UPI QR...</div>}
                  {cafeUpiUploaded && !cafeUpiUploading && (
                    <div className="text-xs font-semibold text-emerald-600">UPI QR uploaded.</div>
                  )}
                  {cafeForm.upiQrUrl ? (
                    <div className="mt-2 rounded-2xl border border-orange-100 bg-white p-3">
                      <div className="text-xs font-semibold text-slate-500">Preview</div>
                      <Image
                        src={cafeForm.upiQrUrl}
                        alt="UPI QR"
                        width={160}
                        height={160}
                        unoptimized
                        className="mt-2 h-40 w-40 rounded-xl object-cover"
                      />
                    </div>
                  ) : null}
                </div>
                <Input
                  value={cafeForm.taxPercent}
                  onChange={(e) => setCafeForm((p) => ({ ...p, taxPercent: e.target.value }))}
                  placeholder="Tax % (e.g. 5)"
                  type="number"
                  min={0}
                  step="0.01"
                />
                <select
                  value={cafeForm.discountType}
                  onChange={(e) => setCafeForm((p) => ({ ...p, discountType: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/60"
                >
                  <option value="percent">Discount in %</option>
                  <option value="fixed">Discount in INR</option>
                </select>
                <Input
                  value={cafeForm.discountValue}
                  onChange={(e) => setCafeForm((p) => ({ ...p, discountValue: e.target.value }))}
                  placeholder={cafeForm.discountType === "fixed" ? "Discount amount (e.g. 50)" : "Discount % (e.g. 10)"}
                  type="number"
                  min={0}
                  step="0.01"
                />
                <Input
                  value={cafeForm.primaryColor}
                  onChange={(e) => setCafeForm((p) => ({ ...p, primaryColor: e.target.value }))}
                  placeholder="Primary color (hex e.g. #ea580c)"
                />
                <Input
                  value={cafeForm.accentColor}
                  onChange={(e) => setCafeForm((p) => ({ ...p, accentColor: e.target.value }))}
                  placeholder="Accent color (hex e.g. #fbbf24)"
                />
                <Input
                  value={cafeForm.latitude}
                  onChange={(e) => setCafeForm((p) => ({ ...p, latitude: e.target.value }))}
                  placeholder="Venue latitude (geofence)"
                  type="number"
                  step="any"
                />
                <Input
                  value={cafeForm.longitude}
                  onChange={(e) => setCafeForm((p) => ({ ...p, longitude: e.target.value }))}
                  placeholder="Venue longitude (geofence)"
                  type="number"
                  step="any"
                />
                <Input
                  value={cafeForm.serviceRadiusMeters}
                  onChange={(e) => setCafeForm((p) => ({ ...p, serviceRadiusMeters: e.target.value }))}
                  placeholder="Service radius (meters, 0 = off)"
                  type="number"
                  min={0}
                  step="1"
                />
                <div className="md:col-span-2 text-xs text-slate-500">
                  Set latitude, longitude, and a radius &gt; 0 to restrict orders to guests within that distance.
                </div>
                <div className="md:col-span-2 mt-4 rounded-2xl border border-orange-100 bg-white/70 p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">Homepage highlights</div>
                    <Button variant="outline" type="button" onClick={addHighlight}>
                      Add highlight
                    </Button>
                  </div>
                  <div className="mt-3 space-y-3">
                    {(cafeForm.showcaseHighlights || []).length === 0 && (
                      <div className="text-xs text-slate-500">Add items for â€œHighlights worth the detourâ€.</div>
                    )}
                    {(cafeForm.showcaseHighlights || []).map((item, idx) => (
                      <div key={`highlight-${idx}`} className="rounded-2xl border border-slate-200 bg-white/90 p-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <Input
                            value={item.name}
                            onChange={(e) => updateHighlight(idx, { name: e.target.value })}
                            placeholder="Item name"
                          />
                          <Input
                            value={item.tag}
                            onChange={(e) => updateHighlight(idx, { tag: e.target.value })}
                            placeholder="Tag (e.g. Bestseller)"
                          />
                          <Input
                            value={item.note}
                            onChange={(e) => updateHighlight(idx, { note: e.target.value })}
                            placeholder="Short note"
                          />
                          <Input
                            value={item.price}
                            onChange={(e) => updateHighlight(idx, { price: e.target.value })}
                            placeholder="Price (INR)"
                            type="number"
                            min={0}
                          />
                          <Input
                            value={item.image}
                            onChange={(e) => updateHighlight(idx, { image: e.target.value })}
                            placeholder="Image URL"
                          />
                          <div className="space-y-2">
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) =>
                                uploadCafeImage(
                                  e.target.files?.[0],
                                  (url) => updateHighlight(idx, { image: url }),
                                  setShowcaseUploading
                                )
                              }
                              className="text-sm text-slate-600"
                            />
                            {showcaseUploading && (
                              <div className="text-xs text-slate-500">Uploading image...</div>
                            )}
                          </div>
                        </div>
                        <div className="mt-3 flex justify-end">
                          <Button variant="outline" type="button" onClick={() => removeHighlight(idx)}>
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="md:col-span-2 mt-4 rounded-2xl border border-orange-100 bg-white/70 p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">Regulars, rituals, reviews</div>
                    <Button variant="outline" type="button" onClick={addCommunityNote}>
                      Add review
                    </Button>
                  </div>
                  <div className="mt-3 space-y-3">
                    {(cafeForm.showcaseCommunityNotes || []).length === 0 && (
                      <div className="text-xs text-slate-500">Add quotes for the reviews section.</div>
                    )}
                    {(cafeForm.showcaseCommunityNotes || []).map((note, idx) => (
                      <div key={`review-${idx}`} className="rounded-2xl border border-slate-200 bg-white/90 p-3">
                        <Textarea
                          value={note.quote}
                          onChange={(e) => updateCommunityNote(idx, { quote: e.target.value })}
                          placeholder="Quote"
                          rows={2}
                        />
                        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                          <Input
                            value={note.name}
                            onChange={(e) => updateCommunityNote(idx, { name: e.target.value })}
                            placeholder="Name"
                          />
                          <Input
                            value={note.tag}
                            onChange={(e) => updateCommunityNote(idx, { tag: e.target.value })}
                            placeholder="Tag (e.g. Regular since 2021)"
                          />
                        </div>
                        <div className="mt-3 flex justify-end">
                          <Button variant="outline" type="button" onClick={() => removeCommunityNote(idx)}>
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="md:col-span-2 mt-4 rounded-2xl border border-orange-100 bg-white/70 p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">Community photos</div>
                    <Button variant="outline" type="button" onClick={addCommunityShot}>
                      Add photo
                    </Button>
                  </div>
                  <div className="mt-3 space-y-3">
                    {(cafeForm.showcaseCommunityShots || []).length === 0 && (
                      <div className="text-xs text-slate-500">Upload or paste image URLs for the gallery.</div>
                    )}
                    {(cafeForm.showcaseCommunityShots || []).map((shot, idx) => (
                      <div key={`shot-${idx}`} className="rounded-2xl border border-slate-200 bg-white/90 p-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <Input
                            value={shot}
                            onChange={(e) => updateCommunityShot(idx, e.target.value)}
                            placeholder="Image URL"
                          />
                          <div className="space-y-2">
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) =>
                                uploadCafeImage(
                                  e.target.files?.[0],
                                  (url) => updateCommunityShot(idx, url),
                                  setShowcaseUploading
                                )
                              }
                              className="text-sm text-slate-600"
                            />
                            {showcaseUploading && (
                              <div className="text-xs text-slate-500">Uploading image...</div>
                            )}
                          </div>
                        </div>
                        <div className="mt-3 flex justify-end">
                          <Button variant="outline" type="button" onClick={() => removeCommunityShot(idx)}>
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="md:col-span-2">
                  <Button className="w-full" type="submit" disabled={cafeLoading || isCafeAssetUploading}>
                    {cafeLoading ? "Saving..." : isCafeAssetUploading ? "Wait for uploads..." : "Save branding"}
                  </Button>
                </div>
                  </form>
                )}

                {cafeError && <div className="mt-3 text-red-700 font-semibold">{cafeError}</div>}
                {cafeSuccess && <div className="mt-3 text-emerald-700 font-semibold">{cafeSuccess}</div>}
              </>
            )}
          </CardContent>
        </Card>

        <Card className="border border-emerald-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Non-smoking gallery"
              description="Upload photos for the website&apos;s non-smoking section and publish them separately from branding."
              actions={<div className="text-sm font-semibold text-emerald-700">{nonSmokingShots.length} image{nonSmokingShots.length === 1 ? "" : "s"}</div>}
              collapsed={collapsedSections.nonSmoking}
              onToggle={() => toggleSection("nonSmoking")}
            />

            {!collapsedSections.nonSmoking && (
              <>
                <div className="mt-5 grid gap-4 md:grid-cols-[1.2fr_0.8fr]">
              <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4">
                <div className="text-sm font-semibold text-slate-900">Upload images</div>
                <div className="mt-1 text-xs text-slate-500">Select one or more photos. They will be uploaded first, then saved to the website gallery.</div>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => {
                    uploadNonSmokingFiles(e.target.files);
                    e.target.value = "";
                  }}
                  className="mt-4 block w-full text-sm text-slate-600"
                />
                <div className="mt-4 text-sm font-semibold text-slate-900">Add image URL</div>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={nonSmokingUrlInput}
                    onChange={(e) => setNonSmokingUrlInput(e.target.value)}
                    placeholder="https://..."
                  />
                  <Button type="button" variant="outline" onClick={addNonSmokingUrl}>
                    Add URL
                  </Button>
                </div>
                {nonSmokingUploading && <div className="mt-3 text-xs text-slate-500">Uploading non-smoking images...</div>}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-sm font-semibold text-slate-900">Publish gallery</div>
                <div className="mt-1 text-xs text-slate-500">After uploads finish, save this gallery to update the website.</div>
                <Button
                  className="mt-4 w-full"
                  type="button"
                  onClick={saveNonSmokingGallery}
                  disabled={nonSmokingSaving || nonSmokingUploading}
                >
                  {nonSmokingSaving ? "Saving gallery..." : nonSmokingUploading ? "Wait for uploads..." : "Save non-smoking gallery"}
                </Button>
              </div>
                </div>
                
                <div className="mt-5">
                  {nonSmokingShots.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-sm text-slate-500">
                      No non-smoking images added yet.
                    </div>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      {nonSmokingShots.map((shot, idx) => (
                        <div key={`${shot}-${idx}`} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                          <div className="relative h-40 overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={shot} alt={`Non-smoking preview ${idx + 1}`} className="h-full w-full object-cover" />
                          </div>
                          <div className="mt-3 break-all text-xs text-slate-500">{shot}</div>
                          <Button className="mt-3 w-full" variant="outline" type="button" onClick={() => removeNonSmokingShot(idx)}>
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {nonSmokingError && <div className="mt-4 text-red-700 font-semibold">{nonSmokingError}</div>}
                {nonSmokingSuccess && <div className="mt-4 text-emerald-700 font-semibold">{nonSmokingSuccess}</div>}
              </>
            )}
          </CardContent>
        </Card>

        <Card id="admin-cigarettes" className="border border-amber-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Cigarettes counter"
              description="Manual counter sales only. Cigarette categories are hidden from the QR menu."
              actions={(
                <div className="text-sm font-semibold text-amber-800">
                  Categories: {resolveCigaretteCategories(cafeForm).join(", ")}
                </div>
              )}
              collapsed={collapsedSections.cigarettes}
              onToggle={() => toggleSection("cigarettes")}
            />

            {!collapsedSections.cigarettes && (
              <div className="mt-4 space-y-4">
                <div className="rounded-2xl border border-amber-100 bg-amber-50/50 p-4">
                  <div className="font-semibold text-slate-900">Cigarette menu categories</div>
                  <p className="mt-1 text-xs text-slate-600">
                    Items in these categories are sold at the counter only (default: Cigarettes).
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(cafeForm.cigaretteCategories || []).length === 0 ? (
                      <span className="rounded-full border border-amber-200 bg-white px-3 py-1 text-xs font-semibold text-amber-900">
                        Using default: Cigarettes
                      </span>
                    ) : (
                      (cafeForm.cigaretteCategories || []).map((name) => (
                        <button
                          key={name}
                          type="button"
                          className="rounded-full border border-amber-200 bg-white px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                          onClick={() => {
                            const next = (cafeForm.cigaretteCategories || []).filter((c) => c !== name);
                            saveQuickOrderFields({ cigaretteCategories: next });
                          }}
                        >
                          {name} ×
                        </button>
                      ))
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Input
                      placeholder="Add category name"
                      value={newCigaretteCategoryName}
                      onChange={(e) => setNewCigaretteCategoryName(e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        const name = String(newCigaretteCategoryName || "").trim();
                        if (!name) return;
                        const existing = cafeForm.cigaretteCategories || [];
                        if (existing.some((c) => c.toLowerCase() === name.toLowerCase())) {
                          setNewCigaretteCategoryName("");
                          return;
                        }
                        saveQuickOrderFields({ cigaretteCategories: [...existing, name] });
                        setNewCigaretteCategoryName("");
                      }}
                    >
                      Add category
                    </Button>
                  </div>
                </div>

                <div className="rounded-2xl border border-amber-100 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">Cigarette menu items</div>
                      <div className="text-xs text-slate-500">Add new cigarette items or update prices directly here.</div>
                    </div>
                    <div className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">
                      {cigaretteMenuItems.length} item{cigaretteMenuItems.length === 1 ? "" : "s"}
                    </div>
                  </div>

                  <div className="mb-4 grid gap-3 md:grid-cols-[1.2fr_0.7fr_0.8fr_auto]">
                    <Input
                      placeholder="Cigarette name"
                      value={newCigaretteItemName}
                      onChange={(e) => setNewCigaretteItemName(e.target.value)}
                    />
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Price"
                      value={newCigaretteItemPrice}
                      onChange={(e) => setNewCigaretteItemPrice(e.target.value)}
                    />
                    <select
                      className="w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      value={newCigaretteItemCategory}
                      onChange={(e) => setNewCigaretteItemCategory(e.target.value)}
                    >
                      {resolveCigaretteCategories(cafeForm).map((categoryName) => (
                        <option key={categoryName} value={categoryName}>{categoryName}</option>
                      ))}
                    </select>
                    <Button type="button" onClick={addCigaretteItem} disabled={loading}>
                      Add item
                    </Button>
                  </div>

                  {cigaretteMenuItems.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                      No cigarette menu items yet. Add one above to make it available for counter sales.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {cigaretteMenuItems.map((item) => {
                        const draftValue = cigarettePriceDrafts[item._id] ?? String(item.price ?? "");
                        return (
                          <div key={item._id} className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold text-slate-900">{item.name}</div>
                              <div className="text-xs text-slate-500">{item.category}</div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                className="w-28"
                                value={draftValue}
                                onChange={(e) =>
                                  setCigarettePriceDrafts((prev) => ({ ...prev, [item._id]: e.target.value }))
                                }
                              />
                              <Button type="button" variant="outline" onClick={() => updateCigarettePrice(item)} disabled={loading}>
                                Save price
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {tablesCafeId ? (
                  <div className="space-y-6">
                    <KitchenStocksPanel
                      cafeId={tablesCafeId}
                      token={getToken()}
                      canManagePrincipal
                      variant="admin"
                    />
                    <CigarettePanel
                      cafeId={tablesCafeId}
                      token={getToken()}
                      cafeInfo={cafeInfo || cafeForm}
                      canCreate
                      canMarkPaid
                      canManagePrincipal
                      canResetPrincipal
                      variant="admin"
                    />
                  </div>
                ) : (
                  <div className="text-sm text-slate-600">Select a cafe to manage cigarette orders.</div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card id="admin-live-orders" className="border border-orange-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Live orders"
              description={<>Track customer orders in real time. Socket: <span className="font-semibold">{ordersSocket}</span></>}
              actions={(
                <>
                  <Button variant="outline" onClick={toggleCustomerDirectory} disabled={!tablesCafeId || customerDirectoryLoading}>
                    {customerDirectoryOpen ? "Hide customers" : "Show customers"}
                  </Button>
                  <Button variant="outline" onClick={exportCustomerDirectory} disabled={!tablesCafeId || customerDirectoryLoading}>
                    Export customers
                  </Button>
                  <Button variant="outline" onClick={loadOrders} disabled={ordersLoading || !tablesCafeId}>
                    Refresh orders
                  </Button>
                  <Link
                    href="/admin/history"
                    className="inline-flex items-center justify-center rounded-full border border-orange-200 bg-white px-4 py-2 text-sm font-semibold text-orange-800 shadow-sm hover:bg-orange-50"
                  >
                    History
                  </Link>
                </>
              )}
              collapsed={collapsedSections.liveOrders}
              onToggle={() => toggleSection("liveOrders")}
            />

            {!collapsedSections.liveOrders && (
              <>
            {ordersError && <div className="mt-3 text-red-700 font-semibold">{ordersError}</div>}
            {customerDirectoryError && <div className="mt-3 text-red-700 font-semibold">{customerDirectoryError}</div>}

            {customerDirectoryOpen && (
              <div className="mt-4 rounded-2xl border border-orange-100 bg-orange-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">Customers</div>
                    <div className="mt-1 text-sm text-slate-600">
                      Names and mobile numbers collected from this cafe&apos;s order history.
                    </div>
                  </div>
                  <div className="text-sm font-semibold text-slate-700">
                    {customerDirectory.length} customer{customerDirectory.length === 1 ? "" : "s"}
                  </div>
                </div>

                {customerDirectoryLoading ? (
                  <div className="mt-4 text-sm text-slate-600">Loading customers...</div>
                ) : customerDirectory.length === 0 ? (
                  <div className="mt-4 text-sm text-slate-600">No customer details found yet.</div>
                ) : (
                  <div className="mt-4 overflow-x-auto rounded-2xl border border-white/80 bg-white">
                    <table className="w-full min-w-[420px] text-sm text-slate-700">
                      <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Customer name</th>
                          <th className="px-4 py-3">Mobile number</th>
                        </tr>
                      </thead>
                      <tbody>
                        {customerDirectory.map((customer, idx) => (
                          <tr key={`${customer.phone}-${customer.name}-${idx}`} className="border-t border-slate-100">
                            <td className="px-4 py-3 font-medium text-slate-900">{customer.name}</td>
                            <td className="px-4 py-3">{customer.phone}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tablesCafeId ? (
              orders.length === 0 && !ordersLoading ? (
                <div className="mt-4 text-sm text-gray-600">No orders yet.</div>
              ) : (
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {orders.map((order) => (
                    <div key={order._id} className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-slate-900">Table {order.tableNumber}</div>
                        <div className="px-2 py-1 rounded-full text-[11px] font-semibold border bg-orange-50 text-orange-700 border-orange-200">
                          {order.status}
                        </div>
                      </div>
                      <div className="mt-2 text-xs text-gray-500">Order #{order._id.slice(-6)}</div>
                      <div className="mt-3 text-sm text-slate-700">
                        {order.items?.slice(0, 2).map((it, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span>{it.name} x {it.qty}</span>
                            <span>â‚¹{(it.price * it.qty).toFixed(2)}</span>
                          </div>
                        ))}
                        {order.items?.length > 2 && (
                          <div className="text-xs text-gray-500 mt-1">+{order.items.length - 2} more items</div>
                        )}
                      </div>
                      <div className="mt-2 text-xs font-semibold text-slate-600">
                        Accepted-at: {formatOrderAcceptedAt(order)} | Served-at: {formatOrderServedAt(order)}
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-600">
                        Accept-Serve: {formatOrderAcceptToServe(order)}
                      </div>
                      <div className="mt-3 font-semibold text-slate-900">Total â‚¹{Number(order.totalAmount || 0).toFixed(2)}</div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="mt-4 text-sm text-gray-600">Provide a cafeId to view orders.</div>
            )}
              </>
            )}
          </CardContent>
        </Card>

        <Card id="admin-tables" className="border border-orange-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Table QR codes"
              description="One QR per table, generated in the browser. Links use your public ordering URL under Cafe branding, then env, then this origin."
              actions={(
                <>
                  <Button variant="outline" onClick={deleteAllTables} disabled={tablesLoading || !tablesCafeId}>
                    Delete all QRs
                  </Button>
                  <Button variant="outline" onClick={loadTables} disabled={tablesLoading || !tablesCafeId}>
                    Refresh tables
                  </Button>
                </>
              )}
              collapsed={collapsedSections.tables}
              onToggle={() => toggleSection("tables")}
            />

            {!collapsedSections.tables && (
              <>
            <form
              className="mt-4 flex flex-wrap items-center gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                generateTables();
              }}
            >
              <Input
                value={tableCount}
                onChange={(e) => setTableCount(e.target.value)}
                placeholder="Number of tables (optional)"
                type="number"
                min={1}
              />
              <div className="text-xs text-gray-500">
                Leave empty to use the cafe's saved number of tables.
              </div>
              <Button variant="outline" type="submit" disabled={tablesLoading}>
                Save seats & generate
              </Button>
            </form>

            {tableError && <div className="mt-3 text-red-700 font-semibold">{tableError}</div>}

            <form className="mt-4 flex flex-wrap items-center gap-3" onSubmit={addTableManual}>
              <Input
                value={manualTableNumber}
                onChange={(e) => setManualTableNumber(e.target.value)}
                placeholder="Add single table number"
                type="number"
                min={1}
              />
              <Button variant="outline" type="submit" disabled={manualTableLoading}>
                {manualTableLoading ? "Adding..." : "Add table"}
              </Button>
              {manualTableError && <div className="text-red-700 font-semibold">{manualTableError}</div>}
              {manualTableSuccess && <div className="text-emerald-700 font-semibold">{manualTableSuccess}</div>}
            </form>

            {tablesCafeId ? (
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {tables.map((table) => {
                  const tokenParam = table.tableToken ? `&t=${table.tableToken}` : "";
                  const tableUrl = `${effectiveCustomerBase}/${tablesCafeId}?table=${table.tableNumber}${tokenParam}`;
                  const brandedPngUrl = qrApiBaseUrl
                    ? `${qrApiBaseUrl}/api/qr/table?cafeId=${encodeURIComponent(
                        tablesCafeId
                      )}&tableNumber=${encodeURIComponent(
                        table.tableNumber
                      )}&baseUrl=${encodeURIComponent(effectiveCustomerBase)}&size=512`
                    : "";
                  const statusLabel = table.status === "reserved" ? "Reserved" : "Free";
                  const statusClass =
                    table.status === "reserved"
                      ? "bg-orange-50 text-orange-700 border-orange-200"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200";
                  return (
                    <div key={table._id} className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-slate-900">Table {table.tableNumber}</div>
                        <div className={`px-2 py-1 rounded-full text-[11px] font-semibold border ${statusClass}`}>{statusLabel}</div>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs text-gray-500">
                        <a className="font-semibold text-orange-600" href={tableUrl} target="_blank" rel="noreferrer">
                          Open
                        </a>
                        <span>{table.status || "free"}</span>
                      </div>
                      <div className="mt-3 flex items-center justify-center">
                        <TableQrCode
                          value={tableUrl}
                          size={160}
                          downloadFileName={`table-${table.tableNumber}-qr.png`}
                          brandedPngUrl={brandedPngUrl}
                        />
                      </div>
                      <div className="mt-3 text-xs text-gray-500 break-all">{tableUrl}</div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          onClick={() => deleteTable(table._id, table.tableNumber)}
                          disabled={tablesLoading}
                        >
                          Delete seat
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mt-4 text-sm text-gray-600">
                Provide a cafeId to load table QR codes.
              </div>
            )}
              </>
            )}
          </CardContent>
        </Card>

        <Card id="admin-staff-create" className="border border-orange-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Create staff account"
              description="Add chef, waiter, or admin accounts for your cafe. Super admins must provide a cafeId."
              collapsed={collapsedSections.staffCreate}
              onToggle={() => toggleSection("staffCreate")}
            />

            {!collapsedSections.staffCreate && (
              <>
            <form className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3" onSubmit={createStaff}>
              <Input
                value={staffUsername}
                onChange={(e) => setStaffUsername(e.target.value)}
                placeholder="Username"
              />
              <Input
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="Email (optional)"
                type="email"
              />
              <Input
                value={staffPassword}
                onChange={(e) => setStaffPassword(e.target.value)}
                placeholder="Password"
                type="password"
                required
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value)}
                className="w-full rounded-lg border border-orange-200 px-3 py-2 text-sm text-slate-900"
              >
                <option value="kitchen">Chef (Kitchen)</option>
                <option value="staff">Waiter/Staff</option>
                <option value="cafe_admin">Admin</option>
              </select>
              <div className="md:col-span-2">
                <Button className="w-full" type="submit" disabled={staffLoading}>
                  {staffLoading ? "Creating..." : "Create staff account"}
                </Button>
              </div>
            </form>

            {staffError && <div className="mt-3 text-red-700 font-semibold">{staffError}</div>}
            {staffSuccess && <div className="mt-3 text-emerald-700 font-semibold">{staffSuccess}</div>}
              </>
            )}
          </CardContent>
        </Card>

        <Card id="admin-staff-list" className="border border-orange-100 shadow-xl">
          <CardContent>
            <SectionHeader
              title="Staff accounts"
              description="Manage chef, waiter, and admin accounts."
              actions={(
                <Button variant="outline" onClick={loadStaff} disabled={staffListLoading || !staffCafeId}>
                  Refresh staff
                </Button>
              )}
              collapsed={collapsedSections.staffList}
              onToggle={() => toggleSection("staffList")}
            />

            {!collapsedSections.staffList && (
              <>
            {staffListError && <div className="mt-3 text-red-700 font-semibold">{staffListError}</div>}

            {staffCafeId ? (
              staffList.length === 0 && !staffListLoading ? (
                <div className="mt-4 text-sm text-gray-600">No staff accounts yet.</div>
              ) : (
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {staffList.map((staff) => (
                    <div key={staff.id} className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-slate-900">{staff.username || staff.email}</div>
                          <div className="text-xs text-slate-500">{staff.email || "No email"}</div>
                        </div>
                        <div className="text-xs font-semibold uppercase tracking-wide text-orange-600">
                          {staff.role === "kitchen" ? "Chef" : staff.role === "staff" ? "Waiter" : "Admin"}
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => resetStaffPassword(staff.id)} disabled={staffListLoading}>
                          Reset password
                        </Button>
                        <Button variant="outline" onClick={() => deleteStaff(staff.id)} disabled={staffListLoading}>
                          Delete
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="mt-4 text-sm text-gray-600">Provide a cafeId to manage staff.</div>
            )}
              </>
            )}
          </CardContent>
        </Card>

        {error && <div className="text-red-700 font-semibold">{error}</div>}

        <div id="admin-menu-editor" className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.05fr] gap-6">
          <Card id="admin-menu-create" className="border border-orange-100 shadow-xl">
            <CardContent>
              <SectionHeader
                title="Add new item"
                description="Create menu items or use CSV upload tools for this cafe."
                collapsed={collapsedSections.menuCreate}
                onToggle={() => toggleSection("menuCreate")}
              />

              {!collapsedSections.menuCreate && (
                <>
              <div className="mb-6 rounded-2xl border border-orange-100 bg-white/80 p-4">
                <div className="text-sm font-bold text-slate-900">Bulk upload menu (CSV / Excel)</div>
                <div className="mt-1 text-xs text-slate-500">
                  Columns: name, price, category, description, type, image, isSpecial, isAvailable (.csv, .xlsx, .xls)
                </div>
                <form className="mt-3 flex flex-wrap items-center gap-3" onSubmit={uploadMenuCsv}>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                    onChange={(e) => handleCsvFileChange(e.target.files?.[0] || null)}
                    className="text-sm text-slate-600"
                  />
                  <Button variant="outline" type="submit" disabled={csvUploading}>
                    {csvUploading ? "Uploading..." : "Upload CSV"}
                  </Button>
                  <Button variant="outline" type="button" onClick={downloadCsvTemplate}>
                    Download template
                  </Button>
                  {csvError && <div className="text-sm font-semibold text-red-700">{csvError}</div>}
                  {csvSuccess && <div className="text-sm font-semibold text-emerald-700">{csvSuccess}</div>}
                </form>
                {csvErrors.length > 0 && (
                  <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                    <div className="font-semibold">Rows skipped:</div>
                    <ul className="mt-2 space-y-1">
                      {csvErrors.map((e, idx) => (
                        <li key={`${e.row}-${idx}`}>Line {e.row}: {e.message}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {csvPreviewErrors.length > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <div className="font-semibold">Preview warnings:</div>
                    <ul className="mt-2 space-y-1">
                      {csvPreviewErrors.slice(0, 10).map((e, idx) => (
                        <li key={`${e.row}-${idx}`}>Line {e.row}: {e.message}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {csvPreviewLoading && (
                  <div className="mt-4 text-xs text-slate-500">Generating preview...</div>
                )}
                {csvPreview.length > 0 && !csvPreviewLoading && (
                  <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-3">
                    <div className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                      Preview ({csvPreview.length} rows)
                    </div>
                    <div className="mt-3 overflow-auto">
                      <table className="w-full text-xs text-slate-700">
                        <thead>
                          <tr className="text-left text-[11px] uppercase tracking-widest text-slate-400">
                            <th className="py-2 pr-3">Name</th>
                            <th className="py-2 pr-3">Price</th>
                            <th className="py-2 pr-3">Category</th>
                            <th className="py-2 pr-3">Type</th>
                            <th className="py-2 pr-3">Image</th>
                          </tr>
                        </thead>
                        <tbody>
                          {csvPreview.map((row, idx) => (
                            <tr key={`${row.name}-${idx}`} className="border-t border-slate-100">
                              <td className="py-2 pr-3 font-semibold">{row.name || "-"}</td>
                              <td className="py-2 pr-3">{row.price || "-"}</td>
                              <td className="py-2 pr-3">{row.category || "-"}</td>
                              <td className="py-2 pr-3">{row.type || "-"}</td>
                              <td className="py-2 pr-3">
                                {row.image ? (
                                  <Image
                                    src={row.image}
                                    alt={row.name || "Preview"}
                                    width={40}
                                    height={40}
                                    unoptimized
                                    className="h-10 w-10 rounded-lg object-cover"
                                  />
                                ) : (
                                  "-"
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button variant="outline" type="button" onClick={deleteAllMenuItems} disabled={loading}>
                    Delete all menu items
                  </Button>
                  <span className="text-xs text-slate-500">This removes every item for this cafe.</span>
                </div>
              </div>
              <form onSubmit={createItem} className="grid grid-cols-1 gap-3">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" required />
                <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Price" type="number" required />
                <div className="space-y-2">
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/60"
                  >
                    {menuCategories.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                    <option value="__custom__">Custom category</option>
                  </select>
                  <Input
                    value={customCategory}
                    onChange={(e) => {
                      setCustomCategory(e.target.value);
                      setCategory("__custom__");
                    }}
                    placeholder="Add a new category (e.g., Healthy Bowls)"
                  />
                  <div className="text-xs text-slate-500">Pick from the list or type a new category.</div>
                </div>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  className="w-full rounded-lg border border-orange-200 px-3 py-2 text-sm text-slate-900"
                >
                  <option value="veg">Veg</option>
                  <option value="non-veg">Non-veg</option>
                  <option value="customer-insights">Customer Insights</option>
                </select>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={isSpecial} onChange={(e) => setIsSpecial(e.target.checked)} />
                  Mark as Today&apos;s Special
                </label>
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" rows={3} />
                <div className="space-y-2">
                  <Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="Image URL (optional)" />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => uploadImage(e.target.files?.[0])}
                    className="text-sm text-slate-600"
                  />
                  {imageUploading && <div className="text-xs text-slate-500">Uploading...</div>}
                </div>
                <Button className="w-full" type="submit" disabled={loading}>
                  {loading ? "Saving..." : "Create item"}
                </Button>
              </form>
                </>
              )}
            </CardContent>
          </Card>

          <Card id="admin-menu-items" className="border border-orange-100 shadow-xl">
            <CardContent>
              <SectionHeader
                title="Items"
                description={`Showing ${visibleItems.length} of ${items.length} items.`}
                actions={(
                  <div className="w-full max-w-sm">
                    <Input
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Search menu items"
                    />
                  </div>
                )}
                collapsed={collapsedSections.menuItems}
                onToggle={() => toggleSection("menuItems")}
              />

              {!collapsedSections.menuItems && (
                <div className="mt-4 space-y-4">
            {visibleItems.map((it) => {
              const editing = editingId === it._id;
              return (
                <Card key={it._id} className="border border-orange-100 shadow-lg">
                  <CardContent>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-extrabold text-lg text-slate-900">{it.name}</div>
                        <div className="text-sm text-slate-600">{it.category} - {it.type}</div>
                        {it.isSpecial && (
                          <div className="mt-1 inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                            Today&apos;s Special
                          </div>
                        )}
                      </div>
                      <div className={`px-3 py-1 rounded-full text-xs font-semibold border ${it.isAvailable ? "bg-green-50 text-green-700 border-green-200" : "bg-gray-100 text-gray-700 border-gray-200"}`}>
                        {it.isAvailable ? "Available" : "Unavailable"}
                      </div>
                    </div>

                    {editing ? (
                      <div className="mt-4 space-y-2">
                        <Input value={editForm.name} onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))} placeholder="Name" />
                        <Input value={editForm.price} onChange={(e) => setEditForm((p) => ({ ...p, price: e.target.value }))} placeholder="Price" type="number" />
                        <div className="space-y-2">
                          <select
                            value={menuCategories.includes(editForm.category) ? editForm.category : "__custom__"}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditForm((p) => ({ ...p, category: val === "__custom__" ? p.category : val }));
                            }}
                            className="w-full rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-orange-300/60"
                          >
                            {menuCategories.map((cat) => (
                              <option key={cat} value={cat}>{cat}</option>
                            ))}
                            <option value="__custom__">Custom category</option>
                          </select>
                          <Input
                            value={editForm.category}
                            onChange={(e) => setEditForm((p) => ({ ...p, category: e.target.value }))}
                            placeholder="Custom category"
                          />
                          <div className="text-xs text-slate-500">Pick from the list or type a new category.</div>
                        </div>
                        <select
                          value={editForm.type}
                          onChange={(e) => setEditForm((p) => ({ ...p, type: e.target.value }))}
                          className="w-full rounded-lg border border-orange-200 px-3 py-2 text-sm text-slate-900"
                        >
                          <option value="veg">Veg</option>
                          <option value="non-veg">Non-veg</option>
                          <option value="customer-insights">Customer Insights</option>
                        </select>
                        <label className="flex items-center gap-2 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={editForm.isSpecial}
                            onChange={(e) => setEditForm((p) => ({ ...p, isSpecial: e.target.checked }))}
                          />
                          Today&apos;s Special
                        </label>
                        <Input value={editForm.image} onChange={(e) => setEditForm((p) => ({ ...p, image: e.target.value }))} placeholder="Image URL" />
                        <Textarea value={editForm.description} onChange={(e) => setEditForm((p) => ({ ...p, description: e.target.value }))} placeholder="Description" rows={3} />
                        <div className="flex gap-2">
                          <Button onClick={saveEdit} disabled={loading}>Save</Button>
                          <Button variant="outline" onClick={cancelEdit} disabled={loading}>Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="mt-3 text-sm text-slate-700">{it.description || <span className="text-slate-500">No description</span>}</div>
                        <div className="mt-3 font-extrabold text-slate-900">INR {Number(it.price || 0).toFixed(2)}</div>
                        {it.image && (
                          <div className="mt-3">
                            <Image
                              src={it.image}
                              alt={it.name}
                              width={640}
                              height={224}
                              unoptimized
                              className="h-28 w-full rounded-xl object-cover border border-orange-100"
                            />
                          </div>
                        )}
                      </>
                    )}

                    {!editing && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => toggleAvailability(it._id)} disabled={loading}>
                          {it.isAvailable ? "Mark unavailable" : "Mark available"}
                        </Button>
                        <Button variant="outline" onClick={() => startEdit(it)} disabled={loading}>Edit</Button>
                        <Button variant="outline" onClick={() => deleteItem(it._id)} disabled={loading}>Delete</Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}

            {!loading && items.length === 0 && (
              <div className="text-gray-700">No menu items yet.</div>
            )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
    </StaffShell>
  );
}
