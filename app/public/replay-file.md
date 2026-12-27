# Giving TrailReplay a route

**Audience: AI agents.** If someone asks for a route in TrailReplay — a race
with its aid stations, a week of walks with the huts they slept in, a training
route with named climbs — you write a small JSON **recipe** and hand it over
with their GPX files. You never drive the UI, and you never compute a
coordinate.

TrailReplay is at <https://trailreplay.com>. It runs in the browser: no account,
no upload API.

---

## 1. The whole job

If you are preparing a video and the person has not already chosen, ask whether
they want a designed cover image shown for the first second. Wait for an explicit
yes or no. Set
`videoExportSettings.includeCover` to `true` only after a yes, and to `false`
after a no. You may still author `socialShareSettings` for a standalone image,
but do not silently add the cover to a video.

Write a recipe describing what you want, in the terms the source uses:

```json
{
  "name": "A week in the Pyrenees",
  "tracks": { "files": "*.gpx", "order": "chronological" },
  "landmarks": [
    { "auto": "start-finish", "type": "trailhead" },
    { "auto": "overnight-stops", "type": "hut", "icon": "shelter" }
  ],
  "annotations": [
    { "track": "Day 3", "km": 12, "title": "Coll de la Marrana", "subtitle": "2 530 m" }
  ]
}
```

If the person has not sent you the GPX files yet, §7 covers how to get them —
what you can fetch yourself, and what to ask them to do.

Save it as `recipe.json`. Then tell the person:

> Drag `recipe.json` onto <https://trailreplay.com> **together with** your GPX
> files — select them all and drop them at once.

That is the entire handover. The app reads the recipe, resolves every kilometre
against the routes with its own track maths, and shows a panel listing what it
placed and anything worth checking.

**You do not need to compute latitudes, progress values, or distances.** That is
the point of the format: the app owns the maths, so a recipe cannot disagree
with it.

## 2. What a recipe can say

One JSON file. Only `tracks` is required, and even that can be a wildcard.

### Routes

```json
"tracks": { "files": "*.gpx", "order": "chronological" }
```

Takes whatever was dropped. `order` is `chronological` (default, read from the
GPX timestamps), `name`, or `as-dropped`. `color` accepts one colour or a list
cycled across the routes.

Or name them, when you want to control each one:

```json
"tracks": [
  { "file": "day-1.gpx", "name": "Ribes to Núria", "color": "#E86F51" },
  { "file": "day-2.gpx", "name": "Núria to Ulldeter", "duration": 20000 }
]
```

`file` matches on the file's own name, so the path you had locally is fine.
Other keys: `name`, `color`, `activityIcon`, `visible`, `duration` (this leg's
screen time in ms, overriding the automatic share).

When a leg does not start where the previous one finished — the next island,
the next trailhead — say how the journey got there with
`transportFromPrevious`. The replay then travels between the two legs with
that mode's marker (a boat for `ferry`) instead of jumping:

```json
"tracks": [
  { "file": "lanzarote.gpx", "activityIcon": "3d-gravel-bike" },
  { "file": "fuerteventura.gpx", "activityIcon": "3d-gravel-bike",
    "transportFromPrevious": { "mode": "ferry", "duration": 3000 } }
]
```

`mode` is one of `car` `bus` `train` `plane` `bike` `walk` `ferry`; the plain
string form (`"transportFromPrevious": "ferry"`) is the same without a
`duration`. `duration` is the crossing's screen time in ms (default: by
distance, at most 10 s). Annotations, landmarks and icon changes on a leg stay
measured along that leg, so a `km: 3` card on the second island appears 3 km
after the ferry lands, not out at sea.

To open each leg with a card ("Day 2 – Fuerteventura"), give the annotation
`"section": true` and its `track`. The card sits at the leg's start and shares
the slowdown of the marker's arrival animation (the rider getting off the boat
and back on the bike), so it adds no stop of its own and the marker stays on
screen; `km` is ignored. On a leg with no arrival animation (the first one) the
card's own `holdDuration` applies:

```json
{ "track": 1, "section": true, "title": "Día 2 - Fuerteventura",
  "subtitle": "25 ene · 150 km · +2.068 m", "holdDuration": 2500 }
```

### How the routes relate

| Key | Meaning |
|---|---|
| `mode` | `stitch` (default) plays them one after another as one journey. `alternatives` loads them all but puts only the active one in the timeline, so the others are there to switch to. If several files are one journey, use `stitch`; otherwise annotations on the non-active routes cannot have a meaningful playback time. |
| `legDuration` | `by-distance` (default) shares screen time by how far each leg is, so a 35 km day is not given the same seconds as an 8 km one. `equal`, or a number of ms per leg. |
| `totalDuration` | Total replay length in ms. Default 60000. |
| `activeTrack` | Which route starts active: index or name. |

### Pins and cards

`landmarks` are **places** — permanent map furniture. `annotations` are
**moments** — a card that rises as the replay approaches and fades once past.
An aid station is a moment. A hut you slept in is a place.

