const mongoose = require("mongoose");
const Order = require("../models/Order");
const Table = require("../models/Table");
const Cafe = require("../models/Cafe");
const MenuItem = require("../models/MenuItem");
const { emitCafeEvent } = require("../realtime/socket");
const { canAccessCafe, forbiddenTenant } = require("../utils/tenant");
const { computeOrderTotals } = require("../utils/pricing");
const { haversineMeters } = require("../utils/geo");
const { verifyTableToken } = require("../utils/tableToken");
const {
  upsertCustomerFromOrder,
  signCustomerCookie,
  getCurrentCustomer,
} = require("../controllers/customerController");
const { isValidPhone, normalizePhone } = require("../utils/phone");
const {
  attachOrderToSession,
  getTrackedOrderIds,
  upsertSessionState,
} = require("../services/sessionStore");
const {
  buildCigaretteCategorySet,
  isCigaretteMenuItem,
  partitionResolvedItemsByType,
} = require("../utils/cigarettes");
const { assertNoOperatorKeys, toValidObjectId } = require("../utils/security");

const inFlightOrderUpdates = new Set();
const {
  getLastDailyResetAt,
  getTableSessionCutoff,
} = require("../services/tableResetService");
const {
  deductFromCigaretteBalances,
} = require("../services/cigaretteBalanceService");
const {
  deductFromKitchenBalances,
  deductKitchenStockForOrder,
} = require("../services/kitchenStockService");

function normalizePaymentMode(value, fallback = "cash") {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  const paymentValue = normalized || fallback;
  if (!["cash", "upi"].includes(paymentValue)) {
    throw new Error("paymentMode must be 'cash' or 'upi'");
  }
  return paymentValue;
}

async function findTableForCafe(tableNumber, cafe) {
  const parsed = Number(tableNumber);
  if (!Number.isInteger(parsed) || parsed < 1) {
    const error = new Error("tableNumber must be a whole number starting at 1");
    error.status = 400;
    throw error;
  }

  const table = await Table.findOne({
    cafeId: cafe?._id,
    tableNumber: parsed,
    isActive: true,
  })
    .select("tableNumber status sessionResetAt isActive")
    .lean();
  if (!table) {
    const error = new Error("tableNumber does not refer to an active table");
    error.status = 400;
    throw error;
  }
  return { tableNumber: parsed, table };
}

async function validateTableNumberForCafe(tableNumber, cafe) {
  const { tableNumber: parsed } = await findTableForCafe(tableNumber, cafe);
  return parsed;
}

function getCigaretteSalePrice(menuItem) {
  const name = String(menuItem?.name || "").trim().toLowerCase();
  if (name === "advance") return 30;
  if (name === "american") return 25;
  return Number(menuItem?.price || 0);
}

async function resolveOrderItems(cafeId, items, { allowUnavailable = false } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    const error = new Error("items[] is required");
    error.status = 400;
    throw error;
  }

  const normalizedLines = items.map((line) => {
    const menuItemId = line?.menuItemId;
    const qty = Number(line?.qty);
    return { menuItemId, qty };
  });

  for (const line of normalizedLines) {
    if (!line.menuItemId) {
      const error = new Error("Each item must include menuItemId");
      error.status = 400;
      throw error;
    }
    if (!line.qty || line.qty < 1) {
      const error = new Error("Each item must have qty >= 1");
      error.status = 400;
      throw error;
    }
  }

  const menuIds = normalizedLines.map((line) => line.menuItemId);
  const uniqueMenuIdCount = new Set(menuIds.map(String)).size;
  const menuQuery = {
    _id: { $in: menuIds },
    cafeId,
  };
  if (!allowUnavailable) {
    menuQuery.isAvailable = true;
  }

  const menuDocs = await MenuItem.find(menuQuery)
    .select("_id name price isAvailable category costPrice stockQty principalAmount profitAmount remainingAmount profitPerPiece")
    .lean();

  const menuMap = new Map(menuDocs.map((doc) => [String(doc._id), doc]));
  if (menuMap.size !== uniqueMenuIdCount) {
    const error = new Error("One or more items are unavailable or do not belong to this cafe");
    error.status = 400;
    throw error;
  }

  const resolvedItems = [];
  let lineSubtotal = 0;

  for (const line of normalizedLines) {
    const menuDoc = menuMap.get(String(line.menuItemId));
    if (!menuDoc) {
      const error = new Error("One or more items are unavailable or do not belong to this cafe");
      error.status = 400;
      throw error;
    }

    const unitPrice = getCigaretteSalePrice(menuDoc);
    lineSubtotal += unitPrice * line.qty;
    resolvedItems.push({
      menuItemId: menuDoc._id,
      name: menuDoc.name,
      category: String(menuDoc.category || ""),
      price: unitPrice,
      costPrice: Number(menuDoc.costPrice || (Number(menuDoc.stockQty) ? Number(menuDoc.principalAmount || 0) / Number(menuDoc.stockQty) : 0)),
      principalPerPiece: Number(menuDoc.costPrice || (Number(menuDoc.stockQty) ? Number(menuDoc.principalAmount || 0) / Number(menuDoc.stockQty) : menuDoc.principalAmount || 0)),
      profitPerPiece: Number(menuDoc.profitPerPiece ?? (unitPrice - Number(menuDoc.costPrice || 0))),
      qty: line.qty,
    });
  }

  return { resolvedItems, lineSubtotal, menuMap };
}

async function buildResolvedOrderPayload(cafeId, items, { allowUnavailable = false } = {}) {
  const [cafe, { resolvedItems, lineSubtotal, menuMap }] = await Promise.all([
    Cafe.findById(cafeId).lean(),
    resolveOrderItems(cafeId, items, { allowUnavailable }),
  ]);
  if (!cafe) {
    const error = new Error("Cafe not found");
    error.status = 404;
    throw error;
  }
  const { subtotalAmount, discountAmount, taxAmount, totalAmount } = computeOrderTotals(cafe, lineSubtotal);
  const principalAmount = resolvedItems.reduce((sum, item) => sum + Number(item.principalPerPiece || 0) * Number(item.qty || 0), 0);
  const profitAmount = resolvedItems.reduce((sum, item) => sum + Number(item.profitPerPiece || 0) * Number(item.qty || 0), 0);

  return {
    cafe,
    resolvedItems,
    menuMap,
    cigaretteCategorySet: buildCigaretteCategorySet(cafe),
    subtotalAmount,
    discountAmount,
    taxAmount,
    totalAmount,
    principalAmount: Number(principalAmount.toFixed(2)),
    profitAmount: Number(profitAmount.toFixed(2)),
  };
}

