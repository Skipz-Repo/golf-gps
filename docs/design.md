# Golf GPS: design for version one

Date: 2026-12-23

## What this is for

A personal golf GPS app for the owner and their golf buddies, built for the features
they want and for the fun of building it. First course: Redwood Canyon Golf Course,
Castro Valley, CA. Phone: iPhone. A Mac is available at home for setup work.

## Goals

- Pick a course and tees, then see live yardage from wherever you stand to the
  front, center and back of the green.
- An aerial view of each hole, turned so the green is at the top, with yardages
  to hazards as well as the green.
- Tap anywhere on the hole to get the distance to that spot and what it leaves.
- Track shots (where each one was hit from, which club) and keep the score.
- Courses are prepared ahead of time as "course packs", one per course.

## Later, not in version one

- Green slope maps from USGS lidar (Alameda County has 2019 to 2021 lidar at the
  two best quality levels).
- A tilted 3D view with the aerial photo draped over real terrain.
- Pre-rendered realistic hole renders made on the Mac with Blender or Unreal.
- Google's sharper satellite imagery (needs the owner's own key).
- Scores for the whole group on one phone.

## What would make it a failure

- Yardages that are wrong or that the golfer cannot trust.
- Needing a signal on every hole to work at all.
- Too many taps between walking up to the ball and reading a number.

## Approaches considered

1. **Web app added to the iPhone home screen (chosen).** One link works for the
   owner and every buddy, no App Store, no developer account, and it can be built
   and tested without a Mac. Limits: it only tracks while the screen is on, and it
   must be hosted at its own https address because a page inside Claude is not
   allowed to read the phone's location.
2. **Native iPhone app.** Best background GPS and battery behaviour, but needs
   Xcode on the Mac, a paid developer account to keep it installed past a week,
   and every buddy installed by hand. Can be revisited by wrapping the web app.
3. **Unreal Engine app.** A real-time 3D course like a video game. Each course
   would have to be built as a game level, and the app would be large and hard on
   the battery over a four hour round. Unreal and Blender are kept for
   pre-rendered visuals instead.

## How it is built (the builder's calls)

- Plain HTML, CSS and JavaScript modules. No build step, no framework, no
  third-party libraries, so the whole app caches for offline use.
- Its own small canvas map: draws aerial photo tiles, rotates freely, pinch zoom,
  pan, tap. Chosen over a map library so it can be tested here and has nothing to
  download at run time.
- Aerial photos: USGS National Map orthoimagery by default (no key). The source
  is swappable in Settings with a tile address.
- Course shapes: imported by the app from OpenStreetMap (hole routes, greens,
  tees, bunkers, water, creeks) the first time a course is opened, then kept on
  the phone. A built-in hole editor fixes or fills in anything missing.
- Scorecard data: read from the course's own card and shipped with the app.
- Rounds, shots and settings are stored on the phone only.

## Known limits to tell the golfer

- Phone GPS is usually good to a few yards, worse under trees. The app shows the
  reported accuracy.
- The default aerial photos top out at about two metres per pixel (the USGS
  tile service stops at zoom level 16; checked 2026-12-23), so they look soft
  when zoomed in. Sharper imagery needs the owner's own key for a paid source.
- OpenStreetMap coverage varies by course. Redwood Canyon has hole routes,
  greens, San Leandro Creek and the pond drawn; bunkers are unconfirmed.
- The Redwood Canyon card on the course site is dated 2017 (Blue 5,801). The
  operator lists 5,990, so a newer card may exist.
