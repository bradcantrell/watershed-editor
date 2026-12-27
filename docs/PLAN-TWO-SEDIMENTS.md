# Plan: fine soil and stones apart (open item 69)

Proposed 2026-12-27. Nothing here is built. Every number is from a source (named), measured in this
model (the decision is named), or marked **chosen**, **estimate** or **expected**.

## What is wrong today

The water carries one kind of sediment and has one room for it (`cap` in `feltCapacity`).

- **Soil under plants settles again at once.** The room is counted from the plants' critical shear,
  40 Pa for grass. Soil that raindrops have knocked loose is not held by roots any more, but it is
  treated as if it were. In check 40 a meadow loses 1.3e-5 of what bare ground does. Wischmeier and
  Smith (1978, tables 10 and 11) give 0.003 to 0.013. The check is red.
- **Making that room larger takes room from the stones.** Decision 147 counted it from the soil's own
  critical shear. The meadow came to 2.9e-3, but a stream was cut 48 mm by one storm in place of 74.
  The likely cause is that water already loaded with soil had no room left for stones. This was
  inferred, not traced.

## The proposal

Two kinds of sediment in the water, each with its own room. The ground stays one layer in the first build.

| | stones | fine soil |
|---|---|---|
| comes from | a stream's bed, the bed of a pond or lake | all other ground, rain splash, a washed-out beaver dam (**chosen**) |
| loosened by | as today: no limit of its own | as today: the plants' critical shear and `K_r` (decision 143), nothing under paving |
| room | as today: Wong and Parker 2006, equation 24, over 80 Pa | the same law over the bare soil's 2.3 Pa, against the soil's own share of the drag, `(n of bare ground / n of the flow)^1.5` (decision 147) |
| settles | as today, 0.05 per second | the same 0.05 per second at first, see below |

The two share one limit, 20 % of the water by volume (`CAPACITY_MAX_CONCENTRATION`). Over it, both
rooms shrink by the same factor. If a cell has less soil than both ask for, both get the same share.

The rule for fine soil's room uses a bed-load law for soil that partly floats. WEPP does something
similar: a transport capacity that goes with shear to the power 1.5, on the part of the shear the
soil feels (Foster and others 1995, equations 11.2.7 and 11.2.8). But WEPP works out its own
coefficient from Yalin's equation. Using ours is a **chosen** simplification.

### Settling, a second step and not part of the first build

WEPP lets soil settle at `beta V_f / q` times what is over the room, with `beta` 0.5 under rain
(equation 11.2.4). Per second that is `beta V_f / depth`. `V_f` can be worked out from grain size with
Ferguson and Church 2004 (J. Sedimentary Research 74, 933-937; the equation was confirmed from works
citing it, the paper itself is not read). WEPP's source (`prtcmp.for`, after Foster, Young and
Neibling 1985) gives the grains that eroded soil is made of. For a loam of 20 % clay and 40 % each of
silt and sand (**chosen** as an example), with `beta` at 1:

| grains | size, mm | density, g/cm³ | share | settles, m/s | per second in 5 mm | in 0.5 m |
|---|---|---|---|---|---|---|
| clay | 0.002 | 2.60 | 0.05 | 3.5e-6 | 0.0007 | 0.000007 |
| silt | 0.010 | 2.65 | 0.04 | 8.9e-5 | 0.018 | 0.0002 |
| small crumbs | 0.030 | 1.80 | 0.36 | 3.8e-4 | 0.077 | 0.0008 |
| large crumbs | 0.400 | 1.60 | 0.42 | 2.7e-2 | 5.4 | 0.054 |
| sand | 0.200 | 2.65 | 0.13 | 2.3e-2 | 4.7 | 0.046 |

So today's 0.05 per second fits sand in half a metre of water. Small crumbs settle about 65 times
slower there. In a thin film sand and large crumbs drop within a second. No single speed stands for
the whole soil, so one fine class would need a choice. That is a reason to leave it out until the
first build is measured.

## What it needs

**Buffers.** `exchangeFelt` already binds 8 storage buffers, which is the limit. No new binding is needed,
because existing buffers get wider.

| buffer | now | then | more at 1024 |
|---|---|---|---|
| `sed`, `sed2` | float | vec2: stones, fine | 8.4 MB for both |
| `ledger` | float | vec2, so each kind has its own balance | 4.2 MB |
| `stream` | vec2 | vec4: the soil's share of the drag, in sheet flow and in deeper water | 8.4 MB |

About 21 MB more at 1024 and 5 MB at 512. The largest of these buffers is 17 MB, well under the
128 MB binding limit check 50 tests with.

