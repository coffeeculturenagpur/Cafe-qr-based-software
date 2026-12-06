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

function formatBalanceSnapshot(cafe) {
  const principalBalance = Number(cafe?.cigarettePrincipalBalance || 0);
  const previousDayBalance = Number(cafe?.cigarettePreviousDayBalance || 0);
  return {
    principalBalance: Number(principalBalance.toFixed(2)),
    previousDayBalance: Number(previousDayBalance.toFixed(2)),
    totalBalance: Number((principalBalance + previousDayBalance).toFixed(2)),
    rolloverDateIst: String(cafe?.cigaretteBalanceRolloverDateIst || ""),
  };
}

/**
 * Computes updated balance fields if an IST date boundary has been crossed.
 * Returns null if no update is required.
 */
function computeRolloverUpdate(cafe, todayIstKey) {
  const lastDate = String(cafe?.cigaretteBalanceRolloverDateIst || "").trim();
  if (lastDate === todayIstKey) return null;

  // First-time initialization on an existing cafe preserves today's current balance
  // instead of wiping it mid-day.
  if (!lastDate) {
    return {
      cigaretteBalanceRolloverDateIst: todayIstKey,
    };
  }

  if (lastDate > todayIstKey) {
    return null;
  }

  const prevCarry = Math.max(0, Number(cafe?.cigarettePreviousDayBalance || 0));
  const currentPrincipal = Number(cafe?.cigarettePrincipalBalance || 0);
  const rolledOverPreviousDay = Math.max(0, Number((prevCarry + currentPrincipal).toFixed(2)));

  return {
    cigarettePreviousDayBalance: rolledOverPreviousDay,
    cigarettePrincipalBalance: 0,
    cigaretteBalanceRolloverDateIst: todayIstKey,
  };
}

/**
 * Ensures a single cafe's cigarette balances have rolled over for the current IST day.
 */
async function ensureCigaretteBalanceRolloverForCafe(cafeId, now = new Date()) {
  const todayIstKey = getIstDateKey(now);
  const cafe = await Cafe.findById(cafeId)
    .select("cigarettePrincipalBalance cigarettePreviousDayBalance cigaretteBalanceRolloverDateIst")
    .lean();
  if (!cafe) return null;

  const update = computeRolloverUpdate(cafe, todayIstKey);
  if (!update) {
    return formatBalanceSnapshot(cafe);
  }

  const updated = await Cafe.findOneAndUpdate(
    {
      _id: cafeId,
      cigaretteBalanceRolloverDateIst: cafe.cigaretteBalanceRolloverDateIst ?? "",
    },
    { $set: update },
    { new: true }
  )
    .select("cigarettePrincipalBalance cigarettePreviousDayBalance cigaretteBalanceRolloverDateIst")
    .lean();

  if (updated) {
    return formatBalanceSnapshot(updated);
  }

  const latest = await Cafe.findById(cafeId)
    .select("cigarettePrincipalBalance cigarettePreviousDayBalance cigaretteBalanceRolloverDateIst")
    .lean();
  return latest ? formatBalanceSnapshot(latest) : null;
}

/**
 * Rolls over all cafes whose IST rollover date is behind today's IST date.
 */
async function rolloverAllCafesAtMidnightIst({ reason = "scheduled", now = new Date() } = {}) {
  const todayIstKey = getIstDateKey(now);
  const candidates = await Cafe.find({
    $or: [
      { cigaretteBalanceRolloverDateIst: { $ne: todayIstKey } },
      { cigaretteBalanceRolloverDateIst: { $exists: false } },
    ],
  })
    .select("_id cigarettePrincipalBalance cigarettePreviousDayBalance cigaretteBalanceRolloverDateIst")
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
          { cigaretteBalanceRolloverDateIst: cafe.cigaretteBalanceRolloverDateIst ?? "" },
          { cigaretteBalanceRolloverDateIst: { $exists: false } },
        ],
      },
      { $set: update },
      { new: true }
    );
    if (!updated) continue;

    if (Object.prototype.hasOwnProperty.call(update, "cigarettePrincipalBalance")) {
      rolledCount += 1;
    } else {
      initializedCount += 1;
    }
  }

  if (rolledCount > 0 || initializedCount > 0) {
    // eslint-disable-next-line no-console
    console.log(
      `[cigarette-rollover] (${reason}) Rolled ${rolledCount} cafe(s) and initialized ${initializedCount} cafe(s) for IST ${todayIstKey}`
    );
  }

  return {
    reason,
    istDateKey: todayIstKey,
    rolledCount,
    initializedCount,
  };
}

