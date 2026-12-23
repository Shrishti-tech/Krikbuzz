const {
  BUCKETS,
  bucketForRuns,
  pointsFor,
  nextEligibleOver
} = require("../src/services/predictionService");
const { moderateChat } = require("../src/services/moderationService");
const { ChatRateLimiter } = require("../src/services/chatRateLimiter");

describe("Phase 4 prediction rules", () => {
  test("uses the exact prediction buckets", () => {
    expect(BUCKETS).toEqual(["0-5", "6-10", "11+"]);
  });

  test("maps actual run totals to buckets", () => {
    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");
  });

  test("awards 10, 3 or 0 based on bucket distance", () => {
    expect(pointsFor("0-5", "0-5")).toBe(10);
    expect(pointsFor("6-10", "0-5")).toBe(3);
    expect(pointsFor("11+", "0-5")).toBe(0);
    expect(pointsFor("6-10", "11+")).toBe(3);
    expect(pointsFor("11+", "11+")).toBe(10);
  });

  test("uses one-based over numbers for the next eligible over", () => {
    expect(nextEligibleOver({ status: "live", legalBalls: 0, inningsWickets: 0, currentInnings: 1 })).toBe(1);
    expect(nextEligibleOver({ status: "live", legalBalls: 6, inningsWickets: 0, currentInnings: 1 })).toBe(2);
    expect(nextEligibleOver({ status: "live", legalBalls: 7, inningsWickets: 0, currentInnings: 1 })).toBe(3);
  });

  test("unavailable for completed or ten-wicket innings", () => {
    expect(nextEligibleOver({ status: "completed", legalBalls: 100, inningsWickets: 4, currentInnings: 2 })).toBeNull();
    expect(nextEligibleOver({ status: "live", legalBalls: 50, inningsWickets: 10, currentInnings: 1 })).toBeNull();
  });
});

describe("Phase 4 deterministic chat moderation", () => {
  test("allows ordinary cricket chat", () => {
    expect(moderateChat("What a brilliant six!").allowed).toBe(true);
  });

  test("rejects explicit abuse, threats and repetitive spam", () => {
    expect(moderateChat("This is fuck terrible").allowed).toBe(false);
    expect(moderateChat("I will hurt you").allowed).toBe(false);
    expect(moderateChat("aaaaaaaaaaaa").allowed).toBe(false);
  });

  test("rejects repeated recent messages", () => {
    expect(moderateChat("great shot", {
      recentTexts: ["great shot", "great shot", "great shot"]
    })).toMatchObject({ allowed: false, reason: "repeated_spam" });
  });
});

describe("Phase 4 chat rate limiter", () => {
  test("allows five messages and rejects a sixth in ten seconds", () => {
    const limiter = new ChatRateLimiter({ limit: 5, windowMs: 1000 });
    for (let i = 0; i < 5; i += 1) expect(limiter.check("fan-1").allowed).toBe(true);
    const sixth = limiter.check("fan-1");
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});
