# Plan: the water follows the season (open item 72)

Proposed 2026-12-30. Nothing here is built. Every number is from a source (named), measured in this
model (the decision is named), or marked **chosen**, **estimate** or **expected**.

## What is wrong today

The season setting changes how the plants look and the date on the clock. The water does not know it.
Plants ask for 4 mm a day all year (`ECO_PET_MM_PER_DAY`), and open water loses 5 mm a day all year
(`EVAPORATION_DEFAULT_MM_PER_DAY`). A January stream loses water as in July. At the gauges' basins
open water takes 5, 7 and 18 mm in a winter, which is too much (decision 150).

## What the plants would ask for in each month

Hamon 1961's demand for the three gauged basins, mm a day, from `tools/gauge_rain.py`. Each figure is
the mean of the months already built for decision 150's runs.

| J | F | M | A | M | J | J | A | S | O | N | D |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 0.2 | 0.2 | 0.8 | 1.7 | 2.4 | 3.3 | 3.6 | 3.1 | 1.9 | 1.2 | 0.7 | 0.3 |

May to September rest on three years only (1962, 1967 and 1983), the other months on 15 to 17. Before
building, the table is made again from 30 years of the same weather grid at Doyles River.

## The proposal

1. **The plants' demand is the month's figure,** read between the middles of the months, so that it
   moves smoothly with the season slider and with the clock at a day a second and faster.
2. **Open water follows the same curve,** scaled so that July keeps its 5 mm a day. January comes to
   about 0.3. That open water keeps the plants' curve is **chosen**. Deep water warms and cools later
   than the air, and the model's ponds are shallow.
3. **Leaves and litter** take their winter values from November to April, as in decision 150's gauge
   runs. This matters only once interception is on.
4. **The "evaporates" slider** sets July's rate. Its readout shows the rate for the date.
5. **Everywhere else as now.** Rain does not follow the season, and neither does the plants' own clock.
   There is no snow.

It is two numbers sent to the graphics card, so a step costs no more (**expected**, measured in the tests).

## What a visitor would see

- **In July, when the page opens, a little less loss than now:** 3.6 mm a day for the plants in place
  of 4. Open water is unchanged.
- **In winter, wetter soil and streams that hold their flow between storms.**
- **Moving the slider does not remake the soil.** Going from July to January keeps July's soil until
  rain and time change it. The guide should say so.
- **Storms set in winter** give the plants the same 32.7 years of growth as in summer, on wetter soil.
  What that does to the plants is one of the tests.

## The spun-up states and the opening

**They do not have to be made again.** The spin runs with no demand and no evaporation, only the
year's mean recharge. Open item 72 said they were made at summer's rates, and that was wrong. If the
new numbers are named so that the states' key takes them in, the files get a new key and nothing else
(`dev/analysis/rekey-spun.mjs`).

The opening keeps one limit. It stands for the year's average flow whatever the season is set to,
where a real July stream is lower and a January one higher. Openings by season would be a separate step.

## It may not be enough for the soil law

Decision 150 holds the soil law back until this is built and the page test is passed.

- With 1983's own demand the second soil test would pass: 1.5 % of cells short of water, against 14.0 %.
- **The plants would probably still fail.** At 1983's own demand 7.4 % of the cover differs, with a
  limit of 5 %.
- July's 3.6 mm is close to today's 4, so the storm after 30 dry days is likely to fail as well. It
  missed by a wide margin (-66.5 %, limit 10 %).

So this step is worth doing for the season's own sake. The soil law is a separate question.

**At the gauges, winter flow gets slightly further off.** The model already gives too much there, and
open water would take less. The most it can add is what open water takes now, 5, 7 and 18 mm a winter.

## Tests

Limits are written down before any run, and today's page is checked against each one first.

1. **A new check:** the demand and the open-water rate on the 15th of each month, by the slider and by
   the clock, and back in July after the season is moved around. The other checks set their own rates
   or run in July.
2. **The page test of decision 150 from a July opening,** with the season on: as today, with
   interception, and with the soil law too. The runs of today's page exist already. Same limits, except
   the wear to rock, which today's page fails. It is judged against today's page (how far is to be set).
3. **A January opening:** the default storm at the opening, after 7 dry days and after 30. The harm
   limits do not fit here, since winter should differ from July. What is tested is that the soil is
   wetter than in July and that the stream after 30 dry days is no lower.
4. **The gauges:** the winters of NF Moormans and Rush River with interception, open water by season.
   Winter flow may rise by no more than open water takes now.
5. **All the checks,** and the step cost with the graphics card to itself.

## GPU hours

From the times of decision 150's runs. All on the shared lease except the step cost.

| | hours |
|---|---|
| July page test, three arms, without the runs at 1983's own demand | 6.0 |
| January, two arms (as today, with interception) | 1.5 |
| gauges, 6 winters at 512 | 3.0 |
| all the checks, once | 0.6 |
| step cost, on the exclusive lease | 0.2 |
| **total** | **about 11.3** |

Without the soil law's arm the July test takes 4.0 hours, and the total is about 9.3.

## For Brad to decide

1. **The plants' demand in July:** Hamon's 3.6 mm a day, or today's 4 with the other months scaled to
   it. Proposed: Hamon's. It has a source, and decision 150's gauge runs use it. With 4 the July page
   stays exactly as it is.
2. **Open water by the same curve,** with July kept at 5 mm a day.
3. **Whether to test the soil law again in this step,** for 2 more hours, or leave it for later.
   Proposed: leave it. The tests above already say it would probably fail.
