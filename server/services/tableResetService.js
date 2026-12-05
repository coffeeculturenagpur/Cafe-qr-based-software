const Table = require("../models/Table");
const Order = require("../models/Order");

const DAILY_RESET_HOUR = 7;
const FOOD_ORDER_TYPE_FILTER = [
  { orderType: "food" },
  { orderType: { $exists: false } },
  { orderType: null },
];

async function closeStaleTableOrders(cutoffDate) {
  return Order.updateMany(
    {
      tableNumber: { $gte: 1 },
      status: { $nin: ["paid", "rejected"] },
      createdAt: { $lt: cutoffDate },
      $or: FOOD_ORDER_TYPE_FILTER,
    },
    { $set: { status: "rejected" } }
  );
}

/**
 * Returns the most recent daily reset timestamp (at resetHour:00:00.000 local time).
 */
function getLastDailyResetAt(now = new Date(), resetHour = DAILY_RESET_HOUR) {
  const current = new Date(now);
  const last = new Date(current);
  last.setHours(Number(resetHour) || 0, 0, 0, 0);
  if (current.getTime() < last.getTime()) {
    last.setDate(last.getDate() - 1);
  }
  return last;
}

/**
 * Returns the next upcoming daily reset timestamp (at resetHour:00:00.000 local time).
 */
function getNextDailyResetAt(now = new Date(), resetHour = DAILY_RESET_HOUR) {
  const current = new Date(now);
  const next = new Date(current);
  next.setHours(Number(resetHour) || 0, 0, 0, 0);
  if (current.getTime() >= next.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

/**
 * Computes the effective session start boundary for a table by taking the
 * later of the latest 7:00 AM daily reset and the table's explicit sessionResetAt.
 */
function getTableSessionCutoff(table = null, now = new Date(), resetHour = DAILY_RESET_HOUR) {
  const dailyCutoff = getLastDailyResetAt(now, resetHour);
  if (table?.sessionResetAt) {
    const resetDate = new Date(table.sessionResetAt);
    if (!Number.isNaN(resetDate.getTime()) && resetDate.getTime() > dailyCutoff.getTime()) {
      return resetDate;
    }
  }
  return dailyCutoff;
}

/**
 * Resets all tables across all cafes to "free" (unreserved) and records sessionResetAt.
 */
async function resetAllTables({ reason = "scheduled", resetAt = new Date() } = {}) {
  const timestamp = new Date(resetAt);
  const [result, orderResult] = await Promise.all([
    Table.updateMany({}, { $set: { status: "free", sessionResetAt: timestamp } }),
    closeStaleTableOrders(timestamp),
  ]);
  // eslint-disable-next-line no-console
  console.log(
    `[table-reset] (${reason}) Reset ${result.modifiedCount ?? 0} modified / ${result.matchedCount ?? 0} matched tables to free and closed ${orderResult?.modifiedCount ?? 0} stale open table orders at ${timestamp.toISOString()}`
  );
  return {
    reason,
    resetAt: timestamp,
    matchedCount: result.matchedCount ?? 0,
    modifiedCount: result.modifiedCount ?? 0,
    closedOrdersCount: orderResult?.modifiedCount ?? 0,
  };
}

/**
 * On startup, resets any tables that have not yet been reset since the most recent
 * 7:00 AM cycle (for example if the server was offline at 7:00 AM).
 */
async function catchUpMissedDailyReset({ now = new Date(), resetHour = DAILY_RESET_HOUR } = {}) {
  const lastDailyReset = getLastDailyResetAt(now, resetHour);
  const [result, orderResult] = await Promise.all([
    Table.updateMany(
      {
        $or: [
          { sessionResetAt: null },
          { sessionResetAt: { $exists: false } },
          { sessionResetAt: { $lt: lastDailyReset } },
        ],
      },
      { $set: { status: "free", sessionResetAt: lastDailyReset } }
    ),
    closeStaleTableOrders(lastDailyReset),
  ]);
  if ((result.modifiedCount ?? 0) > 0 || (orderResult?.modifiedCount ?? 0) > 0) {
    // eslint-disable-next-line no-console
    console.log(
      `[table-reset] (startup_catchup) Reset ${result.modifiedCount ?? 0} tables and closed ${orderResult?.modifiedCount ?? 0} stale orders missed since ${lastDailyReset.toISOString()}`
    );
  }
  return {
    lastDailyReset,
    matchedCount: result.matchedCount ?? 0,
    modifiedCount: result.modifiedCount ?? 0,
    closedOrdersCount: orderResult?.modifiedCount ?? 0,
  };
}

/**
 * Starts the automated 24-hour 7:00 AM table reset job.
 */
function startDailyTableResetJob({ resetHour = DAILY_RESET_HOUR } = {}) {
  let timer = null;
  let stopped = false;

  const scheduleNextRun = () => {
    if (stopped) return;
    const now = new Date();
    const nextRunAt = getNextDailyResetAt(now, resetHour);
    const delayMs = Math.max(1000, nextRunAt.getTime() - now.getTime());

    timer = setTimeout(async () => {
      try {
        await resetAllTables({ reason: "daily_7am", resetAt: new Date() });
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error("[table-reset] Daily 7:00 AM table reset failed:", error?.message || error);
      } finally {
        scheduleNextRun();
      }
    }, delayMs);

    if (typeof timer.unref === "function") {
      timer.unref();
    }
  };

  catchUpMissedDailyReset({ resetHour }).catch((error) => {
    // eslint-disable-next-line no-console
    console.error("[table-reset] Startup catch-up reset failed:", error?.message || error);
  });

  scheduleNextRun();

  return {
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    getNextRunAt() {
      return getNextDailyResetAt(new Date(), resetHour);
    },
  };
}

module.exports = {
  DAILY_RESET_HOUR,
  getLastDailyResetAt,
  getNextDailyResetAt,
  getTableSessionCutoff,
  resetAllTables,
  catchUpMissedDailyReset,
  startDailyTableResetJob,
};