**Kernels.** No kernel is added. `transport` carries two values through the same 8 pipes. `exchangeFelt`
works out two rooms, two pick-ups and two deposits. `splash` and the dam kernel in `model/beaver.js`
write the fine part. `rooted` in `model/ecology.js` writes the drag share, as in decision 147.
Slumping, creep and the long-term routing do not change. Suspended sediment is not saved in scenes, so the scene format does not change.
`readSuspended` and `readLedger` must return both kinds. Checks 18, 21, 40, 64, 72 and 135 read them or the buffers.

**Step cost.** Not measured. What is known:

- The drag share and larger room of decision 147 cost 0.002-0.006 ms a dry step and 0.003-0.007 in rain. All
  of that comes back here.
- On top comes a second value through `transport` and `exchangeFelt`. I have no measured basis for a number.
- Check 87 takes about 60 s at 0.193 ms a step (59-64 s in three runs, limit 66), so each 0.001 ms more adds about 0.3 s (if the time goes
  with the step). The part already measured would add 0.6 to 1.9 s.

The slower clock accepted on 2026-12-27 does not cover this (decision 148). **It cannot be built without an answer of its own.**

## What it would not fix

- **The yearly rate may rise further over the range.** Doyles River gives 8.7 m/Myr against a range of 1.5-8. Decision 147
  gave 10.6 even with the streams cut less. With the streams cut as before and soil leaving too, more is **expected**.
- **The two cell sizes may still disagree.** A 77 mm storm gave 2.11 times as much at 1024 as at 512 with decision 147's rule, 1.65 without.
  Nothing here is aimed at that.
- **The ground does not remember what settled.** Fine soil dropped on a stream's bed counts as stones when it is
  picked up again, and slopes hold no stones to send down. Beds would still lose stones that nothing replaces (decision 143).
  Remembering it needs a fine and a stony part in `terrain.soil`, which five model files use.
- **Sand helps stones move.** Wilcock and Crowe 2003 (J. Hydraulic Engineering 129, 120-128) found that sand on a bed
  makes gravel move more easily. The two kinds here do not affect each other. Only the abstract is read.
- One stone size everywhere (open item 66), and crops (open item 67).

## Steps, if it is approved

1. **A probe first.** Two rooms on a branch, with a switch that sends everything to the stones' part under today's rule.
   With the switch on, the result must be the same as today bit for bit. Then measure the step's cost, dry and raining, in
   three pairs of runs. Stop here if it is over the limit.
2. **The fine soil's room.** Run check 40 and decision 147's table again. This also tests whether shared room was why the streams were cut less.
3. **Checks and texts.** A new check that a stream loaded with fine soil still takes up as many stones as clear water does, below the
   20 % limit, and that each kind balances on its own. Then the README's lines on what the erosion gets wrong.
4. **Settling by grain size**, only if step 2 leaves a reason for it.

Limits to set before any run. These are decision 147's, so the two attempts can be compared:

| | limit |
|---|---|
| check 40, meadow over bare | 0.003-0.013 |
| check 40, forest over bare | at most 0.001 |
| soil worn to rock on Doyles River after 1 / 3 storms, % | 0.110 / 0.336 |
| hollows after 3 storms | not stripping |
| streams cut by 1 storm, mm | 67.5-82.5 |
| sediment out in a 77 mm storm, 1024 over 512 | no more than 1.65 |
| yearly rate, m/Myr | for Brad, see below |
| a water step, ms more | for Brad, see below |

## Decisions for Brad

1. **The clock.** How much slower may it get? This has to be settled first. Without some room the work should wait.
2. **The yearly rate.** Is a rate further over the range acceptable, if soil then leaves grass and forest as measured? If not, a limit
   is needed before the runs.
3. **The ground's memory.** Leave it out of the first build (recommended), or do it at once at a higher cost.

**Recommendation:** build steps 1 and 2 once the clock is settled, and decide on the rest from their numbers. The page works without it, and
the README already says what is wrong.

## Sources

- Foster and others 1995, WEPP technical documentation, chapter 11 (read).
- `prtcmp.for` in the WEPP source (read), after Foster, Young and Neibling 1985, Trans. ASAE 28, 133-139 (not read).
- Wong and Parker 2006, equation 24 (read, decision 143). Wilcock, Pitlick and Cui 2009, equation 2.13 (read, decision 147).
- Wischmeier and Smith 1978, as used in check 40.
- Ferguson and Church 2004 and Wilcock and Crowe 2003: not read in full, see above.
- Looked at and not used: Hairsine and Rose 1991, where soil settles by its own speed and raindrops lift it again from a loose layer.
  It needs that layer stored for each cell, and its equations were not read.
