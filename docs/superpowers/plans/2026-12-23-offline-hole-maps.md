# Offline Hole Maps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each hole's drawn picture becomes the app's map for that hole, saved on the phone so it shows with no signal.

**Architecture:** One picture per hole plus one small index file saying where each sits (centre, which bearing is up, metres per pixel). The canvas map draws the picture at its true place under the existing overlay; the page keeps the pictures in its own Cache Storage store and reads that store before the network.

**Tech Stack:** Plain ES modules, canvas 2D, Cache Storage, the existing service worker. Python 3 + OpenCV (`.venv` in the GolfGPS folder) to pack the pictures. Tests: `node --test`, Playwright + sharp + Google Chrome.

**Spec:** `docs/superpowers/specs/2026-12-23-offline-hole-maps-design.md`

## Global Constraints

- No build step, no libraries in the app. New app code is plain modules under `js/`.
- Pictures stay at 8 pixels per metre (`mpp` 0.125). Target about 10 MB for all 18.
- At most two pictures are held decoded at once (current hole and one neighbour).
- A saved picture is read from the phone's store first; the network is only tried when the store has none.
- The service worker never handles or clears hole pictures. Store name: `golf-gps-holes`.
- New setting `holePictures`, default `true`. The existing `imagery` choice is untouched.
- Copy, exactly: `Hole maps: 18 of 18 saved on this phone.` (numbers vary); while saving `Hole maps: saving, 7 of 18 on this phone so far.`; incomplete `Hole maps: 7 of 18 saved on this phone. Open the app with a signal to save the rest.`; cannot save `Hole maps could not be saved on this phone, so they need a signal.`
- Credit line, exactly: `Hole pictures: USDA NAIP 2022 photo, USGS 3DEP terrain`
- Nothing is pushed. Nothing is committed unless the owner asks (git has no identity set on this Mac). Work stays on branch `offline-hole-maps`.

## Review Focus

