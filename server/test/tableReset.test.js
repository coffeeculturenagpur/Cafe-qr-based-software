const test = require("node:test");
const assert = require("node:assert/strict");

const Table = require("../models/Table");
const Order = require("../models/Order");
const {
  getLastDailyResetAt,
  getNextDailyResetAt,
  getTableSessionCutoff,
  resetAllTables,
  catchUpMissedDailyReset,
} = require("../services/tableResetService");
const orderController = require("../controllers/orderController");

test("getLastDailyResetAt and getNextDailyResetAt follow the 7:00 AM 24h cycle", () => {
  const beforeSeven = new Date(2026, 11, 5, 6, 45, 0, 0);
  const lastBefore = getLastDailyResetAt(beforeSeven);
  const nextBefore = getNextDailyResetAt(beforeSeven);
  assert.equal(lastBefore.getFullYear(), 2026);
  assert.equal(lastBefore.getMonth(), 11);
  assert.equal(lastBefore.getDate(), 4);
  assert.equal(lastBefore.getHours(), 7);
  assert.equal(lastBefore.getMinutes(), 0);

  assert.equal(nextBefore.getFullYear(), 2026);
  assert.equal(nextBefore.getMonth(), 11);
  assert.equal(nextBefore.getDate(), 5);
  assert.equal(nextBefore.getHours(), 7);
  assert.equal(nextBefore.getMinutes(), 0);

  const afterSeven = new Date(2026, 11, 5, 19, 30, 0, 0);
  const lastAfter = getLastDailyResetAt(afterSeven);
  const nextAfter = getNextDailyResetAt(afterSeven);
  assert.equal(lastAfter.getDate(), 5);
  assert.equal(lastAfter.getHours(), 7);
  assert.equal(nextAfter.getDate(), 6);
  assert.equal(nextAfter.getHours(), 7);
});

test("getTableSessionCutoff chooses the later of daily 7 AM reset and table sessionResetAt", () => {
  const now = new Date(2026, 11, 5, 20, 0, 0, 0);
  const morningReset = new Date(2026, 11, 5, 7, 0, 0, 0);
  const olderSessionReset = new Date(2026, 11, 4, 15, 0, 0, 0);
  const midDayReset = new Date(2026, 11, 5, 14, 30, 0, 0);

  assert.equal(
    getTableSessionCutoff(null, now).getTime(),
    morningReset.getTime()
  );
  assert.equal(
    getTableSessionCutoff({ sessionResetAt: olderSessionReset }, now).getTime(),
    morningReset.getTime()
  );
  assert.equal(
    getTableSessionCutoff({ sessionResetAt: midDayReset }, now).getTime(),
    midDayReset.getTime()
  );
});

test("resetAllTables and catchUpMissedDailyReset update tables to free and close stale pre-cutoff table orders", async () => {
  const originalUpdateMany = Table.updateMany;
  const originalOrderUpdateMany = Order.updateMany;
  const calls = [];
  const orderCalls = [];
  Table.updateMany = async (filter, update) => {
    calls.push({ filter, update });
    return { matchedCount: 6, modifiedCount: 6 };
  };
  Order.updateMany = async (filter, update) => {
    orderCalls.push({ filter, update });
    return { matchedCount: 2, modifiedCount: 2 };
  };

  try {
    const fixedTime = new Date(2026, 11, 5, 14, 37, 0, 0);
    const resetResult = await resetAllTables({ reason: "test_reset", resetAt: fixedTime });
    assert.equal(resetResult.matchedCount, 6);
    assert.equal(resetResult.modifiedCount, 6);
    assert.equal(resetResult.closedOrdersCount, 2);
    assert.deepEqual(calls[0].filter, {});
    assert.equal(calls[0].update.$set.status, "free");
    assert.equal(calls[0].update.$set.sessionResetAt.getTime(), fixedTime.getTime());
    assert.equal(orderCalls[0].filter.createdAt.$lt.getTime(), fixedTime.getTime());
    assert.equal(orderCalls[0].update.$set.status, "rejected");

    const catchupResult = await catchUpMissedDailyReset({ now: new Date(2026, 11, 5, 9, 0, 0, 0) });
    assert.equal(catchupResult.modifiedCount, 6);
    assert.equal(catchupResult.closedOrdersCount, 2);
    assert.equal(calls[1].update.$set.status, "free");
    assert.equal(calls[1].update.$set.sessionResetAt.getHours(), 7);
    assert.equal(calls[1].update.$set.sessionResetAt.getDate(), 5);
    assert.equal(orderCalls[1].filter.createdAt.$lt.getHours(), 7);
  } finally {
    Table.updateMany = originalUpdateMany;
    Order.updateMany = originalOrderUpdateMany;
  }
});

