// The guide's text: for students and landscape designers, one idea per step, plain words. The
// ideas come first, then the control that shows them.

export const GUIDE_STEPS = [
  {
    id: 'welcome', target: null, title: 'watershed editor',
    text: `<p>This is a sketching tool for a watershed, all the land that drains to one river. You shape the ground, make it rain, and watch where the water goes, what it wears away and where it drops what it carries.</p>
<p>Everything you see is worked out as you watch, on your graphics card. The steps that follow explain the ideas one at a time.</p>`,
  },
  {
    id: 'landscape', target: '[data-group="start"]', title: 'the landscape',
    text: `<p><b>hills</b> are made up. Ridges and valleys are drawn from a seed number, so the same seed always gives the same hills. <b>flat</b> is a slab to sculpt from.</p>
<p><b>doyles</b>, <b>moormans</b> and <b>rivanna</b> are real places. They are the Doyles River, the Moormans River and the whole Rivanna basin near Charlottesville, Virginia, from the US Geological Survey's height map, one height every 10 metres.</p>`,
  },
  {
    id: 'view', target: ['[data-group="view"]', '#exag'], title: 'looking',
    text: `<p>Drag to turn the view, use the wheel to come closer. <b>map</b> looks straight down.</p>
<p><b>height &times;</b> draws the hills taller than they are, so gentle valleys show up. It changes only the picture, not the water or the ground.</p>`,
  },
  {
    id: 'rain', target: ['[data-group="rain"]', '#rain'], title: 'rain and runoff',
    text: `<p>Rain falls on every part of the land. Some of it soaks into the soil and the rest runs off downhill, gathers in hollows and joins into streams.</p>
<p>Turn the rain on and watch the streams appear. Heavier rain makes more runoff and bigger floods.</p>
<p>The rain here starts at 30 mm an hour. Six hours of that is 180 mm. On Doyles River a storm that big comes about once in 390 years, by NOAA's rainfall records.</p>`,
  },
  {
    id: 'soak', target: ['#infil', '#evap'], title: 'soaking in',
    text: `<p>Soil drinks rain up to a limit. A silty soil takes about 7 mm an hour. Rain that comes faster than that cannot soak in, so it runs off. That is why a short, hard storm floods more than a long, gentle one with the same rain.</p>
<p>Water lying in pools also dries up slowly into the air.</p>`,
  },
  {
    id: 'out', target: '#stats-box', title: 'where the water goes',
    text: `<p>Water leaves at the edges of the map, as rivers leave a real watershed. The box at the top right shows how much is flowing out and how much is still on the land. Click it to see all the numbers.</p>
<p>Water that soaks in moves slowly under the ground and seeps back up along streams and in wet hollows, which keeps streams running between storms. The box shows it as the water seeping up from the ground.</p>
<p>You can wall off an edge with the <b>walls on the map edges</b> buttons so water cannot leave there.</p>`,
  },
  {
    id: 'channels', target: '[data-value="depth"]', title: 'streams in their channels',
    text: `<p>The map is cut into square cells, 10 metres across on the real places, and most streams are narrower than that. So each stream cell has a channel of its own width and depth, worked out from measured Virginia streams. A small brook is under a metre wide, and Doyles River about 2 metres between storms.</p>
<p>Between storms the water runs in that channel, a few centimetres deep, and is drawn at its own width. In a flood it fills the channel and spills over the banks onto the valley floor.</p>
<p>A stream's bed lets water through far more slowly than the loose forest soil beside it, so a stream keeps its water as it runs downhill instead of losing it back into the ground.</p>`,
  },
  {
    id: 'shape', target: '[data-group="tool"]', title: 'shaping the ground',
    text: `<p><b>raise</b>, <b>lower</b>, <b>smooth</b> and <b>flatten</b> work like brushes. <b>wall</b> builds a bank or a dam with a level top along a line you drag, and water backs up behind it. <b>channel</b> digs a ditch along your line.</p>
<p><b>spring</b> adds water at one spot, as a spring or a pipe would. <b>paint rain</b> paints where rain falls, when rain is set to fall only where <b>painted</b> and the rain is on.</p>`,
  },
  {
    id: 'erosion', target: ['[data-group="erosion"]', '[data-group="overlay"]'], title: 'wearing away and laying down',
    text: `<p>Running water drags on the ground. Where it pushes hard enough, in streams and gullies, it picks up loose soil and carries it. Where it slows down, in pools and on flat ground, it drops it again. In a stream the water stands deeper in its narrow channel than it would spread over the whole cell, so it pushes harder on the bed.</p>
<p>A thin sheet of water running over a slope does not push hard enough to tear up ground held by roots and leaf litter, so hillslopes wear away far more slowly than stream beds. <b>cut / fill</b> shows where ground was worn away (pink) and where it was laid down (green).</p>
<p>Most of the soil and stones a storm moves here come from the beds of streams. How much a stream carries follows measurements of loose stones in flowing water. The stones are taken to be about 10 centimetres across everywhere.</p>`,
  },
  {
    id: 'creep', target: '[data-value="soil"]', title: 'soil creep and slumping',
    text: `<p>Soil also moves without water. It creeps slowly downhill, a little each year, pushed by frost, roots and burrowing animals, and gathers in hollows and at the foot of slopes. Loose soil steeper than about 33 degrees slides down until it can stand.</p>
<p><b>soil</b> shows how much loose soil covers the rock.</p>`,
  },
  {
    id: 'clock', target: ['#morph', '#annualRain'], title: 'how fast the ground changes',
    text: `<p>Valleys change slowly. In the Blue Ridge the ground is lowered about 1 centimetre in a thousand years.</p>
<p>At <b>ground speed</b> 1 a storm changes the ground at its real strength. At 10 each storm counts as ten like it, so you see the change sooner.</p>
<p>Plants keep a clock of their own. With each big storm the plants live through about thirty years. Soil creep and the beavers' storm years keep the same clock. The <b>rain in a year</b> setting says how much rain makes a year.</p>`,
  },
  {
    id: 'longterm', target: '[data-group="groundMode"]', title: 'thousands of years',
    text: `<p><b>long term</b> skips the single storms and runs the landscape forward with average weather, 200 years a step. In a short time you see thousands of years. Rivers deepen their valleys, soil creeps off the ridges and fills the hollows, and lakes fill with sediment.</p>
<p>Rock under the soil slowly breaks down into new soil, fastest where the soil is thin, a little under a tenth of a millimetre a year on bare rock. So the hills keep their soil and their forest as the valleys deepen.</p>
<p>The rates were set to match how fast the Blue Ridge is really wearing down, measured from rare atoms that cosmic rays make in quartz.</p>`,
  },
  {
    id: 'plants', target: ['[data-value="suits"]', '[data-value="moisture"]', '[data-value="heat"]', '[data-value="under"]'], title: 'where plants grow',
    text: `<p>Five kinds of plant cover grow here. Cove hardwoods are the tulip poplar, basswood, sugar maple and buckeye of cool, moist hollows. Oak and pine hold the drier, sunnier slopes. Meadow is grasses and wildflowers, streamside woods are sycamore, alder and willow, and wetland is sedges and cattail on soaked ground.</p>
<p>Each place suits some of them better than others. Water gathers in hollows and on valley floors, and slopes that face south and west get the hot afternoon sun and dry out. <b>suits best</b> shows which kind each place suits, and <b>soil water</b> and <b>sun</b> show why.</p>
<p>The <b>water below</b> view shows how near the surface the water under the ground stands. It lies deep under ridges and rises in hollows and along streams. Where it reaches the surface, shown dark blue, the ground is full, so rain can't soak in and water seeps up. Plants feel it too, so wetland and streamside woods grow where it stands high.</p>
<p>Plants go by how wet a place has been over the last few weeks, so a few wet hours in one storm don't turn one kind of forest into another. Moving water can still tear plants out. If you dig a channel or build a wall, the plants follow slowly. To see it sooner, use the speed buttons to let a few weeks pass, then make it rain.</p>`,
  },
  {
    id: 'succession', target: '[data-group="plantStart"]', title: 'plants come back',
    text: `<p>Bare ground does not stay bare. Grasses and wildflowers cover it in a few years, then trees seed in and shade them out, and after about a century it is forest again. Ecologists call this succession.</p>
<p>Start from <b>bare ground</b> to watch it happen, or from <b>natural</b> to see what would grow here without people. <b>today</b> starts from the National Land Cover Database for 2021, mapped from satellite images, with its fields and pasture.</p>`,
  },
  {
    id: 'feedbacks', target: '#infil', title: 'plants change the water',
    text: `<p>Forest soil is loose and full of roots and old leaves, and it soaks up rain about eight times faster than a grazed pasture. Under forest most storms sink in, and streams run mostly from the valley floors and hollows, where the soil is already full of water.</p>
<p>Roots also hold the ground, and leaves and stems slow the water down. Water has to push much harder to wear away a forested slope than bare soil. Clear a slope and the same storm sends more water off it, faster, and takes the soil with it.</p>`,
  },
  {
    id: 'landuse', target: ['[data-group="plantBrush"]', '[data-value="landuse"]'], title: 'planting, clearing and pasture',
    text: `<p>The <b>plant brush</b> paints plants. <b>plant</b> sets out the kind you choose, and <b>clear</b> strips the ground bare, so plants come back on their own. Pasture stays pasture only while it is grazed or mown. <b>keep as pasture</b> marks land that people keep open, and <b>let go wild</b> stops that, so forest can return.</p>
<p><b>land use</b> shows which land is kept open and which is natural. In the section cut a band over the ground shows the plants, taller where they have been growing longer.</p>`,
  },
  {
    id: 'seasons', target: '#season', title: 'seasons',
    text: `<p>The forest changes through the year. Leaves come out in April, the hills are deep green in summer, the colour peaks in late October and the branches are bare from November. Pines stay green, and pasture turns from green to straw in late summer.</p>
<p><b>season</b> sets the time of year in the storm view, and the date on the water clock moves to it. At a day a second and faster the season follows the clock. The long term view always shows midsummer.</p>`,
  },
  {
    id: 'beavers', target: ['[data-group="beavers"]', '[data-value="beaver"]', '[data-value="beavers"]'], title: 'beavers',
    text: `<p>Beavers dam streams to make ponds deep enough to keep them safe and to float their food. They choose gentle streams with trees close by, and leave alone steep streams and rivers whose floods would wash a dam away. <b>beaver sites</b> shows where they could build, and why not elsewhere.</p>
<p><b>release beavers</b> and click a stream. The pond behind the dam drowns the trees it floods and catches the mud the stream carries. The family adds smaller dams below the first, and their young move off to dam other streams. <b>storms break dams</b> lets a big storm here wash dams away too. The beavers' years go by at <b>beaver years</b> a minute while the water runs, rain or not, and rain adds more.</p>
<p>The numbers come from studies of beavers in Utah, Idaho, New York, Colorado and England, because we found no count of beaver dams on these Virginia streams. So the beavers here show how the process works, not where real beavers will build.</p>`,
  },
  {
    id: 'meadows', target: '[data-value="ponds"]', title: 'after the beavers leave',
    text: `<p>A family of beavers stays a few years, four on average, then leaves. Nobody mends the dams, so they leak and fall apart, and the pond drains to a wet meadow of grasses and sedges on the mud it caught. <b>ponds and meadows</b> shows how long each pond has stood and how long ago each meadow drained.</p>
<p>These meadows can last for more than seventy years. On wet ground sedges grow as well as trees do, and they come in faster, so the forest cannot get back in. The same valley floor can hold either forest or meadow, and its history decides which. Ecologists call these alternative stable states. In this model, if the floor dries out, the trees take it back within a century.</p>`,
  },
  {
    id: 'hollows', target: null, title: 'why the hollows are filled',
    text: `<p>A height map has small hollows that are not really there. Some are errors in the survey, others are bridges that hide the river beneath them. Water would get stuck in them.</p>
<p>So before you start, each hollow is cut through to lower ground where a short, shallow cut will do, and the rest are filled to their brim, like a lake. Then rain can always reach an edge.</p>`,
  },
  {
    id: 'section', target: '[data-value="section"]', title: 'section cut',
    text: `<p>Choose <b>section</b> and drag across a valley. A slice of the ground appears, showing rock, the loose soil on it, water, and in colour what was worn away or laid down since you started.</p>`,
  },
  {
    id: 'leaf', target: '[data-value="leaf"]', title: 'follow a leaf',
    text: `<p>Choose <b>leaf</b> and click anywhere. A leaf drops there and goes downhill with the water until it leaves the map, and a note says how long the trip took and how far it went.</p>
<p>On dry ground the leaf moves as rain running off would, first as a thin sheet over the ground and then gathered into small rills, at the speeds of the US Department of Agriculture's TR-55 method. In a stream it moves with the water itself. In a pond it waits as long as water takes to pass through the pond.</p>
<p>Change something, such as a dam, a beaver pond or a cleared slope, and drop the leaf again from the same spot. The last path stays beside the new one, and the note gives both times.</p>`,
  },
  {
    id: 'reading', target: ['[data-value="edgetime"]', '[data-value="order"]', '[data-action="streams"]'], title: 'how long the water takes',
    text: `<p><b>time to edge</b> colours every place by how long water from there takes to leave the map. It is minutes near the edges and the big rivers, and days on far ridges. Grey places have no way out, because their water stays in a hollow or a pond.</p>
<p><b>stream order</b> ranks the streams. Where two of the smallest streams meet they make a stream of order 2, where two of order 2 meet they make order 3, and so on. A small stream joining a bigger one does not change its order. It lets you compare streams from place to place.</p>
<p>On the map view, <b>streams</b> draws each stream wider and brighter the more water it carries.</p>`,
  },
  {
    id: 'card', target: '[data-value="look"]', title: 'reading a stream',
    text: `<p>With the <b>look</b> tool, click a stream, or press and hold on a phone. Its card says how much land drains to it, how much water it carries and how fast, its order, and how long its water takes to reach the edge. On the real places it also gives the stream's name, from the US Geological Survey's map of streams.</p>
<p>Click flooded ground away from a stream and the card says how deep and how fast the water is there instead. When a place has just opened, the card says the water is only starting to move until it has run for a moment.</p>
<p>The card also compares the flow with normal. Normal is what the stream would carry between storms, from the water seeping up from the ground. The real places open at about their usual flow between storms, which is what the streams would carry if water fed the ground evenly all year. In a dry spell they shrink below it. A flood is the high water of a typical year or two.</p>
<p><b>follow downstream</b> draws the stream from there to the edge of the map. It shows the ground and the water along the way, the flow on the right, and the time the water takes marked along the top.</p>`,
  },
  {
    id: 'waterclock', target: '[data-group="clockSpeed"]', title: 'the water clock',
    text: `<p>The water runs on its own clock, shown at the top as a date and an hour. It starts at six in the morning on the day the season is set to.</p>
<p>The speed buttons set how much water time passes in each second you watch, from real time to a week a second. If your graphics card cannot keep up, the box says how fast it really runs. At a day a second and faster the season follows the date, so the trees turn as the weeks go by.</p>`,
  },
  {
    id: 'scene', target: '.btns', title: 'keeping your work',
    text: `<p><b>undo</b> takes back the last change you made to the ground or the plants. <b>save</b> keeps the whole scene in a file, and <b>open</b> brings it back. <b>save image</b> and <b>record video</b> keep what you see.</p>
<p>The keys are listed under the view whenever the water is paused. Press <b>?</b> to see this guide again.</p>`,
  },
];
