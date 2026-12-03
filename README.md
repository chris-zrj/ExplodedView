# ExplodedView

Simple STEP file interface for creating exploded views with callouts and a parts list (BOM).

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

Updates need git. GitHub Desktop alone is enough: the app finds the git that
GitHub Desktop ships. Otherwise install Git for Windows and put it on the PATH.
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
nudge step, recent colors) between starts. If something else uses that port, the app takes a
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
2. Click a part (in 3D or in the Parts list) to select it. Ctrl+click adds or removes.
   Shift+click in the list selects a range.
3. Drag a part with the left mouse button (or one finger). The part moves on its
   axis only. Drag on empty space to turn the camera. Alt+drag on a part also
   turns the camera. Right button pans. The wheel zooms.
4. Set the values of the selected parts in the right pane's **Part** tab: axis,
   offset, color, group and callouts.
5. Click **Capture** (or push P). Set the scale, the background and the overlays
   in the **Output** tab.
6. Wrong file? **Cancel** in the progress box stops a load. **File > Close
   model** empties the window. **File > Reset session** undoes all edits in one
   step (Ctrl+Z brings them back).

## Layout

The left pane has four tabs: **Parts**, **Groups**, **Callouts** and **BOM**.
The right pane has six tabs: **Part**, **Explode**, **Display**, **Camera**,
**Section** and **Output**. The toolbar has the Explode slider, Play, the view
buttons, Labels (callouts on or off) and the Nudge step.

- **Part**: axis, offset, color, group and trace line of the selected parts. Above
  them, the Callout box of a selected callout, and "Callouts on this part".
- **Explode**: the Explode value, Play (speed and pause), the auto gap, the video
  and the step table.
- **Display**: color scheme and overrides, edges, trace lines, quality and theme.
- **Camera**: projection, views, SpaceMouse, model frame, fixed image scale and saved views.
- **Section**: section planes, slice or cutaway, caps and hatch.
- **Output**: screenshots and session files. (The video is in the Explode tab.)

Each box in a panel has a title (the legend). Click the title to fold the box.
The folded boxes stay folded in this browser.

## Number fields

Every number field has a **[−]** and a **[+]** button. You can also type in the field.

- Click **[+]** or **[−]** for one step. Hold the button to repeat the step.
  The whole repeat is one undo step.
- **Shift+click**: ten times the step. **Alt+click**: one tenth of the step.
- Length fields use the **Nudge** step. It is in the toolbar: 1, 5, 10, 25, 50
  or 100 mm. The default is 10 mm. The choice stays in this browser.
- Math works in the field: `2*(10+5)`, `-3/4`, `25.4*2`.
- Length fields accept units: `mm`, `cm`, `m`, `in` (or `"`) and `ft`. A number
  without a unit uses the model unit.
- Press Enter to apply the text. A red outline means the text is not valid. Press
  Esc to go back to the value.
- The mouse wheel and dragging do not change a number.

## Explode and Play

The toolbar **Explode** slider and its **%** field go from 0 to 100 %. 0 % is
assembled. 100 % is your exploded layout. Each part (or group) has an explode
**Mode** in the Part tab: Auto (away from center), Auto, + side, Auto, − side,
**Distance** or Do not move. Each part also has a **Distance** and a **Step**.
Steps move one after the other: step 1 first, then 2, and so on, on the slider
and in the video.

Easy way: set Explode to 0, drag parts where they must go, then click **Set
moved parts as exploded** (Explode tab), or **Set from current place** (Part tab,
for the selection).

**Play** (toolbar button, or the K key) moves the explode value from 0 to 100 %
and back to 0 % in a loop. **Speed** (Explode tab) is the time for ONE motion,
0 to 100 % or 100 to 0 %. The default is 1.5 seconds (0.1 to 60 s), so one loop
takes 2 x Speed. (Older versions set the time of a full loop. The first time you
open this version, the app halves your old value, so the pace stays the same.)
**Pause at 0 % and 100 %** holds the value at both ends for the **Pause time**
(one value for both ends, 0 to 30 s). Play uses the pause only when the box is
checked. Speed, the pause box and the pause time are kept in this browser. Click
Play again or press K to stop. Stopping keeps the value, as one undo step. Undo
stops Play and goes back to the value from before Play.

The step table (Explode tab, below the Video box) lists the parts and groups that
you moved or set up, in step order. It has no inner scroll bar: all rows show.
When parts are selected, only the rows of the selected parts and groups show.
Steps show from 1. If you type 0 (or less) as a step, the app uses step 1.

