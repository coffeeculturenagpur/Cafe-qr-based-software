const Cafe = require("../models/Cafe");

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns YYYY-MM-DD in IST (Asia/Kolkata, UTC+05:30).
 */
function getIstDateKey(now = new Date()) {
  const istShifted = new Date(new Date(now).getTime() + IST_OFFSET_MS);
  return istShifted.toISOString().slice(0, 10);
}

/**
 * Returns the next upcoming 00:00:00.000 IST timestamp as a Date.
 */
function getNextIstMidnight(now = new Date()) {
  const current = new Date(now);
  const istShifted = new Date(current.getTime() + IST_OFFSET_MS);
  const nextIstUtcMidnightMs = Date.UTC(
    istShifted.getUTCFullYear(),
    istShifted.getUTCMonth(),
    istShifted.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return new Date(nextIstUtcMidnightMs - IST_OFFSET_MS);
}

function createBalanceLedger(fields) {
  const {
    principalField,
    previousDayField,
    rolloverDateField,
    logPrefix = "[balance-rollover]",
  } = fields;

  const selectSpec = `${principalField} ${previousDayField} ${rolloverDateField}`;

  function formatSnapshot(cafe) {
    const principalBalance = Number(cafe?.[principalField] || 0);
    const previousDayBalance = Number(cafe?.[previousDayField] || 0);
    return {
      principalBalance: Number(principalBalance.toFixed(2)),
      previousDayBalance: Number(previousDayBalance.toFixed(2)),
      totalBalance: Number((principalBalance + previousDayBalance).toFixed(2)),
      rolloverDateIst: String(cafe?.[rolloverDateField] || ""),
    };
  }

  function computeRolloverUpdate(cafe, todayIstKey) {
    const lastDate = String(cafe?.[rolloverDateField] || "").trim();
    if (lastDate === todayIstKey) return null;

    // First-time initialization preserves today's balance instead of clearing mid-day.
    if (!lastDate) {
      return { [rolloverDateField]: todayIstKey };
    }
    if (lastDate > todayIstKey) return null;

    const prevCarry = Math.max(0, Number(cafe?.[previousDayField] || 0));
    const currentPrincipal = Number(cafe?.[principalField] || 0);
    const rolledOverPreviousDay = Math.max(0, Number((prevCarry + currentPrincipal).toFixed(2)));

    return {
      [previousDayField]: rolledOverPreviousDay,
      [principalField]: 0,
      [rolloverDateField]: todayIstKey,
    };
  }

  async function ensureRolloverForCafe(cafeId, now = new Date()) {
    const todayIstKey = getIstDateKey(now);
    const cafe = await Cafe.findById(cafeId).select(selectSpec).lean();
    if (!cafe) return null;

    const update = computeRolloverUpdate(cafe, todayIstKey);
    if (!update) return formatSnapshot(cafe);

    const updated = await Cafe.findOneAndUpdate(
      {
        _id: cafeId,
        $or: [
          { [rolloverDateField]: cafe[rolloverDateField] ?? "" },
          { [rolloverDateField]: { $exists: false } },
        ],
      },
      { $set: update },
      { new: true }
    )
      .select(selectSpec)
      .lean();

    if (updated) return formatSnapshot(updated);

    const latest = await Cafe.findById(cafeId).select(selectSpec).lean();
    return latest ? formatSnapshot(latest) : null;
  }

  async function rolloverAllCafes({ reason = "scheduled", now = new Date() } = {}) {
    const todayIstKey = getIstDateKey(now);
    const candidates = await Cafe.find({
      $or: [
        { [rolloverDateField]: { $ne: todayIstKey } },
        { [rolloverDateField]: { $exists: false } },
      ],
    })
      .select(`_id ${selectSpec}`)
      .lean();

    let rolledCount = 0;
    let initializedCount = 0;

    for (const cafe of candidates) {
      const update = computeRolloverUpdate(cafe, todayIstKey);
      if (!update) continue;

      const updated = await Cafe.findOneAndUpdate(
        {
          _id: cafe._id,
          $or: [
            { [rolloverDateField]: cafe[rolloverDateField] ?? "" },
            { [rolloverDateField]: { $exists: false } },
          ],
        },
        { $set: update },
        { new: true }
      )
        .select("_id")
        .lean();
      if (!updated) continue;

      if (Object.prototype.hasOwnProperty.call(update, principalField)) {
        rolledCount += 1;
      } else {
        initializedCount += 1;
      }
    }

    if (rolledCount > 0 || initializedCount > 0) {
      // eslint-disable-next-line no-console
      console.log(
        `${logPrefix} (${reason}) Rolled ${rolledCount} cafe(s) and initialized ${initializedCount} cafe(s) for IST ${todayIstKey}`
      );
    }

    return {
      reason,
      istDateKey: todayIstKey,
      rolledCount,
      initializedCount,
    };
  }

  async function deductFromBalances(cafeId, rawAmount, now = new Date()) {
    const amount = Number(Number(rawAmount || 0).toFixed(2));
    if (!cafeId || !Number.isFinite(amount) || amount <= 0) return null;

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const snapshot = await ensureRolloverForCafe(cafeId, now);
      if (!snapshot) return null;

      const prevBal = Math.max(0, Number(snapshot.previousDayBalance || 0));
      const deductFromPrev = Math.min(prevBal, amount);
      const remainderFromPrincipal = Number((amount - deductFromPrev).toFixed(2));
      const nextPrev = Number((prevBal - deductFromPrev).toFixed(2));

      const updateDoc = {
        $set: { [previousDayField]: nextPrev },
        ...(remainderFromPrincipal > 0 ? { $inc: { [principalField]: -remainderFromPrincipal } } : {}),
      };

      const updated = await Cafe.findOneAndUpdate(
        {
          _id: cafeId,
          [previousDayField]: snapshot.previousDayBalance,
        },
        updateDoc,
        { new: true }
      )
        .select(selectSpec)
        .lean();

      if (updated) return formatSnapshot(updated);
    }

    const err = new Error("Could not update balance due to concurrent updates; please retry");
    err.status = 409;
    throw err;
  }

  function startDailyRolloverJob() {
    let timer = null;
    let stopped = false;

    const scheduleNextRun = () => {
      if (stopped) return;
      const now = new Date();
      const nextMidnight = getNextIstMidnight(now);
      const delayMs = Math.max(1000, nextMidnight.getTime() - now.getTime());

      timer = setTimeout(async () => {
        try {
          await rolloverAllCafes({ reason: "midnight_ist", now: new Date() });
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error(`${logPrefix} Midnight IST rollover failed:`, error?.message || error);
        } finally {
          scheduleNextRun();
        }
      }, delayMs);

      if (typeof timer.unref === "function") timer.unref();
    };

    rolloverAllCafes({ reason: "startup_catchup" }).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(`${logPrefix} Startup catch-up rollover failed:`, error?.message || error);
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
        return getNextIstMidnight(new Date());
      },
    };
  }

  return {
    formatSnapshot,
    computeRolloverUpdate,
    ensureRolloverForCafe,
    rolloverAllCafes,
    deductFromBalances,
    startDailyRolloverJob,
  };
}

module.exports = {
  IST_OFFSET_MS,
  getIstDateKey,
  getNextIstMidnight,
  createBalanceLedger,
};