1. Only some pictures saved when the signal drops: the home line says how many and asks for a signal; a hole without a picture shows the old map. Test in Task 4.
2. A reply that is not a picture but says "200 OK" (an error page, the old service worker's fallback page): not counted as saved, not drawn. Test in Task 4.
3. The phone does not allow saving (private browsing, storage full): the app still runs and says the pictures need a signal. Test in Task 4.
4. A mapped shape outside its hole's picture is still drawn the old way; water keeps its red line; a bunker inside the picture loses its fill. Tests in Tasks 2 and 5.
5. Hole pictures switched off in Settings: the map is exactly as before. Test in Task 5.

---

## File Structure

| File | Responsibility |
|------|----------------|
| `../pack_for_app.py` (GolfGPS folder, create) | Repack `illustrated/hole-NN.jpg` for the phone and write the index |
| `courses/redwood-canyon/holes/hole-NN.jpg` (create, 18) | The pictures the app ships |
| `courses/redwood-canyon.holemaps.json` (create) | Index: where each picture sits |
| `courses/redwood-canyon.scorecard.json` (modify) | Add `"holeMaps": "redwood-canyon.holemaps.json"` |
| `js/holemaps.js` (create) | Picture geometry (pure) and the picture store (browser) |
| `js/mapview.js` (modify) | Draw one picture; skip photo squares hidden under it |
| `js/tiles.js` (modify) | Mark the shading layer as going under a picture |
| `js/store.js` (modify) | `holePictures: true` default |
| `js/app.js` (modify) | Load index, save pictures, home line, per-hole picture, overlay tidy, Settings switch, credit |
| `sw.js` (modify) | Shell list, cache version, leave pictures alone |
| `tests/logic.test.mjs`, `tests/browser.check.mjs`, `tests/fixture.mjs` (modify) | Checks |
| `README.md`, `../CLAUDE.md` (modify) | What changed, what was and was not checked |

Types used throughout:

```js
// one hole's picture, as listed in the index
// pic   = { n, file, w, h, centre: { lat, lon }, up, mpp }     up: compass bearing at the top, degrees
// index = { version, folder, credit, holes: pic[] }            folder is relative to courses/
```

---

### Task 1: Pack the pictures and the index

**Files:**
- Create: `/Users/skip/Documents/GolfGPS/pack_for_app.py`
- Create: `courses/redwood-canyon/holes/hole-01.jpg` … `hole-18.jpg`, `courses/redwood-canyon.holemaps.json`
- Modify: `courses/redwood-canyon.scorecard.json`
- Test: `tests/logic.test.mjs`

**Interfaces:**
- Produces: the index file in the shape above, with `folder: "redwood-canyon/holes/"`, `credit` as in Global Constraints, `version` = first 8 hex characters of the SHA-1 of all 18 packed files in hole order.

- [ ] **Step 1: Write the failing test** in `tests/logic.test.mjs`

```js
test('hole maps index: 18 holes, every picture is there and is the size it says', () => {
  const dir = new URL('../courses/', import.meta.url);
  const index = JSON.parse(fs.readFileSync(new URL('redwood-canyon.holemaps.json', dir)));
  assert.deepEqual(index.holes.map((h) => h.n), Array.from({ length: 18 }, (_, i) => i + 1));
  let bytes = 0;
  for (const h of index.holes) {
    const buf = fs.readFileSync(new URL(index.folder + h.file, dir));
    bytes += buf.length;
    assert.deepEqual(jpegSize(buf), { w: h.w, h: h.h }, `hole ${h.n}`);
    assert.equal(h.mpp, 0.125);
    near(geo.distance(h.centre, { lat: 37.7261, lon: -122.082 }), 0, 2000, `hole ${h.n} is at the course`);
  }
  assert.ok(bytes < 12e6, `all 18 are ${(bytes / 1e6).toFixed(1)} MB`);
  const card = JSON.parse(fs.readFileSync(new URL('redwood-canyon.scorecard.json', dir)));
  assert.equal(card.holeMaps, 'redwood-canyon.holemaps.json');
});
```

`jpegSize(buf)` is a test helper: walk the JPEG segments to the first SOF0/SOF2 marker and return `{ w, h }`.

- [ ] **Step 2: Run** `node --test tests/logic.test.mjs` — expected: FAIL, index file not found.
- [ ] **Step 3: Write `pack_for_app.py`.** Settings at the top: `QUALITY = 82`, `APP = golf-gps/courses`, `COURSE = 'redwood-canyon'`. For each `illustrated/hole-NN.json`: read the picture, write it progressive + optimised at `QUALITY`, append `{n, file, w, h, centre, up, mpp}` from the position file (`up` = `up_bearing_deg`, `mpp` = `metres_per_px`). Refuse to write an index with fewer than 18 holes or with a picture whose size differs from its position file. Print the total size.
- [ ] **Step 4: Run** `.venv/bin/python pack_for_app.py` from the GolfGPS folder; add `holeMaps` to the scorecard file.
- [ ] **Step 5: Compare by eye:** crops of a green, a bunker and tree edges from holes 1, 6 and 13, packed beside original at 200%. If the packed ones show blocks or smeared sand edges, raise `QUALITY` and repack.
- [ ] **Step 6: Run** `node --test tests/logic.test.mjs` — expected: PASS.

### Task 2: Picture geometry

**Files:**
- Create: `js/holemaps.js`
- Test: `tests/logic.test.mjs`

**Interfaces:**
- Consumes: `mercator`, `unmercator` from `js/geo.js`.
- Produces:
  - `localToPicture(pic, zoom, dx, dy) → {x, y}` — `dx`, `dy` are Web Mercator pixels at `zoom`, east and south of the picture's centre.
  - `toPicture(pic, p) → {x, y}` — picture pixel of a `{lat, lon}`.
  - `fromPicture(pic, x, y) → {lat, lon}`.
  - `inPicture(pic, p, inset = 0) → boolean`; `allInPicture(pic, pts, inset = 0) → boolean` (false for an empty list).
  - `boxInPicture(pic, zoom, dx, dy, size, inset = 0) → boolean` — a square of `size` Mercator pixels whose top-left is `dx`, `dy` from the picture's centre lies wholly inside.

The mapping, which must match the drawing scripts (`render_holes.py`, `Local` and `plan`): with `m` = ground metres per Mercator pixel at the picture centre's latitude, `e = dx·m`, `n = −dy·m`, `b = up` in radians:
`x = w/2 + (e·cos b − n·sin b)/mpp`, `y = h/2 − (e·sin b + n·cos b)/mpp`.

- [ ] **Step 1: Write the failing tests**

```js
const PIC = { n: 1, file: 'x.jpg', w: 800, h: 3200, centre: along1(180), up: BRG1, mpp: 0.125 };

test('picture geometry: centre is the middle, "up" is up, right is right', () => {
  near(toPicture(PIC, PIC.centre).x, 400, 0.01); near(toPicture(PIC, PIC.centre).y, 1600, 0.01);
  const ahead = toPicture(PIC, geo.destination(PIC.centre, BRG1, 100));      // 100 m = 800 px
  near(ahead.x, 400, 2); near(ahead.y, 800, 2);
  const right = toPicture(PIC, geo.destination(PIC.centre, BRG1 + 90, 25));  // 25 m = 200 px
  near(right.x, 600, 2); near(right.y, 1600, 2);
});

test('picture geometry: there and back', () => {
  const p = fromPicture(PIC, 123.4, 2900.5), q = toPicture(PIC, p);
  near(q.x, 123.4, 0.01); near(q.y, 2900.5, 0.01);
});

test('picture geometry: inside, outside, and shapes that straddle the edge', () => {
  assert.equal(inPicture(PIC, PIC.centre), true);
  assert.equal(inPicture(PIC, geo.destination(PIC.centre, BRG1, 205)), false);          // 5 m past the top edge
  assert.equal(inPicture(PIC, geo.destination(PIC.centre, BRG1, 195), 80), false);      // within the 80 px inset
  const ring = [0, 120, 240].map((b) => geo.destination(geo.destination(PIC.centre, BRG1, 198), b, 6));
  assert.equal(allInPicture(PIC, ring), false);                                         // a bunker half off the picture is still drawn
  assert.equal(allInPicture(PIC, [PIC.centre, geo.destination(PIC.centre, 40, 20)]), true);
  assert.equal(allInPicture(PIC, []), false);
});

test('picture geometry: a map square wholly under the picture is known to be hidden', () => {
  assert.equal(boxInPicture(PIC, 19, -40, -40, 80), true);
  assert.equal(boxInPicture(PIC, 19, -40, -40, 4000), false);
});

test('picture geometry agrees with the drawing scripts on the real course', () => {
  // expected pixels printed by render_holes.py's own plan() for the mapped tee and green centre
  for (const c of REAL_CASES) { const q = toPicture(c.pic, c.p); near(q.x, c.x, 0.6, c.name); near(q.y, c.y, 0.6, c.name); }
});
```

`REAL_CASES`: four entries (tee and green centre of holes 7 and 12), each `{ name, pic, p, x, y }`, generated once by a scratch Python script that imports `render_holes` and prints `plan()`'s own tee/green pixel (`x = w/2 + (v − cv)·8`, `y = h/2 − (u − cu)·8`), not the position-file formula.

- [ ] **Step 2: Run** `node --test tests/logic.test.mjs` — expected: FAIL, `js/holemaps.js` not found.
- [ ] **Step 3: Implement the six functions** in `js/holemaps.js`. `toPicture` goes through `localToPicture` at one fixed zoom so the map view and the picture share one projection.
- [ ] **Step 4: Run** `node --test tests/logic.test.mjs` — expected: PASS.

### Task 3: The map draws a picture

**Files:**
- Modify: `js/mapview.js`, `js/tiles.js`
- Test: `tests/browser.check.mjs`, `tests/fixture.mjs`

**Interfaces:**
- Consumes: `boxInPicture` from Task 2; `metresPerPixel` from `js/geo.js`.
- Produces: `MapView.picture` (a `pic` with an optional `img`, or `null`) and `MapView.setPicture(pic | null)`. `OVERLAYS.shade.underPicture = true`.

Draw order in `_draw`: background fill; photo squares; a terrain layer with `underPicture`; the picture (only when `picture.img` is set) at `project(pic.centre)`, turned by `(pic.up − this.bearing)` degrees, scaled by `pic.mpp / metresPerPixel(pic.centre.lat, this.zoom)`; a terrain layer without `underPicture`; the overlay callback. Photo squares and an `underPicture` layer skip any square for which `boxInPicture(..., inset 2)` is true, whether or not `img` has arrived yet.

Test plumbing first (same task, it is what makes the check runnable on this Mac):
- `tests/browser.check.mjs`: `TOOLS` from `process.env.GOLF_TEST_TOOLS` (fallback: the existing path); Chrome from `process.env.GOLF_TEST_CHROME`, else the macOS app path on `darwin`, else the existing path; serve `.jpg` as `image/jpeg`.
- `tests/fixture.mjs`: export `PIC1 = { n: 1, file: 'hole-01.png', w: 240, h: 960, centre: along1(190), up: BRG1, mpp: 0.5 }` (120 m wide, 480 m long), `PIC_BASE = '#4f7f52'`, and `MARKS = [{ colour: '#ff00ff', along: 300, right: 45 }, { colour: '#00ffff', along: 280, right: -45 }]` (metres from tee 1, right of the hole line positive; drawn as discs of 6 m radius).
- The check routes `**/courses/redwood-canyon.holemaps.json` to `{ version: 't1', folder: 'test/holes/', credit: …, holes: [PIC1, PIC2] }` and `**/courses/test/holes/hole-01.png*` to a PNG built with sharp from `PIC_BASE` and `MARKS` (disc centres from `toPicture(PIC1, …)`). `PIC2` (`n: 2`, any geometry) is answered with `200 text/html` (Task 4 uses it).

- [ ] **Step 1: Write the failing check**, placed after the existing `2-hole-live` shot (GPS mocked 226 m down hole 1, 150 m from the flag):

```js
// The picture is where the ground is: find the app's own GPS dot and flag in a screenshot,
// work out where each mark in the picture must appear, and look for it there.
const png = await sharp(await page.screenshot()).raw().toBuffer({ resolveWithObject: true });
const dot = centroid(png, '#2f8cff'), flagYellow = centroid(png, '#ffd43b');
const flag = { x: flagYellow.x - 4.33 * 2, y: flagYellow.y + 15 * 2 };            // base of the pole; screenshot is 2x
const perM = Math.hypot(flag.x - dot.x, flag.y - dot.y) / 150;
const ux = (flag.x - dot.x) / (150 * perM), uy = (flag.y - dot.y) / (150 * perM);
for (const m of MARKS) {
  const a = m.along - 226, want = { x: dot.x + perM * (a * ux - m.right * uy), y: dot.y + perM * (a * uy + m.right * ux) };
  const got = centroid(png, m.colour);
  assert.ok(Math.hypot(got.x - want.x, got.y - want.y) <= 4, `${m.colour} mark is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
}
ok('the hole picture sits where the ground is: both marks land within 2 px, on the correct sides');
```

`centroid(png, hex)` is a test helper: mean position of pixels within 14 of the colour on every channel; throws when fewer than 30 match.

- [ ] **Step 2: Run** `GOLF_TEST_TOOLS=… node tests/browser.check.mjs` — expected: FAIL at `centroid` for `#ff00ff` (no picture drawn). The app does not hand the map a picture until Task 4, so this check first passes at Task 4 Step 5; within this task the drawing is verified by Step 4.
- [ ] **Step 3: Implement `setPicture` and the draw order** in `js/mapview.js`; add `underPicture: true` to `OVERLAYS.shade` in `js/tiles.js`.
- [ ] **Step 4: Verify the drawing in isolation:** a scratch page (not in the repo) that makes a `MapView`, calls `setPicture` with hole 7's real picture and position, sets the view on the hole's mapped green centre and draws a cross at `project(green centre)`. Expected: the cross sits on the drawn green at bearing 0 and at bearing 135.
- [ ] **Step 5: Run** `node --test tests/logic.test.mjs` — expected: PASS (nothing broken).

