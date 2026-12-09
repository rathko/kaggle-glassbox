// finals: choose final submissions by what repeated draws say, not by the luckiest one.
//
// Each config has one or more scored draws (solved counts, or any score). The best single draw is mostly a
// record of luck when the run-to-run SD is close to the gap between configs, so this ranks configs by their
// mean, and says how likely each one is to be the truly best, given the noise. The per-draw SD is pooled over
// every config with two or more draws (or given), because one or two draws per config cannot estimate it.
//
// Means are shrunk toward the grand mean (empirical Bayes): a config's mean counts for as much as the real
// spread between configs (tau^2) allows against its own noise (SE^2). Without this, a config with one lucky
// draw outranks a config with five honest ones, which is the very mistake this exists to prevent.
//
// Scores must be higher-is-better (negate a loss). The SD and tau are plugged in as if known, so with few draws
// and few configs P(best) is more confident than the data alone justifies.
import { mulberry32 } from "../stats/seeded-random";

export interface ConfigDraws { name: string; scores: number[] }
export interface FinalsRow {
  name: string; draws: number; mean: number; bestDraw: number;
  /** standard error of the mean, from the pooled per-draw SD */
  se: number;
  /** mean shrunk toward the grand mean by tau^2 / (tau^2 + se^2); the ranking key */
  shrunkMean: number;
  /** share of simulations in which this config has the highest true mean */
  pBest: number;
  /** share of simulations in which this config is among the true top `pick` */
  pTopPick: number;
}
export interface FinalsResult {
  rows: FinalsRow[]; sd: number; sdSource: "pooled" | "given"; pooledDf: number;
  /** estimated real spread (SD) between configs' true means; 0 means none is detectable above the noise */
  tau: number; grandMean: number;
  picks: string[]; bestDrawConfig: string; sims: number;
}

/** Pooled within-config SD over configs with at least two draws; df = sum(n_i - 1). */
export function pooledSd(configs: ConfigDraws[]): { sd: number; df: number } {
  let ss = 0, df = 0;
  for (const c of configs) {
    if (c.scores.length < 2) continue;
    const m = c.scores.reduce((a, b) => a + b, 0) / c.scores.length;
    for (const x of c.scores) ss += (x - m) ** 2;
    df += c.scores.length - 1;
  }
  return { sd: df > 0 ? Math.sqrt(ss / df) : NaN, df };
}

function gauss(rnd: () => number): number {
  // Box-Muller; 1 - u keeps log away from 0
  const u = 1 - rnd(), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function rankFinals(configs: ConfigDraws[], opts: { pick?: number; sd?: number; sims?: number; seed?: number } = {}): FinalsResult {
  const pick = opts.pick ?? 2, sims = opts.sims ?? 20_000;
  if (configs.length < 1) throw new RangeError("need at least one config");
  if (configs.some((c) => c.scores.length < 1)) throw new RangeError("every config needs at least one draw");
  if (new Set(configs.map((c) => c.name)).size !== configs.length) throw new RangeError("config names must be unique");
  if (!Number.isSafeInteger(pick) || pick < 1) throw new RangeError("pick must be a whole number, at least 1");
  if (!Number.isSafeInteger(sims) || sims < 1) throw new RangeError("sims must be a whole number, at least 1");
  const pooled = pooledSd(configs);
  const sd = opts.sd ?? pooled.sd;
  if (!(sd > 0) || !Number.isFinite(sd)) throw new RangeError(opts.sd === undefined
    ? "no config has two or more draws, so the per-draw SD cannot be estimated: give it (from repeated draws of one config)"
    : "sd must be positive");
  const base = configs.map((c) => {
    const n = c.scores.length, mean = c.scores.reduce((a, b) => a + b, 0) / n;
    return { name: c.name, draws: n, mean, bestDraw: Math.max(...c.scores), se: sd / Math.sqrt(n) };
  });
  // between-config variance by moments: spread of the means minus what their own noise explains
  const grand = base.reduce((a, b) => a + b.mean, 0) / base.length;
  const tau2 = base.length < 2 ? 0 : Math.max(0, base.reduce((a, b) => a + (b.mean - grand) ** 2, 0) / (base.length - 1) - base.reduce((a, b) => a + b.se ** 2, 0) / base.length);
  const post = base.map((b) => {
    const w = tau2 / (tau2 + b.se ** 2);
    return { m: grand + w * (b.mean - grand), s: Math.sqrt(w * b.se ** 2) };
  });
  // posterior per config: true mean ~ N(shrunk mean, shrunk SD); count how often each one comes out on top.
  // With tau^2 = 0 every posterior is the same point, so the counts become a uniform random tie-break.
  const rnd = mulberry32(opts.seed ?? 20261205);
  const best = new Array(base.length).fill(0), top = new Array(base.length).fill(0);
  const k = Math.min(pick, base.length);
  const idx = base.map((_, i) => i);
  for (let s = 0; s < sims; s++) {
    const t = post.map((p) => p.m + p.s * gauss(rnd));
    // exact ties (every pair, when tau^2 = 0) go to a fresh random order; nothing is added to the scores,
    // so the probabilities do not depend on the units or offset of the scores
    const prio = post.map(() => rnd());
    idx.sort((a, b) => (t[b]! - t[a]!) || (prio[b]! - prio[a]!));
    best[idx[0]!]++;
    for (let j = 0; j < k; j++) top[idx[j]!]++;
  }
  const rows: FinalsRow[] = base.map((b, i) => ({ ...b, shrunkMean: post[i]!.m, pBest: best[i] / sims, pTopPick: top[i] / sims }))
    // by shrunk mean; on a tie (always, when tau^2 = 0) the config with more draws, then the higher raw mean
    .sort((a, b) => (b.shrunkMean - a.shrunkMean) || (b.draws - a.draws) || (b.mean - a.mean));
  const bestDrawConfig = [...base].sort((a, b) => b.bestDraw - a.bestDraw || b.mean - a.mean)[0]!.name;
  return { rows, tau: Math.sqrt(tau2), grandMean: grand, sd, sdSource: opts.sd === undefined ? "pooled" : "given", pooledDf: pooled.df, picks: rows.slice(0, k).map((r) => r.name), bestDrawConfig, sims };
}

/** Parses "a:14,10,9;b:11,12" into configs. */
export function parseConfigs(s: string): ConfigDraws[] {
  return s.split(";").map((part) => part.trim()).filter((p) => p !== "").map((part) => {
    const m = /^([A-Za-z0-9_.-]+):(.+)$/.exec(part);
    if (!m) throw new RangeError(`config "${part}" must look like name:score,score,...`);
    const toks = m[2]!.split(",").map((t) => t.trim());
    if (toks.some((t) => t === "")) throw new RangeError(`config ${m[1]} has an empty score (check for a doubled or trailing comma)`);
    const scores = toks.map(Number);
    if (scores.some((x) => !Number.isFinite(x))) throw new RangeError(`config ${m[1]} scores must be numbers`);
    return { name: m[1]!, scores };
  });
}
