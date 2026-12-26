const test = require("node:test");
const assert = require("node:assert/strict");

const Cafe = require("../models/Cafe");
const MenuItem = require("../models/MenuItem");
const Table = require("../models/Table");
const Order = require("../models/Order");
const {
  getIstDateKey,
  getNextIstMidnight,
  computeRolloverUpdate,
  deductFromCigaretteBalances,
} = require("../services/cigaretteBalanceService");
const orderController = require("../controllers/orderController");

test("getIstDateKey and getNextIstMidnight align exactly with 00:00 IST", () => {
  // 2026-12-06T18:29:00Z is 2026-12-06 23:59:00 IST
  const beforeMidnightIst = new Date("2026-12-06T18:29:00.000Z");
  assert.equal(getIstDateKey(beforeMidnightIst), "2026-12-06");
  const nextMidnight = getNextIstMidnight(beforeMidnightIst);
  assert.equal(nextMidnight.toISOString(), "2026-12-06T18:30:00.000Z");

  // 2026-12-06T18:30:00Z is 2026-12-07 00:00:00 IST
  const atMidnightIst = new Date("2026-12-06T18:30:00.000Z");
  assert.equal(getIstDateKey(atMidnightIst), "2026-12-07");
  assert.equal(getNextIstMidnight(atMidnightIst).toISOString(), "2026-12-07T18:30:00.000Z");
});

test("computeRolloverUpdate follows Day 1 -> Day 2 rollover spec cleanly", () => {
  // Initial migration preserves current principal
  const initial = computeRolloverUpdate(
    { cigarettePrincipalBalance: 5000, cigarettePreviousDayBalance: 0, cigaretteBalanceRolloverDateIst: "" },
    "2026-12-06"
  );
  assert.deepEqual(initial, { cigaretteBalanceRolloverDateIst: "2026-12-06" });

  // Same IST day -> no rollover
  assert.equal(
    computeRolloverUpdate(
      { cigarettePrincipalBalance: 1000, cigarettePreviousDayBalance: 0, cigaretteBalanceRolloverDateIst: "2026-12-06" },
      "2026-12-06"
    ),
    null
  );

  // Midnight rollover (1000 remaining from Day 1's 5000 -> Previous Day = 1000, Principal = 0)
  const day2Rollover = computeRolloverUpdate(
    { cigarettePrincipalBalance: 1000, cigarettePreviousDayBalance: 0, cigaretteBalanceRolloverDateIst: "2026-12-06" },
    "2026-12-07"
  );
  assert.deepEqual(day2Rollover, {
    cigarettePreviousDayBalance: 1000,
    cigarettePrincipalBalance: 0,
    cigaretteBalanceRolloverDateIst: "2026-12-07",
  });
});

