# Golf GPS

A personal golf GPS web app: live yardages to the front, center and back of the
green, hazard distances, a guide line that suggests how to play each hole
(and can be moved with a finger), tap-to-measure, a slope map of each green,
shot tracking and scoring. Built to be
added to an iPhone home screen. First course: Redwood Canyon Golf Course,
Castro Valley, CA.

No build step and no dependencies. Everything a golfer enters stays on their
own phone.

## Put it on the web (GitHub Pages)

1. Push this folder to a public GitHub repository.
2. In the repository: Settings, then Pages, then "Deploy from a branch",
   branch `main`, folder `/ (root)`, Save.
3. After a minute the app is at `https://<your-user>.github.io/<repo>/`.
4. On the iPhone, open that address in Safari, tap Share, then
   "Add to Home Screen". Allow location when asked.

The first time, tap "Download course map" while you have a signal. After that
the yardages work without one.

The hole pictures (about 16 MB for Redwood Canyon's 18) save themselves the
first time the app is open with a signal. The home screen says how many are on
the phone: "Hole maps: 18 of 18 saved on this phone." Once they are, the map
shows with no signal at all.

## Publishing a change

The app keeps its own files on the phone and opens from there, so it opens at
once whatever the signal. A phone moves to a new version as a whole: the next
time the app is opened with a signal it fetches every file in the background,
checks that the set is complete, and only then switches. The home screen
reloads itself onto the new version, once in an opening. A round in progress,
an open sheet or a course map that is downloading is never interrupted; the
new version is then used from the next opening.

For that to work `sw.js` carries a stamp worked out from the app's files, and
a phone only takes a version whose files make the stamp it announces. So, each
time any file of the app has changed:

    node tests/stamp.mjs                    # before committing: writes the stamp into sw.js
    node tests/stamp.mjs --commit           # before pushing: is the commit's stamp right?
    node tests/stamp.mjs --live https://<your-user>.github.io/<repo>/
                                            # a minute after pushing: is what GitHub hands out right?

`node --test tests/logic.test.mjs` fails while the stamp in this folder is out
of date. A push whose files do not make the stamp does no harm, but no phone
takes that version, and nothing on the phone says so: the two checks above are
how you find out. A push with the right stamp puts it right.

For up to ten minutes after a push GitHub can hand out a mix of old and new
files. A phone that meets a mix keeps what it has and tries again the next
time the app is opened. In those minutes a phone can also be handed the
previous version whole and step back to it; the next opening brings it
forward again.

## Try it without being at the course

Settings, then Preview mode. Tap "Place me", then tap the map to stand anywhere.

## Tests

    node --test tests/logic.test.mjs   # yardage, import, scoring and green-slope maths
    node tests/browser.check.mjs       # the real app in headless Chrome

The browser check needs Playwright, sharp and Google Chrome. It uses a mocked
GPS position, stand-in photo tiles, made-up hole pictures and a made-up
three-hole layout (`tests/fixture.mjs`), not the real course.

On a Mac it finds Chrome in Applications. If Playwright and sharp are installed
in a folder outside this one, say where:

    GOLF_TEST_TOOLS=/path/to/node_modules node tests/browser.check.mjs

`GOLF_TEST_CHROME` does the same for Chrome somewhere unusual.

## What has and has not been checked

Checked: the maths against known distances; every screen at iPhone size with a
mocked GPS; that the USGS photo tiles load for this course.

Hole pictures, checked on 2026-12-23 in desktop Chrome at iPhone size (390 by
844): all 18 Redwood Canyon holes with the network cut, by eye, with the flag,
front and back dots and hazard tags sitting on the drawn green, bunkers and
water; four holes from part-way up the fairway; two holes with the live photo
around the picture. While building, the code was broken on purpose eleven ways,
one at a time (picture turned the wrong way, 3% too big, shapes drawn twice or
not at all, a dropped signal treated as a full phone, and so on), and the tests
caught each one. That was done by hand; the tests do not repeat it.

The saving was also checked against a bad signal with made-up pictures: a
picture cut off part-way, a 5 second wait for the list of pictures, new
pictures published while the phone cannot reach them, a phone that is full,
and a phone that will not store anything.

Opening without a signal, checked on 2026-12-23 and 24 in desktop Chrome at
iPhone size. On the live address, with the version before `sw.js` was changed
to read from the phone first: all 18 pictures saved, then with the network cut
the app opened and all 18 holes showed their picture. With the present `sw.js`,
on this Mac: a phone holding that earlier version was given this one, kept its
18 pictures and switched over by itself (repeated fourteen times); with every
reply made 6 seconds late the home screen was up in 0.2 seconds (the earlier
version took 30); with the network cut the app opened and all 18 holes showed
their picture. The same handover, the late and missing signal, a
half-published version, two versions in one opening, a file missing from the
saved set and a cleared set were also run in the iPhone Simulator's Safari
(iOS 27.3, as a web page, not from the home screen). `sw.js` and its wiring
were broken on purpose sixteen ways, one at a time (network first again, a
half-published version accepted, hole pictures cleared, a reload in the middle
of a round, and so on), and the tests caught each one.

That version of `sw.js` was then checked on the live https address on
2026-12-24, after it was published: a test browser holding the version before
it moved to the new one 3.4 seconds after opening and kept its 18 pictures;
with every request held 6 seconds the home screen was up in 0.3 seconds; with
the network cut the app opened and all 18 holes showed their picture.

The Green view, checked on 2026-12-24. The sums that make the slope file
return a known slope exactly on a made-up green, right to its edge. The app's
smoothing between the file's one-metre values agrees with the fine surface at
655 spots on the 18 greens (slope within 0.08 of a per cent, the way a ball
rolls within 3 degrees wherever it slopes 1% or more, height within 2 mm). In
desktop Chrome at iPhone size, this folder's copy, with the network cut: all
18 greens by eye. Standing 90 m short of each green as the slope file has it,
the app says 98 or 99 yards on all 18, so the slope maps sit on the mapped
greens. An independent review worked the slopes out again from the raw height
files with none of this code: the downhill direction agreed within 10 degrees
on all 18 greens and no arrow pointed uphill. The new code was broken on
purpose fourteen ways, one at a time
(slope map mirrored, turned, the view not turned to the hole, arrows all one
colour, the fairway tint laid over the colours, the slope file not kept on the
phone, and so on), and the tests caught each one.

The version with the Green view was then checked on the live https address on
2026-12-24, after it was published: a test browser holding the version before
it moved to the new one 3.4 seconds after opening and kept its 18 pictures;
with the network cut the home screen was up in 0.3 seconds and the Green view
came up on all 18 holes. Its owner then looked at the Green button on his own
iPhone and said it looks right.

The Daylight look (white panels, navy figures, one yellow; greens coloured by
height; the hole fills the map, with the photo around a hole picture faded
back), checked on 2026-12-24 before it was published. Each new check was
written first and seen to fail before the code was changed. In desktop Chrome
at iPhone size, on the real course: the home screen; all 18 holes from the
tee and all 18 greens, by eye; holes 9 and 13 from 98 yards; the score sheet,
menu, scorecard and settings. A test browser holding the version that was
live (22 files, with its fonts) was given this one: it was in the new look
2.9 seconds after opening, with one reload, kept its 18 pictures, held the
new set of 18 files and asked for no font; then, with the network cut, the
home screen was up at once and all 18 holes showed their picture and their
Green view. In the
iPhone Simulator's Safari (iOS 27.3, as a web page, not from the home screen):
the home screen, hole 1 from the tee and its Green view. That run showed a
message across the top of the map lying over the flag once it grew to three
lines; the hole is now fitted again whenever a message, or a taller bottom
panel, leaves the map less room than it was fitted into.

An independent review of the Daylight change (2026-12-24, before it was
published) found nothing that breaks the app or shows a wrong number. It
worked through all 18 real greens (no arrow points uphill on the painted
heights; the highest ground is red or orange and the lowest blue on every
one) and walked three holes in 3 m steps (the golfer's dot never under the
bottom panel, the green never under the top bar). Five things it found were
fixed before publishing, each with a check written first and seen to fail:
standing still by a green, the map rescaled each time a hazard came into the
list under it and went out again; beside the flag the whole-hole map swung
round to face the flag instead of keeping the way the hole is played; the
small print in the corner of the map lay over the golfer's own dot;
"Start a new round" had no button shape while a round was open; and the hole
editor's buttons were 42 px tall, not 44. The reviewer also broke the new
code on purpose twelve ways in scratch copies: ten were caught by a test at
once, and checks were added for the other two (a map the golfer has moved is
left alone; a green's lowest and highest ground are taken inside its outline
only). Left as found: while a hole picture is loading the ground is pale and
the white tee and route lines do not show on it; the shot track is drawn over
hazard labels; adjoining double-bogey squares touch on the scorecard; the
checks on the typefaces test the faces asked for, not the face drawn; with
the map fitted for a tall bottom panel it stays a little smaller than it
could be until the golfer has walked 6 m.

The hole screen was rebuilt on 2026-12-24: the map is the whole screen, and
what used to be the top bar and the bottom panel are white cards down the
right edge (hole, par and yards; Back, Middle and Front at the top; Green,
Mark shot, Score and the previous and next hole at the bottom), with the menu
as a round button top left. Score is the one navy button: a hole's score is
entered once, on its sheet, when the hole is finished. The hole is fitted
into the part of the map left of the cards, so from the tee it is drawn up to
1.9 times as long as before. The cards shrink on a very short screen. The
names of the hazards ahead, and the hole's handicap, moved into the hole's
menu. A stroke counter (+ after each shot) was built with it and taken out
again the same day, before anything was published: its owner logs the score
at the end of the hole. Checked in desktop Chrome at iPhone size on the real
course data (all 18 holes from the tee, from 120 m short and in the Green
view; two smaller screen sizes; with the photo servers cut off; a hole
scored), in the iPhone Simulator's Safari (the hole screen, the Score sheet,
saving and moving on), and on the published address with the network cut
(all 18 holes). An independent review then walked every hole in 5 m steps at
four screen sizes; after it, labels on the map keep off the cards and the
menu button themselves instead of the whole strip down the right.

