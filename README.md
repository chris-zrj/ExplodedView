# ExplodedView

Simple STEP file interface for creating exploded views with labels.

Open a STEP assembly, move each part along one locked axis, and capture
screenshots. The app runs on your computer. The STEP file stays on your computer.

## Install (with Git, for one-click updates)

```
git clone https://github.com/chris-zrj/ExplodedView
cd ExplodedView
python tools/make_shortcut.py
```

(Or use GitHub Desktop: File > Clone repository.) Then start the app from the
desktop shortcut. **Help > Check for updates** shows the new changes on GitHub
and updates with one click (a `git pull`, fast-forward only). The app also checks
quietly when it starts (at most every 12 hours) and puts a note in the status bar.
If only web files changed, the window reloads; if the launcher changed, the app
restarts in a new window. Your session files and settings stay. If files in the
folder were changed by hand, the update stops and tells you which ones.

A copy from a ZIP works too, but it cannot update itself.

## Run

```
python run.py
```

You need only Python 3.9 or newer. No install. No internet.
On Windows and Linux the app opens in Edge or Chrome as an app window (no address
bar). On macOS it opens as a tab in Chrome or Edge (or your default browser):
Chrome on macOS opens an extra empty window around app-mode windows, so a tab
works better there. Choose with `--window app` or `--window tab` (or the
environment variable `SEV_WINDOW`). If you start the app while it is already
running, it only opens it again.

The app uses port 47820, so the browser keeps your settings (theme, view options,
recent colors) between starts. If something else uses that port, the app takes a
free port for that run (settings of that run are not kept).

Close the window (or File > Exit) to stop. The server stops 3 to 10 seconds
later. Ctrl+C in the terminal also stops it.

### One-click start (no console window)

Do this one time:

```
python tools/make_shortcut.py
```

It makes a desktop shortcut:

| System | Shortcut | Notes |
|---|---|---|
| Windows | `STEP Explode Viewer.lnk` on the desktop | Runs `pythonw.exe run.py`. No console. |
| macOS | `STEP Explode Viewer.app` in ~/Applications and on the desktop | The first time, right-click > Open (the app is not signed). It starts the viewer and ends at once (no Dock icon); the viewer opens in Chrome/Edge. |
| Linux | `step-explode-viewer.desktop` in the app menu and on the desktop | Some desktops ask you to "Allow launching" one time. |

On Windows you can also double-click `run.pyw`. If you move the folder, run
`make_shortcut.py` again. Without a console, messages go to
`step-explode-viewer.log` in the temp folder, and a start error shows in a
message box.

Other options:

| Command | Result |
|---|---|
| `python run.py --tests` | Opens the unit tests (`web/tests.html`). |
| `python run.py --no-browser` | Starts the server only and shows the URL. |
| `python run.py --port 8080` | Uses this port (default 47820; 0 = any free port). |
| `python run.py --window app` | App window without address bar (default on Windows/Linux). |
| `python run.py --window tab` | Browser tab (default on macOS). |

## How to use

1. Drop a `.step` or `.stp` file on the window, or click **Open file**.
   Click **Load the sample assembly** to try `samples/sample_assembly.step`.
2. Click a part (in 3D or in the list) to select it. Ctrl+click adds or removes.
   Shift+click in the list selects a range.
3. Drag a part with the left mouse button (or one finger). The part moves on its
   axis only. Drag on empty space to turn the camera. Alt+drag on a part also
   turns the camera. Right button pans. The wheel zooms.
4. Use the right panel to set the axis, the offset, the opacity, the color and
   the group of the selected parts.
4. The right panel has five tabs: **Part** (axis, offset, color, label of the
   selected parts), **View** (color mode, edges, traces, quality, theme, camera),
   **Section**, **Labels** (style) and **Output** (screenshots, video, session).
5. Click **Capture** (or push P). Set the scale, the background and the overlays
   in the **Output** tab.
6. Wrong file? **Cancel** in the progress box stops a load. **File > Close
   model** empties the window. **File > Reset session** undoes all edits in one
   step (Ctrl+Z brings them back).

Keys: Space view cube, Ctrl+O open, Ctrl+S save session, Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo,
P capture, F fit, E edges, L labels, S section on/off, H hide, Shift+H show all,
I isolate, G ghost others, Ctrl+A select all, Esc clear the selection or stop an
axis pick. Double-click a name in the list to rename it.

