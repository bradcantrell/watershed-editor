# Plan: plants that outlive a storm (open item 73)

**Done: on by default at 20 days since release 2027-01-01-a, without interception (decision 152).** What follows is the record.

Proposed 2026-12-30. **Brad chose A on 2027-01-01,** before open item 72, knowing that plants will answer
digging and walls more slowly. The diagnosis is measured. The limits below were written before A was built. Every number is from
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
  fewer, most likely on steep or thin-soiled ground. It is not storm damage, but it adds to the wear (below).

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
lower it either.

## The wear to rock that is left, 0.30 %

With A one default storm still wears 0.30 % of the soil cells to rock, against 0.34 % now and 0.10 % with
the plants held still. (An earlier version of this plan put it down to plants torn out by streams. That
was wrong. It is the smaller part.)

| | to rock, % | added |
|---|---|---|
| plants held still | 0.10 | |
| 32.7 years of growth, no damage by the storm | 0.23 | **0.13, follows the plant years** |
| and plants torn out where the ground is cut or buried over 5 cm | 0.29 | 0.06, follows the storm |
| and deep water, on the plants' clock as today | 0.30 | 0.01, follows the plant years |

- **The larger part is the opening's map meeting the model's rules.** The page opens with the plants of
  the land cover map. Where the model allows fewer, most likely on steep or thin-soiled ground, they thin out over the
  storm's 32.7 years. About 16,000 cells off the streams, 1.5 % of the map, go more than half bare with no
  storm damage at all. Bare ground there wears faster. **This is not right behaviour for a storm:** those
  plants would not die in six hours.
- **The part from torn-out plants is right in kind.** A bank that loses its plants does wear faster.
- **But the plants' clock makes that part too small.** Torn ground gets decades of regrowth while it
  still rains. With the clock 200 times slower, 54 % of the channel cells' area is bare after the storm in
  place of 38, and 0.35 % of the soil cells wear to rock. That run also had the wet-ground fault and the
  flood rule, so the tearing's own share in it is not known.
- **So the two errors pull against each other,** and 0.30 % cannot be called right or wrong yet. Two short
  runs would settle it: a storm on plants that have first settled for 33 years, and the same with no
  regrowth while it rains.

**The limit is to be measured again, not met by tuning.** The 0.27 % was measured with the plants held
still, on the page before decision 143. It says nothing about a page whose plants are alive. Once A is
built, the wear is measured with the plants on their clock and written down as the new reference.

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

**How the slow mean starts**

| when | the mean starts as |
|---|---|
| a shipped scene opens on its spun-up state | that state's own wetness, set once the state is loaded. It stands for the year's average flow, which is what a lasting wetness should be. The states do not change |
| a landscape without a spun-up state | the wetness at the end of its relaxed start |
| a saved scene opens | the mean saved in the file, a new grid beside the plants' others |
| a scene saved before this | the wetness at the end of the relaxed start. The groundwater is not in the file today, so a saved scene already opens on that |
| a visitor digs, fills or builds a wall | nothing is reset. The mean moves as the groundwater does |
| a beaver dam holds a pond | under the pond the plants read the moment, as today, and the mean is set to it. When the dam falls the mean dries from there |
| the long-term mode | the mean as it was on entering, since the water stands still there. Today it is the last storm's wet ground |

**What digging means for a visitor.** Ten to 30 days of water time is 1 to 3 hours of watching at the page's
usual speed, and 10 to 30 seconds at a day a second. The plants also need rain for their clock. So after
digging a channel, the plants answer only after a while at a faster speed, and then rain. Plants cut or
buried by the digging still go at once. The guide would need a sentence on this. Trees behind a wall the
visitor built drown over weeks of water time, not at once as behind a beaver dam.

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

## The limits for A (written 2027-01-01, before any of it was built or run)

A is built behind a switch that is off until these pass. Each storm is set against its own control: the same
opening and the same plant years, with no storm at all. So what is counted is what the storm did to the
plants, and not the thinning that growth alone brings. Doyles River from its spun-up opening, 1024 cells
unless said. Today's page is scored on every line first.