The video can play explode and assemble, explode only, or assemble only.
**Time** in the Video box is the same setting as **Speed** in the Explode box:
the time for one motion. "Explode, then assemble" has two motions. The pause
setting is the same too. With the pause on, a video that explodes and assembles
holds at the start (0 %), at 100 % and at the end (0 %). A video of one motion
holds at the start and at the end. Example: Speed 0.5 s and Pause 0.25 s make a
1.75 s video for "Explode, then assemble" (0.25 + 0.5 + 0.25 + 0.5 + 0.25), and a
1 s video for one motion. The note under the settings shows the length and the
estimated file size, for example "Video length: 1.75 s, about 0.4 MB (estimate)".
The estimate comes from the format, FPS, scale, view size, length and
transparency (`web/js/videoSize.js`). It is good to about 30 %.

**Format** is WebM or GIF. **FPS** is 10 to 30, 60 or 120 for WebM, and 10 to 50
for GIF (GIF delays are in 1/100 s, so 50 fps is the maximum; the list changes
when you change the format). **Scale** is 0.25x, 0.5x, 0.75x, 1x, 1.5x or 2x.
1x is the size of the 3D view. Small scales make small files. **No background**
makes a transparent video. The video uses the overlay options of the Screenshot
box (Output tab): callouts, arrows and traces, section planes, selection
highlight. The app draws every frame one by one, like a screenshot, so the length
is exact. Frames that do not change (the pauses) are drawn once and stored once.
Your choices are kept in this browser. The GIF is made in the browser
(`web/js/gif.js`): one 256-color palette, endless loop.

While a video is recorded, the Record button is **Cancel**. Click it, or push Esc,
to stop. Nothing is saved, the explode value and the view come back, and the
status says "Recording canceled."

## Colors

One **color scheme** gives the color of every part. Overrides come first:

1. **Part color**: set in the Part tab, or with the color drop-down.
2. **Group color**: set in the Groups list. It applies to all parts of the group.
3. **Scheme** (Display tab): **From STEP**, **Distinct (by part)**, **By axis**
   or **Single color**.

**Distinct** gives each part a color that is easy to tell apart from the parts
near it. Parts that touch or are close get different colors. With **Same name,
same color** on, parts with the same name get the same color. **Shuffle colors**
gives another arrangement of the Distinct colors.

Every color button opens a drop-down: **Automatic** (no part color; the group or
the scheme gives the color), **Auto: distinct from nearby parts**, a standard
palette, your recent colors, a **Hex** box (`#FF8800`, `FF8800` or `#F80`, then
Enter) and **More colors…** (system picker). Move the pointer over a color to
see it at once; click to keep it; Esc goes back.

Edit menu: **Auto color selected (distinct)** and **Auto color all parts
(distinct)** give parts a distinct part color (one undo step). **Clear part
colors** removes the part colors of the selection or of all parts. **Reset all
colors** removes the part and group colors and sets the scheme to From STEP.

Selected parts get a blue glow around their outline (also seen through other
parts). Screenshots leave it out unless you tick "Selection highlight" (Output).

## Callouts

A callout is one text box or balloon with leader lines to one or more parts. It
replaces the old part labels and notes. A callout has a style: **Box**,
**Underline**, **Text only** or **Balloon** (a circle with the item number).

- **Label selected** (Callouts tab, or "Callouts on this part" in the Part tab)
  makes one callout for the selected parts. Balloon style makes one balloon per
  BOM item. Each balloon points to all copies of its item in the selection.
- **Add callouts for all visible parts** is a one-time command. Choose **one
  per part** or **one per item**. Parts that already have a callout get no new one.
  There is no live mode.
- **Click** a callout in the view or in the list to select it. Its parts get the
  selection glow. Its **Callout** box shows at the top of the Part tab, and its
  row is highlighted in the Callouts list. Type in the box to change the text.
  The change is live. One undo step is made when you leave the box.
- **Ctrl+click** adds callouts to the selection.
- **Drag** a callout to move it. Drag a small square at an anchor to move the
  anchor to another point of the part. The anchor moves with the part.
- **Delete** deletes the selected callouts. Undo brings them back.
- **Snap**: the box snaps to a grid (8 px by default) and to the left and top
  edges of other callouts. Set the grid and turn snap on or off in the Callouts
  tab. Hold **Alt** while you drag for no snap.
