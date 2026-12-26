const {
  IST_OFFSET_MS,
  getIstDateKey,
  getNextIstMidnight,
  createBalanceLedger,
} = require("./balanceRolloverService");

const cigaretteLedger = createBalanceLedger({
  principalField: "cigarettePrincipalBalance",
  previousDayField: "cigarettePreviousDayBalance",
  rolloverDateField: "cigaretteBalanceRolloverDateIst",
  logPrefix: "[cigarette-rollover]",
});

module.exports = {
  IST_OFFSET_MS,
  getIstDateKey,
  getNextIstMidnight,
  formatBalanceSnapshot: cigaretteLedger.formatSnapshot,
  computeRolloverUpdate: cigaretteLedger.computeRolloverUpdate,
  ensureCigaretteBalanceRolloverForCafe: cigaretteLedger.ensureRolloverForCafe,
  rolloverAllCafesAtMidnightIst: cigaretteLedger.rolloverAllCafes,
  deductFromCigaretteBalances: cigaretteLedger.deductFromBalances,
  startDailyCigaretteRolloverJob: cigaretteLedger.startDailyRolloverJob,
};