Fill the screen, and the guide line (built 2026-12-24, after the hole screen
went live). Each hole's picture was drawn again, wider, in the shape of a
phone screen and centred on its hole, so it covers the screen from edge to
edge wherever the golfer stands on the hole: there is no pale ground beside
it any more. The hole runs up the middle of the whole screen and the cards
float over it, a little see-through. The five longest holes are packed a
little coarser than the rest (14 to 18 cm of ground a pixel instead of
12.5), so no picture is larger than the largest of the first set. The yellow
line is now a guide line: on a par 4 or 5 it goes by way of a numbered spot
for each shot that cannot yet reach the green, placed along the hole's
mapped route from two distances set in Settings (tee shot and fairway shot,
220 and 180 yards to start) and kept clear of water and sand; beside each
spot is how far that shot is and what it leaves. A par 3 is a straight line.
A spot can be dragged; its figures and the hazards beside the line follow;
a moved line is remembered for that hole on that phone, and Reset line puts
the suggestion back. A spot cannot be added by hand, only moved, or taken
away by dropping it on the green. Checked in desktop Chrome at iPhone size
on the real course data: all 18 holes from the tee, from 120 m short and in
the Green view; six holes as seen from home, with the message up; four
holes standing at each guide spot; three other screen sizes; with the photo
servers cut off; a spot dragged on hole 9, then the menu and Settings. And
by sums, with the app's own framing (`check_cover.mjs`, in the folder that
makes the pictures): every picture covers the whole screen from the tee,
with a message up, and every 10 m along the route, on eight screen shapes.
An independent review found nothing that breaks the app or loses saved
data; what it did find was fixed, each with a check written first. A creek
the guide line crosses more than once is now given at every crossing (it was
given at the second). The first shot is planned with the tee-shot distance
until the golfer is 60 m down the hole, however far behind or beside the
mapped tee point they stand. The two distance boxes keep what is typed
between 50 and 400 of the unit shown. A spot being dragged stops at the edge
of the cards and of the screen, so it can always be picked up again; one
still held when the hole changes is let go of. A moved line that cannot be
read back from the phone is ignored instead of stopping the round. After the
fixes, in the iPhone Simulator's Safari (real WebKit, as a web page): a spot
dragged by touch under the buttons stopped at their edge and was picked up
again from there. No check yet covers: a spot's label with its two figures
swapped, the guide using the next hole's par, or a spot picked up in the
hole editor, Place me mode or the Green view.