Colors: every color button opens a drop-down: **Auto: distinct from nearby
parts** (picks a color that is easy to tell apart from the parts around it),
**Default** (group or color mode), distinct colors first, then metals (steel,
aluminum, brass, copper...), grays, light and dark colors, your recent colors, a
**Hex** box (`#FF8800`, `FF8800` or `#F80`, then Enter) and **More colors…**
(system picker). Move the pointer over a color to see it at once; click to keep
it; Esc goes back.

Edit > **Auto color selected / all parts** does the same for many parts at once
(one undo step). The **By part** color mode uses the same rule: parts that touch
or are close get different colors; the same part far away may repeat a color.

Selected parts get a blue glow around their outline (also seen through other
parts). Screenshots leave it out unless you tick "Selection highlight" (Output).

Explode: each part (or group) has an explode **Mode** (Auto, Auto + side, Auto −
side, **Distance**, Do not move), a **Distance** (where it is at Explode 100 %:
offset + distance) and a **Step** (Part tab). Steps move one after the other:
step 0 first, then 1, and so on, on the slider and in the video. Easy way: set
Explode to 0, drag parts where they must go, then click **Set from current
place** (Part tab, for the selection) or **Set moved parts as exploded** (View tab,
for all). Explode 0 % is then assembled and 100 % is your layout; above 100 %
goes further. The View tab also sets the auto gap (in mm). The video can play
explode and assemble, explode only, or assemble only.

Camera: **Space** opens the view selector cube (6 faces, 12 edges, 8 corners). A
small cube is also in the top-right corner. The views use the **model
orientation** (View tab): pick the up axis, or turn the model to the view you
want as Front and click **Front = this view**. Then Iso, Top, etc. are exact for
that model. **View > Normal to face** looks straight at a face you click.
**Perspective / Orthographic** is in the View menu and tab. The axis indicator
(bottom left) and the cube are never in screenshots.

Fixed image scale (View tab > Image scale): the view becomes orthographic and the
zoom is locked to a drawing scale (for example 1 : 2 at 300 dpi). Every model you
open gets the same scale, so images from different assemblies match.
**From current view** takes the scale you see now. Capture at 2x gives twice the
pixels per mm.

Labels: turn them on with the **Labels** button (L) or mark single parts in the
Part tab. Click a label: its text box opens in the Part tab, and the label
changes while you type (Enter: new line). Drag a label to move it. Select its
part, then drag the small square at the end of the leader to put the anchor on
another point of the part. The Labels tab sets the font, size, colors, box style
(box, underline, text only), box line weight and the leader (color, width, end:
dot, arrow, none).

Notes: a note is your own text. In the Labels tab, press **New note**, type the
text, then select parts in the Parts list and press **Link selected**. A note
linked to several parts has one leader line to each part, so one label can
cover the same part used several times. A note can also stand alone as a
text box on the view. Drag a note to move it. Notes show when Labels is not off.

Trace lines (View tab): ASME Y14.2 line types (phantom, center, hidden,
continuous), weight thin 0.35 mm or thick 0.7 mm, dash size. Parts of a line
behind a solid part are hidden, or drawn as a hidden line. Each part can show or
hide its own trace line (Part tab > Trace line).

Groups: a group moves as one unit. Pick a group color (or tick its box in the
Groups list) to paint only its parts. The other parts keep their colors in every
color mode.

Section: up to three planes (X, Y, Z). Positions are in model units on a 0.1 mm
grid; **Origin** puts a plane at 0, **Center** at the model center, **Look at**
looks straight at it. The active planes show as colored outlines (not in
screenshots unless you tick it in Output). **Slice** removes the side of each
plane. **Cutaway** removes only the corner where all planes cut. **Solid caps**
fill the cut faces. **Hatch**: ANSI31 (iron, general), ANSI32 (steel), ANSI33
(bronze, brass), ANSI37 (lead, rubber), ANSI38 (aluminum), with angle, spacing,
line width and color. The default can vary angle and spacing between parts, as on
a drawing; each part can have its own hatch (Part tab > Section). "Cut selected
only" makes a cutaway of some parts and keeps the others whole. Trace lines and
labels in cut-away regions are hidden too.

Screenshots go to the **Screenshots** strip under the 3D view (always there, so
the view does not change size between shots).

