const INDIA_BATTING = [
  "Rohit Sharma", "Yashasvi Jaiswal", "Suryakumar Yadav", "Rinku Singh",
  "Hardik Pandya", "Rishabh Pant", "Axar Patel", "Kuldeep Yadav",
  "Jasprit Bumrah", "Arshdeep Singh", "Mohammed Siraj"
];
const AUSTRALIA_BATTING = [
  "David Warner", "Travis Head", "Mitchell Marsh", "Glenn Maxwell",
  "Josh Inglis", "Marcus Stoinis", "Pat Cummins", "Adam Zampa",
  "Mitchell Starc", "Josh Hazlewood", "Nathan Ellis"
];
const AUSTRALIA_BOWLERS = ["Mitchell Starc", "Pat Cummins", "Josh Hazlewood", "Adam Zampa", "Glenn Maxwell"];
const INDIA_BOWLERS = ["Jasprit Bumrah", "Arshdeep Singh", "Hardik Pandya", "Kuldeep Yadav", "Axar Patel"];

function oversFromBalls(balls) {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

function runRate(runs, balls) {
  return balls === 0 ? "0.00" : ((runs * 6) / balls).toFixed(2);
}

function targetForMatch(match) {
  if (match.currentInnings === 2) return match.target;
  return null;
}

function createInitialState(matchId = "demo", cycle = 1) {
  return {
    matchId,
    matchIdKey: matchId,
    teams: [
      { name: "India", shortName: "IN" },
      { name: "Australia", shortName: "AU" }
    ],
    status: "live",
    currentInnings: 1,
    inningsIdentifier: (cycle - 1) * 2 + 1,
    matchCycle: cycle,
    currentSeq: 0,
    simulated: true,
    inningsRuns: 0,
    inningsWickets: 0,
    legalBalls: 0,
    target: null,
    battingTeam: "India",
    bowlingTeam: "Australia",
    battingOrder: INDIA_BATTING,
    bowlers: AUSTRALIA_BOWLERS,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    striker: INDIA_BATTING[0],
    nonStriker: INDIA_BATTING[1],
    currentBowler: AUSTRALIA_BOWLERS[0],
    bowlerIndex: 0,
    completed: false,
    format: "T20",
    result: "",
    playingXI: {
      India: INDIA_BATTING,
      Australia: AUSTRALIA_BATTING
    }
  };
}

function resetMatchForInnings(match, state) {
  const firstInnings = match.currentInnings === 1;
  // Includes the runs off the innings' final delivery, which `match` does not have yet.
  const completedInningsRuns = state.inningsRuns;
  if (firstInnings) {
    state.currentInnings = 2;
    state.inningsIdentifier = (match.matchCycle - 1) * 2 + 2;
    state.inningsRuns = 0;
    state.inningsWickets = 0;
    state.legalBalls = 0;
    state.target = completedInningsRuns + 1;
    state.battingTeam = "Australia";
    state.bowlingTeam = "India";
    state.battingOrder = AUSTRALIA_BATTING;
    state.bowlers = INDIA_BOWLERS;
    state.strikerIndex = 0;
    state.nonStrikerIndex = 1;
    state.nextBatterIndex = 2;
    state.striker = AUSTRALIA_BATTING[0];
    state.nonStriker = AUSTRALIA_BATTING[1];
    state.currentBowler = INDIA_BOWLERS[0];
    state.bowlerIndex = 0;
    state.status = "live";
  } else {
    state.matchCycle = match.matchCycle + 1;
    state.currentInnings = 1;
    state.inningsIdentifier = (state.matchCycle - 1) * 2 + 1;
    state.inningsRuns = 0;
    state.inningsWickets = 0;
    state.legalBalls = 0;
    state.target = null;
    state.battingTeam = "India";
    state.bowlingTeam = "Australia";
    state.battingOrder = INDIA_BATTING;
    state.bowlers = AUSTRALIA_BOWLERS;
    state.strikerIndex = 0;
    state.nonStrikerIndex = 1;
    state.nextBatterIndex = 2;
    state.striker = INDIA_BATTING[0];
    state.nonStriker = INDIA_BATTING[1];
    state.currentBowler = AUSTRALIA_BOWLERS[0];
    state.bowlerIndex = 0;
    state.status = "live";
    // The next match is live: clear the previous match's completed flag (its
    // result stays as the previous result). Predictions depend on this.
    state.completed = false;
  }
}

function applyDelivery(match, random = Math.random) {
  const roll = random();
  let event;
  if (roll < 0.05) event = { batsmanRuns: 0, extras: 1, extraType: "wide", isLegal: false, wicket: false, dismissalType: "none" };
  else if (roll < 0.08) event = { batsmanRuns: 0, extras: 1, extraType: "noball", isLegal: false, wicket: false, dismissalType: "none" };
  else if (roll < 0.29) event = { batsmanRuns: 0, extras: 0, extraType: "none", isLegal: true, wicket: false, dismissalType: "none" };
  else if (roll < 0.48) event = { batsmanRuns: 1, extras: 0, extraType: "none", isLegal: true, wicket: false, dismissalType: "none" };
  else if (roll < 0.61) event = { batsmanRuns: 2, extras: 0, extraType: "none", isLegal: true, wicket: false, dismissalType: "none" };
  else if (roll < 0.66) event = { batsmanRuns: 3, extras: 0, extraType: "none", isLegal: true, wicket: false, dismissalType: "none" };
  else if (roll < 0.76) event = { batsmanRuns: 4, extras: 0, extraType: "none", isLegal: true, wicket: false, dismissalType: "none" };
  else if (roll < 0.82) event = { batsmanRuns: 6, extras: 0, extraType: "none", isLegal: true, wicket: false, dismissalType: "none" };
  else event = { batsmanRuns: 0, extras: 0, extraType: "none", isLegal: true, wicket: true, dismissalType: roll < 0.93 ? "bowled" : "caught" };

  const runs = event.batsmanRuns + event.extras;
  const state = match.toObject ? match.toObject() : { ...match };
  const batsmanBeforeDelivery = state.striker || "";
  const bowlerBeforeDelivery = state.currentBowler || match.currentBowler || "";
  state.inningsRuns += runs;
  if (event.isLegal) state.legalBalls += 1;
  if (event.wicket) state.inningsWickets += 1;

  if (event.isLegal && event.batsmanRuns % 2 === 1) {
    [state.strikerIndex, state.nonStrikerIndex] = [state.nonStrikerIndex, state.strikerIndex];
  }

  if (event.wicket) {
    if (state.nextBatterIndex < state.battingOrder.length) {
      state.striker = state.battingOrder[state.nextBatterIndex];
      state.strikerIndex = state.nextBatterIndex;
      state.nextBatterIndex += 1;
    } else {
      state.striker = "";
    }
  } else {
    state.striker = state.battingOrder[state.strikerIndex] || state.striker;
    state.nonStriker = state.battingOrder[state.nonStrikerIndex] || state.nonStriker;
  }

  const ballInOver = state.legalBalls % 6;
  if (event.isLegal && ballInOver === 0 && state.legalBalls > 0) {
    [state.strikerIndex, state.nonStrikerIndex] = [state.nonStrikerIndex, state.strikerIndex];
    state.striker = state.battingOrder[state.strikerIndex] || state.striker;
    state.nonStriker = state.battingOrder[state.nonStrikerIndex] || state.nonStriker;
    state.bowlerIndex = (state.bowlerIndex + 1) % state.bowlers.length;
    state.currentBowler = state.bowlers[state.bowlerIndex];
  }

  const currentOver = event.isLegal
    ? Math.floor((state.legalBalls - 1) / 6)
    : Math.floor(state.legalBalls / 6);
  const ballNumber = event.isLegal
    ? (state.legalBalls % 6 || 6)
    : ((state.legalBalls % 6) + 1);
  const inningsComplete =
    state.legalBalls >= 120 ||
    state.inningsWickets >= 10 ||
    (state.currentInnings === 2 && state.target !== null && state.inningsRuns >= state.target);

  const scoreAfterBall = {
    runs: state.inningsRuns,
    wickets: state.inningsWickets,
    legalBalls: state.legalBalls
  };

  let cycleRestarted = false;
  if (inningsComplete) {
    if (state.currentInnings === 1) {
      state.status = "live";
      resetMatchForInnings(match, state);
    } else {
      state.status = "completed";
      state.completed = true;
      cycleRestarted = true;
    }
  }

  if (cycleRestarted) {
    const winningMargin = state.inningsRuns >= (state.target || 0)
      ? `${state.battingTeam} won`
      : `${state.bowlingTeam} won`;
    state.result = winningMargin;
    resetMatchForInnings(match, state);
  }

  return {
    event: {
      ...event,
      runs,
      over: currentOver,
      ball: ballNumber,
      batsman: batsmanBeforeDelivery,
      bowler: bowlerBeforeDelivery
    },
    scoreAfterBall,
    state,
    inningsComplete,
    cycleRestarted
  };
}

module.exports = {
  INDIA_BATTING,
  AUSTRALIA_BATTING,
  INDIA_BOWLERS,
  AUSTRALIA_BOWLERS,
  oversFromBalls,
  runRate,
  targetForMatch,
  createInitialState,
  applyDelivery
};