/**
 * Deducts cigarette sale total from Previous Day Amount first until 0,
 * then deducts any remaining amount from today's Principal Amount.
 */
async function deductFromCigaretteBalances(cafeId, rawAmount, now = new Date()) {
  const amount = Number(Number(rawAmount || 0).toFixed(2));
  if (!cafeId || !Number.isFinite(amount) || amount <= 0) return null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const snapshot = await ensureCigaretteBalanceRolloverForCafe(cafeId, now);
    if (!snapshot) return null;

    const prevBal = Math.max(0, Number(snapshot.previousDayBalance || 0));
    const deductFromPrev = Math.min(prevBal, amount);
    const remainderFromPrincipal = Number((amount - deductFromPrev).toFixed(2));
    const nextPrev = Number((prevBal - deductFromPrev).toFixed(2));

    const updateDoc = {
      $set: { cigarettePreviousDayBalance: nextPrev },
      ...(remainderFromPrincipal > 0
        ? { $inc: { cigarettePrincipalBalance: -remainderFromPrincipal } }
        : {}),
    };

    const updated = await Cafe.findOneAndUpdate(
      {
        _id: cafeId,
        cigarettePreviousDayBalance: snapshot.previousDayBalance,
      },
      updateDoc,
      { new: true }
    )
      .select("cigarettePrincipalBalance cigarettePreviousDayBalance cigaretteBalanceRolloverDateIst")
      .lean();

    if (updated) {
      return formatBalanceSnapshot(updated);
    }
  }

  // Final fallback without optimistic precondition if highly contended
  const fallback = await Cafe.findByIdAndUpdate(
    cafeId,
    { $inc: { cigarettePrincipalBalance: -amount } },
    { new: true }
  )
    .select("cigarettePrincipalBalance cigarettePreviousDayBalance cigaretteBalanceRolloverDateIst")
    .lean();
  return fallback ? formatBalanceSnapshot(fallback) : null;
}

/**
 * Starts the automated daily 00:00 IST balance rollover scheduler.
 */
function startDailyCigaretteRolloverJob() {
  let timer = null;
  let stopped = false;

  const scheduleNextRun = () => {
    if (stopped) return;
    const now = new Date();
    const nextMidnight = getNextIstMidnight(now);
    const delayMs = Math.max(1000, nextMidnight.getTime() - now.getTime());

    timer = setTimeout(async () => {
      try {
        await rolloverAllCafesAtMidnightIst({ reason: "midnight_ist", now: new Date() });
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error("[cigarette-rollover] Midnight IST rollover failed:", error?.message || error);
      } finally {
        scheduleNextRun();
      }
    }, delayMs);

    if (typeof timer.unref === "function") {
      timer.unref();
    }
  };

  rolloverAllCafesAtMidnightIst({ reason: "startup_catchup" }).catch((error) => {
    // eslint-disable-next-line no-console
    console.error("[cigarette-rollover] Startup catch-up rollover failed:", error?.message || error);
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

module.exports = {
  IST_OFFSET_MS,
  getIstDateKey,
  getNextIstMidnight,
  formatBalanceSnapshot,
  computeRolloverUpdate,
  ensureCigaretteBalanceRolloverForCafe,
  rolloverAllCafesAtMidnightIst,
  deductFromCigaretteBalances,
  startDailyCigaretteRolloverJob,
};
