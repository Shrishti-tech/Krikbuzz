const DATABASE_NAME = "krikbuzz-offline";
const STORE_NAME = "scorecards";
const MAX_CACHED_MATCHES = 5;

function text(value) {
  return typeof value === "string" ? value : "";
}

function number(value) {
  if (value === null || typeof value === "undefined" || value === "") return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function safeScoreboard(scoreboard = {}) {
  return {
    status: text(scoreboard.status),
    innings: number(scoreboard.innings),
    inningsIdentifier: number(scoreboard.inningsIdentifier),
    matchCycle: number(scoreboard.matchCycle),
    battingTeam: text(scoreboard.battingTeam),
    runs: number(scoreboard.runs),
    wickets: number(scoreboard.wickets),
    overs: text(scoreboard.overs),
    currentRunRate: text(scoreboard.currentRunRate),
    target: number(scoreboard.target),
    runsRemaining: number(scoreboard.runsRemaining),
    legalBallsRemaining: number(scoreboard.legalBallsRemaining),
    requiredRunRate: text(scoreboard.requiredRunRate),
    striker: text(scoreboard.striker),
    nonStriker: text(scoreboard.nonStriker),
    bowler: text(scoreboard.bowler),
    currentSeq: number(scoreboard.currentSeq),
    result: text(scoreboard.result),
    completed: Boolean(scoreboard.completed)
  };
}

function safeScorecard(scorecard) {
  return {
    matchId: text(scorecard.matchId),
    matchCycle: number(scorecard.matchCycle),
    scoreboard: safeScoreboard(scorecard.scoreboard),
    innings: Array.isArray(scorecard.innings) ? scorecard.innings.map((inning) => ({
      inningsIdentifier: number(inning.inningsIdentifier),
      team: text(inning.team),
      yetToBat: Array.isArray(inning.yetToBat) ? inning.yetToBat.map(text) : [],
      batting: Array.isArray(inning.batting) ? inning.batting.map((batter) => ({
        name: text(batter.name),
        runs: number(batter.runs),
        balls: number(batter.balls),
        fours: number(batter.fours),
        sixes: number(batter.sixes),
        dismissed: batter.dismissed == null ? null : text(batter.dismissed),
        notOut: Boolean(batter.notOut),
        strikeRate: text(batter.strikeRate)
      })) : [],
      bowling: Array.isArray(inning.bowling) ? inning.bowling.map((bowler) => ({
        name: text(bowler.name),
        legalBalls: number(bowler.legalBalls),
        runs: number(bowler.runs),
        wickets: number(bowler.wickets),
        maidens: number(bowler.maidens),
        wides: number(bowler.wides),
        noBalls: number(bowler.noBalls),
        overs: text(bowler.overs),
        economy: text(bowler.economy)
      })) : [],
      extras: number(inning.extras),
      extrasBreakdown: {
        wide: number(inning.extrasBreakdown?.wide),
        noball: number(inning.extrasBreakdown?.noball),
        bye: number(inning.extrasBreakdown?.bye),
        legbye: number(inning.extrasBreakdown?.legbye)
      },
      runs: number(inning.runs),
      wickets: number(inning.wickets),
      overs: text(inning.overs),
      fallOfWickets: Array.isArray(inning.fallOfWickets) ? inning.fallOfWickets.map((wicket) => ({
        runs: number(wicket.runs),
        wickets: number(wicket.wickets),
        over: text(wicket.over)
      })) : []
    })) : []
  };
}

function openDatabase() {
  if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "matchId" });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error("Offline scorecard storage could not open."));
  });
}

function publicSnapshot(match, scoreboard, scorecard, updatedAt) {
  const safeScore = safeScorecard(scorecard);
  const safeMatch = {
    matchId: text(match.matchId),
    matchCycle: number(match.matchCycle),
    currentSeq: number(match.currentSeq),
    status: text(match.status),
    format: text(match.format),
    teams: Array.isArray(match.teams) ? match.teams.map((team) => ({
      name: text(team.name),
      shortName: text(team.shortName)
    })) : [],
    simulated: Boolean(match.simulated),
    result: text(match.result)
  };
  return {
    matchId: text(match.matchId),
    matchCycle: safeScore.matchCycle ?? number(match.matchCycle),
    currentSeq: number(scoreboard.currentSeq) ?? number(match.currentSeq) ?? 0,
    match: safeMatch,
    scoreboard: safeScoreboard(scoreboard),
    scorecard: safeScore,
    updatedAt
  };
}

function compareVersion(a, b) {
  const cycleDifference = Number(a.matchCycle || 0) - Number(b.matchCycle || 0);
  if (cycleDifference) return cycleDifference;
  return Number(a.currentSeq || 0) - Number(b.currentSeq || 0);
}

export async function saveOfflineScorecard(match, scoreboard, scorecard) {
  if (!match?.matchId || !scoreboard || !scorecard) return false;
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const incoming = publicSnapshot(match, scoreboard, scorecard, Date.now());
      let saved = false;
      tx.oncomplete = () => resolve(saved);
      tx.onerror = () => reject(tx.error || new Error("Cached scorecard could not be saved."));
      tx.onabort = () => reject(tx.error || new Error("Cached scorecard save was cancelled."));
      const existingRequest = store.get(incoming.matchId);
      existingRequest.onsuccess = () => {
        const existing = existingRequest.result;
        if (!existing || compareVersion(incoming, existing) >= 0) {
          const all = store.getAll();
          all.onsuccess = () => {
            const latestSavedAt = all.result.reduce((latest, entry) => Math.max(latest, Number(entry.updatedAt) || 0), 0);
            incoming.updatedAt = Math.max(incoming.updatedAt, latestSavedAt + 1);
            const retained = [...all.result.filter((entry) => entry.matchId !== incoming.matchId), incoming]
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .slice(0, MAX_CACHED_MATCHES);
            store.put(incoming);
            all.result
              .filter((entry) => !retained.some((saved) => saved.matchId === entry.matchId))
              .forEach((entry) => store.delete(entry.matchId));
            saved = true;
          };
          all.onerror = () => tx.abort();
        }
      };
      existingRequest.onerror = () => tx.abort();
    });
  } finally {
    db.close();
  }
}

export async function loadOfflineScorecard(matchId) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(matchId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Cached scorecard could not be read."));
    });
  } finally {
    db.close();
  }
}
