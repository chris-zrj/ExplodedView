# STEP Explode Viewer

Open a STEP assembly, move each part along one locked axis, and capture
screenshots. The app runs on your computer. The STEP file stays on your computer.

## Run

```
python run.py
```

You need only Python 3.9 or newer. No install. No internet.
The app opens in Edge or Chrome as an app window (no address bar). If the
script does not find Edge or Chrome, it opens your default browser.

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
| macOS | `STEP Explode Viewer.app` in ~/Applications and on the desktop | The first time, right-click > Open (the app is not signed). |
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
| `python run.py --port 8080` | Uses this port (default: a free port). |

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

Keys: Ctrl+O open, Ctrl+S save session, Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo,
P capture, F fit, E edges, L labels, S section on/off, H hide, Shift+H show all,
I isolate, G ghost others, Ctrl+A select all, Esc clear the selection or stop an
axis pick. Double-click a name in the list to rename it.

Colors: every color field has a swatch (system picker) and a hex field. Type
`#FF8800`, `FF8800` or `#F80` and push Enter.

Labels: turn them on with the **Labels** button (L) or mark single parts in the
Part tab. Drag a label to move it. Select its part, then drag the small square at
the end of the leader to put the anchor on another point of the part.
Double-click a label to edit the text (Shift+Enter: new line). The Labels tab sets
the font, size, colors, box style (box, underline, text only) and the leader
(color, width, end: dot, arrow, none).

Groups: a group moves as one unit. Pick a group color (or tick its box in the
Groups list) to paint only its parts. The other parts keep their colors in every
color mode.

Section: up to three planes (X, Y, Z). **Slice** removes the side of each
plane. **Cutaway** removes only the corner where all planes cut. **Solid caps**
fill the cut faces. "Cut selected only" makes a cutaway of some parts and keeps
the others whole. Trace lines and labels of cut-away regions are hidden too.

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
web/js/annotations.js       callout labels (2D layer, also in screenshots)
web/js/partModel.js         assembly model: parts, groups, axes, colors (no DOM)
web/js/axisDrag.js          axis-drag math and pointer handling
web/js/commands.js          command stack (undo/redo)
web/js/session.js           session JSON save/load
web/js/scene.js             three.js viewer
web/js/screenshot.js        PNG capture, clipboard, ZIP, WebM
web/js/selection.js         selection state
web/js/ui/*.js              menu bar, tabs, tree, panels, color field (swatch + hex)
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

- `python run.py --tests` runs 38 unit tests in the browser: axis-drag math,
  PCA and snap, rigid match (repeated parts), B-rep edges, hex colors, painted
  groups, label rules, command stack, reset session, session JSON round trip
  (also old files), groups, reset, explode, file names.
- `tools/e2e_check.py` runs 39 checks in headless Chrome with the real UI: load
  by drop, bad file error, mouse drag on the axis (GPU pick), reset one/all,
  opacity, hex input, painted group, color modes, undo/redo, label drag, anchor
  drag, label text edit, labels in the PNG, 2x size, alpha channel, ZIP, P key,
  section caps, pick on a cap, clipped traces, cut selected only, reset/load
  session, WebM, cancel load, close model, 201-part load. 39 of 39 passed.
- `run.py` with Chrome `--app` under Xvfb: window closed → server stopped in
  9.7 s (window killed, heartbeat timeout) and 3.5 s (normal close). A page
  reload does not stop the server.

## Known limits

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