test("deductFromCigaretteBalances deducts Previous Day Amount first, then overflow from Principal", async () => {
  const originalFindById = Cafe.findById;
  const originalFindOneAndUpdate = Cafe.findOneAndUpdate;

  const state = {
    _id: "cafe1",
    cigarettePrincipalBalance: 2000,
    cigarettePreviousDayBalance: 300,
    cigaretteBalanceRolloverDateIst: "2026-12-06",
  };

  Cafe.findById = () => ({
    select: () => ({
      lean: async () => ({ ...state }),
    }),
  });
  Cafe.findOneAndUpdate = (filter, update) => ({
    select: () => ({
      lean: async () => {
        if (filter.cigarettePreviousDayBalance !== state.cigarettePreviousDayBalance) return null;
        if (update.$set && typeof update.$set.cigarettePreviousDayBalance === "number") {
          state.cigarettePreviousDayBalance = update.$set.cigarettePreviousDayBalance;
        }
        if (update.$inc && typeof update.$inc.cigarettePrincipalBalance === "number") {
          state.cigarettePrincipalBalance = Number(
            (state.cigarettePrincipalBalance + update.$inc.cigarettePrincipalBalance).toFixed(2)
          );
        }
        return { ...state };
      },
    }),
  });

  try {
    const fixedNow = new Date("2026-12-06T10:00:00.000Z");

    // First order Rs 120 -> deducted wholly from Previous Day (300 -> 180), Principal stays 2000
    const afterFirst = await deductFromCigaretteBalances("cafe1", 120, fixedNow);
    assert.equal(afterFirst.previousDayBalance, 180);
    assert.equal(afterFirst.principalBalance, 2000);

    // Second order Rs 250 -> uses remaining 180 from Previous Day (0), overflow 70 from Principal (1930)
    const afterSecond = await deductFromCigaretteBalances("cafe1", 250, fixedNow);
    assert.equal(afterSecond.previousDayBalance, 0);
    assert.equal(afterSecond.principalBalance, 1930);
  } finally {
    Cafe.findById = originalFindById;
    Cafe.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test("createStaffOrder reserves table for cigarette orders and updateOrder deducts only cigarette total on paid", async () => {
  const originalCafeFindById = Cafe.findById;
  const originalCafeFindOneAndUpdate = Cafe.findOneAndUpdate;
  const originalCafeFindByIdAndUpdate = Cafe.findByIdAndUpdate;
  const originalMenuItemFind = MenuItem.find;
  const originalTableFindOne = Table.findOne;
  const originalTableFindOneAndUpdate = Table.findOneAndUpdate;
  const originalOrderFindOne = Order.findOne;
  const originalOrderCreate = Order.create;
  const originalOrderExists = Order.exists;
  const originalOrderFindById = Order.findById;
  const originalOrderFindByIdAndUpdate = Order.findByIdAndUpdate;

  const cafeState = {
    _id: "65f1a2b3c4d5e6f7a8b9c0d1",
    isActive: true,
    taxPercent: 0,
    discountType: "none",
    discountValue: 0,
    cigaretteCategories: ["Cigarettes"],
    cigarettePrincipalBalance: 1000,
    cigarettePreviousDayBalance: 50,
    cigaretteBalanceRolloverDateIst: getIstDateKey(new Date()),
    kitchenPrincipalBalance: 1000,
    kitchenPreviousDayBalance: 0,
    kitchenBalanceRolloverDateIst: getIstDateKey(new Date()),
    kitchenStockItems: [],
  };
  const tableUpdates = [];
  let createdOrderPayload = null;
  let existsResult = { _id: "ord1" };

  Cafe.findById = () => ({
    select: () => ({ lean: async () => ({ ...cafeState }) }),
    lean: async () => ({ ...cafeState }),
  });
  Cafe.findOneAndUpdate = (filter, update) => ({
    select: () => ({
      lean: async () => {
        if (update.$set && typeof update.$set.cigarettePreviousDayBalance === "number") {
          cafeState.cigarettePreviousDayBalance = update.$set.cigarettePreviousDayBalance;
        }
        if (update.$inc && typeof update.$inc.cigarettePrincipalBalance === "number") {
          cafeState.cigarettePrincipalBalance += update.$inc.cigarettePrincipalBalance;
        }
        if (update.$set && typeof update.$set.kitchenPreviousDayBalance === "number") {
          cafeState.kitchenPreviousDayBalance = update.$set.kitchenPreviousDayBalance;
        }
        if (update.$inc && typeof update.$inc.kitchenPrincipalBalance === "number") {
          cafeState.kitchenPrincipalBalance += update.$inc.kitchenPrincipalBalance;
        }
        return { ...cafeState };
      },
    }),
  });
  Cafe.findByIdAndUpdate = (id, update) => ({
    select: () => ({
      lean: async () => {
        if (update?.$set?.kitchenStockItems) {
          cafeState.kitchenStockItems = update.$set.kitchenStockItems;
        }
        return { ...cafeState };
      },
    }),
  });
  const allMenu = [
    { _id: "65f1a2b3c4d5e6f7a8b9c0d2", name: "Advance", price: 30, isAvailable: true, category: "Cigarettes" },
    { _id: "65f1a2b3c4d5e6f7a8b9c0d3", name: "Latte", price: 150, isAvailable: true, category: "Beverages" },
  ];
  MenuItem.find = (query) => {
    const requested = new Set((query?._id?.$in || []).map(String));
    return {
      select: () => ({
        lean: async () => (requested.size ? allMenu.filter((m) => requested.has(String(m._id))) : allMenu),
      }),
    };
  };
  Table.findOne = () => {
    const doc = { _id: "t1", tableNumber: 1, isActive: true, status: "free", sessionResetAt: new Date() };
    return { select: () => ({ lean: async () => doc }), lean: async () => doc };
  };
  Table.findOneAndUpdate = async (filter, update) => {
    tableUpdates.push(update.$set.status);
    return null;
  };
  Order.findOne = () => ({ sort: async () => null });
  Order.create = async (payload) => {
    createdOrderPayload = { ...payload, _id: "65f1a2b3c4d5e6f7a8b9c099", createdAt: new Date() };
    return createdOrderPayload;
  };
  Order.exists = async () => existsResult;

  try {
    let statusCode = 0;
    const makeRes = () => ({
      status(code) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    });

    await orderController.createStaffOrder(
      {
        user: { role: "kitchen", cafeId: cafeState._id },
        body: {
          tableNumber: 1,
          customerName: "Parth",
          items: [{ menuItemId: "65f1a2b3c4d5e6f7a8b9c0d2", qty: 2 }],
        },
      },
      makeRes()
    );

    assert.equal(statusCode, 201);
    assert.equal(createdOrderPayload.customerName, "Parth");
    assert.equal(createdOrderPayload.orderType, "cigarette");
    assert.equal(tableUpdates.at(-1), "reserved");

    // Now mark a mixed bill (Latte 150 + Advance x2 = 60) as paid -> deduct ONLY 60 (50 from prev -> 0, 10 from principal -> 990)
    const mixedOrder = {
      _id: "65f1a2b3c4d5e6f7a8b9c099",
      cafeId: cafeState._id,
      tableNumber: 1,
      orderType: "food",
      status: "served",
      items: [
        { menuItemId: "65f1a2b3c4d5e6f7a8b9c0d3", name: "Latte", price: 150, qty: 1 },
        { menuItemId: "65f1a2b3c4d5e6f7a8b9c0d2", name: "Advance", price: 30, qty: 2 },
      ],
    };
    Order.findById = async () => mixedOrder;
    Order.findByIdAndUpdate = async (id, upd) => ({ ...mixedOrder, ...upd });
    existsResult = null;

    await orderController.updateOrder(
      {
        user: { role: "kitchen", cafeId: cafeState._id },
        params: { id: mixedOrder._id },
        body: { status: "paid" },
      },
      makeRes()
    );

    assert.equal(cafeState.cigarettePreviousDayBalance, 0);
    assert.equal(cafeState.cigarettePrincipalBalance, 990);
    assert.equal(tableUpdates.at(-1), "free");
  } finally {
    Cafe.findById = originalCafeFindById;
    Cafe.findOneAndUpdate = originalCafeFindOneAndUpdate;
    Cafe.findByIdAndUpdate = originalCafeFindByIdAndUpdate;
    MenuItem.find = originalMenuItemFind;
    Table.findOne = originalTableFindOne;
    Table.findOneAndUpdate = originalTableFindOneAndUpdate;
    Order.findOne = originalOrderFindOne;
    Order.create = originalOrderCreate;
    Order.exists = originalOrderExists;
    Order.findById = originalOrderFindById;
    Order.findByIdAndUpdate = originalOrderFindByIdAndUpdate;
  }
});