Small print (2026-12-24): nothing is printed over the map about where it comes
from. The same lines (the hole pictures' photo and height sources, the live
photo and terrain layers when they show, "Shapes © OpenStreetMap
contributors", and the green slopes' source while the Green view is up) are
now the last lines of the hole's menu, one tap from the map. They were moved,
not dropped: OpenStreetMap's licence asks that its credit can be found by the
people using the map. With the small print gone, the map's own buttons and the
Green view's key sit at the bottom of the screen and a green is fitted a
little larger. Checked: the changed checks were each seen to fail on the
screen as it was; holes 9 and 13 by eye at iPhone size on the real course,
from the tee, 120 m short, in the Green view and with the menu open.

Not yet checked: the course map download against the real Redwood Canyon data
in OpenStreetMap; real GPS on the course; on a real iPhone, whether Safari
keeps the saved hole pictures and the app's own files, how sharp the pictures
look there, and the app opened from the home-screen icon, which keeps its own
storage. The slope maps have not been compared with the greens on the course;
the flag on the map is the middle of the mapped green, not where the hole is
cut that day. The rebuilt hole screen has not been seen on a real phone, or
opened from the home-screen icon. When this was written the Daylight look had not been tried on
the live https address or on a real phone, on a phone without DIN Alternate
and Avenir Next, or on a screen 320 points wide.

## Layout

- `index.html`, `css/app.css`, `js/app.js`: screens and wiring
- `js/geo.js`, `js/course.js`, `js/score.js`: distance, yardage and score maths
- `js/plan.js`: the guide line: where each shot's spot goes, and what it leaves
- `js/osm.js`: turns OpenStreetMap golf mapping into holes
- `js/mapview.js`, `js/tiles.js`: the canvas map and where its photos come from
- `js/holemaps.js`: the drawn hole pictures: where each sits on the ground, and
  saving them on the phone
- `js/greens.js`: the green slope maps: reading the slope file, smoothing
  between its values, the height colours, the arrows and the painting
- `courses/`: scorecard data, one file per course; `<course>.holemaps.json` and
  `<course>/holes/` are that course's hole pictures; `<course>.greens.json` is
  its green slopes
- `sw.js`: keeps the app's own files on the phone and answers from there;
  `tests/stamp.mjs` writes its stamp (see "Publishing a change")
- `docs/design.md`: why it is built this way and what comes later

Course shapes are © OpenStreetMap contributors (ODbL). In the app that credit,
with the photo and height sources, is at the foot of each hole's menu.

## The map layers

0. The hole picture, when the course has them and "Hole pictures" is on in
   Settings (it is by default). It is a drawn picture of the one hole, made from
   the same aerial photo and ground heights, with its own hill shading. Each has
   an entry in `courses/<course>.holemaps.json` saying where it sits: centre,
   which compass bearing is up, metres per pixel. With a picture showing, the
   live photo is still drawn around it when there is a signal. A photo square
   is skipped only when all that can be seen of it is under the picture, which
   on this course means once you are on the hole: from the tee the app fetches
   as many squares as it did before. The app's own green, bunker and pond
   shapes are left off where the picture draws them, and the red line round
   water stays. The phone keeps its own copy of the list of pictures, so it
   never waits on the network for a picture it has. When new pictures are
   published, a phone fetches them beside its saved set and lets the old ones
   go only once the new ones are in. Turn "Hole pictures" off to get the map as it
   was. The pictures are made outside this repository (`pack_for_app.py` in the
   folder above writes them here).
1. Aerial photo. "Sharpest available" picks Esri World Imagery when an Esri key
   is saved in Settings, otherwise the course's own free source (California
   NAIP 2022 at 60 cm for Redwood Canyon), otherwise USGS photos at 2 m.
