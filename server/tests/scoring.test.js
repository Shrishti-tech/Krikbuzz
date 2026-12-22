const {
  applyDelivery,
  createInitialState,
  oversFromBalls,
  runRate
} = require("../src/services/scoringService");

function matchDocument(values = {}) {
  return {
    ...createInitialState("demo", 1),
    ...values,
    toObject() {
      return { ...this };
    }
  };
}

describe("cricket scoring engine", () => {
  test("classifies a dot and advances one legal ball", () => {
    const result = applyDelivery(matchDocument(), () => 0.20);
    expect(result.event.isLegal).toBe(true);
    expect(result.event.runs).toBe(0);
    expect(result.state.legalBalls).toBe(1);
  });

  test("wide is illegal and does not advance legal balls", () => {
    const result = applyDelivery(matchDocument(), () => 0.01);
    expect(result.event.extraType).toBe("wide");
    expect(result.event.isLegal).toBe(false);
    expect(result.event.runs).toBe(1);
    expect(result.state.legalBalls).toBe(0);
  });

  test("no-ball is illegal and adds one extra", () => {
    const result = applyDelivery(matchDocument(), () => 0.06);
    expect(result.event.extraType).toBe("noball");
    expect(result.event.isLegal).toBe(false);
    expect(result.state.legalBalls).toBe(0);
  });

  test("formats overs and run rates", () => {
    expect(oversFromBalls(125)).toBe("20.5");
    expect(runRate(100, 60)).toBe("10.00");
    expect(runRate(0, 0)).toBe("0.00");
  });

  test("single delivery rotates strike for odd batsman runs", () => {
    const result = applyDelivery(matchDocument(), () => 0.35);
    expect(result.event.runs).toBe(1);
    expect(result.state.strikerIndex).toBe(1);
  });

  test("over completion rotates strike and bowler", () => {
    let match = matchDocument({ strikerIndex: 0, nonStrikerIndex: 1, striker: "Rohit Sharma", nonStriker: "Yashasvi Jaiswal" });
    for (let i = 0; i < 6; i += 1) {
      const result = applyDelivery(match, () => 0.20);
      match = matchDocument(result.state);
    }
    expect(match.legalBalls).toBe(6);
    expect(match.strikerIndex).toBe(1);
  });

  test("wicket advances the batting order", () => {
    const result = applyDelivery(matchDocument(), () => 0.90);
    expect(result.event.wicket).toBe(true);
    expect(result.state.inningsWickets).toBe(1);
    expect(result.state.striker).toBe("Suryakumar Yadav");
  });

  test("first innings completion starts a chase", () => {
    const result = applyDelivery(matchDocument({ legalBalls: 119, inningsRuns: 150 }), () => 0.20);
    expect(result.state.currentInnings).toBe(2);
    expect(result.state.target).toBe(151);
  });

  test("second innings successful chase completes then restarts the cycle", () => {
    const result = applyDelivery(matchDocument({
      currentInnings: 2,
      inningsIdentifier: 2,
      legalBalls: 119,
      inningsRuns: 150,
      target: 151,
      battingTeam: "Australia",
      battingOrder: ["David Warner", "Travis Head"],
      striker: "David Warner"
    }), () => 0.48);
    expect(result.state.matchCycle).toBeGreaterThanOrEqual(1);
  });
});