### Task 4: Save the pictures on the phone and show them

**Files:**
- Modify: `js/holemaps.js`, `js/app.js`, `sw.js`
- Test: `tests/logic.test.mjs`, `tests/browser.check.mjs`

**Interfaces:**
- Consumes: Task 2 geometry, Task 3 `setPicture`.
- Produces, in `js/holemaps.js`:
  - `STORE = 'golf-gps-holes'`
  - `pictureUrl(index, hole) → string` — `courses/${index.folder}${hole.file}?v=${index.version}`
  - `canSave() → boolean` — Cache Storage exists here
  - `loadIndex(url) → Promise<index | null>` — `null` on any failure or when `holes` is not a non-empty array
  - `savedCount(index) → Promise<number>` — 0 when `canSave()` is false or the store throws
  - `saveAll(index, onProgress) → Promise<number>` — fetches what is missing, one at a time; stores only replies that are `ok` and whose content type starts with `image/`; removes stored entries the index no longer lists; calls `onProgress(saved)` after each; stops quietly on a storage error; asks `navigator.storage.persist()` once
  - `openPicture(index, n) → Promise<HTMLImageElement>` — store first, then network (storing a good reply); rejects when there is no picture; keeps the two most recently asked-for pictures and releases the rest
- Produces, in `js/app.js`: `S.maps` (index or null), `S.mapsSaved`, `S.mapsBusy`, `mapsNote() → string`, `showPicture()`.