function buildCustomerOrderOwnershipQuery({ sessionId, customerId, visitId }) {
  const ownership = [];
  if (sessionId) ownership.push({ sessionId });
  if (customerId) ownership.push({ customerId });
  if (visitId) ownership.push({ visitId });
  return ownership;
}

function mergeOrderItems(existingItems, incomingItems) {
  const merged = [];
  const byKey = new Map();

  const pushItem = (item) => {
    const menuItemId = item?.menuItemId ? String(item.menuItemId) : "";
    const fallbackKey = `${String(item?.name || "").trim().toLowerCase()}::${Number(item?.price || 0)}`;
    const key = menuItemId || fallbackKey;
    const qty = Number(item?.qty || 0);
    if (!key || qty < 1) return;

    const found = byKey.get(key);
    if (found) {
      found.qty += qty;
      return;
    }

    const normalized = {
      menuItemId: item?.menuItemId || null,
      name: item?.name,
      category: String(item?.category || ""),
      price: Number(item?.price || 0),
      costPrice: Number(item?.costPrice || 0),
      principalPerPiece: Number(item?.principalPerPiece || 0),
      profitPerPiece: Number(item?.profitPerPiece || 0),
      qty,
    };
    merged.push(normalized);
    byKey.set(key, normalized);
  };

  for (const item of Array.isArray(existingItems) ? existingItems : []) pushItem(item);
  for (const item of Array.isArray(incomingItems) ? incomingItems : []) pushItem(item);

  return merged;
}

function sumOrderLineSubtotal(items) {
  return (Array.isArray(items) ? items : []).reduce(
    (sum, item) => sum + Number(item?.price || 0) * Number(item?.qty || 0),
    0
  );
}

async function decrementCigaretteBalances(cafeId, items) {
  const deduction = (Array.isArray(items) ? items : []).reduce((sum, line) => {
    const unitPrice = getCigaretteSalePrice(line);
    return sum + unitPrice * Number(line?.qty || 0);
  }, 0);
  if (deduction <= 0) return null;
  return deductFromCigaretteBalances(cafeId, deduction);
}

async function computePaidOrderCigaretteItems(cafeId, items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const menuIds = list.map((line) => line?.menuItemId).filter(Boolean);
  const [cafe, menuDocs] = await Promise.all([
    Cafe.findById(cafeId).select("cigaretteCategories").lean(),
    menuIds.length > 0
      ? MenuItem.find({ _id: { $in: menuIds }, cafeId }).select("_id category name price").lean()
      : Promise.resolve([]),
  ]);
  const categorySet = buildCigaretteCategorySet(cafe);
  const menuMap = new Map(menuDocs.map((doc) => [String(doc._id), doc]));
  const { cigaretteItems } = partitionResolvedItemsByType(list, menuMap, categorySet);
  return cigaretteItems;
}

function cigaretteAccounting(items) {
  return (Array.isArray(items) ? items : []).reduce((result, item) => {
    const qty = Number(item?.qty || 0);
    const principal = Number(item?.principalPerPiece ?? item?.costPrice ?? 0);
    const profit = Number(item?.profitPerPiece ?? (Number(item?.price || 0) - principal));
    result.principal += principal * qty;
    result.profit += profit * qty;
    return result;
  }, { principal: 0, profit: 0 });
}

function mergeOrderNotes(existingNotes, nextNotes) {
  const current = typeof existingNotes === "string" ? existingNotes.trim() : "";
  const incoming = typeof nextNotes === "string" ? nextNotes.trim() : "";
  if (!incoming) return current;
  if (!current) return incoming;
  if (current === incoming) return current;
  return `${current}\n${incoming}`;
}

function applyOrderStatusTiming(update, previousOrder = null) {
  const nextStatus = typeof update?.status === "string" ? update.status.trim().toLowerCase() : "";
  if (!nextStatus) return update;

  const prevStatus = String(previousOrder?.status || "").toLowerCase();
  const now = new Date();
  const existingAcceptedAt = previousOrder?.acceptedAt || update.acceptedAt || null;

  if (nextStatus === "pending") {
    update.acceptedAt = null;
    update.servedAt = null;
    update.acceptToServeMs = null;
    return update;
  }

  if (nextStatus === "accepted" && prevStatus !== "accepted") {
    update.acceptedAt = existingAcceptedAt || now;
    update.servedAt = null;
    update.acceptToServeMs = null;
    return update;
  }

  if (["preparing", "ready"].includes(nextStatus) && !existingAcceptedAt) {
    update.acceptedAt = now;
    update.servedAt = null;
    update.acceptToServeMs = null;
    return update;
  }

  if (nextStatus === "served" && prevStatus !== "served") {
    const acceptedAt = existingAcceptedAt || now;
    const servedAt = now;
    update.acceptedAt = acceptedAt;
    update.servedAt = servedAt;
    if (acceptedAt) {
      update.acceptToServeMs = Math.max(0, servedAt.getTime() - new Date(acceptedAt).getTime());
    } else {
      update.acceptToServeMs = null;
    }
  }

  return update;
}

const FOOD_ORDER_TYPE_FILTER = [
  { orderType: "food" },
  { orderType: { $exists: false } },
  { orderType: null },
];

async function getEffectiveTableSessionCutoff(cafeId, tableNumber, tableDoc = null) {
  if (tableDoc) {
    return getTableSessionCutoff(tableDoc);
  }
  const num = Number(tableNumber);
  if (!cafeId || !Number.isFinite(num) || num < 1) {
    return getLastDailyResetAt();
  }
  const table = await Table.findOne({ cafeId, tableNumber: num, isActive: true })
    .select("sessionResetAt")
    .lean();
  return getTableSessionCutoff(table);
}

async function findActiveTableFoodOrder(cafeId, tableNumber, { tableDoc = null } = {}) {
  if (!cafeId || !tableNumber) return null;
  const cutoff = await getEffectiveTableSessionCutoff(cafeId, tableNumber, tableDoc);
  return Order.findOne({
    cafeId,
    tableNumber: Number(tableNumber),
    orderType: { $ne: "cigarette" },
    status: { $nin: ["paid", "rejected"] },
    createdAt: { $gte: cutoff },
  }).sort({ createdAt: 1 });
}