## Features

- Load: drag and drop, Open file, assembly tree, one part per body, STEP names
  and colors, progress box, clear error box, units and part count in the status bar.
- Part list: tree with sub-assemblies, visibility box, color swatch, name, axis,
  rename, hide, show, isolate, multi-select, filter, user groups.
- Axis drag: global X, Y, Z or Auto (PCA, snap to a global axis below 5°), custom
  axis from two points or from a flat or round face, flip, numeric offset.
- Reset one, reset selected, reset all. Undo and redo for all moves and property
  changes (command pattern).
- Opacity per part, global opacity, Ghost others. Transparent parts do not write depth.
- Color picker per part. Color modes: From STEP, By part, By group, By axis, Single color.
  Reset colors.
- Screenshots of the 3D canvas only: 1x, 2x, 4x, transparent or solid background,
  overlays on or off, download PNG, copy to the clipboard, thumbnail strip
  (download, copy, delete, restore camera), Download all as ZIP.
- Extras: Explode slider with a per-part direction (auto, +, −, none), trace
  lines (style: color, width, dashed), session save and load (JSON, also by
  drag and drop), standard views, Fit, camera bookmarks, B-rep edges, section
  planes with caps (slice or cutaway, per-part), callout labels with draggable
  boxes and anchors (in screenshots too), WebM video of explode and assemble,
  classic light and dark theme.
- Quality: smooth, antialiased edge lines (fat lines), no lines inside fillets
  and chamfers (only B-rep face borders), tangent edges on/off, mesh quality
  (draft, normal, fine) with Reload that keeps your edits, supersampling.

## Files

```
run.py                      launcher (standard library only)
web/index.html              page and import map
web/css/app.css             layout and themes
web/js/stepLoader.worker.js STEP reader (classic worker, occt-import-js)
web/js/heartbeat.worker.js  heartbeat to run.py every 2 s
web/js/geomMath.js          PCA, rigid match, ray/line math (pure functions)
web/js/edges.js             B-rep feature edges (pure function)
web/js/annotations.js       callout labels (2D layer, also in screenshots) and axis indicator
web/js/viewCube.js          view selector cube (26 views, own canvas)
web/js/partModel.js         assembly model: parts, groups, axes, colors (no DOM)
web/js/axisDrag.js          axis-drag math and pointer handling
web/js/commands.js          command stack (undo/redo)
web/js/session.js           session JSON save/load
web/js/scene.js             three.js viewer
web/js/screenshot.js        PNG capture, clipboard, ZIP, WebM
web/js/selection.js         selection state
web/js/ui/*.js              menu bar, tabs, tree, panels, color drop-down, update dialog
web/icon.png, web/icon.ico  app icon (made by tools/make_icon.py)
run.pyw                     start with no console (Windows: double-click)
web/js/main.js              app wiring
web/js/tests.js, web/tests.html   unit tests (no framework)
web/vendor/                 three.js r187, occt-import-js 0.0.23, JSZip 3.10.1
tools/fetch_vendor.py       downloads the pinned libraries (standard library)
tools/make_sample.py        writes samples/sample_assembly.step (standard library)
tools/make_sample_cadquery.py  same model with CadQuery (optional)
tools/make_stress.py        writes a big test assembly (default 200 bodies)
tools/make_shortcut.py      desktop shortcut (one click, no console)
tools/make_icon.py          writes the icon files
tools/e2e_check.py          developer check in Chrome (needs Playwright)
samples/                    sample_assembly.step (19 bodies), stress_201.step (201 bodies)
```

## Libraries

`web/vendor/` holds pinned copies. To get them again:

```
python tools/fetch_vendor.py
```

The script downloads the npm tarballs of three 0.187.0, occt-import-js 0.0.23
and jszip 3.10.1, and writes the files to `web/vendor/`. It shows a warning if a
file hash is not the same as the committed copy.

## Tests

- `python run.py --tests` runs 50 unit tests in the browser: axis-drag math,
  PCA and snap, rigid match (repeated parts), B-rep edges, hex colors, painted
  groups, label rules, command stack, reset session, session JSON round trip
  (also old files), plane positions and grid, hatch defaults, per-part traces,
  ASME patterns, view cube regions, distinct colors (Lab distance, neighbors),
  explode distances and steps, auto gap, outline normals, newer session files,
  groups, reset, explode, file names.
