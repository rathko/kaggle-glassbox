import { test, expect } from "bun:test";
import { fitBetaBinomial, simulateShakeup, parseField } from "./shakeup";

test("fitBetaBinomial: intra-class correlation by moments, computed by hand", () => {
  // n = 10, counts 3 and 7: mean 5 (rate 0.5), sample variance 8, binomial variance 2.5
  // rho = (8 / 2.5 - 1) / 9 = 0.24444
  const f = fitBetaBinomial([3, 7], 10);
  expect(f.mean).toBe(0.5);
  expect(f.rho).toBeCloseTo((8 / 2.5 - 1) / 9, 12);
  expect(f.alpha).toBeCloseTo(0.5 * (1 / f.rho - 1), 12);
  expect(f.alpha).toBeCloseTo(f.beta, 12);
});

test("fitBetaBinomial: a field with less spread than binomial reports no real differences", () => {
  expect(fitBetaBinomial([5, 5, 5, 5, 6, 4], 10).rho).toBeLessThan(0);
  expect(() => fitBetaBinomial([5], 10)).toThrow(/two teams/);
  expect(() => fitBetaBinomial([0, 0], 10)).toThrow(/between 0 and 1/);
  expect(() => fitBetaBinomial([3, 11], 10)).toThrow(/whole number in/);
});

test("teams that really differ keep their places; a field of pure noise reshuffles", () => {
  // ten strong teams far above a thousand weak ones: the top 10 survives
  const strong = simulateShakeup(parseField("50x10,5x1000"), { tasksPublic: 58, tasksPrivate: 58, top: 10, sims: 20 });
  expect(strong.retained.median).toBeGreaterThanOrEqual(9);
  // everyone at the same level up to binomial noise: almost nobody stays
  const noise = simulateShakeup(parseField("12x50,11x150,10x300,9x300,8x150,7x50"), { tasksPublic: 58, tasksPrivate: 58, top: 10, sims: 50 });
  expect(noise.fit.rho).toBeLessThan(0.05);
  expect(noise.retained.median).toBeLessThanOrEqual(2);
  expect(noise.medianPrivateRankShare.median).toBeGreaterThan(0.05);
});

test("deterministic for a fixed seed", () => {
  const f = parseField("14x5,12x40,10x100,8x40,4x15");
  const o = { tasksPublic: 58, tasksPrivate: 62, top: 5, sims: 20 };
  expect(simulateShakeup(f, o)).toEqual(simulateShakeup(f, o));
});

test("parseField expands COUNTxTEAMS", () => {
  expect(parseField("3x2,5,0x1")).toEqual([3, 3, 5, 0]);
  expect(() => parseField("3x2,,5")).toThrow(/empty/);
  expect(() => parseField("0.24x3")).toThrow(/solved count/);
  expect(() => parseField("3x0")).toThrow(/multiplicity/);
});

test("realShare is the variance share of one count: n rho / (1 + (n - 1) rho)", () => {
  const f = fitBetaBinomial([3, 7], 10);
  expect(f.realShare).toBeCloseTo((10 * f.rho) / (1 + 9 * f.rho), 12);
  expect(fitBetaBinomial([5, 5, 5, 5, 6, 4], 10).realShare).toBe(0);
});

test("ties share one priority on both boards: an all-tied field with no real spread keeps its order", () => {
  // every team on the same count, n = 1 private task: private counts are 0 or 1, so ties dominate; a shared
  // tie-break carries the public order into each private tie group, so retention beats independent shuffling
  const r = simulateShakeup(parseField("1x50,0x50"), { tasksPublic: 1, tasksPrivate: 1, top: 10, sims: 200 });
  expect(r.retained.mean).toBeGreaterThan(2.5); // independent tie-breaks give about 1
});

test("median private rank of an even-sized top group averages the two middle ranks", () => {
  // two teams far above 98 others: they hold ranks 0 and 1, so the median rank is 0.5 / 100
  const r = simulateShakeup(parseField("57x2,1x98"), { tasksPublic: 58, tasksPrivate: 58, top: 2, sims: 20 });
  expect(r.medianPrivateRankShare.median).toBeCloseTo(0.5 / 100, 12);
  expect(r.retained.mean).toBe(2);
});

test("refuses bad top and sims, and caps the aggregate field before expanding it", () => {
  const f = parseField("5x10,4x10");
  expect(() => simulateShakeup(f, { tasksPublic: 10, tasksPrivate: 10, top: 0 })).toThrow(/top/);
  expect(() => simulateShakeup(f, { tasksPublic: 10, tasksPrivate: 10, sims: 0 })).toThrow(/sims/);
  expect(() => parseField("1x600000,2x600000")).toThrow(/more than 1000000 teams/);
});