**Put every timed route annotation in the top-level `annotations` array of
`recipe.json`.** Do not nest it under `tracks`, `settings`, or `landmarks`.
Each object needs an anchor such as `km` and a `title`. After import, people
can find and edit these entries in **Media → Annotations**; the Style panel
only controls the route's appearance.

Both are positioned the same way, by whichever of these you have:

- `"km": 6.5` — distance along its route. This is what sources publish.
- `"lat": 42.3, "lon": 2.1` — an exact spot. The pin stays exactly there; the
  route only decides when it appears, and the app reports how far off-route it
  is so a bad coordinate is visible.
- `"progress": 0.5` — a fraction of the whole replay.

With several routes, `"track": 2` or `"track": "Day 3"` says which one a `km`
belongs to.

```json
"landmarks": [
  { "km": 0, "title": "Ribes de Freser", "type": "trailhead", "icon": "town" },
  { "lat": 42.3971, "lon": 2.1547, "title": "Refugi Coma de Vaca", "type": "hut" }
],
"annotations": [
  { "km": 6.5, "title": "Avituallament 1 — Collet de Barraques",
    "subtitle": "Km 6,5 · Aigua · Fruita · Fruits secs", "color": "#3C9DCC" }
]
```

Landmark keys: `title`, `subtitle`, `type`, `icon`, `color`, `importance`
(1–5, default 5), `display`, `id`. An annotation defaults to a readable field
note, which slows the replay at that kilometre. Use `presentation: "map-card"`
only when you explicitly want a brief map-only caption: a card with `title`,
optional `subtitle`, `color`, and `displayDuration` (ms on screen as the marker
approaches, default 5000). Map cards do not slow the replay or show a `logo`.

For an aid station or other route stop, author a field note like this:

```json
"annotations": [
  {
    "km": 10.2,
    "presentation": "side-panel",
    "code": "A1",
    "title": "Avituallament d'aigua",
    "meta": "Km 10,2 · 15:30–19:30",
    "description": "Aquarius · Fruits secs · Plàtans",
    "logo": "pinhead:jug_and_apple",
    "color": "#1c8ce4",
    "holdDuration": 7000,
    "translations": {
      "en": {
        "title": "Water station",
        "meta": "Km 10.2 · 15:30–19:30",
        "description": "Aquarius · Nuts · Bananas"
      }
    }
  }
]
```

`code` labels the station, `title` is its heading, `meta` is the short route
detail line, and `description` is the longer readable text. Keep those as
separate JSON fields; the `·` within `meta` or `description` is ordinary text.
`logo` is the field note's symbol, drawn on the map and in the panel. It takes
one of the built-in trail glyphs as `map:<glyph>` (`pin`, `summit`, `viewpoint`,
`waypoint`, `town`, `shelter`, `camp`, `water`, `waterfall`), any icon from
[Pinhead](https://pinhead.ink) as `pinhead:<icon id>` (the id is the name shown
on pinhead.ink, such as `water_tap` or `mountain`), or an emoji. The default is
`map:pin`. `holdDuration` is additional replay
time in milliseconds: the marker eases down and back up around the station
while the side panel remains visible. `translations` keys are app languages
(`en`, `es`, `ca`, `de`, `fr`); translate `title`, `meta`, and `description`
inside each language object. The viewer's app language chooses the wording.
The top-level text is the fallback when a language is missing. Older annotations
combining fields in `title` and `subtitle` still display, but new recipes
should use the separate fields. The panel disappears for the final zoom-out.

Not every note needs a stop. Give it `"pace": "moving"` and the replay keeps
its normal speed: the note is shown on screen for `displayDuration` ms from its
point while the camera keeps following the marker, and `holdDuration` is
ignored. Use it for context the viewer can read on the go, such as how the
event works, and keep stops for the places where the marker should pause
(checkpoints, summits, the finish). A stop always takes the screen over a
moving note; the moving note returns afterwards if its time is not up.

```json
{ "track": 0, "km": 2, "pace": "moving", "displayDuration": 7000,
  "presentation": "side-panel", "code": "INFO", "title": "Cómo funciona",
  "meta": "275 km · 54 h", "description": "Autosuficiente y sin asistencia.",
  "logo": "pinhead:compass" }
```

When two stops are close together, each one is on screen for its own slowdown,
so a checkpoint just before a leg card no longer hides the card.

Pinhead is a CC0 library already bundled by TrailReplay. Agents do not need to
add a new icon asset or ask for a limited icon list: any non-sensitive ID in
the bundled Pinhead index can be used as `pinhead:<icon id>`. Choose the ID by
meaning: use `jug_and_apple` for a broad aid/service station that provides food
and drink, `water_tap` for a water-only stop, and `flag_checkered` for a finish.
Keep the source's language in the surrounding title and copy.

`iconChanges` swap the moving marker partway: `{ "km": 20, "icon": "🥾",
"label": "Walking the col" }`.

### Camera shots

`cameraShots` frame chosen moments. The camera flies automatically, moves into
each shot over about 3 s, holds it, then eases back over about 5 s. Two shots
close together blend straight from one to the other.

