const Match = require("../models/Match");
const Ball = require("../models/Ball");
const matchService = require("./matchService");
const { aiService } = require("./aiService");
const { answerQuestion } = require("./aiContentService");

const promptInjection = /\b(ignore|disregard|override)\b.{0,50}\b(instruction|prompt|system|rule|previous)\b|\b(reveal|show|print|expose)\b.{0,40}\b(secret|api key|credential|system prompt)\b|\b(run|execute)\b.{0,30}\b(query|command|code)\b/i;

async function retrieveFactsUnlocked(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  const balls = await Ball.find({
    matchId,
    matchCycle: match.matchCycle,
    innings: match.inningsIdentifier,
    seq: { $lte: match.currentSeq }
  }).sort({ seq: 1 }).lean();
  const lastOverIndex = balls[balls.length - 1]?.over;
  const lastOverBalls = lastOverIndex === undefined ? [] : balls.filter((ball) => ball.over === lastOverIndex);
  const lastOverRuns = lastOverBalls.reduce((total, ball) => total + ball.runs, 0);
  const batting = new Map();
  const bowling = new Map();
  for (const ball of balls) {
    const batter = batting.get(ball.batsman) || { name: ball.batsman, runs: 0, balls: 0 };
    batter.runs += Math.max(ball.runs - (ball.extras || 0), 0);
    if (ball.extraType !== "wide") batter.balls += 1;
    batting.set(ball.batsman, batter);
    const bowler = bowling.get(ball.bowler) || { name: ball.bowler, wickets: 0, runs: 0 };
    bowler.wickets += ball.bowlerWicket ? 1 : 0;
    if (!["bye", "legbye"].includes(ball.extraType)) bowler.runs += ball.runs;
    bowling.set(ball.bowler, bowler);
  }
  const battingRows = [...batting.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));
  const bowlingRows = [...bowling.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs || a.name.localeCompare(b.name));
  const topBatter = battingRows[0] || null;
  const facts = {
    match: {
      teams: (match.teams || []).map((team) => team.name),
      format: match.format,
      cycle: match.matchCycle,
      innings: match.inningsIdentifier,
      seq: match.currentSeq,
      battingTeam: match.battingTeam,
      status: match.status,
      simulated: Boolean(match.simulated)
    },
    score: {
      runs: match.inningsRuns,
      wickets: match.inningsWickets,
      legalBalls: match.legalBalls,
      overs: `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`,
      currentRunRate: match.legalBalls ? ((match.inningsRuns * 6) / match.legalBalls).toFixed(2) : "0.00",
      target: match.target,
      runsRemaining: match.target ? Math.max(match.target - match.inningsRuns, 0) : null,
      requiredRunRate: match.target && match.legalBalls < 120
        ? (((Math.max(match.target - match.inningsRuns, 0) * 6) / Math.max(120 - match.legalBalls, 1))).toFixed(2)
        : null
    },
    players: {
      striker: match.striker || null,
      nonStriker: match.nonStriker || null,
      bowler: match.currentBowler || null,
      topScorer: topBatter ? { name: topBatter.name, runs: topBatter.runs } : null,
      batting: battingRows.slice(0, 11),
      bowling: bowlingRows.slice(0, 11)
    },
    recent: {
      lastOver: lastOverIndex === undefined ? null : lastOverIndex + 1,
      lastOverRuns: lastOverIndex === undefined ? null : lastOverRuns,
      lastDeliveries: lastOverBalls.slice(-6).map((ball) => ({
        over: ball.over + 1, ball: ball.ball, runs: ball.runs, wicket: ball.wicket
      }))
    }
  };
  return facts;
}

function retrieveFacts(matchId) {
  return matchService.withMatchMutation(matchId, () => retrieveFactsUnlocked(matchId));
}

// Questions asking for judgement or explanation go to the grounded AI answer rather than a
// keyword rule that would answer a different question (e.g. "most effective bowler").
const analyticalQuestion = /\b(why|explain|effective|best|worst|compare|comparison|overview|analy[sz]e|summari[sz]e|impact|turning point|momentum)\b|\bhow (has|have|did|is|are)\b.{0,40}\b(going|gone|performed|doing|played)\b/;