2. Terrain from the USGS 3DEP laser survey, blended over the photo: shading, or
   slope colours. "Terrain over the photo" in Settings chooses between them, or
   turns it off.
3. Drawn outlines, yardage labels, the flag and the GPS dot. A label that would
   lie on top of a nearer hazard's label is left off the map; the hole's menu
   still lists that hazard. A label that would be cut by the edge of the map,
   or lie under a card, is moved sideways until it is whole; one that would
   lie on the menu button is moved down below it. Between the yardage card
   and the buttons the map is open right across, and a label there stays on
   its hazard.
4. The Green view. The Green button on the hole screen (shown when the course
   has a slope file with that hole in it) closes the map in on the green,
   turned the way the hole is played, and draws it coloured by height: blue
   for the lowest ground on that green, through green and yellow, to red for
   the highest, with a white arrow every 3 m pointing downhill, longer where
   steeper, and a fine line every 5 cm of height. The colours run from the
   lowest to the highest point of each green, so they show which way it
   falls, not how much: the arrows, the lines and the words do that. A card
   at the bottom left shows the key (Low to High) and a line such as "High back, low
   front: 1.7 ft of fall." Tap Green again, or change hole, to go back. The
   pale disc that shows how sure the GPS is becomes a white ring there, so it
   does not tint the colours under it. The
   green is turned to the straight line from tee to green, which on a dogleg
   is not quite the line in from the fairway. `courses/<course>.greens.json` holds,
   for each green, its outline and a value every metre: height in millimetres
   and the slope going east and going north in tenths of a per cent. It is one
   of the app's own files, so `sw.js` keeps it on the phone and the Green view
   needs no signal. The file is made outside this repository
   (`green_slopes.py` in the folder above) from the USGS 3DEP laser survey: a
   small tilted plane is fitted to the heights within about 2 m of each point,
   using only heights inside the mapped green. A slope map shows how the
   ground lies; it cannot know how fast the green is that day.

Each real source was looked at over Redwood Canyon on 2026-12-23. The blended
result and the keyed Esri address have not been tried on a phone yet.

Photo credits: USDA NAIP via California Department of Fish and Wildlife; USDA,
USGS The National Map (photos, terrain and the green slopes); Esri and its imagery partners when a key is used. No font files are bundled: figures are set in
DIN Alternate and words in Avenir Next, which every iPhone has; another phone
uses its own plain sans.