- **Align** (left, right, top, bottom; two or more), **Distribute** (horizontal
  or vertical; three or more) and **Arrange** (moves boxes apart so they do not
  overlap; the leaders keep their anchors).
- **Show all / Hide all** and the toolbar **Labels** button (L) show or hide all
  callouts.
- The Callout box also has the targets (remove one with its x), **Add selected
  parts** and **Remove selected parts**, **Reset place**, **Center anchors** and
  **Delete**.

Text uses placeholders. They are filled when the callout is drawn:

| Placeholder | Value |
|---|---|
| `{name}` | Part name. For parts with one source name, the source name. |
| `{qty}` | Number of target parts. |
| `{item}` | BOM item number. |
| `{desc}` | BOM description. |

Empty text uses the default. One part: its name. Several parts with one source
name: `4X name` (ASME style). Other groups of parts: the names joined by commas.
A balloon shows `{item}`. With **Show qty ("4X") next to balloons**, a balloon
with several copies also shows the quantity.

**Leader**: **One line to each part**, or **Branch (one trunk)**. A branch leader
runs from the box to one junction near the parts, then to each part.

**Style** (Callouts tab, for new callouts and as the default): font, size, bold,
text color, fill, border, border weight, and the leader (color, width, end: dot,
arrow or none). A callout can have its own style: open **Own style** in its
Callout box. Empty values use the default.

An anchor in a cut-away region of a section moves to the part center. If the
part center is cut away too, that target is not drawn.

## Parts list (BOM)

The BOM tab lists the parts by source name (the name of the part in the STEP
file). Each source name is one item. The quantity is the number of parts with
that name. Each item has an item number, a part number, a description and a
quantity.

- Automatic values are grey. Type a value to set your own. Click **auto** to
  go back to the automatic values.
- The quantity can count all parts, or only the visible parts (**Count visible
  parts only**).
- **Renumber** gives the items 1, 2, 3... in table order.
- **Balloon all items** adds one balloon for each item.
- **Show table in view** draws the table in the view and in screenshots. Drag the
  table to move it. Set a title and the columns in the Table options. **Reset
  place** puts the table back in the bottom right corner. The table uses the
  callout font.

## Themes

Display tab > **Theme** (or View > Theme). The choices are Classic (light),
Classic (dark), Modern light, Modern dark, Fluent (Windows), Material 3 (Google)
and Liquid glass (Apple). Each theme is a set of variables. The choice stays in
this browser.

## Axis indicator

The corner indicator (bottom left) shows the six directions of the screen axes:
+X −X +Y −Y +Z −Z. The directions that point away from you are dimmed. Turn it
off or on in the View menu (Axis indicator). It is never in screenshots.

## Camera and views

**Space** opens the view selector cube (6 faces, 12 edges, 8 corners). A
small cube is also in the top-right corner. The views use the **model
orientation** (Camera tab): pick the up axis, or turn the model to the view you
want as Front and click **Front = this view**. Then Iso, Top, etc. are exact for
that model. **View > Normal to face** looks straight at a face you click.
**Perspective / Orthographic** is in the View menu and in the Camera tab. The
axis indicator and the cube are never in screenshots.

Fixed image scale (Camera tab): the view becomes orthographic and the
zoom is locked to a drawing scale (for example 1 : 2 at 300 dpi). Every model you
open gets the same scale, so images from different assemblies match.
**From current view** takes the scale you see now. Capture at 2x gives twice the
pixels per mm.

## SpaceMouse (3Dconnexion)

The SpaceMouse moves the camera. It needs Chrome or Edge (WebHID). It was
designed for the SpaceMouse Wireless with 3DxWare installed, but other 3Dconnexion
models should work.

- First time: Camera tab > SpaceMouse > **Connect**, then choose the device. The
  browser remembers it and connects again when you open the page.
- Object style: push the cap, the model moves that way. Twist or tilt it, the
  model turns. Push or pull the cap along the depth axis to zoom (perspective
  and orthographic). The pivot is the center of the selected parts, or the model
  center if nothing is selected.
- Settings (saved in this browser): Speed (default 20, range 0.1 to 100; speed 1
  is the slow rate of earlier versions), Rotation on or off, Pan / zoom on or
  off, One axis at a time, **Ignore mouse wheel while the SpaceMouse moves**
  (default on), invert for Move X, Y, Z and Turn X, Y, Z, the actions of button 1
  (default Fit) and button 2 (default Iso), and **Show raw values** (the live 6
  axis values and the buttons, to test a device). An old saved speed of 1 becomes
  20 once.