function isSameCustomerForTableOrder(
  existingOrder,
  { phone = "", customerName = "", customerId = null, sessionId = "", visitId = "" } = {}
) {
  if (!existingOrder) return true;

  const existingPhone = normalizePhone(existingOrder.phone || "");
  const incomingPhone = normalizePhone(phone || "");
  if (existingPhone && incomingPhone) {
    return existingPhone === incomingPhone;
  }

  if (customerId && existingOrder.customerId && String(customerId) === String(existingOrder.customerId)) {
    return true;
  }

  const existingName = String(existingOrder.customerName || "").trim().toLowerCase();
  const incomingName = String(customerName || "").trim().toLowerCase();

  if (existingPhone && !incomingPhone) {
    return Boolean(existingName && incomingName && existingName === incomingName);
  }

  if (!existingPhone && incomingPhone) {
    if (existingName && incomingName) return existingName === incomingName;
    if (sessionId && existingOrder.sessionId && sessionId === existingOrder.sessionId) return true;
    if (visitId && existingOrder.visitId && visitId === existingOrder.visitId) return true;
    return false;
  }

  if (existingName && incomingName) {
    return existingName === incomingName;
  }

  if (sessionId && existingOrder.sessionId && sessionId === existingOrder.sessionId) return true;
  if (visitId && existingOrder.visitId && visitId === existingOrder.visitId) return true;
  return false;
}

async function syncTableStatusFromActiveOrders(cafeId, tableNumber, { tableDoc = null } = {}) {
  const num = Number(tableNumber);
  if (!cafeId || !Number.isFinite(num) || num < 1) return;
  const cutoff = await getEffectiveTableSessionCutoff(cafeId, num, tableDoc);
  const hasActive = await Order.exists({
    cafeId,
    tableNumber: num,
    status: { $nin: ["paid", "rejected"] },
    createdAt: { $gte: cutoff },
  });
  await Table.findOneAndUpdate(
    { cafeId, tableNumber: num },
    { $set: { status: hasActive ? "reserved" : "free" } }
  );
}

async function consolidateIntoActiveOrder({
  activeOrder,
  cafe,
  resolvedItems,
  notes = "",
  paymentMode,
  customerName,
  phone,
  customerId,
  visitId,
  sessionId,
  source,
  nextStatus,
  nextOrderType,
}) {
  const mergedItems = mergeOrderItems(activeOrder.items, resolvedItems);
  const {
    subtotalAmount,
    discountAmount,
    taxAmount,
    totalAmount,
  } = computeOrderTotals(cafe, sumOrderLineSubtotal(mergedItems));

  const principalAmount = mergedItems.reduce(
    (sum, item) => sum + Number(item.principalPerPiece || item.costPrice || 0) * Number(item.qty || 0),
    0
  );
  const profitAmount = mergedItems.reduce(
    (sum, item) =>
      sum +
      Number(item.profitPerPiece ?? (Number(item.price || 0) - Number(item.costPrice || 0))) *
        Number(item.qty || 0),
    0
  );

  if (visitId) activeOrder.visitId = visitId;
  if (sessionId) activeOrder.sessionId = sessionId;
  if (customerId) activeOrder.customerId = customerId;
  if (customerName && !activeOrder.customerName) activeOrder.customerName = customerName;
  if (phone && !activeOrder.phone) activeOrder.phone = phone;
  activeOrder.notes = mergeOrderNotes(activeOrder.notes, notes);
  activeOrder.items = mergedItems;
  activeOrder.subtotalAmount = subtotalAmount;
  activeOrder.discountAmount = discountAmount;
  activeOrder.taxAmount = taxAmount;
  activeOrder.totalAmount = totalAmount;
  activeOrder.principalAmount = Number(principalAmount.toFixed(2));
  activeOrder.profitAmount = Number(profitAmount.toFixed(2));
  if (paymentMode) activeOrder.paymentMode = paymentMode;
  if (source) activeOrder.source = source;
  if (nextOrderType === "food") activeOrder.orderType = "food";

  const currentStatus = String(activeOrder.status || "").toLowerCase();
  if (source === "qr") {
    activeOrder.status = "pending";
    activeOrder.acceptedAt = null;
    activeOrder.servedAt = null;
    activeOrder.acceptToServeMs = null;
    activeOrder.paidAt = null;
  } else if (["ready", "served"].includes(currentStatus)) {
    const targetStatus = nextStatus || "pending";
    activeOrder.status = targetStatus;
    if (targetStatus === "pending") {
      activeOrder.acceptedAt = null;
    }
    activeOrder.servedAt = null;
    activeOrder.acceptToServeMs = null;
    activeOrder.paidAt = null;
  }

  return activeOrder.save();
}

async function findActiveOrderForMerge({
  cafeId,
  tableNumber,
  sessionId,
  customerId,
  visitId,
  orderType = "food",
  tableDoc = null,
}) {
  const ownership = buildCustomerOrderOwnershipQuery({ sessionId, customerId, visitId });
  if (ownership.length === 0) return null;

  const kind = String(orderType || "food").toLowerCase() === "cigarette" ? "cigarette" : "food";
  const cutoff = await getEffectiveTableSessionCutoff(cafeId, tableNumber, tableDoc);

  return Order.findOne({
    cafeId,
    tableNumber: Number(tableNumber),
    status: { $nin: ["paid", "rejected"] },
    createdAt: { $gte: cutoff },
    $or: ownership,
    $and: [
      {
        $or:
          kind === "cigarette"
            ? [{ orderType: "cigarette" }]
            : FOOD_ORDER_TYPE_FILTER,
      },
    ],
  }).sort({ createdAt: 1 });
}

exports.listOrdersByTableVenue = async (req, res) => {
  const cafeId = process.env.DEFAULT_CAFE_ID;
  if (!cafeId) {
    return res.status(500).json({ message: "DEFAULT_CAFE_ID is not set on the server" });
  }
  req.params.cafeId = cafeId;
  return exports.listOrdersByTable(req, res);
};

