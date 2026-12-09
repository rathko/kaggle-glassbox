# Post-mortem: what the private board said

The main track closed on 2 December 2026. The private leaderboard is marked preliminary until the hosts finish
their checks; every number below was read on 5 December and may move slightly.

## Our result

Our best public draw was 14 of 58 tasks (0.24, public rank 13 of 7,142). On the private board, the same bytes
scored 8 of 58 (0.13, rank 3,693).

| | public | private |
|---|---|---|
| our best public draw | 14 / 58 | 8 / 58 |
| our best private draw | 10 / 58 | 10 / 58 |
| mean of our 19 working 31B submissions | 9.7 / 58 | 7.2 / 58 |
| rank correlation, public vs private (those 19) | | Spearman 0.34 |

The paper argued that one draw on 58 tasks cannot rank configs that differ by a task or two. The private board
is the out-of-sample test of that argument, and it held.

## The field

| public group | teams | retained in the private top of the same size | median private rank |
|---|---|---|---|
| top 10 | 10 | 1 | 691 (top 9.7%) |
| top 22 (everyone at 0.24 or 0.25) | 22 | 1 | 2,011 (top 28%) |
| top 50 | 50 | 2 | 1,405 (top 20%) |

Private ranks 2 to 4 (0.22) came from public ranks 2,152 to 4,381. The private 1st place (0.34) is a team whose
own writeup describes a patch that makes the target tests report a pass without fixing the issue. The hosts had
not ruled on it when this was written. It does not change the numbers above beyond one place.

The displayed private scores (0.34, 0.22, 0.20, 0.18, 0.17, 0.15, 0.13, ...) are all floors of k/58, and 62 is
ruled out, so the private split is most likely 58 tasks as well. `lb quant` does this check for one score.

## Could we have seen it coming? `lb shakeup`

`lb shakeup` needs only the public board: the solved counts of every team. It splits their spread into binomial
noise and real differences between teams (a beta-binomial fitted by moments), draws each team's true rate from
its posterior given its own public count, then draws a private count from that rate. Ties go to one random
priority per team, kept on both boards, as Kaggle breaks ties by date. The public field on the
last day, as counts:

```sh
bun run lb shakeup --tasks 58 --private-tasks 58 --top 10 --sims 200 \
  --field 15x1,14x21,13x156,12x793,11x1439,10x1282,9x916,8x550,7x344,6x286,5x276,4x249,3x267,2x228,1x114,0x220
```

| | forecast (noise only) | observed |
|---|---|---|
| real differences between teams, rho | 0.008 (33% of the spread of one team's count) | |
| public top 10 still in the private top 10 | 0 (90%: 0-1) | 1 |
| public top 22 still in the private top 22 | 0 (90%: 0-1) | 1 |
| public top 50 still in the private top 50 | 1 (90%: 0-3) | 2 |
| median private rank, public top 22 | top 29% (90%: 18-45%) | top 28% |
| median private rank, public top 10 | top 26% (90%: 11-50%) | top 9.7% |
| median private rank, public top 50 | top 28% (90%: 20-38%) | top 20% |

The forecast was right about the shake-up itself: almost nobody keeps a top place. The public top 10 and top 50
landed at or past the good edge of the noise-only band, so the teams at the top did have a small real edge. It was
just far smaller than the public order suggested. Run this before choosing finals, and before believing a rank.

## Choosing finals: `lb finals`

`lb finals` ranks configs by their mean over scored draws, shrunk toward the grand mean by how much real
spread between configs the draws support (empirical Bayes). It says how likely each one is to be the best, and
flags when the config with the best single draw is not the one to pick. Our 18 31B configs (relabelled A to R
by public mean), with the per-draw SD of about 1.6 tasks measured by several teams on this board:

```sh
bun run lb finals --sd 1.6 --configs "A:10,14;B:11;C:11;D:11;E:11;F:11;G:10;H:10;I:10;J:10;K:9;L:9;M:9;N:9;O:8;P:7;Q:7;R:7"
```

```text
real spread between configs: SD 0.00 (none above the noise: the picks below are the firmest configs, not better ones)
=> pick: A, B
one draw only: 17 configs; a second draw narrows a config SE by about 30%
```

The honest answer was that our public scores could not tell our configs apart: from a baseline-level 7 to the
best 12, the spread of the means is fully explained by their own noise. Every config had one draw except one,
which is the real mistake. Its two public draws were 10 and 14; both scored 8 on the private board.

## What we would do differently

1. Spend scored slots on repeat draws of two or three configs, not one draw each of many. Eighteen single
   draws bought almost no information.
2. Pick finals by mean over draws (`lb finals`), never by the best draw.
3. Run `lb shakeup` on the public board early. When it says rho is near zero, a public rank is not worth
   optimising for, and the time is better spent on what a local, larger, paired evaluation can measure.
