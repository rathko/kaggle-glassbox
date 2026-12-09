import { test, expect } from "bun:test";
import { pooledSd, rankFinals, parseConfigs } from "./finals";

test("pooledSd: within-config sum of squares over sum(n-1), single draws skipped", () => {
  // [1,3]: ss 2, df 1; [2,4,6]: ss 8, df 2; [9]: skipped
  const p = pooledSd([{ name: "a", scores: [1, 3] }, { name: "b", scores: [2, 4, 6] }, { name: "c", scores: [9] }]);
  expect(p.df).toBe(3);
  expect(p.sd).toBeCloseTo(Math.sqrt(10 / 3), 12);
  expect(Number.isNaN(pooledSd([{ name: "a", scores: [5] }]).sd)).toBe(true);
});

test("a single lucky draw does not outrank a firmer config with the same true level", () => {
  // a: mean 12 over 6 draws (ss 16, df 5, sd 1.789); b: one draw of 13.
  // between-config variance 0.5 is below the mean SE^2 (0.533 + 3.2) / 2, so tau^2 = 0: no real difference
  const r = rankFinals([{ name: "b", scores: [13] }, { name: "a", scores: [10, 14, 10, 14, 12, 12] }], { pick: 1 });
  expect(r.tau).toBe(0);
  expect(r.picks).toEqual(["a"]);
  expect(r.bestDrawConfig).toBe("a"); // 14 beats 13, so the best draw is the firmer config here
  for (const row of r.rows) expect(row.shrunkMean).toBeCloseTo((12 + 13) / 2, 12);
});

test("the best single draw is flagged when its config is not picked", () => {
  // c drew one 15 among 8s; a and b sit steadily around 12
  const r = rankFinals([{ name: "a", scores: [12, 13, 12, 13] }, { name: "b", scores: [12, 12, 13, 12] }, { name: "c", scores: [8, 15, 8] }], { pick: 2 });
  expect(r.bestDrawConfig).toBe("c");
  expect(r.picks).not.toContain("c");
});

test("a real, large gap is settled: P(best) near 1 and the probabilities sum to 1", () => {
  const r = rankFinals([{ name: "lo", scores: [10, 11, 10, 11] }, { name: "hi", scores: [20, 21, 20, 21] }]);
  expect(r.picks[0]).toBe("hi");
  expect(r.rows.find((x) => x.name === "hi")!.pBest).toBeGreaterThan(0.999);
  expect(r.rows.reduce((a, x) => a + x.pBest, 0)).toBeCloseTo(1, 12);
  expect(r.rows.reduce((a, x) => a + x.pTopPick, 0)).toBeCloseTo(2, 12);
});

test("shrinkage weight is tau^2 / (tau^2 + se^2), computed by hand", () => {
  // given sd 2: a = [10,10,10,10] (se 1), b = [14] (se 2); grand 12, between var 8, mean se^2 2.5, tau^2 5.5
  const r = rankFinals([{ name: "a", scores: [10, 10, 10, 10] }, { name: "b", scores: [14] }], { sd: 2 });
  expect(r.tau).toBeCloseTo(Math.sqrt(5.5), 12);
  expect(r.rows.find((x) => x.name === "a")!.shrunkMean).toBeCloseTo(12 - 2 * (5.5 / 6.5), 12);
  expect(r.rows.find((x) => x.name === "b")!.shrunkMean).toBeCloseTo(12 + 2 * (5.5 / 9.5), 12);
});

test("deterministic for a fixed seed", () => {
  const c = [{ name: "a", scores: [11, 12, 10] }, { name: "b", scores: [12, 11] }, { name: "c", scores: [13] }];
  expect(rankFinals(c)).toEqual(rankFinals(c));
});

test("refuses what it cannot estimate", () => {
  expect(() => rankFinals([{ name: "a", scores: [5] }, { name: "b", scores: [6] }])).toThrow(/cannot be estimated/);
  expect(() => rankFinals([{ name: "a", scores: [5, 6] }, { name: "a", scores: [6, 7] }])).toThrow(/unique/);
  expect(rankFinals([{ name: "a", scores: [5] }, { name: "b", scores: [6] }], { sd: 1.5 }).sdSource).toBe("given");
});

test("parseConfigs", () => {
  expect(parseConfigs("base:14,10,9; edit:11,12")).toEqual([{ name: "base", scores: [14, 10, 9] }, { name: "edit", scores: [11, 12] }]);
  expect(() => parseConfigs("base 14,10")).toThrow(/name:score/);
  expect(() => parseConfigs("base:14,,10")).toThrow(/empty/);
  expect(() => parseConfigs("base:14,x")).toThrow(/numbers/);
});

test("probabilities do not depend on the units or offset of the scores", () => {
  const c = [{ name: "a", scores: [11, 12, 10] }, { name: "b", scores: [12, 11] }, { name: "c", scores: [13] }];
  const scaled = c.map((x) => ({ name: x.name, scores: x.scores.map((s) => s * 1e-12) }));
  const shifted = c.map((x) => ({ name: x.name, scores: x.scores.map((s) => s + 1e9) }));
  const p = (r: ReturnType<typeof rankFinals>) => r.rows.map((x) => [x.name, x.pBest, x.pTopPick]);
  expect(p(rankFinals(scaled))).toEqual(p(rankFinals(c)));
  expect(p(rankFinals(shifted))).toEqual(p(rankFinals(c)));
});

test("refuses a fractional pick and a non-positive sims", () => {
  const c = [{ name: "a", scores: [5, 6] }, { name: "b", scores: [6, 7] }];
  expect(() => rankFinals(c, { pick: 1.5 })).toThrow(/whole number/);
  expect(() => rankFinals(c, { sims: 0 })).toThrow(/sims/);
});