exports.createOrder = async (req, res) => {
  try {
    const {
      cafeId,
      tableNumber,
      customerName,
      phone,
      items,
      notes,
      visitId,
      customerLat,
      customerLng,
      tableToken,
      paymentMode,
    } = req.body;
    if (!cafeId) return res.status(400).json({ message: "cafeId is required" });
    const visit = typeof visitId === "string" ? visitId.trim() : "";
    if (!visit) return res.status(400).json({ message: "visitId is required" });

    const cafe = await Cafe.findById(cafeId).lean();
    if (!cafe) return res.status(404).json({ message: "Cafe not found" });
    if (cafe.isActive === false) {
      return res.status(403).json({ message: "This cafe is not accepting orders" });
    }

    const hasFence =
      typeof cafe.latitude === "number" &&
      typeof cafe.longitude === "number" &&
      !Number.isNaN(cafe.latitude) &&
      !Number.isNaN(cafe.longitude) &&
      Number(cafe.serviceRadiusMeters) > 0;
    if (hasFence) {
      const lat = Number(customerLat);
      const lng = Number(customerLng);
      if (Number.isNaN(lat) || Number.isNaN(lng)) {
        return res.status(400).json({
          message: "Location is required to place an order at this venue. Please enable location services and try again.",
        });
      }
      const dist = haversineMeters(lat, lng, cafe.latitude, cafe.longitude);
      if (dist > Number(cafe.serviceRadiusMeters)) {
        return res.status(403).json({
          message: "You appear to be outside this restaurant's ordering area. If you want to order, please come to the restaurant's location.",
        });
      }
    }
    let parsedTableNumber;
    let tableDoc = null;
    try {
      const validated = await findTableForCafe(tableNumber, cafe);
      parsedTableNumber = validated.tableNumber;
      tableDoc = validated.table;
    } catch (error) {
      return res.status(error.status || 400).json({ message: error.message });
    }
    if (!verifyTableToken(cafeId, parsedTableNumber, tableToken)) {
      return res.status(403).json({ message: "Invalid table token" });
    }
    if (!customerName) return res.status(400).json({ message: "customerName is required" });
    if (!phone) return res.status(400).json({ message: "phone is required" });
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "items[] is required" });
    }
    const rawPhone = typeof phone === "string" ? phone.trim() : "";
    if (!isValidPhone(rawPhone)) {
      return res.status(400).json({ message: "phone must contain 7 to 15 digits" });
    }
    const normalizedPhone = normalizePhone(rawPhone);
    const sessionId = req.sessionId || "";
    const [
      linkedCustomer,
      { resolvedItems, lineSubtotal, menuMap },
      tableActiveOrder,
    ] = await Promise.all([
      upsertCustomerFromOrder({
        phone: normalizedPhone,
        name: customerName,
        tableNumber: parsedTableNumber,
        cafeId,
      }),
      resolveOrderItems(cafeId, items),
      findActiveTableFoodOrder(cafeId, parsedTableNumber, { tableDoc }),
    ]);
    const cigaretteCategorySet = buildCigaretteCategorySet(cafe);
    const hasCigaretteItem = resolvedItems.some((item) => {
      const menuDoc = menuMap.get(String(item.menuItemId));
      return isCigaretteMenuItem(menuDoc, cigaretteCategorySet);
    });
    if (hasCigaretteItem) {
      return res.status(400).json({
        message:
          "Cigarettes are not available for QR ordering. Please ask at the counter.",
      });
    }

    const paymentValue = normalizePaymentMode(paymentMode, "cash");
    const activeOrder =
      tableActiveOrder ||
      (await findActiveOrderForMerge({
        cafeId,
        tableNumber: parsedTableNumber,
        sessionId,
        customerId: linkedCustomer?._id || null,
        visitId: visit,
        orderType: "food",
        tableDoc,
      }));

    if (
      activeOrder &&
      !isSameCustomerForTableOrder(activeOrder, {
        phone: normalizedPhone,
        customerName,
        customerId: linkedCustomer?._id || null,
        sessionId,
        visitId: visit,
      })
    ) {
      return res.status(409).json({
        message: `Table ${parsedTableNumber} is currently reserved until the active bill is paid.`,
      });
    }

    let order;
    let responseStatus = 201;
    let emittedEvent = "NEW_ORDER";

    if (activeOrder) {
      order = await consolidateIntoActiveOrder({
        activeOrder,
        cafe,
        resolvedItems,
        notes,
        paymentMode: paymentValue,
        customerName,
        phone: normalizedPhone,
        customerId: linkedCustomer?._id || activeOrder.customerId || null,
        visitId: visit,
        sessionId,
        source: "qr",
      });
      responseStatus = 200;
      emittedEvent = "ORDER_UPDATED";
    } else {
      const { subtotalAmount, discountAmount, taxAmount, totalAmount } = computeOrderTotals(cafe, lineSubtotal);
      order = await Order.create({
        cafeId,
        tableNumber: parsedTableNumber,
        visitId: visit,
        sessionId,
        customerId: linkedCustomer?._id || null,
        customerName,
        phone: normalizedPhone,
        notes: typeof notes === "string" ? notes.trim() : "",
        items: resolvedItems,
        subtotalAmount,
        discountAmount,
        taxAmount,
        totalAmount,
        paymentMode: paymentValue,
        source: "qr",
        orderType: "food",
        status: "pending",
      });
    }

    await syncTableStatusFromActiveOrders(cafeId, parsedTableNumber, { tableDoc });

    const responseOrder = typeof order?.toObject === "function" ? order.toObject() : order;
    const responsePayload = {
      ...responseOrder,
      mergedIntoExisting: emittedEvent === "ORDER_UPDATED",
      addedItemsCount: resolvedItems.reduce((sum, item) => sum + Number(item?.qty || 0), 0),
    };

    emitCafeEvent(order.cafeId, emittedEvent === "ORDER_UPDATED" ? "ORDER_UPDATED" : "NEW_ORDER", responsePayload);

    try {
      await attachOrderToSession({
        sessionId,
        customerId: linkedCustomer?._id || null,
        cafeId,
        tableNumber,
        orderId: order._id,
      });
      if (linkedCustomer) signCustomerCookie(res, linkedCustomer, req);
    } catch {
      // non-fatal
    }

    return res.status(responseStatus).json(responsePayload);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.listOrdersByCafe = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.params.cafeId);
    if (!cafeId) return res.status(400).json({ message: "Invalid cafeId" });
    if (!canAccessCafe(req.user, cafeId)) {
      return forbiddenTenant(res);
    }
    const q = { cafeId };
    const { from, to, minTotal, maxTotal, status } = req.query;
    const dateField = String(req.query.dateField || "").trim().toLowerCase();
    const scope = String(req.query.scope || "").trim().toLowerCase();
    const orderType = String(req.query.orderType || "").trim().toLowerCase();

    if (scope === "cigarette_live" || orderType === "cigarette") {
      q.orderType = "cigarette";
    } else if (orderType === "food") {
      q.$or = [{ orderType: "food" }, { orderType: { $exists: false } }, { orderType: null }];
    } else if (orderType === "all" || scope === "history" || scope === "kitchen_live") {
      // Kitchen live board, history, and explicit all include food + cigarette orders.
    } else {
      // Waiter live board excludes cigarette counter tickets.
      q.$or = [{ orderType: "food" }, { orderType: { $exists: false } }, { orderType: null }];
    }

    if (from || to) {
      const dateRange = {};
      if (from) dateRange.$gte = new Date(String(from));
      if (to) dateRange.$lte = new Date(String(to));
      if (dateField === "paidat") {
        const paidDateConditions = [
          { paidAt: dateRange },
          { paidAt: null, createdAt: dateRange },
        ];
        if (q.$or) {
          q.$and = [...(q.$and || []), { $or: q.$or }, { $or: paidDateConditions }];
          delete q.$or;
        } else {
          q.$or = paidDateConditions;
        }
      } else {
        q.createdAt = dateRange;
      }
    } else if (scope === "kitchen_live") {
      // Align kitchen dashboard live window with the daily 7:00 AM reset cycle.
      q.createdAt = { $gte: getLastDailyResetAt() };
    }

    if (minTotal !== undefined && minTotal !== "" && !Number.isNaN(Number(minTotal))) {
      q.totalAmount = { ...(q.totalAmount || {}), $gte: Number(minTotal) };
    }
    if (maxTotal !== undefined && maxTotal !== "" && !Number.isNaN(Number(maxTotal))) {
      q.totalAmount = { ...(q.totalAmount || {}), $lte: Number(maxTotal) };
    }

    if (status && String(status).trim()) {
      const parts = String(status)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 1) q.status = parts[0];
      else if (parts.length > 1) q.status = { $in: parts };
    }

    // History is a completed-order view. Pending and in-progress tickets
    // belong on the live boards, never in staff history.
    if (scope === "history") {
      const completedStatuses = ["paid", "rejected"];
      if (q.status) {
        const requested = Array.isArray(q.status.$in) ? q.status.$in : [q.status];
        q.status = { $in: requested.filter((value) => completedStatuses.includes(String(value).toLowerCase())) };
      } else {
        q.status = { $in: completedStatuses };
      }
    }

    // Waiters only see food orders after the chef marks them ready. The chef
    // dashboard owns the full live lifecycle, including service and payment.
    if (
      req.user?.role === "staff" &&
      scope !== "history" &&
      scope !== "cigarette_live"
    ) {
      const staffVisible = ["ready", "served"];
      if (q.status) {
        const current = Array.isArray(q.status.$in)
          ? q.status.$in
          : [q.status];
        q.status = { $in: current.filter((s) => staffVisible.includes(s)) };
      } else {
        q.status = { $in: staffVisible };
      }
    }

    if (scope === "cigarette_live") {
      q.status = { $nin: ["paid", "rejected"] };
    }

    const orders = await Order.find(q)
      .sort({ createdAt: -1 })
      .limit(scope === "history" || from || to ? 500 : 250)
      .lean();
    let visibleOrders = orders;
    if (scope === "kitchen_live" && !from && !to && orders.length > 0) {
      const tables = await Table.find({ cafeId, isActive: true })
        .select("tableNumber sessionResetAt")
        .lean();
      const cutoffByTable = new Map(
        tables.map((t) => [Number(t.tableNumber), getTableSessionCutoff(t)])
      );
      visibleOrders = orders.filter((order) => {
        const tableNum = Number(order?.tableNumber);
        if (!tableNum) return true;
        const cutoff = cutoffByTable.get(tableNum);
        if (!cutoff) return true;
        return new Date(order.createdAt).getTime() >= cutoff.getTime();
      });
    }
    const normalizedOrders = visibleOrders.map((order) => {
      if (String(order?.orderType || "").toLowerCase() !== "cigarette") return order;
      const items = (order.items || []).map((item) => ({
        ...item,
        price: getCigaretteSalePrice(item),
      }));
      const totalAmount = items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.qty || 0), 0);
      return { ...order, items, subtotalAmount: totalAmount, totalAmount };
    });
    return res.json(normalizedOrders);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.getPopularMenuItemsByCafe = async (req, res) => {
  try {
    const { cafeId } = req.params;
    if (!cafeId || !mongoose.Types.ObjectId.isValid(cafeId)) {
      return res.status(400).json({ message: "cafeId is required" });
    }
    if (!canAccessCafe(req.user, cafeId)) {
      return forbiddenTenant(res);
    }

    const cafeObjectId = new mongoose.Types.ObjectId(cafeId);
    const popularItems = await Order.aggregate([
      {
        $match: {
          cafeId: cafeObjectId,
          status: { $ne: "rejected" },
        },
      },
      { $unwind: "$items" },
      {
        $match: {
          "items.menuItemId": { $ne: null },
        },
      },
      {
        $group: {
          _id: "$items.menuItemId",
          totalQty: { $sum: { $ifNull: ["$items.qty", 0] } },
          orderCount: { $sum: 1 },
        },
      },
      { $sort: { totalQty: -1, orderCount: -1 } },
      { $limit: 50 },
      {
        $lookup: {
          from: MenuItem.collection.name,
          localField: "_id",
          foreignField: "_id",
          as: "menuItem",
        },
      },
      { $unwind: "$menuItem" },
      {
        $match: {
          "menuItem.cafeId": cafeObjectId,
        },
      },
      {
        $project: {
          _id: 0,
          menuItemId: { $toString: "$_id" },
          name: "$menuItem.name",
          category: "$menuItem.category",
          description: "$menuItem.description",
          price: "$menuItem.price",
          isAvailable: "$menuItem.isAvailable",
          totalQty: 1,
          orderCount: 1,
        },
      },
      { $limit: 12 },
    ]);

    return res.json(popularItems);
  } catch (error) {
    return res.status(500).json({ message: "Server error", error });
  }
};