- `tools/e2e_check.py` runs 61 checks in headless Chrome with the real UI: load
  by drop, bad file error, mouse drag on the axis (GPU pick), reset one/all,
  opacity, color drop-down (preview, Esc, hex, Automatic), painted group, color
  modes, undo/redo, label drag, anchor drag, label text in the panel (live),
  label line weight, labels in the PNG, 2x size, alpha channel, ZIP, P key,
  section caps, pick on a cap, clipped traces, per-part traces, phantom pattern,
  grid snap, Origin, per-part hatch, plane outline, Space cube, cube click, model
  frame, Normal to, orthographic, fixed scale (3.78 px/mm at 1:1 96 dpi), cut
  selected only, reset/load session, WebM, cancel load, close model, explode
  set from current place, explode 100 % place, explode steps, Auto distinct
  color, selection glow (not in screenshots), cap on a part moved 600 mm,
  201-part load. 61 of 61 passed.
- `run.py` with Chrome `--app` under Xvfb: window closed → server stopped in
  9.7 s (window killed, heartbeat timeout) and 3.5 s (normal close). A page
  reload does not stop the server.

## Session files and versions

A session file has a `version` (now 2). The rules:

- **Newer app, older file:** loads. Settings that did not exist then get their
  defaults. (Tested with version 1 files.)
- **Older app, newer file:** loads what that version knows; new settings are
  skipped. Version 2 files also write the old plane position, so a version 1 app
  still puts section planes in the right place. Things that version 1 does not
  have (explode distances and steps, hatch, trace types, view frame) are not
  used there.
- When a file is newer than the app, the status bar says so.

## Known limits

- Updates need Git on the PATH and a copy made with `git clone`. The update only
  fast-forwards: it never merges or overwrites your own commits or changed files.

- occt-import-js returns meshes with the transforms already applied. The app
  finds repeated parts again (same triangle order + rigid transform) and shares
  their geometry. Parts with a different triangle order get their own geometry.
- Part names come from the STEP product names. Instance names are not in the
  occt-import-js output. Repeated names get " (2)", " (3)", ...
- One color per body. Per-face STEP colors are not used.
- The length unit comes from a text search in the file. If no unit is found,
  the app uses mm and shows "mm (assumed)".
- Auto axis = longest PCA direction (area weighted). Exception: for a disk-like
  part (washer, nut, flange) the two largest directions are almost equal, so the
  app uses the symmetry axis. A flat plate gets its long side (X or Y), not its
  thickness. Set such parts to Global Z for a vertical explode.
- A group uses one axis and one offset. A part in a group keeps its own offset,
  but the app uses it again only after you remove the part from the group.
- Explode (auto direction) does not move a part whose center is on the center
  plane of the assembly. Use the + or − direction for that part.
- Section caps are made for opaque parts only. A transparent part shows its
  inside when cut. Caps need a closed solid; an open surface body gives wrong caps.
- Edges come from the B-rep faces in the file. A body with no face data (rare)
  uses an angle rule (35°).
- Silhouette lines (outline of round parts) are not drawn; only B-rep edges.
- Trace line dash lengths are in screen pixels (96 dpi = 1 mm per 3.78 px; use
  "Dash size" for print). In perspective the dash length is exact only at the
  orbit center.
- Hatch spacing is in model units on the cap (like a real section), the line
  width in pixels. ANSI33/38 dashes are close to, not exactly, the AutoCAD
  pattern files.
- Fixed scale needs the orthographic view; the wheel zoom is off while it is on.
- The selection glow pushes the part outline out along smoothed normals. On very
  thin or concave parts the ring can be uneven by a pixel or two.
- "By part" colors are made once per model (they stay the same while you move
  parts). Edit > Auto color uses the current places.
- The Windows shortcut and `run.pyw` were not tested on Windows (no Windows
  machine here). The Linux shortcut and the no-console mode were tested.
- Labels are always on top of the model (no hiding behind parts). A label whose
  anchor is cut away by a section moves its anchor to the part center.
- Screenshot size has a GPU limit (MAX_RENDERBUFFER_SIZE, often 16384 px). The
  app shows "size limited by the GPU" if it must reduce the size. Lines stay
  1 pixel wide at 2x and 4x.