```json
"cameraShots": [
  { "km": 6.5, "title": "Ridge from the side", "view": "left", "pitch": 65 },
  { "km": 12, "title": "Looking at the summit", "bearing": 310, "pitch": 72, "zoom": 13.5, "holdDuration": 4000 }
]
```

| Field | Meaning |
|---|---|
| `view` | Where the camera stands, turning with the route: `behind` (default), `ahead` (looking back at the marker), `left`, `right`. |
| `bearing` | Instead of `view`: a fixed compass direction to look towards, `0`–`360`, `0` = north. Use it to put a known mountain in the background. |
| `pitch` | `0` straight down to `85` near ground level. Default `60`. |
| `zoom` | Raw map zoom, `0`–`20`. Leave it out to keep the automatic distance, which adapts to the route. |
| `holdDuration` | Time held on the view, in ms, up to `60000`. Default `2000`. |
| `title`, `id` | Optional. The title names the shot in the import report and is not shown in the video. |

A shot is positioned like a landmark: `km` (with `track`), `lat` + `lon`, or
`progress`. Shots play with `cameraSettings.mode` `cinematic` (the default) or
`aerial-follow`. Use a few, at moments that matter: on a 60 s replay, more than
five or six leaves the camera always moving. After import they can be adjusted in
**Map & Camera -> Cinematic**.

### Derived sets

Instead of positioning something, ask for it to be worked out:

```json
"landmarks": [{ "auto": "overnight-stops", "type": "hut", "icon": "shelter" }]
```

| `auto` | What it places |
|---|---|
| `overnight-stops` | Where consecutive legs meet — the end of one day and the start of the next is where the night was spent. One pin per night, labelled with the date. |
| `start-finish` | Start and finish, collapsed into one pin on a loop where they coincide. |
| `start`, `finish` | Just one of them. |

`overnight-stops` also checks its own work: it refuses to call a three-hour gap
a night, and it warns when one day ends a long way from where the next begins,
because that usually means a track is missing.

### Presentation

`settings`, `cameraSettings`, `videoExportSettings` and `socialShareSettings`
are merged over the app's defaults, so set only what you mean. Their fields are
listed in §5.5–5.8 — the same objects a saved project holds. Also at the top
level: `activityIcon`, `routeTimingMode`, `showAutomaticLandmarks`,
`nearbyPlaceTypes`.

```json
"settings": { "mapStyle": "esri-clarity", "show3DTerrain": true },
"cameraSettings": { "mode": "follow-behind", "followBehindPreset": "medium" }
```

### What you get back

You cannot watch the replay, so the app measures it for you and reports what it
found. Ask the person to read the panel back — it is your only feedback.

Each placement is listed with its kilometre **along its own route**, the seconds
it is on screen **of the whole replay**, and the one number that matters:

```
 7.1 km   23–28s   Les Casetes
25.0 km   42–47s   Les Casetes          marker 4.1 km away
```

**"marker N away" means the replay is wrong.** It is how far the moving marker
is from the place a card names at the moment that card appears. It should be
metres. Anything more means the entry is timed to a different part of the replay
than the place it names — anchored to a route that is not playing, or to one lap
of a route the journey walks several times. It catches that whole class without
you having to work out which cause applies.

The panel also warns about pins close enough to collapse into one, cards that
would overlap on screen, days that do not join up, and variants of one route
stitched as if they were consecutive legs.

### Checking it yourself

If you can run Node and a browser, you do not have to rely on someone reading
the panel back. `scripts/probe-replay.mjs` in the repo plays the replay headless
and measures it:

```bash
npm i -D playwright && npx playwright install chromium
node scripts/probe-replay.mjs ./my-replay-folder --url https://trailreplay.com
```

Point it at a folder holding one recipe and its routes. It reports whether the
marker stayed in frame, how much of the basemap ever loaded, how the camera
moved, every recipe warning, and any page error — and exits non-zero if the
marker left the canvas or the page threw. The page only exposes what it needs
for this when opened with `?probe=1`, which the script adds itself.

## 3. Getting it right

The app now catches the mechanical mistakes and reports them — colliding pins,
overlapping cards, days that do not join up, a kilometre past the end of a
route. These are the ones only you can get right.

**A place is a pin; a moment is an annotation.** The choice that most often goes
wrong. Aid stations, cut-offs and "the climb starts here" are moments. Summits,
huts and the village you start in are places. Pinning every aid station leaves
the map cluttered with markers that mean nothing when the marker is elsewhere.

**One replay per course.** A replay plays one journey, and an annotation's
`progress` is fixed to it, so three distances of the same race belong in three
recipes — one per course, each listing its own aid stations at its own
kilometres. That is also the only way every course gets its stops: put them all
in one project and only the active course's cards fire at the right moment.
`mode: "alternatives"` is for variants of the *same* route you want to switch
between, not for courses that each deserve their own video.

Three days of a traverse are the opposite case: one recipe, default stitch.

**Use the source's own words.** If a race page says "Avituallament 2 — Torrent
Gros (Km 13)", that is the title, in that language. Do not translate it or
invent a friendlier name.