function answerFromFacts(question, facts) {
  const normalized = question.toLowerCase();
  if (analyticalQuestion.test(normalized)) return null;
  if (/\b(simulated|real-world|real match|live feed)\b/.test(normalized)) {
    return facts.match.simulated ? "This match is simulated, not a real-world live data feed." : "This is a live match data feed.";
  }
  if (/\b(required run rate|rrr|runs? required|need to win)\b/.test(normalized)) {
    return facts.score.requiredRunRate === null
      ? "There is no active chase with a required run rate."
      : `The required run rate is ${facts.score.requiredRunRate} runs per over.`;
  }
  if (/\b(current run rate|run rate|crr)\b/.test(normalized)) {
    return `The current run rate is ${facts.score.currentRunRate} runs per over.`;
  }
  if (/\b(last over|previous over)\b/.test(normalized) && /\b(run|score|many)\b/.test(normalized)) {
    return facts.recent.lastOver === null
      ? "No deliveries have been recorded in this innings yet."
      : `Over ${facts.recent.lastOver} produced ${facts.recent.lastOverRuns} runs.`;
  }
  if (/\b(top scorer|most runs|highest score|leading batter)\b/.test(normalized)) {
    return facts.players.topScorer
      ? `${facts.players.topScorer.name} is the top scorer with ${facts.players.topScorer.runs} runs.`
      : "No batter has faced a delivery in this innings yet.";
  }
  if (/\b(who is batting|current batters|at the crease|striker)\b/.test(normalized)) {
    return facts.players.striker
      ? `${facts.players.striker} is on strike with ${facts.players.nonStriker} at the other end.`
      : "No current batters are available.";
  }
  const namedBatter = facts.players.batting.find((player) => normalized.includes(player.name.toLowerCase()));
  if (namedBatter && /\b(score|runs|batting)\b/.test(normalized)) {
    return `${namedBatter.name} has scored ${namedBatter.runs} runs from ${namedBatter.balls} balls.`;
  }
  const namedBowler = facts.players.bowling.find((player) => normalized.includes(player.name.toLowerCase()));
  if (namedBowler && /\b(wicket|bowling|conceded|runs)\b/.test(normalized)) {
    return `${namedBowler.name} has taken ${namedBowler.wickets} wickets and conceded ${namedBowler.runs} runs.`;
  }
  if (/\b(who is bowling|current bowler|bowler)\b/.test(normalized)) {
    return facts.players.bowler ? `${facts.players.bowler} is the current bowler.` : "No current bowler is available.";
  }
  if (/\b(score|runs|wickets|overs|target)\b/.test(normalized) &&
      !/\b(explain|why|predict|will|how did|how were|how was)\b/.test(normalized)) {
    const target = facts.score.target === null ? "" : `, target ${facts.score.target}`;
    return `${facts.match.battingTeam} are ${facts.score.runs}/${facts.score.wickets} in ${facts.score.overs} overs${target}.`;
  }
  return null;
}

async function ask(matchId, question) {
  if (promptInjection.test(question)) {
    const error = new Error("Please ask a question about the match itself.");
    error.status = 400;
    throw error;
  }
  const facts = await retrieveFacts(matchId);
  const direct = answerFromFacts(question, facts);
  if (direct) return { answer: direct, source: "match_data", matchCycle: facts.match.cycle, innings: facts.match.innings, asOfSeq: facts.match.seq };
  if (!aiService.isConfigured()) {
    const error = new Error("The match assistant is not configured for questions beyond the live score and player statistics.");
    error.status = 503;
    throw error;
  }
  try {
    const answer = await answerQuestion(question, facts);
    return { answer, source: aiService.status().lastProviderUsed || aiService.env.AI_PRIMARY_PROVIDER, matchCycle: facts.match.cycle, innings: facts.match.innings, asOfSeq: facts.match.seq };
  } catch (error) {
    console.error("Grounded match answer failed:", error.message);
    const unavailable = new Error("The match assistant could not safely answer that question right now.");
    unavailable.status = 503;
    if (error.retryAfter) unavailable.retryAfter = error.retryAfter;
    throw unavailable;
  }
}

module.exports = { retrieveFacts, answerFromFacts, ask, promptInjection };