App behaviour:
- After the scorecard loads: `loadIndex('courses/' + course.holeMaps)`, then `savedCount`, then `saveAll` in the background; also on the window `online` event. The home screen and the Course map sheet show `mapsNote()` (copy in Global Constraints; empty when the course has no index).
- `showPicture()` runs on entering play, on changing hole, when the index arrives and when `holePictures` changes. It hands the map the hole's `pic` at once (so hidden photo squares are skipped), fills `pic.img` when `openPicture` resolves, clears the picture if it rejects, and warms the next hole's picture.
- A hole with a picture but no mapped shape is framed on the picture (`centre`, `up`, 70% of its length).
- `sw.js`: cache `golf-gps-v4`; shell adds `js/holemaps.js` and `courses/redwood-canyon.holemaps.json`; `activate` keeps `golf-gps-holes`; `fetch` returns without responding when the path contains `/holes/`.

- [ ] **Step 1: Write the failing tests**

`tests/logic.test.mjs` (Node has no Cache Storage, which is the "phone does not allow saving" case):

```js
test('hole pictures where the phone does not allow saving: nothing throws, nothing is counted', async () => {
  const index = { version: 't', folder: 'x/', credit: '', holes: [PIC] };
  assert.equal(canSave(), false);
  assert.equal(await savedCount(index), 0);
  assert.equal(await saveAll(index, () => {}), 0);
  assert.equal(pictureUrl(index, PIC), 'courses/x/x.jpg?v=t');
});
```