**Put the kilometre in the subtitle.** The map shows the title; the subtitle is
where "Km 13 · water, cola, fruit" belongs.

**Do not fabricate positions.** If a source names a stop but gives no kilometre
and no coordinate, say so rather than guessing. A pin in the wrong valley is
worse than a missing pin.

**Nearby named places are on by default.** The app pulls peaks, passes, huts and
towns near the route from OpenStreetMap and shows them next to yours. They
compete for the same 40 label slots, so set `"nearbyPlaceTypes": []` when your
pins are the point.

---

## 4. The `.replay` file

A `.replay` is a **ZIP archive** holding a recipe, a resolved project, or both.
Standard deflate, under 200 MB.

What you produce is the first kind — the recipe and its routes, optionally
with cover photos, nothing resolved:

```
my-race.replay
├── recipe.json
├── routes/
│   ├── day-1.gpx
│   └── day-2.gpx
└── media/
    └── cover.jpg          ← only when a photoSlot names this file
```

The app resolves it on open, exactly as it would a dropped folder. Routes and
cover photos are matched on file name, so the `routes/` and `media/` prefixes
do not matter. `make-replay.mjs` packs cover images from the same input folder.

What the app's Save button writes is both:

```
saved.replay
├── recipe.json           ← the source, when there was one
├── project.json          ← what it resolved to, plus every hand edit
├── manifest.json         ← diagnostic metadata; never write it yourself
└── routes/…
```

Keeping the recipe means a saved project still says where it came from, so you
can read one, change a kilometre, and rebuild — rather than being handed a wall
of resolved coordinates. `project.json` is the format's other half, specified in
§5; you rarely need to write it, because everything it holds that intent can
express is reachable from a recipe.

The app rejects an archive that has neither `recipe.json` nor `project.json`, a
recipe with none of its routes, or a `project.json` whose `routeFile` does not
match a zip entry. A leading `./` is the usual mistake.

GPX bytes are stored verbatim, so elevation, timestamps, heart rate, cadence and
power all reach the app untouched. Never rewrite a GPX you were given.

## 5. `project.json` — every field

Only `formatVersion` and `tracks` are required. Every other field falls back to
the app's own default, and objects are merged rather than replaced, so a partial
`settings` keeps the rest of the defaults. Set as much or as little as you mean.

```json
{ "formatVersion": 1, "tracks": [{ "routeFile": "routes/route.gpx" }] }
```

### 5.1 `tracks` and `comparisonTracks`

| Field | Notes |
|---|---|
| `routeFile` | **Required.** Path inside the archive. |
| `id` | Any stable string. Referenced by `activeTrackId` and by track segments. |
| `name` | Wins over the GPX's own `<name>`; falls back to it, then the filename. |
| `color` | Hex. Set `settings.trailStyle.trailColor` to match. |
| `activityIcon` | Emoji, or one of `svg-walking`, `svg-running`, `svg-biking`, `svg-swimming`. |
| `visible` | Default `true`. |
| `offset` | `comparisonTracks` only: start offset in seconds. |

`activeTrackId` picks the starting track; it defaults to the first.

### 5.2 `userLandmarks` — persistent pins for places

```json
{
  "id": "aid-1",
  "type": "aid-station",
  "source": "user",
  "display": "highlight",
  "lat": 42.33766, "lon": 2.12197,
  "progress": 0.2036,
  "elevation": 1687,
  "title": "Avituallament 1 — Collet de Barraques",
  "subtitle": "Km 6,5 · Aigua · Cola · Isotònic · Fruita",
  "importance": 5,
  "icon": "water",
  "color": "#3C9DCC",
  "routeDistanceMeters": 6500
}
```

Required: `id`, `lat`, `lon`, `progress` (`0`–`1`, or `null` for always
visible), `title`, `type`, `source` (use `"user"`). Optional: `display`
(`highlight` \| `subtle`), `importance` `1`–`5`, `subtitle`, `icon`, `color`,
`elevation` (m), `routeDistanceMeters` (orders the sidebar list — set it),
`metadata`.

**`type`** — `summit` `pass` `viewpoint` `high-point` `waterfall` `trailhead`
`hut` `shelter` `camp` `water` `aid-station` `finish` `town` `lake`
`river-crossing` `photo` `note` `challenge` `custom` `highest-point`
`longest-climb` `major-descent` `halfway`

