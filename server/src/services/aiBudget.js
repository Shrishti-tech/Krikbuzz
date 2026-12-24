// Per-task limits for background work. Commentary is requested for every delivery and
// would otherwise take every background slot, starving the rarer, higher-priority
// innings summaries. Commentary therefore leaves one background slot per minute free,
// and summaries may continue until half of the daily reserve remains. Moderation and
// questions always keep the other third of each minute and at least half the reserve.
function backgroundBudget(task, rpm, dailyReserve) {
  const reserve = Math.max(0, Number(dailyReserve) || 0);
  if (!rpm) return { perMinute: Infinity, dailyFloor: task === "summary" ? Math.floor(reserve / 2) : reserve };
  const shared = Math.max(1, Math.floor((rpm * 2) / 3));
  return task === "summary"
    ? { perMinute: shared, dailyFloor: Math.floor(reserve / 2) }
    : { perMinute: shared > 1 ? shared - 1 : shared, dailyFloor: reserve };
}

module.exports = { backgroundBudget };