| | limit | today's page | |
|---|---|---|---|
| One default storm: cover that differs from the control / cells whose leading community differs, % | 5 / 5 (decision 150's margins) | 44.6 / 45.8 | fails |
| the same: bare ground over the control's, points of the map | 2 (chosen; the cut, buried and deeply flooded ground measured above adds 0.9) | 15.7 | fails |
| Three default storms a week apart: cover / leading community | 5 / 5 | 54.6 / 58.1 | fails |
| bare over the control's | 2 for each storm, so 6 | 10.9 | fails |
| May to July 1983, real rain at 4 mm a day, 512 cells: cover / leading community | 5 / 5 | 6.5 / 7.9 | fails |
| bare over the control's | 2 | 2.6 | fails |
| Ground kept full for 90 days still changes the plants: how far the slow mean has come, and the plants that follow 100 years later against those that read the moment | 95 % of the way; 5 / 5 | all the way, by what it is | passes |
| A forest under 1 m of water: lost after 6 hours / after 30 days | under 1 % / over half | all after 6 hours of storm | fails the first |
| Beavers, checks 75 and 116 | pass | pass | passes |
| Yearly erosion, decision 143's method, plants on their clock, m/Myr | 3.0-16 (measured) | 10.3 | passes |
| Score against NLCD after 100 years from bare ground, % | no more than 2 points under today's | 96.6 | passes |
| Work for a frame at 2048 with the steps the governor picks, check 59 | 16 ms | 12.6-12.7 in three runs, 19.9 in a fourth | not settled, see decision 150 |
| With the switch off | every result bit for bit today's | | |

- **Reported, not judged: a default storm after 30 dry days.** Today it is 27.0 / 12.2, with 35.0 points more bare. A month without rain
  is as long as the mean itself, so a part of that change would be right.
- **The length of the mean is the shortest of 10, 20 and 30 days that meets every limit.** A shorter one answers digging and walls sooner.
  One default storm is run with all three. The long runs start with 10 days, and go on to 20 and then 30 only if it fails. If none
  passes, the work stops and is reported.
- **The wear to rock has no limit here.** Decision 143's 0.27 % was measured with the plants held still, and today's page fails it. It is measured again with the
  plants on their clock and written down, whatever it is.

**Two runs on the wear come first:** one default storm on plants that have first grown 32.7 years on the opening's ground, and the same with
no regrowth while it rains. The first leaves out the thinning that is not the storm's. The second leaves out the decades of regrowth
as well, so it is the storm's own wear on plants that fit their ground.

## What the runs gave (2027-01-01): no length meets every limit

Arm *start*, each run against its own control. Cover / leading community that differ, %, and bare ground over the
control's, points of the map.

| | limit | today's page | 10 days | 20 days | 30 days |
|---|---|---|---|---|---|
| one default storm | 5 / 5, +2 | 44.6 / 45.8, +15.7 | 0.6 / 0.5, +0.5 | 0.5 / 0.4, +0.5 | 0.4 / 0.3, +0.5 |
| three default storms a week apart | 5 / 5, +6 | 54.6 / 58.1, +10.9 | **13.5 / 13.1**, +1.3 | **8.7 / 8.6**, +0.9 | **6.4 / 6.4**, +0.8 |
| May to July 1983 | 5 / 5, +2 | 6.5 / 7.9, +2.6 | **5.8 / 7.4**, +1.0 | 4.2 / **5.7**, +0.5 | 3.3 / 4.5, +0.2 |

Bold is over the limit. **30 days meets all of these but the three storms. By the rule above the work stopped here.**

**Brad then first chose 30 days (2027-01-01, replaced below), after seeing these results,** with the miss on three storms written down (decision
152). The limit was not changed. It is still 5 / 5, the result is 6.4 / 6.4, and that line fails.

**A second limit fails at 30 days, found after Brad chose it (2027-01-01).** The wet season had been run at 10 days only
when the table above went to him. Check 138's test valley, 90 days of full ground:

| mean | the mean after 90 days of full ground, % of the way | plants 100 years later against those that read the moment, limit 5 / 5 |
|---|---|---|
| 10 days | 100.0 | 0.03 / 0.00 |
| 15 days | 99.8 | 0.7 / 0.0 |
| 20 days | 98.9 | 3.4 / 0.0 |
| 25 days | 97.3 | **8.7** / 0.0 |
| 30 days | 95.0 | **16.1** / 3.3 |

The mean itself just makes its 95 %, but the plants do not follow closely enough. Streamside trees hold 61 % of the
ground in place of 75, and cove and oak-pine more. With 30 days of mean the plants are at 5.7 % after 120 days of full ground and
2.0 % after 150. So they get there, one or two months later. **No length meets both this limit and May to July 1983's:** this one
allows about 20 days, and at 20 the season in 1983 misses by its leading communities, 5.7 %. Nothing was changed to pass.

**Brad then chose 20 days (2027-01-01), knowing all four results. This replaces the 30.** The two misses at 20 days are accepted and
written down: three storms, 8.7 / 8.6, and May to July 1983 by its leading communities, 5.7. No limit was changed,
so both lines fail. Check 138 stays as written.

**With interception on, at 20 days (2027-01-01), May to July 1983 misses by more than was accepted.** The work stopped there, by a rule set
before the run: no more than 0.5 points worse than the accepted misses, and no new line over its limit. Checks 75, 116 and 138 pass at 20 days.

| 20 days | limit | without interception | with it |
|---|---|---|---|
| one default storm | 5 / 5, +2 | 0.5 / 0.4, +0.5 | 0.5 / 0.3, +0.5 |
| three default storms a week apart | 5 / 5, +6 | **8.7 / 8.6**, +0.9 (accepted) | **8.7 / 8.6**, +0.9 |
| May to July 1983 | 5 / 5, +2 | 4.2 / **5.7**, +0.5 (accepted) | **5.3 / 6.9**, +0.9 |
| the same before way A | | 6.5 / 7.9, +2.6 | 8.1 / 9.9, +2.2 |

Leaves and litter keep 29 mm of the season's 420 from the ground, 7 %. The ground is a little drier by the end, and more streamside
trees and cove hardwoods give way. Set straight against each other, the two runs differ by 1.3 / 1.4 %, within decision 150's 5 / 5.
So interception does not turn the forest over. It adds to a drift that was already near the limit.

**Which way the plants moved in May to July 1983** (kinds ordered dry to wet: oak-pine, cove, streamside, wetland; % of cover / % of
cells by leading kind, where bare ground counts as a kind, so the totals can be 0.1 higher than above):

| | to a drier kind | to a wetter kind |
|---|---|---|
| today's page | 6.1 / 7.3 | 0.2 / 0.2 |
| 20-day mean | 4.0 / 5.4 | 0.1 / 0.1 |
| 20-day mean and interception | 5.1 / 6.6 | 0.1 / 0.1 |

The old fault takes wet storm hours for wet decades, so it moves plants to wetter kinds. Almost nothing of that is left here. The soil really is
drier than at the opening: 99 to 128 mm of water at four moments, against 140. The deeper ground is much as at the opening, 80 to 93 mm short of full
against 85. But the opening stands for a year's average, and the plants live 46 years in this one drying season.

**One more run asks how much of the drier shift is one summer taken for decades (written before the run; it does not decide the
choice).** With interception at 20 days, each cell's wetness is averaged over the 92 days and saved. Plants from the opening
then grow the same 46 years on that average, with no storms. The two are compared by cover and by leading kind, with the
distance between the run and its control (5.3 / 6.9) as the measure. The shares are **chosen**.

- **Within a quarter of that distance on both** (1.3 / 1.7): the plants took that one summer for decades. That is a limit of their fast
  clock (decision 144) and becomes an open item. No length of the mean mends it.
- **Over half of it on either:** the season's average does not explain the shift, and what the rest is has to be found. The first place to look is the
  rain. The plants' years pass only while it rains, so they live by the wetness of rainy spells and not of the whole season. The same
  growth on the wetness averaged over the plants' own years shows that part.
- **In between:** it explains part of it, and the numbers are given as they are.

**What it gave (2027-01-01): in between, so the season's average explains part of it.** The run repeated the earlier one exactly, and the
opening's wetness grew the control exactly, so the method holds.

| plants after 46.4 years | from the run | from the control |
|---|---|---|
| the run itself | 0 | 5.3 / 6.9 |
| grown on the season's average wetness | 2.1 / 2.2 | 7.1 / 8.8 |
| grown on the average over the plants' own years | 1.5 / 2.5 | 4.0 / 4.4 |

2.1 / 2.2 is over a quarter of the distance (1.3 / 1.7) and under half of it (2.6 / 3.4). Seen after the result, so not part of the rule:
plants that lived by the whole season's average would have moved further than the run did, and the same way. Of the cells whose leading
kind changed in the run, 97 % get the same new kind. The season was drier than the opening in the mean (0.38 against 0.45), and somewhat less
so over the plants' own years, which pass only while it rains (0.41).

- **What is left is not the old fault.** Nothing much goes bare. Three storms turn oak-pine into cove hardwoods,
  the community of moister ground (5.4 of the 6.7 % of cells whose leading community changes at 30 days).
  The ground stays wet for two weeks, the mean moves part of the way, and the plants live 65 of their 98 years
  in the second and third storm.
- **A longer mean would break another limit.** The difference falls roughly as one over the length, so about 45 days would
  be needed (estimate, not run). But ground kept full for 90 days has to bring the mean 95 % of the way, and that
  allows 30 days at most. At 45 it comes 86 % of the way. So these two limits ask for different lengths.
- **Three such storms in 15 days are 540 mm of rain.** One alone lies between the 25-year and the 1,000-year
  storm of the list at the top. A visitor can still make three with three clicks.
- **Met, with the switch on at 10 days:** checks 75 and 116 (the beavers), 32, 38, 39, 45, 69, 73 and 101, and the new check 138 (the
  90 days of full ground and the forest under 1 m). **Met with it off:** 38 buffers bit for bit the old code's.
- **The rest, at 20 days and with *interception* too,** is in the whole table below.

**The clock check fails at 20 days in both settings (2027-01-01, unexplained).** At 1 day/s the page must pass midnight, 18 hours of
water, in 66 s. The mean alone came to 17.3 hours and the mean with interception to 17.8. Today's page took 60.7 s, but in a suite that
had the graphics card to itself. These two suites shared it with about 19.5 GB held by another program, so the two are no fair
comparison. Six runs of that check back to back on the shared card decide: today's page, both, mean, mean, both, today's page. What is
compared is the hours of water per second on screen, so a run that misses counts too. **How they will be read, written before
they start:**

- **Today's page misses 66 s in both its runs:** the sharing is a likely cause. The six are repeated with the card to itself.
- **Today's page passes twice and a new setting misses twice,** by more than the spread of the repeats: it is the new code, and where the
  time goes has to be found.
- **Anything else,** or differences within the spread of the repeats: unresolved. The six are repeated with the card to itself.
- The 66 s stays as it is in every case.

**The six on the shared card (2027-01-01): unresolved.**

| run | page | midnight after | else the clock stood at |
|---|---|---|---|
| 1 | today's page | 65.3 s | |
| 2 | mean and interception | over 66 s | 17.5 h |
| 3 | mean alone | over 66 s | 16.1 h |
| 4 | mean alone | 63.7 s | |
| 5 | mean and interception | over 66 s | 18.0 h (rounded) |
| 6 | today's page | 65.6 s | |

The mean alone gave both the fastest and the slowest run. Today's page is itself 5 s slower than on 28 December. So the six are repeated with the card to
itself. **The measure above was not a clean one:** the hours the check prints include the water that ran before the 1 day/s stretch
began, so they do not give hours per second. In the repeat each run goes on until midnight, and its seconds are compared, along with the
water from the stretch's own start. The card's temperature, power and clock speed are logged, with the same rest before each run.

**The same six with the card to itself (2027-01-01): still unresolved.** 90 s of rest before each. 2.6 to 3.1 hours of water had run when the
stretch began.

| run | page | midnight after |
|---|---|---|
| 1 | today's page | 63.8 s |
| 2 | mean and interception | 63.6 s |
| 3 | mean alone | 67.9 s |
| 4 | mean alone | 62.7 s |
| 5 | mean and interception | 66.1 s |
| 6 | today's page | never in 150 s |

In run 6 the clock stood at 1.9 h after 150 s and the card was about 10 % busy from the first seconds, so the page kept running very few water steps a
frame. That was the code of 5be0bd4, so the new code did not cause it (open item 74). The other five ran at 2,600 to 2,750 MHz and at most 70 C,
with no sign of throttling. The mean alone is again both fastest and slowest of the five, 5.2 s apart. This check cannot show a difference of a few percent.

**Step cost shows it, and the mean costs nothing measurable.** A frame's work at 16 water steps, middle of five in turn, in ms:

| | 5be0bd4, before / after | switches off | mean | mean and interception | interception |
|---|---|---|---|---|---|
| 1024, dry | 4.35 / 4.39 | 4.37 | 4.37 (-0.1 %) | 4.43 (+1.4 %) | 4.41 (+1.0 %) |
| 1024, raining | 4.78 / 4.81 | 4.79 | 4.80 (+0.2 %) | 4.88 (+1.8 %) | 4.88 (+1.7 %) |
| 2048, dry | 21.32 / 21.35 | 21.36 | 21.38 (+0.1 %) | 21.98 (+2.9 %) | 22.00 (+3.0 %) |
| 2048, raining | 23.21 / 23.21 | 23.24 | 23.23 (-0.1 %) | 23.85 (+2.6 %) | 23.84 (+2.6 %) |

So the mean does not explain a slower clock. Interception could make the clock about 1 to 2 % slower at 1024, about a second of the 66 (estimate).

**Frame time, both settings, card to itself:** checks 07, 42 and 60 pass. Check 59 fails in both at 2048 with 9 steps: 15.4 ms and 54 frames/s with the mean,
16.1 ms and 55 (under 55 before rounding, or the 16 ms) with both, where it asks for at most 16 ms and at least 55. Today's page was not run beside
them. On 28 December it passed with 15.4 ms and 56, and a run two hours before had failed with 15.4 ms and 55. So that check is at its edge without the new
code, and interception's 2.6 to 2.9 % at 2048 takes from the little room there is.

**The whole table at 20 days (2027-01-01).** Plants: cover / leading communities / points more bare ground, each against its own run with no storm. Bold is
over the limit.

| | limit | today's page | mean | mean and interception |
|---|---|---|---|---|
| one default storm | 5 / 5 / +2 | **44.6 / 45.8 / +15.7** | 0.5 / 0.4 / +0.5 | 0.5 / 0.3 / +0.5 |
| three a week apart | 5 / 5 / +6 | **54.6 / 58.1 / +10.9** | **8.7 / 8.6** / +0.9 (accepted) | **8.7 / 8.6** / +0.9 (accepted) |
| May to July 1983, 4 mm a day | 5 / 5 / +2 | **6.5 / 7.9 / +2.6** | 4.2 / **5.7** / +0.5 (accepted) | **5.3 / 6.9** / +0.9 |
| the same, that year's own demand | 5 / 5 / +2 | **6.2 / 6.4 / +4.9** | 2.7 / 3.4 / +0.6 | 2.7 / 3.4 / +0.6 |
| one storm after 30 dry days | not judged | 27.0 / 12.2 / +35.0 | 10.7 / 12.1 / +0.1 | 10.7 / 12.1 / +0.1 |
| 90 wet days, check 138 | 5 / 5 | | 3.4 / 0.0 | passes |
| yearly erosion, m/Myr | 3.0-16 | 10.3 | 9.3 | 8.4 |
| NLCD on natural land, % | 2 points lower | 96.6 | 96.4 | 96.4 |
| soil under 42 mm after 14 dry days, % | 5 | 0 | 0 | 0 |
| flood peaks, six storms, % | 10 | | -1.8 to +1.2 | -4.2 to +1.0 |
| flood peak after 30 dry days, % | 10 | | -7.0 | **-18.1** |
| worn to rock, % | 0.27 | **0.341** | **0.310** | **0.304** |
| streams cut, mm | 119 | 93.8 | 88.5 | 86.8 |
| 100 years on the soil of 30 dry days, from today's page | 5 / 5 | | **5.7 / 5.9** | **5.7 / 5.9** |
| a day of the spin | the same water | | the same, bit for bit | the same, bit for bit |

- **The flood after 30 dry days:** interception alone lowers it by 11.9 % from the mean's, and by 10.8 % from today's page (decision 150's flag 1, accepted).
- **The 100 years** compare with today's page, which has the fault. Oak-pine is 72 % with the mean, 77 on today's page and 65 at the opening. Interception
  changes nothing there.
- **The full suite** with each: checks 40 (open item 69, before this work) and 87 (above) fail. Check 130 failed by an omission and is mended. With interception
  checks 36 and 68 fail because they do not count the water on leaves and litter. Copies that count it close, to 9e-8 of the intake and 7e-7 of the rain. The
  term goes into both checks if interception goes on.

**The wear to rock, measured again with the plants running** (one default storm, 10 days; the limit is not tuned to it):

| | to rock, % | streams cut, mm |
|---|---|---|
| as the page opens | 0.310 | 88.5 |
| plants grown 32.7 years first | 0.307 | 86.2 |
| the same, no regrowth while it rains | 0.454 | 167.4 |
| the same, no growth or loss at all | 0.227 | 73.6 |

So the thinning of the opening's plants is not what makes the 0.31 %, as this plan supposed above. Regrowth while it
rains hides wear, so the page shows too little of it if anything. Three storms give 0.512 %.

## GPU hours for A

| | hours (estimate) |
|---|---|
| the two runs on the wear, and the new reference | 0.2 |
| one default storm at 10, 20 and 30 days | 0.2 |
| three storms, and May to July 1983, at 10 days | 0.7 (2.1 if all three lengths are needed) |
| the yearly rate at 1024, plants on their clock | 0.3 |
| decision 150's page test again, *start* and *interception*; the runs above are *start*'s own and count here | 4.2 |
| all the checks, with the new one | 0.7 |
| stills before and after, step cost | 0.2 |
| **total** | **about 6.5, or 8 if all three lengths are needed** |