exports.listOrdersByTable = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.params.cafeId);
    const { tableNumber } = req.params;
    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });
    if (!tableNumber) return res.status(400).json({ message: "tableNumber is required" });
    const token = req.query.t || req.query.tableToken || "";
    if (!verifyTableToken(cafeId, tableNumber, token)) {
      return res.status(403).json({ message: "Invalid table token" });
    }
    const vid = typeof req.query.visitId === "string" ? req.query.visitId.trim() : "";
    const sessionId = req.sessionId || "";
    if (!vid && !sessionId) {
      return res.status(400).json({ message: "visitId or active session is required" });
    }
    const q = { cafeId, tableNumber: Number(tableNumber) };
    if (vid) {
      q.visitId = vid;
    } else {
      q.sessionId = sessionId;
    }
    const orders = await Order.find(q).sort({ createdAt: -1 }).limit(100).lean();
    return res.json(orders);
  } catch (error) {
    return res.status(500).json({ message: "Server error" });
  }
};

exports.listMyOrdersInCafe = async (req, res) => {
  try {
    const cafeId = toValidObjectId(req.params.cafeId);
    const tableNumber = req.query.tableNumber || req.query.table || "";
    const token = req.query.t || req.query.tableToken || "";
    const visitId = typeof req.query.visitId === "string" ? req.query.visitId.trim() : "";

    if (!cafeId) return res.status(400).json({ message: "Valid cafeId is required" });
    if (!tableNumber) return res.status(400).json({ message: "tableNumber is required" });
    if (!verifyTableToken(cafeId, tableNumber, token)) {
      return res.status(403).json({ message: "Invalid table token" });
    }

    const sessionId = req.sessionId || "";
    const current = await getCurrentCustomer(req).catch(() => null);
    const customerId = current?.customer?._id || null;
    const ownership = buildCustomerOrderOwnershipQuery({ sessionId, customerId, visitId });
    if (ownership.length === 0) return res.json([]);
    const trackedOrderIds = await getTrackedOrderIds({ sessionId, customerId });

    const query = {
      cafeId,
      tableNumber: Number(tableNumber),
      $or: ownership,
    };
    if (trackedOrderIds.length > 0) {
      query._id = { $in: trackedOrderIds };
    }

    const orders = await Order.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    await upsertSessionState({
      sessionId,
      cafeId,
      tableNumber: Number(tableNumber),
      customerId: customerId ? String(customerId) : null,
    });

    return res.json(orders);
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.status ? error.message : "Server error" });
  }
};