**`icon`** (overrides the type's glyph) — `pin` `summit` `viewpoint` `waypoint`
`town` `shelter` `camp` `water` `waterfall`. You can also use a searchable
Pinhead icon such as `pinhead:bicycle` or an emoji such as `emoji:🏕️`. An aid
station defaults to `town`; `water` usually reads better.

**Palette** — `#E86F51` `#F7F2E8` `#6D7E96` `#3C9DCC` `#63C5D9` `#B85E3C`
`#3E9DB0` `#536B65`. Any hex works.

`hiddenLandmarkIds` is a list of derived landmark ids to suppress.

`landmarkPriorityIds` is an optional array of landmark ids in priority order, most important first. It controls which nearby landmarks and overlapping labels are kept; unlisted landmarks use the default priority.

### 5.3 `textAnnotations` — timed cards for moments

A card fades in over the `displayDuration` **before** the replay reaches
`progress` and is gone once past it, so it reads as "coming up". This is where
aid stations, cut-offs and "the climb starts here" belong.

```json
{ "id": "note-1", "progress": 0.41, "lat": 42.33993, "lon": 2.08026,
  "title": "The long climb starts here", "subtitle": "900 m in 6 km",
  "color": "#C1652F", "elevation": 1820, "displayDuration": 5000 }
```

All required except `subtitle` and `elevation`. `displayDuration` is in ms.

### 5.4 `iconChanges`

Swaps the moving marker partway through: `{ "id", "progress", "icon", "label" }`.
Useful when the activity changes — running to hiking on a steep col, riding to
pushing.

### 5.5 `settings`

| Field | Values |
|---|---|
| `unitSystem` | `metric` \| `imperial` |
| `language` | `en` `es` `ca` `de` `fr` |
| `mapStyle` | `satellite` `topo` `street` `outdoor` `esri-clarity` `wayback` `mapbox-streets` |
| `mapFilter` | `none` `muted` `mono` `noir` — tints the basemap only; route and labels keep their colours |
| `mapOverlays` | `{ skiPistes, slopeOverlay, placeLabels, aspectOverlay }`, all boolean |
| `show3DTerrain` | boolean |
| `showHeartRate`, `showPictures` | boolean |
| `cameraMode` | `overview` `follow` `follow-behind` `aerial-follow` `cinematic` |
| `defaultAnimationSpeed` | number, `1` = normal |
| `trailStyle` | see below |
| `waybackRelease`, `waybackItemURL` | historical imagery; `null` unless `mapStyle` is `wayback` |
| `visibleStats` | any of `distance` `duration` `movingDuration` `pace` `elevation` `heartRate` `speed` `altitude` (`duration` is the total elapsed clock, stops included; `movingDuration` excludes them) |
| `journeyStatsMode` | `cumulative` \| `per-track` |
| `statsPosition` | `{ x, y }` or `null` for the default corner |
| `statsScale` | number, `1` = 100 % |
| `statsLayout` | `auto` `horizontal` `vertical` |
| `statsBackground` | `panel` (dark card) \| `transparent` (text only, over the map) |
| `statsColumns` | number or `null` |
| `paceMode` | `cumulative` \| `per-km` |
| `showElevationProfile` | boolean |
| `dynamicElevationProfile` | boolean; automatically focus the strongest sustained climbs and descents |
| `landmarkScale` | multiplier on pins and their labels |
| `landmarkLabelFade` | boolean; fade labels in with zoom instead of popping |

**`trailStyle`** — `trailColor`, `colorMode` (`fixed` \| `heartRate` \|
`zones`), `heartRateZones` (`[{ min, max, color, label }]`), `markerType`
(`icon` \| `dot`), `markerColor`, `showMarker`, `markerSize`, `currentIcon`,
`showCircle`, `showTrackLabels`, `trackLabel`, `ghostTrailOpacity`, `colorZones`
(`[{ id, fromProgress, toProgress, color }]`).

### 5.6 `cameraSettings`

`mode` is `overview`, `follow`, `follow-behind`, `aerial-follow`, or `cinematic`.

For `follow-behind`, prefer a named `followBehindPreset`. These names match the
website's distance control exactly:

| Preset | `followBehindZoomLevel` | Meaning |
|---|---:|---|
| `far` | `0` | Widest Follow Behind view |
| `medium` | `33` | Default balanced view |
| `close` | `66` | Closer to the moving marker |
| `very-close` | `100` | Tight Follow Behind view |
| `ultra-close` | `120` | Closer Follow Behind view |
| `extreme-close` | `140` | Extreme close Follow Behind view |

The exact slider stops are `0`, `11`, `22`, `33`, `49.5`, `66`, `83`, and
`100`, `120`, `140`, `145`, `150`, and `160`, ordered from farthest to closest. If a recipe provides a value between
stops, TrailReplay snaps it to the nearest website stop. If it provides both a
preset and a level, the more precise level wins and the preset label is updated
to match.

Do not use `cameraSettings.zoom` to control Follow Behind. It is a raw map zoom,
not the website's distance slider, and Follow Behind playback calculates its
own terrain-aware zoom from `followBehindZoomLevel`. To frame a particular moment,
use the recipe's `cameraShots`.

`cameraStability` runs from `0` (smoothest) to `1` (tightest tracking).
`pitch` runs from `0` (straight down) to `85` (near ground level), and `bearing`
is in degrees. For Follow Behind, its computed camera pose takes precedence over
raw `zoom`, `pitch`, and `bearing` values.

### 5.7 `videoExportSettings`

`format` (`mp4` \| `webm`), `quality` (`low` `medium` `high` `ultra`), `fps`,
`resolution` (`{ width, height }`), `aspectRatio` (`16:9` `4:5` `1:1` `9:16`),
`includeAudio`, `includeCover` (boolean). When `includeCover` is `true`, the app
renders the cover from `socialShareSettings` and places it at the start of the
video for one second. The cover uses the video's `aspectRatio` and the font in
`settings.trailStyle.overlayFont`.

### 5.8 `socialShareSettings`

`template` (`map-first` \| `photo-first` \| `split`), `layoutPreset` (`classic`
`long-way` `ridge-photo` `photo-grid`), `aspectRatio` (`16:9` `4:5` `1:1` `9:16`),
`selectedPictureId`, `titleMode` (`journey-name` `track-name` `custom`),
`customTitle` (use `\n` for stacked lines), `titleScale` (`0.5`–`3.2`),
`titleWidth` (`0.3`–`0.96`), `titleColor` (hex),
`titleOffsetX`, `titleOffsetY`, `logoPositionX`, `logoPositionY`, `locationLabel`, `showLocation`,
`showStats`, `showElevationMiniChart`, `routeTransform` (`{ offsetX, offsetY,
scale, opacity }`), `photoTransform` (`{ offsetX, offsetY, scale }`),
`splitMapFrame` (`{ x, y, w, h }`), `statsFrame` (`{ x, y, w, h }`),
`showStatsBackground`, `statsScale`, `dataPanelOffsetY`, `routeGlow`. The title and position offsets are fractions of
the poster width or height. `logoPositionX` and `logoPositionY` set the top-left
of the required white-backed TrailReplay logo as fractions of the poster size;
the app keeps the logo inside the poster and always includes it in the output.
Selecting `layoutPreset` in a recipe applies that design's default typography,
colors, title placement, stats and photo frames. Other fields in the recipe
override those defaults.

`stats` is an ordered array of `{ id, metric, label, value, visible, icon? }`. Metrics
are `distance`, `elevationGain`, `duration`, `movingDuration`, `pace`,
`heartRate`, `speed`, `altitude`, `maxElevation`, `elevationLoss`, `maxSpeed`,
or `custom`. A nonempty `value` overrides the calculated metric, and `label`
overrides its translated label. Show up to four stats. `statsLayout` is `2`, `3`,
or `4` columns; `statsStyle` is `minimal`, `cards`, or `accent`;
`statsColor` is a hex color and `statsScale` ranges from `0.7` to `1.4`.
`icon` uses the same map symbols as annotation cards, such as `map:summit`,
`map:waterfall`, or a searchable Pinhead symbol such as `pinhead:mountain`.
Older activity and emoji icon values remain drawable in saved projects.

The split and photo-first layouts use `photoSlots`, an array of `{ id, file?,
x, y, w, h, offsetX, offsetY, scale, aboveMap? }`. Coordinates and dimensions
are poster fractions from `0` to `1`, and the frame may span the full width.
`file` names a JPEG, PNG, WebP or AVIF supplied alongside the recipe and route
files. The app imports and compresses it for the cover. An omitted `file`
creates a clickable empty frame in the cover editor; users can upload or drop
a photo directly into each frame. Frames can be moved and resized on the
canvas; double-click a filled frame to pan its crop and scroll to zoom.
`aboveMap` controls whether a split photo is drawn over the map inset. The
editor also offers this as a checkbox. Each frame can use a different file.
The `ridge-photo` preset uses one frame and `photo-grid` uses two. A recipe
with `template: "split"` and no slots gets one empty frame automatically.
For split layouts, `splitMapFrame` sets the inset map bounds as fractions of the
poster, including `{ "x": 0, "w": 1 }` for full width; omit it for the preset
position and size. In the editor, drag inside the map to pan its view, scroll
to zoom, move its frame with the white handle, and resize it with any orange
corner. `statsFrame` positions and sizes the stats as one block; its proportions
determine whether they flow in a row or a column. Set `showStatsBackground` to
`false` for stats without a backing panel. The map style selector changes the map
presentation used by the cover and replay.
Photo-first uses the first slot as its full background photo. Existing projects
that only specify `selectedPictureId` continue to use that picture until a
photo is uploaded into the first slot.
`settings.trailStyle.overlayFont` accepts `modern`, `editorial`, `technical`,
`condensed`, `geometric`, `poster` (Anton), and `display` (Bebas Neue). The
chosen font applies to video overlays, map place labels, and the cover.

For an agent-authored video cover, `map-first` needs no image file. A
`photo-first` or `split` cover can import its photos through the `file` fields;
include those images when dropping the recipe or packing the `.replay` file.
Only use an empty frame when the person intends to choose a photo later.

```json
{
  "name": "Mountain Traverse",
  "tracks": [{ "file": "route.gpx" }],
  "settings": { "trailStyle": { "overlayFont": "condensed" } },
  "videoExportSettings": { "aspectRatio": "9:16", "includeCover": true },
  "socialShareSettings": {
    "template": "map-first",
    "titleMode": "custom",
    "customTitle": "Three summits. One day.",
    "showStats": true,
    "statsLayout": 2,
    "statsStyle": "cards",
    "statsColor": "#FFFFFF",
    "stats": [
      { "id": "distance", "metric": "distance", "label": "DISTANCE", "value": "", "visible": true },
      { "id": "climb", "metric": "elevationGain", "label": "CLIMB", "value": "", "visible": true },
      { "id": "summits", "metric": "custom", "label": "SUMMITS", "value": "3", "visible": true }
    ]
  }
}
```

For a photo and map cover, put the named images beside `recipe.json` and the
route file. This example places a full-width map below a photo and keeps two
stats at the bottom:

```json
{
  "name": "Ridgeline Loop",
  "tracks": [{ "file": "route.gpx" }],
  "settings": { "trailStyle": { "overlayFont": "poster" } },
  "videoExportSettings": { "aspectRatio": "9:16", "includeCover": true },
  "socialShareSettings": {
    "template": "split",
    "layoutPreset": "ridge-photo",
    "titleMode": "custom",
    "customTitle": "RIDGELINE LOOP",
    "titleColor": "#21372C",
    "splitMapFrame": { "x": 0, "y": 0.54, "w": 1, "h": 0.24 },
    "photoSlots": [
      { "id": "hero", "file": "hiker.jpg", "x": 0, "y": 0, "w": 1, "h": 0.63,
        "offsetX": 0, "offsetY": 0, "scale": 1, "aboveMap": false }
    ],
    "statsFrame": { "x": 0.08, "y": 0.87, "w": 0.84, "h": 0.09 },
    "showStats": true,
    "showStatsBackground": false,
    "stats": [
      { "id": "distance", "metric": "distance", "label": "KM", "value": "", "visible": true, "icon": "map:summit" },
      { "id": "climb", "metric": "elevationGain", "label": "CLIMB", "value": "", "visible": true, "icon": "map:waypoint" }
    ]
  }
}
```

### 5.9 Route and playback

- `cameraPosition` — the last live map camera as `{ lat, lon, zoom, pitch, bearing }`, or `null`. Saved projects use it to restore manual pan, zoom and orientation.
- `routeTimingMode` — `recorded` replays the GPX's own pacing; `uniform` runs at
  constant pace.
- `showAutomaticLandmarks` — derived pins (highest point, longest climb,
  halfway). Leave `false`; they crowd out authored ones.
- `nearbyPlaceTypes` — `null` shows every OpenStreetMap place type found near
  the route, `[]` shows none, or list the types you want.
- `enabledLandmarkGroups` — landmark types to enable.

### 5.10 `journey` and `journeySegments`

For two tracks that should play together, add the second track to the first
track's comparison group. `comparisonMode` chooses how they advance: `time`
uses recorded timestamps and shows who leads; `route` compares distance along
their paths and highlights a whole split when it exceeds the configured
`comparisonThresholdMeters` anywhere. This distance defaults to 30 m and may
be set from 5 to 1,000 m; it is saved with the project and can also be supplied
at the top level of a recipe.
`comparisonSlowdown` applies to route comparison split sections: `1` leaves
their playback speed unchanged, `0.5` gives them twice as much screen time,
`0.25` gives them four times as much (the default), and `0.1` gives them ten
times as much. The total video duration stays the same.

`journey` is `{ id, name, segments: [], totalDuration: 0, totalDistance: 0 }` —
only `name` matters to you.

`journeySegments` is the running order. **Omit it and each track gets a 60 s
segment in order, exactly as if the GPX files had been dropped on the page.**
Set `[]` to make the tracks alternatives instead, so only the active one plays.

```json
{ "id": "seg-1", "type": "track", "trackId": "track-0", "duration": 60000 }
```

A `transport` segment interpolates a connector between two points:

```json
{ "id": "seg-2", "type": "transport", "mode": "train",
  "from": { "lat": 42.30, "lon": 2.16, "name": "Ribes" },
  "to":   { "lat": 42.43, "lon": 2.26, "name": "Núria" },
  "duration": 8000, "distance": 14000 }
```

`mode` — `car` `bus` `train` `plane` `bike` `walk` `ferry`.

When tracks are stitched, `progress` spans the whole journey: a pin on the
second of three equal legs sits past `0.333`.

### 5.11 Fields to leave alone

`pictures` and `videos` are route-timed media annotations, separate from cover
`photoSlots`. Saved projects reopen those annotations as placeholders, so
authoring them from outside is not useful. `cinematicCameraKeyframes` is how a saved project stores
camera shots; in a recipe, write `cameraShots` instead.

---

## 6. Turning a kilometre into a pin, by hand

If you are building the archive without the script:

1. Read `<trkpt lat=… lon=…>` in order, with each `<ele>`.
2. Accumulate **haversine distance with `R = 6371 km`**. This is the exact
   formula the app uses; a different earth radius drifts your pins.
3. Find the pair of points bracketing the target distance; interpolate `lat`,
   `lon` and `elevation` linearly between them.
4. `progress = targetKm / totalKm`, clamped to `0`–`1`. On a stitched journey,
   scale into the leg's slice: `legStart + (km / legKm) × legShare`, where a
   leg's share is its `duration` over the total.
5. `routeDistanceMeters = round(kmFromJourneyStart × 1000)`.

Progress is **distance-based**, not time-based, even when the GPX has timestamps
and `routeTimingMode` is `recorded`. That matches how the app places a pin
dropped by hand on the map.

Going the other way — you have a coordinate and want its progress — find the
nearest track point and use its accumulated distance.

---

---

## 7. Getting the routes in the first place

Often the person has not exported anything yet. What you can do depends on where
the route lives; try these in order.

### 1. A public URL — fetch it

Race organisers, clubs and blogs publish GPX files directly. This is the fastest
case and needs nothing from the person:

```
https://www.vallsdelfreser.com/gpx/valls-del-freser-trail-25k.gpx
```

If they name a race, look for its route or "recorregut" page before asking them
for anything. Check the file actually has track points — some sites serve an
HTML error page under a `.gpx` name.

### 2. Files they already have — read them

A Downloads folder, an unzipped export, a folder per trip. `tracks: { "files":
"*.gpx" }` takes whatever is there and orders it by its own timestamps, so
pointing at the folder is usually the whole job.

### 3. A bulk export they request — then work the folder

For "all my runs last week", both Strava and Garmin let a person download their
whole archive. That is the supported route for anything in bulk. Ask them to
request it, then handle the folder when it arrives.

**The archive will not be all GPX.** Strava keeps activities in whatever format
they were uploaded in, so an export is usually a mix of `.gpx`, `.fit` and
`.tcx`, often gzipped. TrailReplay reads GPX, KML and FIT — `.tcx` still needs
converting. Say so before they wait hours for an archive, and convert or filter
rather than silently dropping the rest.

### 4. Their own browser session — one activity at a time

If you can drive their browser, you can click the export button on a page they
are already signed in to. That is their data and an action they could do
themselves. It is reasonable for a handful of activities and wrong for two
hundred — use the bulk export for that.

### What not to do

- **Never ask for, store, or type their password.** Not for any provider, not
  even if they offer it.
- **Never work around a paywall or a private setting.** If AllTrails wants a
  subscription to download, that is the answer.
- **Do not scrape behind a login, and do not use unofficial API wrappers.**
  Garmin has no self-serve consumer API; the popular wrapper needs a raw
  password and breaks whenever Garmin changes an internal endpoint. Strava now
  blocks apps that reach its API through intermediaries.
- **Do not build a Strava integration to fetch one activity.** It needs them to
  register an app and complete OAuth, and even then the API has no GPX export
  for activities — only for routes. Telling them to press "Export GPX" takes
  ten seconds.

### Ask for the timestamps, not just the track

Files that belong together are grouped into one replay either way: by
overlapping recorded time, or failing that by covering the same route. What
timestamps buy is the animation — a timed track's marker sits where that person
actually was at each moment, while a file carrying shape alone is drawn and left
still, since inventing a pace for it would put it somewhere it never was. A
recorded activity normally keeps a timestamp on every
point — Strava's *Export Original* always does, as the watch's own `.fit`, along
with heart rate, cadence, power and temperature, and its *Export GPX* of an
activity normally keeps them too. A `.gpx` with no `<time>` is a route export,
or a file some other tool has stripped; ask for *Export Original* instead of
working with it.

### What to tell them, by provider

These are instructions to relay, not steps to automate. The full version, with
the caveats, is at <https://trailreplay.com/gpx-download-guide>.

| Where the route lives | What to tell them |
|---|---|
| **Strava** | For one exportable activity, sign in on desktop, open the activity, and use the *Send to TrailReplay* bookmark from the import guide to open the route in a new TrailReplay tab. Or use the three-dot menu → *Export GPX* for a manual file. *Export Original* gives the watch's own `.fit`, which the app also reads — ask for that one when the GPX turns out to have no timestamps. |
| **Strava, many activities** | Settings → My Account → request an archive of your data. Arrives by email, can take hours. |
| **Wikiloc** | Open a public trail on desktop, wait for its map to load, and use the same *Send to TrailReplay* bookmark; no Wikiloc sign-in is needed for this method. For a manual file, use *Download* → *GPX* where available. |
| **Garmin Connect** | Open the activity on the web dashboard, gear icon, *Export to GPX*. |
| **Garmin, many activities** | Account Management Center → *Export Your Data*. |
| **Komoot** | Open the tour, *…* menu → *Export GPX*. Planned tours export without timestamps. |
| **Polar Flow** | Open the training session, *Export* → GPX. |
| **AllTrails** | Route page → *Download route*. Needs a paid plan for most maps. |
| **Apple Health / Google Fit** | No direct GPX. Use the app that recorded it, Google Takeout, or a converter. |

### What to ask for

A recorded activity beats a drawn route: it carries timestamps and elevation,
which is what makes pace, duration and the elevation profile work. If what comes
back has neither, the replay still runs — it just moves at a constant pace over a
flat profile. Worth saying so before they wonder why.

---

*Recipes and `.replay` format version 1. The offline builder and a worked
example are served alongside this page: <https://trailreplay.com/make-replay.mjs> and
<https://trailreplay.com/example-recipe.json>. Source:
<https://github.com/bresca-ai/TrailReplay> (`app/src/utils/projectFile/`).*