`tests/browser.check.mjs`:

```js
// on the home screen, before starting the round
await page.waitForFunction(() => /Hole maps: 1 of 2 saved on this phone\. Open the app with a signal to save the rest\./.test(document.querySelector('#home').innerText));
ok('hole maps: the one real picture is saved; a web page pretending to be a picture is not counted');
```

```js
// later, back on hole 1 after visiting holes 2, 3 and 4 (so hole 1's picture has been released)
let blocked = 0;
await page.route('**/courses/test/holes/**', (route) => { blocked++; route.abort(); });
/* …return to hole 1… */
const again = await sharp(await page.screenshot()).raw().toBuffer({ resolveWithObject: true });
centroid(again, '#ff00ff');                       // throws if the picture is not drawn
assert.equal(blocked, 0, 'a saved picture is read from the phone without asking the network');
ok('with the network cut for pictures, the saved hole picture still shows');
```

Also in the check: on hole 2 (whose "picture" was a web page) `assert.match(await text('#credit'), /USDA NAIP 2022, via CDFW/)` and `assert.doesNotMatch(await text('#credit'), /Hole pictures/)`.

- [ ] **Step 2: Run both test files** — expected: FAIL (`canSave` not exported; home line absent).
- [ ] **Step 3: Implement the store functions** in `js/holemaps.js`.
- [ ] **Step 4: Wire `js/app.js` and `sw.js`** as described.
- [ ] **Step 5: Run** `node --test tests/logic.test.mjs` and `node tests/browser.check.mjs` — expected: PASS, including Task 3's marks check.