- The input is smoothed (about 60 ms) and each frame has limits for pan, zoom and
  turn, so high speeds and late frames do not jump.
- Camera moves are not undo steps, like the mouse. Motion stops when the window
  loses focus or the page is hidden.
- 3DxWare on Windows also sends mouse wheel events to Chrome and Edge. They would
  add big zoom steps on top of the SpaceMouse zoom. While the cap moves (and for
  250 ms after), the app ignores the wheel on the viewer and blocks browser page
  zoom (Ctrl + wheel). The normal mouse wheel works when the cap is at rest. If
  the page still scrolls, set the Chrome or Edge profile in 3DxWare to "Disabled".

Trace lines (Display tab): ASME Y14.2 line types (phantom, center, hidden,
continuous), weight thin 0.35 mm or thick 0.7 mm, dash size. Parts of a line
behind a solid part are hidden, or drawn as a hidden line. Each part can show or
hide its own trace line (Part tab > Trace line).

Groups: a group moves as one unit. Pick a group color in the Groups list to
color its parts. A group color is an override: it applies over the color scheme,
and a part color still wins.

Section: up to three planes (X, Y, Z). Positions are in model units on a 0.1 mm
grid; **Origin** puts a plane at 0, **Center** at the model center, **Look at**
looks straight at it. The active planes show as colored outlines (not in
screenshots unless you tick it in Output). **Slice** removes the side of each
plane. **Cutaway** removes only the corner where all planes cut. **Solid caps**
fill the cut faces. **Hatch**: ANSI31 (iron, general), ANSI32 (steel), ANSI33
(bronze, brass), ANSI37 (lead, rubber), ANSI38 (aluminum), with angle, spacing,
line width and color. The default can vary angle and spacing between parts, as on
a drawing; each part can have its own hatch (Part tab > Section). "Cut selected
only" makes a cutaway of some parts and keeps the others whole. Trace lines in
cut-away regions are hidden too.

Screenshots go to the **Screenshots** strip under the 3D view (always there, so
the view does not change size between shots).

Keys: Space view cube, Ctrl+O open, Ctrl+S save session, Ctrl+Z undo,
Ctrl+Shift+Z or Ctrl+Y redo, P capture, F fit, E edges, L callouts, K Play or
pause, S section on/off, H hide, Shift+H show all, I isolate, G ghost others,
Ctrl+A select all, Delete delete the selected callouts, Esc clear the selection
(parts or callouts) or stop an axis pick. Double-click a name in the list to rename it.

## Features

- Load: drag and drop, Open file, assembly tree, one part per body, STEP names
  and colors, progress box, clear error box, units and part count in the status bar.
- Parts list: tree with sub-assemblies, visibility box, color swatch, name, axis,
  rename, hide, show, isolate, multi-select, filter, user groups.
- Axis drag: global X, Y, Z or Auto (PCA, snap to a global axis below 5°), custom
  axis from two points or from a flat or round face, flip, numeric offset.
- Reset one, reset selected, reset all. Undo and redo for all moves and property
  changes (command pattern).
- Opacity per part, global opacity, Ghost others. Transparent parts do not write depth.
- Colors: one scheme (From STEP, Distinct, By axis, Single color), part and group
  overrides, same name same color, color drop-down with a hex box.
- Callouts: text boxes, underlines, plain text and balloons with one or more
  leaders; placeholders; snap, align, distribute and arrange; Ctrl+click
  selection; old labels and notes are converted.
- BOM: items by source name with your own item numbers, part numbers, descriptions
  and quantities; table in the view and in screenshots; balloons for items.
- Number fields with [−] and [+], Shift and Alt steps, a nudge step, math and units.
- Screenshots of the 3D canvas only: 1x, 2x, 4x, transparent or solid background,
  overlays on or off, download PNG, copy to the clipboard, thumbnail strip
  (download, copy, delete, restore camera), Download all as ZIP.
- Extras: Explode slider (0 to 100 %) with Play, per-part explode modes, steps,
  trace lines (style: color, width, dashed), session save and load (JSON, also by
  drag and drop), standard views, Fit, camera bookmarks, B-rep edges, section
  planes with caps (slice or cutaway, per-part), axis indicator with six
  directions, WebM or GIF video of explode and assemble (speed, pause, FPS, scale 0.25x to 2x, transparent, cancel, size estimate), seven themes (Classic light and dark,
  Modern light and dark, Fluent, Material 3 and Liquid glass).
