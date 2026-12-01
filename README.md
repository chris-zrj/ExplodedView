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

Close the window to stop. The server stops 3 to 10 seconds later. Ctrl+C in
the terminal also stops it.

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
5. Click **Capture** (or push P). Set the scale, the background and the overlays
   in **Screenshot and video**.

Keys: Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo, P capture, F fit, H hide,
Shift+H show all, I isolate, G ghost others, Ctrl+A select all, Esc clear the
selection or stop an axis pick. Double-click a name in the list to rename it.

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
- Extras: Explode slider with a per-part direction (auto, +, −, none), leader lines,
  session save and load (JSON), standard views, Fit, camera bookmarks, edges,
  section plane, 3D name labels (in screenshots too), WebM video of explode and
  assemble, light and dark theme.

## Files

```
run.py                      launcher (standard library only)
web/index.html              page and import map
web/css/app.css             layout and themes
web/js/stepLoader.worker.js STEP reader (classic worker, occt-import-js)
web/js/heartbeat.worker.js  heartbeat to run.py every 2 s
web/js/geomMath.js          PCA, rigid match, ray/line math (pure functions)
web/js/partModel.js         assembly model: parts, groups, axes, colors (no DOM)
web/js/axisDrag.js          axis-drag math and pointer handling
web/js/commands.js          command stack (undo/redo)
web/js/session.js           session JSON save/load
web/js/scene.js             three.js viewer
web/js/screenshot.js        PNG capture, clipboard, ZIP, WebM
web/js/selection.js         selection state
web/js/ui/*.js              panels (tree, properties, display, capture, session, groups)
web/js/main.js              app wiring
web/js/tests.js, web/tests.html   unit tests (no framework)
web/vendor/                 three.js r187, occt-import-js 0.0.23, JSZip 3.10.1
tools/fetch_vendor.py       downloads the pinned libraries (standard library)
tools/make_sample.py        writes samples/sample_assembly.step (standard library)
tools/make_sample_cadquery.py  same model with CadQuery (optional)
tools/make_stress.py        writes a big test assembly (default 200 bodies)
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

- `python run.py --tests` runs 29 unit tests in the browser: axis-drag math,
  PCA and snap, rigid match (repeated parts), command stack, session JSON round
  trip, groups, reset, explode, file names.
- These checks were done in headless Chrome with the real UI: load by drop
  (19 bodies in the list and in 3D), bad file error, mouse drag stays on the
  axis, reset one and reset all (exact start position), opacity of one part,
  color modes, undo/redo, 2x screenshot size, real alpha channel, solid
  background, ZIP, clipboard, P key, groups, session round trip, face pick
  (flat and round), WebM, 201-part load. 31 of 31 passed.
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
- The section plane has no caps. You see the inside of the cut parts.
- Screenshot size has a GPU limit (MAX_RENDERBUFFER_SIZE, often 16384 px). The
  app shows "size limited by the GPU" if it must reduce the size. Lines stay
  1 pixel wide at 2x and 4x.
- Copy to clipboard needs browser support for PNG (Chrome and Edge: yes).
- WebM needs MediaRecorder (Chrome, Edge, Firefox; not Safari).
- Speed: with 201 parts, one frame takes about 5.5 ms to render in software
  OpenGL (no GPU, headless test). A normal GPU gives much more than 30 FPS. This
  was not measured on a real GPU.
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
9. **Labels are sprites.** They are part of the WebGL image, so screenshots
   include them.
10. **Heartbeat from a worker.** Browsers slow down timers in background
    windows, but not in workers. The page also sends a "bye" beacon on close,
    so a normal close stops the server in about 3 seconds.
11. **Own browser profile for the app window.** The window gets its own Chrome
    process, so it does not join a Chrome window that is already open.
12. **Z up.** The camera uses Z as up (CAD convention).