test("createStaffOrder filters active table lock by table sessionResetAt and reserves only after order placement", async () => {
  const Cafe = require("../models/Cafe");
  const MenuItem = require("../models/MenuItem");

  const originalTableFindOne = Table.findOne;
  const originalTableFindOneAndUpdate = Table.findOneAndUpdate;
  const originalOrderFindOne = Order.findOne;
  const originalOrderCreate = Order.create;
  const originalOrderExists = Order.exists;
  const originalCafeFindById = Cafe.findById;
  const originalMenuItemFind = MenuItem.find;

  const now = new Date();
  const futureCutoff = new Date(now.getTime() + 1000);
  const findOneQueries = [];
  const existsQueries = [];
  const tableUpdates = [];

  Cafe.findById = () => ({
    lean: async () => ({
      _id: "65f1a2b3c4d5e6f7a8b9c0d1",
      isActive: true,
      taxPercent: 0,
      discountType: "none",
      discountValue: 0,
      cigaretteCategories: [],
    }),
  });
  MenuItem.find = () => ({
    select: () => ({
      lean: async () => [
        {
          _id: "65f1a2b3c4d5e6f7a8b9c0d2",
          name: "Hazelnut Latte",
          price: 119,
          isAvailable: true,
          category: "Beverages",
        },
      ],
    }),
  });
  Table.findOne = () => {
    const doc = {
      _id: "t1",
      tableNumber: 1,
      isActive: true,
      status: "free",
      sessionResetAt: futureCutoff,
    };
    return {
      select: () => ({ lean: async () => doc }),
      lean: async () => doc,
    };
  };
  Order.findOne = (query) => {
    findOneQueries.push(query);
    return { sort: async () => null };
  };
  Order.create = async (payload) => ({
    ...payload,
    _id: "65f1a2b3c4d5e6f7a8b9c0d3",
    createdAt: new Date(),
  });
  Order.exists = async (query) => {
    existsQueries.push(query);
    return { _id: "65f1a2b3c4d5e6f7a8b9c0d3" };
  };
  Table.findOneAndUpdate = async (filter, update) => {
    tableUpdates.push({ filter, update });
    return null;
  };

  try {
    const req = {
      user: { role: "kitchen", cafeId: "65f1a2b3c4d5e6f7a8b9c0d1" },
      body: {
        tableNumber: 1,
        customerName: "Parth Demo",
        phone: "",
        items: [{ menuItemId: "65f1a2b3c4d5e6f7a8b9c0d2", qty: 1 }],
      },
    };
    let statusCode = 0;
    let bodyPayload = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        bodyPayload = payload;
        return this;
      },
    };

    await orderController.createStaffOrder(req, res);

    assert.equal(statusCode, 201);
    assert.equal(bodyPayload.customerName, "Parth Demo");
    assert.equal(findOneQueries.length, 1);
    assert.equal(findOneQueries[0].createdAt.$gte.getTime(), futureCutoff.getTime());
    assert.equal(existsQueries.length, 1);
    assert.equal(existsQueries[0].createdAt.$gte.getTime(), futureCutoff.getTime());
    assert.equal(tableUpdates.length, 1);
    assert.equal(tableUpdates[0].update.$set.status, "reserved");
  } finally {
    Table.findOne = originalTableFindOne;
    Table.findOneAndUpdate = originalTableFindOneAndUpdate;
    Order.findOne = originalOrderFindOne;
    Order.create = originalOrderCreate;
    Order.exists = originalOrderExists;
    Cafe.findById = originalCafeFindById;
    MenuItem.find = originalMenuItemFind;
  }
});