### Task 5: Tidy what is drawn on top, the Settings switch, the credit

**Files:**
- Modify: `js/app.js`, `js/store.js`
- Test: `tests/browser.check.mjs`

**Interfaces:**
- Consumes: `allInPicture` (Task 2), `MapView.picture` (Task 3), `showPicture()` (Task 4).
- Produces: setting `holePictures` (default `true`) with a checkbox in Settings, label `Hole pictures`, note `Use the drawn picture of each hole as the map. They are saved on this phone, so they work with no signal.`

In `drawOverlay`, with `pic` = the map's picture when its `img` is set:
- fairway tint: not drawn.
- bunker ring: not drawn when `allInPicture(pic, pts)`.
- water ring: the blue fill is not drawn when `allInPicture(pic, pts)`; the red line always is.
- creek and other lines, hand-placed points, tee boxes, tee marker, hole line: unchanged.
- green ring: not drawn when `allInPicture(pic, ring)` and the green is not `approx` (hand-placed).
- Everything else (flag, front and back dots, tags, shots, measure, GPS dot): unchanged.

`#credit` gains the index's `credit` line when a picture is showing.

- [ ] **Step 1: Write the failing checks** (preview mode, standing on the tee of hole 1, where the pond at 150 m and the bunker at 355 m are both on screen; positions found from the two marks, as in Task 3):

```js
assert.match(await text('#credit'), /Hole pictures: USDA NAIP 2022 photo, USGS 3DEP terrain/);
assert.deepEqual(colourAt(view, at(355, -20)), rgb(PIC_BASE), 'no sand shape over a bunker the picture already shows');
assert.deepEqual(colourAt(view, at(150, 30)), rgb(PIC_BASE), 'no blue shape over a pond the picture already shows');
assert.ok(ringHas(view, at(150, 30), 15 * perM, '#b3261e'), 'the red penalty line round the pond is still drawn');
ok('on a hole picture the app keeps the red water line and drops its own sand and water shapes');

await setSetting('holePictures', false);
assert.throws(() => centroid(shotNow(), '#ff00ff'));
assert.doesNotMatch(await text('#credit'), /Hole pictures/);
assert.ok(close(colourAt(shotNow(), at(150, 30)), blend('#3f86c9', 0.45)), 'the pond is drawn the old way again');   // tolerance for the photo beneath
await setSetting('holePictures', true);
centroid(shotNow(), '#ff00ff');
ok('hole pictures can be switched off and on in Settings; off is the old map');
```

- [ ] **Step 2: Run** `node tests/browser.check.mjs` — expected: FAIL at the credit line.
- [ ] **Step 3: Implement** the overlay rules, the setting, the checkbox and the credit.
- [ ] **Step 4: Run both test files** — expected: PASS.

### Task 6: The real course, at iPhone size

**Files:**
- Modify: `README.md`, `/Users/skip/Documents/GolfGPS/CLAUDE.md`

- [ ] **Step 1:** A scratch Playwright script (not in the repo): iPhone 390 x 844 at 3x, the real course shapes placed in the page's storage, preview mode, standing on each tee in turn. One screenshot per hole with pictures on and outside requests blocked (the no-signal look), and three holes again with the live photo allowed.
- [ ] **Step 2:** Look at all 18. Check on each: the flag sits on the drawn green, the front and back dots sit on its edge, hazard tags sit on drawn bunkers and water, the picture's edge against the surround.
- [ ] **Step 3:** With the live photo allowed, count photo requests on one hole with pictures on and off. Expected: fewer with pictures on.
- [ ] **Step 4:** Update `README.md` (layers, tests on a Mac, what has and has not been checked) and `CLAUDE.md` (state, how to repack, what is not built).
- [ ] **Step 5:** Run `node --test tests/logic.test.mjs` and `node tests/browser.check.mjs` one last time. Expected: all pass, no page errors.
- [ ] **Step 6:** One fresh reviewer reads the whole change against the spec.
