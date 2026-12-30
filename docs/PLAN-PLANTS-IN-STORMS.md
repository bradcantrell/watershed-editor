# Plan: plants that outlive a storm (open item 73)

Proposed 2026-12-30. The diagnosis is measured. Nothing of the proposal is built. Every number is from
a source (named), measured in this model, or marked **chosen**, **estimate** or **expected**.

## What is wrong today

One default storm (180 mm in 6 h) on Doyles River, 1024 cells, from the page's opening:

| % of the map | before | after |
|---|---|---|
| dry oak-pine forest | 64.8 | 17.0 |
| cove hardwoods | 18.0 | 17.6 |
| streamside trees | 2.8 | 33.5 |
| meadow | 13.0 | 12.6 |
| wetland | 0.0 | 0.4 |
| bare | 1.4 | 19.0 |

**The cause is how the plants read wet ground.** Where a plant can grow is worked out again at every
plant step from the water under the ground at that moment (decision 82). At the end of the rain 88 %
of the map has room for less than 5 mm more, against 4 % before. In those same six hours the plants
live through 32.7 years (decision 144). So they take six wet hours for three wet decades. Oak-pine dies
back on the slopes, and streamside trees move in.

Smaller storms do it too. The share left bare is 8 % after 30 mm in 6 h, 14 % after 51 mm (about once
a year), 31 % after 108 mm (once in 25 years) and 12 % after 212 mm (once in 1,000 years). The larger
ones leave less because their extra plant years let the streamside trees fill in.

## Each cause by itself

Bare ground added by each cause, beyond what 32.7 years of growth give without any of them (3.3 % bare).

| cause | points of the map | follows | where |
|---|---|---|---|
| wet ground read as the site's lasting state | 15.0 | the plant years | nearly all on slopes (13.6) |
| ground cut or buried over 5 cm | 0.45 | the storm: a one-time loss for each 5 cm | channels, then hollows |
| water over 0.5 m deep | 0.41 | **the plant years** | valley floor and channels |
| dry soil | none in a storm | | |
| death by age | the model has no such rule | | |

- **Does a flood of hours count as years under water? Yes.** The loss is a rate per year, and the year
  is the plants' own. Flooded cells stood under 0.5 m for 2.4 hours on average, about 13 plant years. At
  10 a year, upland trees and grass there are gone. But only 1.1 % of the cells are flooded that deep.
- **By community:** oak-pine loses 47.9 points of the map, 40.5 of them on slopes. Streamside trees gain
  30.6. Cove hardwoods, meadow and wetland change by under half a point each.
- **The 3.3 % without any cause** is where the opening's map has plants and the model's own rules allow
  fewer, on steep or thin-soiled ground. It is not storm damage.

## Does it come back?

Bare share, % of the map, with growth and no further rain:

| | right after | 1 year | 5 years | 20 years |
|---|---|---|---|---|
| on the ground as it is 18 h after the rain | 19.0 | 17.4 | 11.3 | 6.3 |
| after 7 dry days first | 19.0 | 23.6 | 26.0 | 9.7 |

- **It first gets worse once the ground drains,** because the streamside trees then stand on dry slopes
  and die back. After 20 years oak-pine is at 43 % in the second case, where it began at 65.
- **On the page nothing comes back without rain.** The plants' clock runs only while it rains, or in the
  long-term mode. Another storm starts the damage again.
- **The long-term mode does not repair it by itself.** From the code, not run: it grows the plants on
  the ground's water as the last storm left it.

## The page's own yearly erosion

By decision 143's method, Doyles River at 1024. The measured range is 3.0-16 m/Myr.

| | m/Myr |
|---|---|
| plants held still (decisions 143 and 147 say 8.9 and 8.7) | 8.7 |
| **the page, plants on their clock** | **10.3** |
| the page, but plants do not see the storm's wet ground | 11.4 |

The rate stays inside the range, so it is not the reason to change this. Mending the plants does not
lower it either: 0.30 % of the soil cells still wear to rock in a default storm, against 0.34 % now and
0.10 % with plants held. That part comes from plants torn out where streams cut and bury.

## Three ways to mend it

### A. Plants read the ground's lasting wetness (proposed)

Each cell keeps a slow mean of its wetness over **water time**, about 10 to 30 days (**chosen**, to be
tested). The plants read that in place of the moment's. Six hours of storm then move it by 1 to 3 %.
A dam, a dug channel or a wet month still change it. The flood rule counts hours under water as hours.

- **A visitor sees** forest that stays forest through a storm, torn only where water cut, buried or
  stood deep for long. With the storm's wetness kept out, a default storm leaves 4.2 % bare in place of
  19.0, and oak-pine at 63 % (measured with the opening's wetness held, which stands in for the slow mean).
- **Touches** decision 82 (it adds the mean), and the flood rule of stage 2.
- **Risk, the beavers.** A pond is meant to drown trees and leave a wet meadow within a few beaver years,
  which can be hours of water time. With hours counted as hours that would be too slow. Water standing
  behind a dam would keep today's rule. The beaver checks (75 and 116) must still pass.
- **Cost:** one more number for each cell. The step cost has to be measured.

### B. The storm's plant years are given after the ground has drained

The plants stand still while it rains and get their 32.7 years afterwards.

- **A visitor sees** nothing happen in the storm, then a sudden change. Given 18 hours after the rain
  the bare share is still 7.0 %, since a third of the map is still nearly full. It would have to wait
  about a week of water time, which is long at the page's usual speed.
- **Touches** decision 144, and the beavers' storm years, which share the clock.

### C. A storm gives the plants no more than its own share of a year

`LIFE_YEARS_PER_YEAR_OF_RAIN` goes from 200 to 1. A default storm is then 0.16 plant years.

- **A visitor sees** 4.3 % bare after a storm. But plants torn out by a storm do not grow back in a
  session, and succession shows only in the long-term mode. The wear to rock stays (0.35 %).
- **Touches** decision 144, which chose 200 so that plants, soil creep and beavers do in a session what
  they did before. The value has no source. All three would slow down 200 times.

## Recommendation

**A.** It mends the cause and keeps the plants' fast clock, which is what makes succession visible.
B leaves part of the fault. C removes what the clock is for.

## What this does to decision 150

**The plants' part of its page test was measured against plants that this fault had already changed.**
After 30 dry days and a storm, *start* has 28 % oak-pine and the soil law's arm 56, and the opening has
65. So what was counted there as the soil law's harm is partly less damage by this fault. The plant rows
of that table should be measured again once this is mended. The soil and flood results do not rest on it
in the same way, and the soil law stays off.

## Tests and GPU hours for A

Limits are written before the runs, and today's page is checked against each one first.

| | hours (estimate) |
|---|---|
| one, three and week-apart default storms, and May to July 1983 | 1.2 |
| the length of the mean, three values | 0.5 |
| the yearly rate at 1024 | 0.4 |
| all the checks once, with a new one: a storm leaves the plants on dry slopes alone, and ground kept wet for a season changes them | 0.6 |
| step cost, on the exclusive lease | 0.2 |
| **total** | **about 2.9** |
| afterwards, decision 150's page test again, three arms | 7.3 |

## For Brad to decide

1. A, B or C.
2. Whether this goes before open item 72 (water that follows the season). Proposed: yes. It is live now,
   and every later test of plants rests on it.