exports.createStaffOrder = async (req, res) => {
  try {
    const actorCafeId = req.user?.cafeId ? String(req.user.cafeId) : "";
    const cafeId = req.user?.role === "super_admin" ? req.body?.cafeId || actorCafeId : actorCafeId;
    const rawTableNumber = req.body?.tableNumber;
    const tableNumber = rawTableNumber === null || rawTableNumber === "" || typeof rawTableNumber === "undefined"
      ? null
      : Number(rawTableNumber);
    let customerName = String(req.body?.customerName || "").trim();
    const rawPhone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
    let phone = normalizePhone(rawPhone);
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";
    const requestedOrderType = String(req.body?.orderType || "").trim().toLowerCase();
    const status = typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : "pending";

    if (!cafeId) return res.status(400).json({ message: "cafeId is required" });
    if (!canAccessCafe(req.user, cafeId)) return forbiddenTenant(res);
    if (tableNumber !== null && (!tableNumber || tableNumber < 1)) {
      return res.status(400).json({ message: "tableNumber must be >= 1" });
    }

    const allowedStatuses = ["pending", "accepted", "preparing", "ready", "served"];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid status for manual order" });
    }

    let resolvedPayload;
    let tableDoc = null;
    try {
      const [payloadResult, tableResult] = await Promise.all([
        buildResolvedOrderPayload(cafeId, req.body?.items, { allowUnavailable: true }),
        tableNumber !== null
          ? findTableForCafe(tableNumber, { _id: cafeId })
          : Promise.resolve(null),
      ]);
      resolvedPayload = payloadResult;
      tableDoc = tableResult?.table || null;
    } catch (error) {
      return res.status(error.status || 400).json({ message: error.message });
    }

    const { cafe, resolvedItems, menuMap, cigaretteCategorySet, subtotalAmount, discountAmount, taxAmount, totalAmount, principalAmount, profitAmount } =
      resolvedPayload;

    if (cafe.isActive === false) {
      return res.status(403).json({ message: "This cafe is not accepting orders" });
    }

    const allCigarette = resolvedItems.every((item) =>
      isCigaretteMenuItem(menuMap.get(String(item.menuItemId)), cigaretteCategorySet)
    );
    const orderType =
      requestedOrderType === "cigarette" || allCigarette ? "cigarette" : "food";

    if (!customerName) return res.status(400).json({ message: "customerName is required for manual orders" });
    if (rawPhone && !isValidPhone(rawPhone)) {
      return res.status(400).json({ message: "phone must contain 7 to 15 digits" });
    }

    if (orderType === "cigarette" && !allCigarette) {
      return res.status(400).json({ message: "Cigarette orders may only include cigarette menu items" });
    }

    if (req.user?.role === "staff" && orderType !== "cigarette") {
      return res.status(403).json({ message: "Waiters may only create cigarette orders" });
    }

    const [linkedCustomer, existingTableOrder] = await Promise.all([
      phone
        ? upsertCustomerFromOrder({ phone, name: customerName, tableNumber, cafeId })
        : Promise.resolve(null),
      tableNumber
        ? findActiveTableFoodOrder(cafeId, tableNumber, { tableDoc })
        : Promise.resolve(null),
    ]);

    const paymentValue = normalizePaymentMode(req.body?.paymentMode, "cash");
    let order;
    let responseStatus = 201;
    let emittedEvent = "NEW_ORDER";

    if (tableNumber && existingTableOrder) {
      if (
        !isSameCustomerForTableOrder(existingTableOrder, {
          phone,
          customerName,
          customerId: linkedCustomer?._id || null,
        })
      ) {
        return res.status(409).json({
          message: `Table ${tableNumber} is reserved for ${existingTableOrder.customerName || "the current customer"}. Mark the active bill as paid before creating an order for a new customer.`,
        });
      }

      order = await consolidateIntoActiveOrder({
        activeOrder: existingTableOrder,
        cafe,
        resolvedItems,
        notes,
        paymentMode: req.body?.paymentMode ? paymentValue : existingTableOrder.paymentMode,
        customerName,
        phone,
        customerId: linkedCustomer?._id || existingTableOrder.customerId || null,
        source: existingTableOrder.source || "manual",
        nextStatus: status,
        nextOrderType: orderType,
      });
      responseStatus = 200;
      emittedEvent = "ORDER_UPDATED";
    }

    if (!order) {
      order = await Order.create({
        cafeId,
        tableNumber,
        visitId: "",
        customerId: linkedCustomer?._id || null,
        customerName,
        phone,
        notes,
        items: resolvedItems,
        subtotalAmount,
        discountAmount,
        taxAmount,
        totalAmount,
        principalAmount,
        profitAmount,
        paymentMode: paymentValue,
        source: "manual",
        orderType,
        status,
        ...(status === "accepted"
          ? { acceptedAt: new Date(), servedAt: null, acceptToServeMs: null }
          : {}),
        ...(status === "served"
          ? {
            acceptedAt: new Date(),
            servedAt: new Date(),
            acceptToServeMs: 0,
          }
          : {}),
      });
    }

    if (tableNumber) {
      await syncTableStatusFromActiveOrders(cafeId, tableNumber, { tableDoc });
    }

    const responseOrder = typeof order?.toObject === "function" ? order.toObject() : order;
    const responsePayload = {
      ...responseOrder,
      mergedIntoExisting: emittedEvent === "ORDER_UPDATED",
      addedItemsCount: resolvedItems.reduce((sum, item) => sum + Number(item?.qty || 0), 0),
    };

    emitCafeEvent(order.cafeId, emittedEvent, responsePayload);
    return res.status(responseStatus).json(responsePayload);
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message || "Server error", error });
  }
};

