# Offline hole maps: design

Date: 2026-12-23. Agreed with the owner in chat the same day ("Yes, build it").

## Why

On the course a phone signal cannot be counted on. Today the hole map is fetched
from the internet in small squares each time a hole is looked at and none of it is
kept, so with no signal the golfer sees a plain dark green screen with only the
outlines and numbers. A blank map is what makes the app feel broken.

The owner has 18 drawn hole pictures (the "More real" look he chose), each with a
small file saying where it sits on the ground. They become the app's hole map and
are saved on the phone.

## Goals

- Every hole shows its picture as the map, with or without a signal, and looks the
  same either way.
- All 18 pictures are saved on the phone automatically the first time the app is
  opened with a signal. The home screen says how many are saved.
- Everything that works on the map today keeps working unchanged: the map turns
  and zooms to put the green at the top, the GPS dot, live yardages, hazard tags,
  tap to measure, shot marks, the hole editor.
- A feature in the picture is where the app's own geometry says the ground is, so
  tapping a spot in the picture measures to that spot.

## Not in this job

- Bundling the course outline file so a first-ever round needs no download (item
  3 on the owner's list). Offered; left out unless he asks.
- Walking directions to the next tee, contour lines on greens.
- Terrain shading and slope colours with no signal. They still come from the
  internet.
- Changing how the pictures are drawn.

## Would make it a failure

- A picture drawn in the wrong place, turned or mirrored, so a tap measures to the
  wrong spot.
- The app waiting on a weak signal for a picture it already has on the phone.
- A phone that silently has only some of the pictures.

## Constraints

- Plain HTML, CSS and JavaScript modules, no build step, no libraries.
- iPhone Safari, added to the home screen. One picture is up to 1842 x 4185
  pixels, about 31 MB once opened, so only the current hole and one neighbour are
  held open at a time.
- The app is served by GitHub Pages. Nothing goes live without asking the owner.

## Approaches

1. **One picture per hole, pinned to the ground by its position file (chosen).**
   The map draws the picture at its true place, turned and scaled to match the
   view. 18 files, about 10 MB. Uses the look he picked, and the map behaves as
   it does now.
2. **Save the live photo squares for offline use.** Hundreds of small files from
   a slow server, every hole would have to be looked at with a signal first, and
   it is not the look he picked.
3. **Chop each picture into map squares.** Hundreds of files to save and keep in
   step, no gain at this size.

## What was decided with the owner

- The hole picture is the map on every hole. A switch in Settings turns hole
  pictures off; the live aerial photo choice stays as it is.
- Where the screen runs off the edge of the picture: the live photo if there is a
  signal, plain bottle green if not. Yardages work either way.
- On top of the picture keep the flag, yardage tags, the GPS dot, shot marks, the
  front and back dots, and the red line around water and along the creek.
- Drop the app's own coloured shapes over the green, bunkers and ponds, because
  the picture already draws them. Anything placed by hand in the hole editor is
  still drawn.
- Screenshots at iPhone size are shown to the owner before anything goes live.

## The builder's calls

- Pictures are repacked for the phone by a script kept beside the drawing scripts
  (`pack_for_app.py` in the GolfGPS folder): same 8 pixels per metre, saved more
  tightly, plus one small index file listing where each sits. Target about 10 MB
  for all 18, checked by eye against the originals.
- The page keeps the pictures in its own named store on the phone and reads from
  that store first, so a weak signal never delays a saved picture. The service
  worker leaves picture requests alone and never clears that store.
- A mapped shape that lies outside its hole's picture (a few bunkers and a pond
  behind the tee on holes 11, 13 and 17) is still drawn the old way.
- The pictures already carry hill shading, so the "shading" terrain layer is
  drawn under the picture (it shows only around it). "Slope" is drawn over it.
- Photo squares that would be completely hidden under the picture are not
  fetched, to save data and battery. As built: a square is skipped when the part
  of it that can be seen (the screen less the top bar and bottom panel) is all
  under the picture, or when none of it can be seen. Found on the real course:
  the live photo's squares are about 120 m across and the pictures 110 to 230 m
  wide, so from the tee nothing is saved (8 and 9 squares on holes 7 and 12,
  the same with pictures on or off). The saving comes only once the picture
  fills the screen.
- As built after the review: the phone keeps its own copy of the index (the list
  of pictures and where each sits) and uses it at once, so a slow signal never
  delays a saved picture. Each picture has its own version. A newer index is
  only taken up once its pictures are on the phone, or when the phone would be
  no worse off; until then the saved set carries on. A signal that drops
  part-way through a picture is tried again later; only a real storage error
  makes the app say the pictures cannot be saved, and it then stops downloading.
- A new setting `holePictures`, on by default, rather than a new value of the
  existing photo choice, so phones that already have saved settings get the
  pictures without anyone opening Settings.
- A credit line for the pictures: photo USDA NAIP 2022, terrain USGS 3DEP. As
  built: while a picture is showing, the live photo and terrain layers the index
  lists under `covers` are not credited a second time (five lines of credit sat
  on top of the picture at phone size).

## How it will be checked

- Maths: a point's place in a picture, worked out by the app, matches the place
  the drawing scripts give for the same point, on real holes.
- In a real browser at iPhone size with a made-up picture carrying coloured marks
  at known spots: each mark appears where the app's own drawing of the tee, GPS
  dot and flag says it should, including which side of the hole it is on.
- With the network cut after the pictures are saved, the hole picture still
  shows.
- All 18 real pictures looked at in the app at iPhone size.
- Not possible here: a real iPhone, and real GPS on the course.
