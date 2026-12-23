# Golf GPS

A personal golf GPS web app: live yardages to the front, center and back of the
green, hazard distances, tap-to-measure, shot tracking and scoring. Built to be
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

## Try it without being at the course

Settings, then Preview mode. Tap "Place me", then tap the map to stand anywhere.

## Tests

    node --test tests/logic.test.mjs   # yardage, import and scoring maths
    node tests/browser.check.mjs       # the real app in headless Chrome

The browser check needs Playwright, sharp and Google Chrome. It uses a mocked
GPS position, stand-in photo tiles and a made-up three-hole layout
(`tests/fixture.mjs`), not the real course.

## What has and has not been checked

Checked: the maths against known distances; every screen at iPhone size with a
mocked GPS; that the USGS photo tiles load for this course.

Not yet checked: the course map download against the real Redwood Canyon data
in OpenStreetMap, and real GPS on the course.

## Layout

- `index.html`, `css/app.css`, `js/app.js`: screens and wiring
- `js/geo.js`, `js/course.js`, `js/score.js`: distance, yardage and score maths
- `js/osm.js`: turns OpenStreetMap golf mapping into holes
- `js/mapview.js`, `js/tiles.js`: the canvas map and where its photos come from
- `courses/`: scorecard data, one file per course
- `fonts/`: the two bundled typefaces and their licences
- `docs/design.md`: why it is built this way and what comes later

Course shapes are © OpenStreetMap contributors (ODbL).

## The map layers

1. Aerial photo. "Sharpest available" picks Esri World Imagery when an Esri key
   is saved in Settings, otherwise the course's own free source (California
   NAIP 2022 at 60 cm for Redwood Canyon), otherwise USGS photos at 2 m.
2. Terrain from the USGS 3DEP laser survey, blended over the photo: shading, or
   slope colours. The Terrain button on the hole screen switches between them.
3. Drawn outlines, yardage tags, the flag and the GPS dot.

Each real source was looked at over Redwood Canyon on 2026-12-23. The blended
result and the keyed Esri address have not been tried on a phone yet.

Photo credits: USDA NAIP via California Department of Fish and Wildlife; USDA,
USGS The National Map; Esri and its imagery partners when a key is used. Fonts: Cardo and Montserrat, both under the SIL Open
Font License (see `fonts/`).