exports.getOrderById = async (req, res) => {
  try {
    const { cafeId, id } = req.params;
    const tableNumber = req.query.tableNumber || req.query.table || "";
    const token = req.query.t || req.query.tableToken || "";
    const visitId = typeof req.query.visitId === "string" ? req.query.visitId.trim() : "";
    if (!tableNumber) return res.status(400).json({ message: "tableNumber is required" });
    if (!verifyTableToken(cafeId, tableNumber, token)) {
      return res.status(403).json({ message: "Invalid table token" });
    }
    const sessionId = req.sessionId || "";
    const current = await getCurrentCustomer(req).catch(() => null);
    const customerId = current?.customer?._id || null;
    const ownership = buildCustomerOrderOwnershipQuery({ sessionId, customerId, visitId });
    if (ownership.length === 0) {
      return res.status(403).json({ message: "Could not determine customer session" });
    }
    const order = await Order.findOne({
      _id: id,
      cafeId,
      tableNumber: Number(tableNumber),
      $or: ownership,
    }).lean();
    if (!order) return res.status(404).json({ message: "Order not found" });
    return res.json(order);
  } catch (error) {
    return res.status(500).json({ message: "Server error", error });
  }
};

exports.updateOrder = async (req, res) => {
  const orderId = String(req.params.id || "").trim();
  if (!orderId) return res.status(400).json({ message: "Order id is required" });
  if (inFlightOrderUpdates.has(orderId)) {
    return res.status(409).json({ message: "Order update already in progress; please retry" });
  }
  inFlightOrderUpdates.add(orderId);
  try {
    assertNoOperatorKeys(req.body || {});
    const allowedKeys = ["status", "tableNumber", "paymentMode", "customerName", "phone", "notes", "items"];
    const update = {};
    for (const key of allowedKeys) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) {
        update[key] = req.body[key];
      }
    }

    const { status } = update;
    if (status === "paid") {
      update.paidAt = new Date();
    }

    const prev = await Order.findById(orderId);
    if (!prev) return res.status(404).json({ message: "Order not found" });
    if (!canAccessCafe(req.user, prev.cafeId)) {
      return forbiddenTenant(res);
    }

    const prevStatus = prev.status;
    const prevTableNumber = Number(prev.tableNumber);

    if (Object.prototype.hasOwnProperty.call(update, "tableNumber")) {
      const rawTableNumber = update.tableNumber;
      const nextTableNumber = rawTableNumber === null || rawTableNumber === "" || typeof rawTableNumber === "undefined"
        ? null
        : Number(rawTableNumber);
      if (nextTableNumber !== null && (!Number.isInteger(nextTableNumber) || nextTableNumber < 1)) {
        return res.status(400).json({ message: "tableNumber must be an integer >= 1" });
      }
      if (nextTableNumber !== null) {
        const cafe = await Cafe.findById(prev.cafeId).lean();
        let targetTable = null;
        try {
          const validated = await findTableForCafe(nextTableNumber, cafe);
          targetTable = validated.table;
        } catch (error) {
          return res.status(error.status || 400).json({ message: error.message });
        }
        if (nextTableNumber !== prevTableNumber) {
          const conflicting = await findActiveTableFoodOrder(prev.cafeId, nextTableNumber, { tableDoc: targetTable });
          if (conflicting && String(conflicting._id) !== String(prev._id)) {
            return res.status(409).json({
              message: `Table ${nextTableNumber} is currently reserved. Please choose an unreserved table.`,
            });
          }
        }
      }
      update.tableNumber = nextTableNumber;
    }

    if (Object.prototype.hasOwnProperty.call(update, "paymentMode")) {
      update.paymentMode = normalizePaymentMode(update.paymentMode, prev.paymentMode || "cash");
    }

    if (Object.prototype.hasOwnProperty.call(update, "customerName")) {
      update.customerName = String(update.customerName || "").trim() || prev.customerName;
    }

    if (Object.prototype.hasOwnProperty.call(update, "phone")) {
      const rawPhone = typeof update.phone === "string" ? update.phone.trim() : "";
      if (!isValidPhone(rawPhone)) {
        return res.status(400).json({ message: "phone must contain 7 to 15 digits" });
      }
      update.phone = normalizePhone(rawPhone);
    }

    if (Object.prototype.hasOwnProperty.call(update, "notes")) {
      update.notes = typeof update.notes === "string" ? update.notes.trim() : "";
    }

    const prevOrderType =
      String(prev.orderType || "food").toLowerCase() === "cigarette" ? "cigarette" : "food";
    const previousStatus = String(prev.status || "pending").toLowerCase();

    if (Object.prototype.hasOwnProperty.call(update, "status")) {
      const nextStatusVal = String(update.status || "").toLowerCase();
      const allowedStatuses = new Set(["pending", "accepted", "baking", "preparing", "ready", "served", "paid", "rejected"]);
      if (!allowedStatuses.has(nextStatusVal)) {
        return res.status(400).json({ message: "Invalid order status" });
      }
      update.status = nextStatusVal;
      const normalizeProgressStatus = (value) => (value === "baking" ? "preparing" : value);
      const progressStatuses = ["pending", "accepted", "preparing", "ready", "served", "paid"];
      const previousIndex = progressStatuses.indexOf(normalizeProgressStatus(previousStatus));
      const nextIndex = progressStatuses.indexOf(normalizeProgressStatus(nextStatusVal));

      if (["paid", "rejected"].includes(previousStatus)) {
        return res.status(400).json({ message: "Paid or rejected orders cannot change status" });
      }
      if (nextStatusVal !== "rejected" && previousIndex !== -1 && nextIndex !== -1 && nextIndex < previousIndex) {
        return res.status(400).json({ message: "Order status cannot move backwards" });
      }
    }

    let itemsAlreadyResolved = false;
    if (Array.isArray(update.items)) {
      if (["paid", "rejected"].includes(previousStatus)) {
        return res.status(400).json({ message: "Paid or rejected orders cannot be edited" });
      }
      const { resolvedItems, menuMap, cigaretteCategorySet, subtotalAmount, discountAmount, taxAmount, totalAmount, principalAmount, profitAmount } =
        await buildResolvedOrderPayload(String(prev.cafeId), update.items, {
          allowUnavailable: true,
        });
      const allNextCigarette = resolvedItems.every((item) =>
        isCigaretteMenuItem(menuMap.get(String(item.menuItemId)), cigaretteCategorySet)
      );
      if (prevOrderType === "cigarette" && !allNextCigarette) {
        update.orderType = "food";
      }
      update.items = resolvedItems;
      update.subtotalAmount = subtotalAmount;
      update.discountAmount = discountAmount;
      update.taxAmount = taxAmount;
      update.totalAmount = totalAmount;
      update.principalAmount = principalAmount;
      update.profitAmount = profitAmount;
      itemsAlreadyResolved = true;
    }

    const nextStatus = String(update.status || prev.status || "").toLowerCase();
    if (prevOrderType === "cigarette" && nextStatus === "paid" && !itemsAlreadyResolved) {
      const normalizedPaidOrder = await buildResolvedOrderPayload(
        String(prev.cafeId),
        (prev.items || []).map((item) => ({ menuItemId: item.menuItemId, qty: item.qty })),
        { allowUnavailable: true }
      );
      update.items = normalizedPaidOrder.resolvedItems;
      update.subtotalAmount = normalizedPaidOrder.subtotalAmount;
      update.discountAmount = normalizedPaidOrder.discountAmount;
      update.taxAmount = normalizedPaidOrder.taxAmount;
      update.totalAmount = normalizedPaidOrder.totalAmount;
      const accounting = cigaretteAccounting(update.items || prev.items);
      update.principalAmount = Number(accounting.principal.toFixed(2));
      update.profitAmount = Number(accounting.profit.toFixed(2));
    }

    const finalItems = update.items || prev.items;
    let updatedKitchenStocks = null;

    if ((nextStatus === "paid" || nextStatus === "served") && !prev.kitchenStockDeductedAt) {
      update.kitchenStockDeductedAt = new Date();
    }

    applyOrderStatusTiming(update, prev);

    const order = await Order.findByIdAndUpdate(orderId, update, { new: true });
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    if (previousStatus !== "paid" && nextStatus === "paid") {
      const paidCigaretteItems = await computePaidOrderCigaretteItems(
        String(prev.cafeId),
        finalItems
      );
      if (paidCigaretteItems.length > 0) {
        await decrementCigaretteBalances(String(prev.cafeId), paidCigaretteItems);
      }

      const cigaretteTotal = paidCigaretteItems.reduce(
        (sum, line) => sum + getCigaretteSalePrice(line) * Number(line?.qty || 0),
        0
      );
      const explicitTotal = update.totalAmount ?? prev.totalAmount;
      const orderTotal = Number.isFinite(Number(explicitTotal))
        ? Number(explicitTotal)
        : sumOrderLineSubtotal(finalItems);
      const kitchenAmount = Number(Math.max(0, orderTotal - cigaretteTotal).toFixed(2));
      if (kitchenAmount > 0) {
        await deductFromKitchenBalances(String(prev.cafeId), kitchenAmount);
      }
    }

    if ((nextStatus === "paid" || nextStatus === "served") && !prev.kitchenStockDeductedAt) {
      updatedKitchenStocks = await deductKitchenStockForOrder(String(prev.cafeId), finalItems);
    }

    emitCafeEvent(order.cafeId, "ORDER_UPDATED", order);
    if (updatedKitchenStocks) {
      emitCafeEvent(order.cafeId, "KITCHEN_STOCKS_UPDATED", updatedKitchenStocks);
    }

    if (prevStatus !== order.status) {
      if (order.status === "ready") emitCafeEvent(order.cafeId, "ORDER_READY", order);
      if (order.status === "paid") emitCafeEvent(order.cafeId, "ORDER_PAID", order);
    }

    if (order.tableNumber) {
      await syncTableStatusFromActiveOrders(order.cafeId, order.tableNumber);
    }

    if (prevTableNumber && prevTableNumber !== Number(order.tableNumber)) {
      await syncTableStatusFromActiveOrders(order.cafeId, prevTableNumber);
    }

    return res.json(order);
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.status ? error.message : "Server error" });
  } finally {
    inFlightOrderUpdates.delete(orderId);
  }
};