- Quality: smooth, antialiased edge lines (fat lines), no lines inside fillets
  and chamfers (only B-rep face borders), tangent edges on/off, mesh quality
  (draft, normal, fine) with Reload that keeps your edits, supersampling.

## Files

```
run.py                      launcher (standard library only)
web/index.html              page, toolbar, tabs and the Controls dialog
web/css/app.css             layout and themes
web/js/stepLoader.worker.js STEP reader (classic worker, occt-import-js)
web/js/heartbeat.worker.js  heartbeat to run.py every 2 s
web/js/geomMath.js          PCA, rigid match, ray/line math (pure functions)
web/js/edges.js             B-rep feature edges (pure function)
web/js/colors.js            distinct colors and the neighbor rule (pure functions)
web/js/callouts.js          callout data, text placeholders, snap, align, arrange (pure functions)
web/js/bom.js               BOM items, overrides and renumber (pure functions)
web/js/expr.js              safe math and unit parser for number fields (no eval)
web/js/annotations.js       callouts, balloons and BOM table (2D layer, also in screenshots); axis indicator
web/js/fonts.js             font list for callouts and the BOM table
web/js/viewCube.js          view selector cube (26 views, own canvas)
web/js/partModel.js         assembly model: parts, groups, axes, colors, callouts (no DOM)
web/js/axisDrag.js          axis-drag math and pointer handling
web/js/commands.js          command stack (undo/redo)
web/js/session.js           session JSON save/load and migration of versions 1 and 2
web/js/scene.js             three.js viewer
web/js/screenshot.js        PNG capture, clipboard, ZIP, frame-by-frame video (WebM, GIF)
web/js/gif.js               GIF89a encoder (median cut, LZW)
web/js/play.js              Play loop (Speed, pause) and the Play speed pref
web/js/videoPlan.js         video timing: segments and explode value at a time
web/js/videoSize.js         estimated video file size
web/js/selection.js         selection state
web/js/themes.js            theme list and background colors
web/js/main.js              app wiring (App class), keys, menus, Play
web/js/ui/numField.js       number field component ([−] [+], Shift, Alt, units)
web/js/ui/calloutPanel.js   Callouts tab, Callout box and "Callouts on this part"
web/js/ui/bomPanel.js       BOM tab (editable items and table options)
web/js/ui/explodePanel.js   Explode tab (value, Play, video, step table)
web/js/ui/timing.js         Speed and pause fields (Explode tab and Video box)
web/js/ui/fold.js           folding of the boxes in the panels (kept per browser)
web/js/ui/*.js              menu bar, tabs, tree, panels, color drop-down, update dialog
web/icon.png, web/icon.ico  app icon (made by tools/make_icon.py)
run.pyw                     start with no console (Windows: double-click)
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

- `python run.py --tests` runs about 100 unit tests in the browser. They cover the
  axis-drag math, PCA and snap, rigid match (repeated parts), B-rep edges, hex
  colors, colors (scheme, group overrides and migration), callouts (text,
  placeholders, automatic place, snap, align, distribute, arrange), migration of
  old labels and notes, BOM items and overrides, expressions and number fields,
  the command stack, reset, session JSON round trip (also old files), plane
  positions and grid, hatch defaults, per-part traces, ASME patterns, view cube
  regions, explode distances and steps, auto gap, outline normals, newer session
  files, groups and file names.
- `tools/e2e_check.py` runs about 160 checks in headless Chrome with the real UI.
  They cover load by drop, bad file error, mouse drag on the axis (GPU pick),
  reset, opacity, the color drop-down, color schemes, undo and redo, callouts
  (create, drag, anchor drag, text, style, balloons, selection), the BOM tab and
  table, the Explode tab and Play, the number fields, the layout tabs, themes,
  screenshots (labels, 2x size, alpha channel, ZIP), section caps and hatch,
  traces, the view cube, fixed scale, WebM, session reset and load, close model,
  and a 201-part load.
- `python3 tools/test_run.py` runs 6 Python unit tests for `run.py` (finding git,
  including the GitHub Desktop copy). No browser needed.
- `python tools/run_tests.py [unit|e2e|all] [--port N]` starts the server, runs
  `tools/test_run.py`, the unit tests and the e2e checks headless, and stops the
  server (`test_run.py` runs first for `all`). Default is
  `all` on port 8765. Exit code 0 means everything passed. Set `CHROME` to use
  another browser.
- `run.py` with Chrome `--app` under Xvfb: window closed → server stopped in
  9.7 s (window killed, heartbeat timeout) and 3.5 s (normal close). A page
  reload does not stop the server.

## Session files and versions

A session file has a `version` (now 3). The rules:

- **Newer app, older file:** version 1 and version 2 files load. Settings that
  did not exist then get their defaults. (Tested with version 1 files.)
  - Part labels become callouts. Notes become callouts. A note with no part becomes
    a free text box.
  - Label mode **Marked**: one callout for each part with its label shown.
    Mode **All**: one callout for each visible part. Mode **Off**: no callouts
    are shown, but labels with their own text or place stay as hidden callouts.
  - Color mode **By part** becomes the Distinct scheme. Same name, same color is
    off for these files. **By group** becomes the From STEP scheme. Each group
    that has a color keeps it as a group color override. **By axis** and
    **Single color** keep their scheme.
- **Older app, newer file:** loads what that version knows; new settings are
  skipped. Version 3 files also write the old fields, so a version 2 app still
  shows most labels, notes and colors:
  - `globals.labels.mode`, and `part.label` for each callout on one part.
  - `globals.notes` for callouts with a free place.
  - `globals.colorMode`, and the paint flag and color of each group.
  - The old plane position (version 1 and 2 readers place the planes right).
  - A callout with several parts and no free place is not written for version 2
    readers. Balloons, the BOM settings and the callout style keys are not used there.
    Things that version 2 does not have (explode distances and steps, hatch, trace
    types, view frame) are not used there either.
- When a file is newer than the app, the status bar says so.

## Known limits

- Updates need git and a copy made with `git clone`. On Windows, GitHub Desktop
  alone is enough (the app uses the git inside GitHub Desktop); otherwise Git for
  Windows must be on the PATH. The update only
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
- Distinct colors are made once per model (they stay the same while you move
  parts). Edit > Auto color uses the current places.
- Callouts are always on top of the model (no hiding behind parts).
- The BOM groups parts by source name. Two different parts with the same name
  are one item.
- Number fields do not use the mouse wheel. Use the [−] and [+] buttons or type.
- The Windows shortcut and `run.pyw` were not tested on Windows (no Windows
  machine here). The Linux shortcut and the no-console mode were tested.
- Screenshot size has a GPU limit (MAX_RENDERBUFFER_SIZE, often 16384 px). The
  app shows "size limited by the GPU" if it must reduce the size. Lines stay
  1 pixel wide at 2x and 4x.
- Copy to clipboard needs browser support for PNG (Chrome and Edge: yes).
- WebM needs MediaRecorder (Chrome, Edge, Firefox; not Safari).
- GIF has 256 colors and on/off transparency (a pixel is clear or full). Edges on a
  transparent background are hard. GIF files are big for long videos; use a smaller scale.
- Transparent WebM plays in Chrome, Edge and Firefox. Many players and editors
  show black.
- WebM: the app keeps all different frames in memory as bitmaps (up to about
  500 MB) before it records. A longer or bigger video renders while it records,
  and then a slow computer can make the video longer than set. The note in the
  Video box warns you.
- GIF: the app keeps the frames in memory up to about 256 MB. A bigger GIF (for
  example scale 2x) keeps only a sample of every frame for the palette, then
  renders every frame a second time to encode it. That takes about 2 times as long
  and uses little memory.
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
   (axes, offsets, groups, explode, colors, callouts). The viewer and the panels only read it.
4. **One change format for all edits.** Each edit is a list of
   `{kind, id, key, value}`. One command class stores the before and after
   values. Drags, sliders and number fields show a live preview and make one command at the end.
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
9. **Callouts on a 2D layer.** Callouts and the BOM table are drawn on a 2D canvas
   over the 3D view (sharp text, any font, easy drag). A screenshot copies the 3D
   image to a 2D canvas and draws the callouts on top at the same scale.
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
16. **Undoable settings.** Callout style, BOM settings, section and traces are model
    settings: they are in undo/redo and in the session file. Edges, supersample,
    theme, nudge step and folded boxes are view preferences, kept for the next start.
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
20. **View cube and axis indicator on their own canvases**, so screenshots never include them.