- Copy to clipboard needs browser support for PNG (Chrome and Edge: yes).
- WebM needs MediaRecorder (Chrome, Edge, Firefox; not Safari).
- Speed: with 201 parts and edges on, one frame takes about 3 ms and one click
  (pick) about 3 ms in software OpenGL (no GPU, headless test). A normal GPU is
  faster. This was not measured on a real GPU.
- Very large STEP files can need more memory than WebAssembly can use (about
  2–4 GB). Then the app shows an error.
- The sample STEP file was not made with CadQuery (CadQuery was not available in
  the build environment). `tools/make_sample.py` writes exact B-rep solids
  (planes and cylinders) with only the standard library. OpenCascade reads it
  with no errors. `tools/make_sample_cadquery.py` makes the same model with
  CadQuery, but it was not run.

## Design decisions

1. **Classic worker for the STEP reader.** occt-import-js is an Emscripten UMD
   script, not an ES module. The worker uses `importScripts` and keeps the WASM
   module for the next file.
2. **Geometry sharing by rigid match.** Meshes with the same triangle list are
   tested with Horn's quaternion method. A match within 1e-4 of the part size
   shares one BufferGeometry and gets its own rotation and position.
3. **Data model without DOM or three.js.** `partModel.js` holds all CAD logic
   (axes, offsets, groups, explode, colors). The viewer and the panels only read it.
4. **One change format for all edits.** Each edit is a list of
   `{kind, id, key, value}`. One command class stores the before and after
   values. Drags and sliders show a live preview and make one command at the end.
5. **Drag math.** The app finds the closest point between the mouse ray and the
   axis line at the start and now, and adds the difference to the offset. The
   part cannot leave its line. Rays almost parallel to the axis are ignored.
6. **Area-weighted PCA.** The covariance uses the triangle surface, so dense
   tessellation on one face does not change the axis.
7. **Displacement = axis × (offset + explode).** Reset sets offsets and explode
   to exactly 0, so the parts return to the exact start transform.
8. **Screenshot by a temporary drawing-buffer resize.** The app sets the
   drawing buffer to N × the canvas pixel size, renders, and calls `toBlob` in
   the same task. The CSS size does not change, so the screen does not flash.
   The camera aspect stays the same.
9. **Labels on a 2D layer.** Callouts are drawn on a 2D canvas over the 3D view
   (sharp text, any font, easy drag). A screenshot copies the 3D image to a 2D
   canvas and draws the labels on top at the same scale.
10. **Heartbeat from a worker.** Browsers slow down timers in background
    windows, but not in workers. The page also sends a "bye" beacon on close,
    so a normal close stops the server in about 3 seconds.
11. **Own browser profile for the app window.** The window gets its own Chrome
    process, so it does not join a Chrome window that is already open.
12. **Z up.** The camera uses Z as up (CAD convention).
13. **B-rep edges, fat lines.** Lines are drawn only where two B-rep faces meet,
    so fillets and chamfers have no tessellation lines. Lines are LineSegments2
    (smooth, any width). Faces use polygon offset, so lines do not flicker.
14. **Stencil caps.** For each cut part and plane: back faces add 1 to the
    stencil, front faces subtract 1, then a plane quad is drawn where the
    stencil is not 0. In cutaway mode the cap of one plane is clipped by the
    other planes the other way round.
15. **GPU picking.** A click renders the parts with id colors into a 1x1 target.
    Only the hit part gets an exact ray test. The time does not grow with the
    triangle count of the other parts.
16. **Undoable settings.** Labels style, section and traces are model settings:
    they are in undo/redo and in the session file. Edges, supersample, theme and
    mesh quality are view preferences, kept for the next start.
17. **Line patterns in the shader.** The fat-line shader has one dash/gap. We
    change its fragment code to a 6-step pattern (long, gap, short, gap, short,
    gap) and set the dash scale each frame to pixels per model unit, so dash
    lengths stay the same on screen. A second pass with depth test "greater"
    draws the hidden parts of the lines.
18. **Hatch in the cap shader.** Lines are made in the fragment shader from the
    position on the plane; fwidth() keeps the width in pixels and smooth.
19. **Orthographic zoom = pixels per unit.** The ortho frustum is the canvas
    size in CSS pixels, so camera zoom is exactly CSS pixels per model unit. A
    fixed scale sets zoom = image pixels per unit / device ratio.
20. **View cube and triad on their own canvases**, so screenshots never include them.