exports.shiftTableOrders = async (req, res) => {
  try {
    const actorCafeId = req.user?.cafeId ? String(req.user.cafeId) : "";
    const cafeId = req.user?.role === "super_admin" ? String(req.body?.cafeId || actorCafeId).trim() : actorCafeId;
    const fromTableNumber = Number(req.body?.fromTableNumber);
    const toTableNumber = Number(req.body?.toTableNumber);

    if (!cafeId) return res.status(400).json({ message: "cafeId is required" });
    if (!canAccessCafe(req.user, cafeId)) return forbiddenTenant(res);
    if (!Number.isInteger(fromTableNumber) || fromTableNumber < 1 || !Number.isInteger(toTableNumber) || toTableNumber < 1) {
      return res.status(400).json({ message: "Valid source and target table numbers are required" });
    }
    if (fromTableNumber === toTableNumber) {
      return res.status(400).json({ message: "Target table must be different from the current table" });
    }

    const [fromValidated, toValidated] = await Promise.all([
      findTableForCafe(fromTableNumber, { _id: cafeId }),
      findTableForCafe(toTableNumber, { _id: cafeId }),
    ]);

    const targetConflict = await findActiveTableFoodOrder(cafeId, toTableNumber, { tableDoc: toValidated.table });
    if (targetConflict) {
      return res.status(409).json({
        message: `Table ${toTableNumber} is currently reserved. Please select a free table.`,
      });
    }

    const fromCutoff = await getEffectiveTableSessionCutoff(cafeId, fromTableNumber, fromValidated.table);
    const activeOrders = await Order.find({
      cafeId,
      tableNumber: fromTableNumber,
      status: { $nin: ["paid", "rejected"] },
      createdAt: { $gte: fromCutoff },
    })
      .select("_id")
      .lean();

    if (activeOrders.length === 0) {
      return res.status(404).json({ message: `No active orders found on Table ${fromTableNumber}` });
    }

    const activeIds = activeOrders.map((o) => o._id);
    await Order.updateMany(
      { _id: { $in: activeIds } },
      { $set: { tableNumber: toTableNumber } }
    );

    const [movedOrders] = await Promise.all([
      Order.find({ _id: { $in: activeIds } }).sort({ createdAt: -1 }).lean(),
      syncTableStatusFromActiveOrders(cafeId, fromTableNumber, { tableDoc: fromValidated.table }),
      syncTableStatusFromActiveOrders(cafeId, toTableNumber, { tableDoc: toValidated.table }),
    ]);

    for (const movedOrder of movedOrders) {
      emitCafeEvent(cafeId, "ORDER_UPDATED", movedOrder);
    }

    return res.json({
      fromTableNumber,
      toTableNumber,
      movedCount: movedOrders.length,
      orders: movedOrders,
    });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message || "Server error", error });
  }
};
