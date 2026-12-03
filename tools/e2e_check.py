#!/usr/bin/env python3
"""Developer check (not needed to run the app): end-to-end acceptance tests in Chrome.

Needs: pip install playwright (and Chrome or Chromium).
    python run.py --no-browser --no-timeout --port 8765
    python tools/e2e_check.py [http://127.0.0.1:8765/]
Set CHROME=/path/to/chrome to use a given browser.
"""
import asyncio
import os
import re
import struct
import sys
import tempfile
import zipfile

from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/"
TMP = tempfile.mkdtemp()
RESULTS = []


def check(name, cond, info=""):
    RESULTS.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (("  " + str(info)) if info != "" else ""))


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME") or None,
                                    args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = await b.new_context(viewport={"width": 1366, "height": 768}, accept_downloads=True)
        await ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE[:-1])
        pg = await ctx.new_page()
        pg.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
        await pg.goto(BASE + "index.html")
        await pg.wait_for_function("window.app")
        check("drop hint visible at start", await pg.is_visible("#dropHint .big"))

        # --- bad file -> clear error
        await pg.set_input_files("#fileInput", files=[{"name": "bad.step", "mimeType": "application/octet-stream", "buffer": b"hello, not a step file"}])
        await pg.wait_for_selector("#errorBox:not([hidden])", timeout=20000)
        check("bad file shows an error", "not a STEP" in (await pg.inner_text("#errorText")))
        await pg.click("#btnErrClose")

        # --- load via drag and drop
        await pg.evaluate("""async () => {
          const buf = await (await fetch('samples/sample_assembly.step')).arrayBuffer();
          const dt = new DataTransfer(); dt.items.add(new File([buf], 'sample_assembly.step'));
          window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt}));
          window.dispatchEvent(new DragEvent('drop', {dataTransfer: dt}));
        }""")
        await pg.wait_for_function("app.model && app.model.parts.length > 0", timeout=60000)
        await pg.wait_for_timeout(400)
        n = await pg.evaluate("[app.model.parts.length, document.querySelectorAll('.trow.part').length, app.viewer.modelRoot.children.length]")
        check("drop: all bodies in list and 3D (>=12)", n[0] >= 12 and n[0] == n[1] == n[2], n)
        st = await pg.inner_text("#status")
        check("status bar shows units and part count", "mm" in st and "19 parts" in st, st.replace("\n", " | "))

        # helper: screen point of a world point
        scr = """(w) => { const v = app.viewer.project(w); const r = app.viewer.renderer.domElement.getBoundingClientRect(); return [r.left + v.x, r.top + v.y]; }"""

        # --- drag a part with the mouse (GPU pick + axis math)
        await pg.evaluate("app.viewer.setView('front')")
        await pg.wait_for_timeout(200)
        pid = await pg.evaluate("app.model.parts.find(q => q.name === 'top_plate').id")
        xy = await pg.evaluate(f"(() => {{ const p = app.model.partById.get('{pid}'); return ({scr})([p.center[0]+60, p.center[1], p.center[2]]); }})()")
        await pg.mouse.move(*xy); await pg.mouse.down()
        for k in range(1, 11):
            await pg.mouse.move(xy[0] + 3 * k, xy[1] - 6 * k)
        await pg.mouse.up()
        await pg.wait_for_timeout(200)
        d = await pg.evaluate("""(id) => { const m = app.model, p = m.partById.get(id), mesh = app.viewer.meshes.get(id);
          const disp = [mesh.position.x-p.pos[0], mesh.position.y-p.pos[1], mesh.position.z-p.pos[2]];
          const dir = m.axisOf(p).dir; const c = [disp[1]*dir[2]-disp[2]*dir[1], disp[2]*dir[0]-disp[0]*dir[2], disp[0]*dir[1]-disp[1]*dir[0]];
          return {offset: p.offset, off_axis: Math.hypot(...c), sel: [...app.selection.ids], undo: app.stack.undoList.length}; }""", pid)
        check("drag moves the part (GPU pick)", abs(d["offset"]) > 1, d)
        check("drag keeps the part on its axis", d["off_axis"] < 1e-6, d["off_axis"])
        check("drag selected the part, one undo step", d["sel"] == [pid] and d["undo"] == 1)
        check("3D selection highlights the list row", await pg.evaluate("document.querySelector('.trow.part.selected')?.dataset.id") == pid)

        # --- reset one + reset all
        await pg.evaluate("""() => { const e = document.getElementById('explode'); e.value = 80;
          e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }""")
        ids = await pg.evaluate("app.model.parts.map(p=>p.id)")
        await pg.evaluate("app.change('test moves', app.model.parts.map((p,i)=>({kind:'part', id:p.id, key:'offset', value: (i%5)*7.3})))")
        await pg.evaluate(f"app.selection.set(['{ids[3]}'])")
        await pg.evaluate("app.resetSelected()")
        check("reset one part -> offset 0", await pg.evaluate(f"app.model.partById.get('{ids[3]}').offset") == 0)
        await pg.click("#btnResetAll")
        exact = await pg.evaluate("""() => app.model.parts.every(p => { const m = app.viewer.meshes.get(p.id);
           return m.position.x === p.pos[0] && m.position.y === p.pos[1] && m.position.z === p.pos[2]; })""")
        check("reset all -> exact start position (and explode 0)", exact and await pg.evaluate("app.model.globals.explode") == 0)

        # --- toolbar explode: slider 0-100 %, Play sweeps, Pause = one undo step
        check("explode slider max is 100", await pg.evaluate("document.getElementById('explode').max") == "100")
        pre_v = await pg.evaluate("app.model.globals.explode")
        n0 = await pg.evaluate("app.stack.undoList.length")
        await pg.click("#btnPlay")
        await pg.wait_for_timeout(500)
        v_play = await pg.evaluate("app.model.globals.explode")
        n_play = await pg.evaluate("app.stack.undoList.length")
        check("Play animates explode (no undo step while playing)", abs(v_play - pre_v) > 0.05 and n_play == n0, [pre_v, v_play, n0, n_play])
        await pg.click("#btnPlay")
        n1 = await pg.evaluate("app.stack.undoList.length")
        last_label = await pg.evaluate("app.stack.undoList.at(-1).label")
        check("Pause makes exactly one undo step", n1 == n0 + 1 and last_label == "Play explode", [n0, n1, last_label])
        await pg.evaluate("app.stack.undo()")
        back = await pg.evaluate("app.model.globals.explode")
        check("undo after Pause returns to the value before Play", abs(back - pre_v) < 1e-9, [pre_v, back])
        # K key toggles Play
        await pg.evaluate("document.activeElement.blur()")
        await pg.keyboard.press("k")
        await pg.wait_for_timeout(400)
        k_on = await pg.evaluate("[document.getElementById('btnPlay').textContent, !!app._play, app.stack.undoList.length]")
        await pg.keyboard.press("k")
        k_off = await pg.evaluate("[document.getElementById('btnPlay').textContent, !!app._play, app.stack.undoList.length]")
        check("K key starts Play, K again pauses (one undo step)", k_on == ["Pause", True, n0] and k_off == ["Play", False, n0 + 1], [k_on, k_off, n0])
        await pg.evaluate("app.stack.undo()")
        # typing in the toolbar % field sets explode: one undo step, clamps to 100
        await pg.evaluate("app.resetAll()")
        nu0 = await pg.evaluate("app.stack.undoList.length")
        await pg.fill("#explodeNum", "40")
        await pg.keyboard.press("Enter")
        await pg.evaluate("document.getElementById('explodeNum').dispatchEvent(new Event('change'))")
        e40 = await pg.evaluate("[app.model.globals.explode, app.stack.undoList.length]")
        await pg.fill("#explodeNum", "150")
        await pg.evaluate("document.getElementById('explodeNum').dispatchEvent(new Event('change'))")
        e150 = await pg.evaluate("[app.model.globals.explode, document.getElementById('explode').value, app.stack.undoList.length]")
        check("toolbar % field: 40 sets explode 0.4 in one undo step", abs(e40[0] - 0.4) < 1e-9 and e40[1] == nu0 + 1, [e40, nu0])
        check("toolbar % field: 150 clamps to 100 %", abs(e150[0] - 1) < 1e-9 and e150[1] == "100" and e150[2] == nu0 + 2, e150)
        # no mouse-wheel change: no <input type=number> anywhere (Chrome steps a focused number input on wheel)
        await pg.focus("#explodeNum")
        await pg.hover("#explodeNum")
        await pg.mouse.wheel(0, -300)
        await pg.wait_for_timeout(100)
        wh = await pg.evaluate("[document.querySelectorAll('input[type=number]').length, app.model.globals.explode, document.getElementById('explodeNum').value]")
        check("no number inputs; mouse wheel does not change the toolbar % field", wh[0] == 0 and abs(wh[1] - 1) < 1e-9 and wh[2] == "100", wh)
        await pg.evaluate("document.activeElement.blur()")
        await pg.evaluate("app.resetAll()")

        # --- opacity of one part
        await pg.evaluate(f"app.showTab('part'); app.selection.set(['{ids[0]}'], '{ids[0]}')")
        await pg.wait_for_timeout(100)
        await pg.evaluate("""() => { const r = document.querySelector('#props input[type=range]'); r.value = 35;
          r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); }""")
        ops = await pg.evaluate("app.model.parts.map(p => [app.viewer.meshes.get(p.id).material.opacity, app.viewer.meshes.get(p.id).material.depthWrite])")
        check("opacity: only one part changes (depthWrite off)", abs(ops[0][0] - 0.35) < 1e-6 and ops[0][1] is False and all(o[0] == 1 and o[1] for o in ops[1:]))

        # --- color drop-down in the Part tab: hover previews, Esc goes back, hex + Enter keeps, Automatic resets
        await pg.wait_for_timeout(100)
        col = lambda: pg.evaluate(f"[app.model.partById.get('{ids[0]}').color, app.viewer.meshes.get('{ids[0]}').material.color.getHexString()]")
        c0 = await col()
        await pg.locator("#props .cf-button").first.click()
        await pg.locator(".cf-pop .cf-cell[title*='#BE0032']").first.hover()
        cprev = await col()
        await pg.keyboard.press("Escape")
        cesc = await col()
        check("color hover previews, Esc goes back (no undo step)", cprev[1] == "be0032" and cesc == c0 and await pg.evaluate("app.stack.undoList.at(-1).label") == "Opacity", [c0, cprev, cesc])
        await pg.locator("#props .cf-button").first.click()
        await pg.fill(".cf-pop .cf-hex input", "#12a")
        await pg.keyboard.press("Enter")
        c = await col()
        check("hex in the drop-down sets the part color (#12a -> #1122aa)", c[0] == "#1122aa" and c[1] == "1122aa", c)
        await pg.locator("#props .cf-button").first.click()
        await pg.locator(".cf-pop .cf-auto:not(.cf-distinct)").click()
        ca = await col()
        check("Automatic clears the part color", ca[0] is None and ca[1] == c0[1], ca)
        await pg.locator("#props .cf-button").first.click()
        await pg.fill(".cf-pop .cf-hex input", "#12a")
        await pg.keyboard.press("Enter")

        # --- number fields: [+] adds the nudge step (10 mm), Shift x10, Alt x0.1, typed expressions, one undo step each
        await pg.evaluate("app.resetAll()")
        await pg.evaluate(f"app.selection.set(['{ids[0]}'], '{ids[0]}')")
        await pg.wait_for_timeout(150)
        offv = lambda: pg.evaluate(f"app.model.partById.get('{ids[0]}').offset")
        u0 = await pg.evaluate("app.stack.undoList.length")
        plus = pg.locator("#props [data-role=offset] .nf-btn").nth(1)
        await plus.click()
        o1 = await offv()
        check("[+] on Offset adds 10 mm (default nudge)", abs(o1 - 10) < 1e-9, o1)
        await pg.wait_for_timeout(150)
        await pg.locator("#props [data-role=offset] .nf-btn").nth(1).click(modifiers=["Shift"])
        o2 = await offv()
        check("Shift+[+] on Offset adds 100 mm", abs(o2 - 110) < 1e-9, o2)
        await pg.wait_for_timeout(150)
        await pg.locator("#props [data-role=offset] .nf-btn").nth(0).click(modifiers=["Alt"])
        o3 = await offv()
        check("Alt+[-] on Offset subtracts 1 mm", abs(o3 - 109) < 1e-9, o3)
        check("each button click is one undo step", await pg.evaluate("app.stack.undoList.length") == u0 + 3)
        await pg.wait_for_timeout(150)
        await pg.fill("#props [data-role=offset] input", "25.4*2")
        await pg.keyboard.press("Enter")
        o4 = await offv()
        check("typed expression 25.4*2 sets Offset 50.8", abs(o4 - 50.8) < 1e-9, o4)
        await pg.wait_for_timeout(150)
        await pg.fill("#props [data-role=offset] input", "1in")
        await pg.keyboard.press("Enter")
        o5 = await offv()
        check("typed unit 1in sets Offset 25.4 (mm model)", abs(o5 - 25.4) < 1e-9, o5)
        await pg.wait_for_timeout(150)
        await pg.fill("#props [data-role=offset] input", "2+")
        await pg.keyboard.press("Enter")
        bad = await pg.evaluate("document.querySelector('#props [data-role=offset] input').classList.contains('invalid')")
        check("invalid input: red outline, value kept", bad and abs(await offv() - 25.4) < 1e-9)
        await pg.keyboard.press("Escape")
        await pg.wait_for_timeout(100)
        check("Esc restores the field value", await pg.evaluate("document.querySelector('#props [data-role=offset] input').value") == "25.4")
        # hold: repeats make one undo step
        await pg.wait_for_timeout(150)
        u1 = await pg.evaluate("app.stack.undoList.length")
        bb = await pg.locator("#props [data-role=offset] .nf-btn").nth(1).bounding_box()
        await pg.mouse.move(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
        await pg.mouse.down()
        await pg.wait_for_timeout(900)
        await pg.mouse.up()
        await pg.wait_for_timeout(150)
        o6 = await offv()
        check("holding [+] repeats, one undo step", o6 > 25.4 + 30 and await pg.evaluate("app.stack.undoList.length") == u1 + 1, [o6, u1])
        # nudge drop-down
        await pg.select_option("#nudge", "25")
        await pg.wait_for_timeout(200)
        await pg.locator("#props [data-role=offset] .nf-btn").nth(1).click()
        check("Nudge drop-down 25 mm changes the step", abs(await offv() - o6 - 25) < 1e-9)
        await pg.select_option("#nudge", "10")
        await pg.evaluate("app.resetAll()")
        # mixed field: [+] steps EACH item from its own value (one undo step); typing sets all
        await pg.evaluate(f"app.change('t', [{{kind:'part', id:'{ids[1]}', key:'offset', value:30}}])")
        await pg.evaluate(f"app.selection.set(['{ids[0]}', '{ids[1]}'], '{ids[0]}')")
        await pg.wait_for_timeout(200)
        mixed_ph = await pg.evaluate("(() => { const i = document.querySelector('#props [data-role=offset] input'); return [i.value, i.placeholder]; })()")
        um = await pg.evaluate("app.stack.undoList.length")
        await pg.locator("#props [data-role=offset] .nf-btn").nth(1).click()
        mo = await pg.evaluate(f"[app.model.partById.get('{ids[0]}').offset, app.model.partById.get('{ids[1]}').offset, app.stack.undoList.length]")
        check("mixed Offset field: [+] steps each part from its own value (0, 30 -> 10, 40), one undo step",
              mixed_ph == ["", "—"] and abs(mo[0] - 10) < 1e-9 and abs(mo[1] - 40) < 1e-9 and mo[2] == um + 1, [mixed_ph, mo, um])
        await pg.evaluate("app.resetAll()")

        # --- color schemes update at once
        async def mode(v):
            await pg.evaluate(f"app.change('Color scheme', [{{kind:'global', id:'', key:'colorScheme', value:'{v}'}}])")
        before = await pg.evaluate("app.model.parts.map(p => app.viewer.meshes.get(p.id).material.color.getHexString())")
        await mode("distinct")
        after = await pg.evaluate("app.model.parts.map(p => app.viewer.meshes.get(p.id).material.color.getHexString())")
        nm = await pg.evaluate("app.model.parts.map(p => p.name)")
        cmap = dict(zip(nm, after))
        touching = [('bolt_M10x90', 'washer_M10'), ('washer_M10', 'top_plate'), ('nut_M10', 'base_plate'), ('spacer_tube', 'top_plate'),
                    ('spacer_tube', 'base_plate'), ('shaft', 'top_plate'), ('base_plate', 'top_plate')]
        check("color scheme 'Distinct': touching and close parts get different colors", after != before and all(cmap[a] != cmap[b] for a, b in touching),
              [(a, b) for a, b in touching if cmap[a] == cmap[b]])
        for m in ["axis", "single", "step"]:
            await mode(m)

        # --- group color: only the members change color, in step mode
        await pg.evaluate("""() => { const ids = app.model.parts.filter(p => /bolt|washer/.test(p.name)).map(p=>p.id); app.selection.set(ids); app.createGroup(); }""")
        await pg.evaluate("app.showTab('groups')")  # the group list is in the left Groups tab
        await pg.wait_for_timeout(100)
        await pg.locator("#groupList .cf-button").first.click()
        await pg.fill(".cf-pop .cf-hex input", "#00cc44")
        await pg.keyboard.press("Enter")
        cols = await pg.evaluate("""() => app.model.parts.map(p => [p.name, app.viewer.meshes.get(p.id).material.color.getHexString(), p.stepColor])""")
        members = [c for c in cols if re.match(r"(bolt|washer)", c[0])]
        others = [c for c in cols if not re.match(r"(bolt|washer)", c[0]) and c[0] != 'base_plate']
        await pg.evaluate("app.showTab('parts')")
        check("group color (hex) colors only its 8 members", len(members) == 8 and all(c[1] == "00cc44" for c in members)
              and all(c[1] != "00cc44" for c in others))

        # --- undo / redo with keyboard
        await pg.evaluate("document.activeElement.blur()")
        await pg.keyboard.press("Control+z")
        un = await pg.evaluate("[...app.model.groups.values()][0].color")
        await pg.keyboard.press("Control+Shift+z")
        re_ = await pg.evaluate("[...app.model.groups.values()][0].color")
        check("undo/redo (group color)", un is None and re_ == "#00cc44", [un, re_])
        for _ in range(80):
            await pg.keyboard.press("Control+z")
        check("undo all returns to the loaded state",
              await pg.evaluate("app.model.parts.every(p => p.offset === 0 && p.opacity === 1 && p.color === null) && app.model.groups.size === 0 && !app.stack.canUndo"))
        for _ in range(80):
            await pg.keyboard.press("Control+Shift+z")
        st_ = await pg.evaluate("[app.model.groups.size, app.model.parts[0].color, app.stack.undoList.length, app.stack.redoList.length, app.stack.undoList.map(c=>c.label).join(',')]")
        check("redo all returns to the last state", st_[0] == 1 and st_[1] == '#1122aa', st_)

        # --- callouts: label selected, drag (free and snapped), click -> Callout box, anchor drag, edit text
        await pg.evaluate("app.viewer.setView('iso'); app.selection.clear(); app.showTab('part')")
        shaft = await pg.evaluate("app.model.parts.find(p=>p.name==='shaft').id")
        await pg.evaluate(f"app.selection.set(['{shaft}']); app.labelSelected(); app.clearCallout(); app.selection.clear()")
        await pg.wait_for_timeout(200)
        cid = await pg.evaluate("app.model.globals.callouts.at(-1).id")
        item_js = f"(() => {{ const it = app.annotations.items.find(i => i.id === '{cid}'); const r = app.viewer.renderer.domElement.getBoundingClientRect(); return it && [r.left + it.x + it.w/2, r.top + it.y + it.h/2, it.dx, it.dy, it.x, it.y, it.lines.join('|')]; }})()"
        it = await pg.evaluate(item_js)
        check("Label selected: callout shows for the part", it is not None and it[6] == "shaft", it)

        async def drag(x0, y0, dx, dy, steps=8, alt=False):
            if alt:
                await pg.keyboard.down("Alt")
            await pg.mouse.move(x0, y0); await pg.mouse.down()
            for k in range(1, steps + 1):
                await pg.mouse.move(x0 + dx * k / steps, y0 + dy * k / steps)
            await pg.mouse.up()
            if alt:
                await pg.keyboard.up("Alt")
        await drag(it[0], it[1], 40, 32, alt=True)
        off = await pg.evaluate(f"app.model.calloutById('{cid}').off")
        last = await pg.evaluate("app.stack.undoList.at(-1).label")
        check("drag a callout with Alt moves only the callout, free (one undo step)", off is not None and abs(off[0] - (it[2] + 40)) < 1.5 and abs(off[1] - (it[3] + 32)) < 1.5 and last == "Move callout", [off, it[2:4], last])
        it = await pg.evaluate(item_js)
        n0 = await pg.evaluate("app.stack.undoList.length")
        await drag(it[0], it[1], 13, 9)
        it2 = await pg.evaluate(item_js)
        n1 = await pg.evaluate("app.stack.undoList.length")
        check("drag a callout snaps its corner to the 8 px grid (one undo step)", abs(it2[4] / 8 - round(it2[4] / 8)) < 1e-3 and abs(it2[5] / 8 - round(it2[5] / 8)) < 1e-3 and n1 == n0 + 1, [it2[4], it2[5], n1 - n0])
        it = it2
        await pg.mouse.click(it[0], it[1])
        await pg.wait_for_timeout(250)
        foc = await pg.evaluate(f"""[app.tab, document.activeElement && document.activeElement.tagName, !!(document.activeElement && document.activeElement.closest('#calloutBox')),
            app.callout === '{cid}', [...app.selection.ids].join(',') === '{shaft}']""")
        check("click on a callout opens the Callout box with the text box focused (its part selected)", foc == ["part", "TEXTAREA", True, True, True], foc)
        vis = await pg.evaluate(f"""(() => {{ const row = document.querySelector('#calloutPanel .grow-item.selected'), pg = document.getElementById('tab-callouts');
            const r = row && row.getBoundingClientRect(), q = pg.getBoundingClientRect();
            return [app.leftTab, row && row.dataset.callout === '{cid}', !pg.hidden, !!r && r.top >= q.top - 1 && r.bottom <= q.bottom + 1]; }})()""")
        check("click on a callout in 3D: left pane shows the Callouts tab, the row is highlighted and in view", vis == ["callouts", True, True, True], vis)
        # anchor drag: the callout is selected now; drag its anchor square onto the top of the shaft
        await pg.evaluate("document.activeElement.blur()")
        anc = await pg.evaluate(f"(() => {{ const it = app.annotations.items.find(i => i.id === '{cid}'); const r = app.viewer.renderer.domElement.getBoundingClientRect(); return [r.left + it.anchors[0].ax, r.top + it.anchors[0].ay]; }})()")
        target = await pg.evaluate(f"(() => {{ const p = app.model.partById.get('{shaft}'); return ({scr})([p.center[0], p.center[1] - 9.9, p.center[2] + 40]); }})()")
        await drag(anc[0], anc[1], target[0] - anc[0], target[1] - anc[1], steps=10)
        c_ = await pg.evaluate(f"app.model.calloutById('{cid}')")
        it3 = await pg.evaluate(item_js)
        check("drag the anchor puts it on the part surface; the box stays", c_["targets"][0]["anchor"] is not None and abs(it3[4] - it[4]) < 1 and abs(it3[5] - it[5]) < 1
              and await pg.evaluate("app.stack.undoList.at(-1).label") == "Move callout anchor", [c_["targets"], it3[4:6], it[4:6]])
        await pg.mouse.click(it[0], it[1])
        await pg.wait_for_timeout(250)
        await pg.keyboard.press("Control+a")
        await pg.keyboard.type("Main shaft")
        await pg.wait_for_timeout(150)
        live = await pg.evaluate(f"app.annotations.items.find(i => i.id === '{cid}').lines.join('|')")
        await pg.keyboard.press("Enter")
        await pg.keyboard.type("Ø20")
        nt = await pg.evaluate("app.stack.undoList.length")
        await pg.evaluate("document.activeElement.blur()")
        txt = await pg.evaluate(f"app.model.calloutById('{cid}').text")
        nt2 = await pg.evaluate("app.stack.undoList.length")
        check("callout text updates while typing; 2 lines kept on leave (one undo step)", live == "Main shaft" and txt == "Main shaft\nØ20" and nt2 == nt + 1, [live, txt, nt2 - nt])
        await pg.evaluate("app.setGlobal('bw', 'labels', {borderWidth: 3})")
        check("callout box line weight", await pg.evaluate("app.model.globals.labels.borderWidth") == 3)
        await pg.evaluate("app.clearCallout()")

        # --- screenshots (callouts are in the PNG)
        async def shot(scale, transparent, labels=True):
            await pg.evaluate(f"""async () => {{ const c = app.capture; c.scale.value = '{scale}'; c.transparent.checked = {str(transparent).lower()};
              c.labels.checked = {str(labels).lower()}; await c.capture(); }}""")
            return await pg.evaluate("""async () => { const s = app.capture.shots.at(-1); const bm = await createImageBitmap(s.blob);
              const cv = new OffscreenCanvas(bm.width, bm.height); const g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
              const d = g.getImageData(0, 0, bm.width, bm.height).data; let a0 = 0, a255 = 0;
              for (let i = 3; i < d.length; i += 4) { if (d[i] === 0) a0++; else if (d[i] === 255) a255++; }
              const it = app.annotations.items[0]; const k = bm.width / app.viewer.renderer.domElement.clientWidth;
              const lx = Math.round((it.x + it.w - 3.6) * k), ly = Math.round((it.y + it.h / 2) * k); const li = (ly * bm.width + lx) * 4;
              const head = new Uint8Array(await s.blob.slice(0, 32).arrayBuffer());
              return {bw: bm.width, bh: bm.height, cw: app.viewer.renderer.domElement.width, ch: app.viewer.renderer.domElement.height,
                a0, a255, colorType: head[25], name: s.name, labelPx: [d[li], d[li+1], d[li+2], d[li+3]]}; }""")
        s1 = await shot(2, True)
        check("2x screenshot = 2 x canvas pixel size", s1["bw"] == 2 * s1["cw"] and s1["bh"] == 2 * s1["ch"], [s1["bw"], s1["cw"]])
        check("transparent screenshot has real alpha", s1["colorType"] == 6 and s1["a0"] > 1000 and s1["a255"] > 1000)
        check("callout box is in the screenshot (white fill)", s1["labelPx"][:3] == [255, 255, 255] and s1["labelPx"][3] == 255, s1["labelPx"])
        s2 = await shot(1, False, labels=False)
        check("solid screenshot: no transparent pixels", s2["a0"] == 0 and s2["bw"] == s2["cw"])
        check("file name <model>_<YYYYMMDD-HHMMSS>.png", re.fullmatch(r"sample_assembly_\d{8}-\d{6}\.png", s2["name"]) is not None, s2["name"])
        async with pg.expect_download() as dl:
            await pg.click("#btnZip")
        z = await dl.value
        zp = os.path.join(TMP, z.suggested_filename)
        await z.save_as(zp)
        check("ZIP has all screenshots", len(zipfile.ZipFile(zp).namelist()) == 2)
        await pg.evaluate("document.activeElement.blur()")
        await pg.keyboard.press("p")
        await pg.wait_for_timeout(300)
        check("shortcut P captures", await pg.evaluate("app.capture.shots.length") == 3)

        # --- callouts: 4 bolts, branch, Ctrl+click + Align, Delete key, old v2 session
        await pg.evaluate("""() => { const b = app.model.parts.filter(p => p.srcName.startsWith('bolt')).map(p => p.id);
            app.setGlobal('st', 'labels', {box: 'box'}); app.selection.set(b); app.labelSelected(); }""")
        await pg.wait_for_timeout(200)
        bc = await pg.evaluate("""(() => { const c = app.model.globals.callouts.at(-1); const it = app.annotations.items.find(i => i.id === c.id);
            return [app.model.globals.callouts.length, c.targets.length, it && it.anchors.length, it && it.lines.join('|'), c.id]; })()""")
        check("Label selected with 4 bolts: one callout with 4 leaders, text 4X <name>", bc[0] == 2 and bc[1] == 4 and bc[2] == 4 and bc[3] == "4X bolt_M10x90", bc)
        bid = bc[4]
        await pg.evaluate(f"app.setCallout('{bid}', 'leader', 'branch', 'Callout leader')")
        await pg.wait_for_timeout(150)
        check("branch leader: still 4 anchors", await pg.evaluate(f"app.annotations.items.find(i => i.id === '{bid}').anchors.length") == 4)
        await pg.evaluate("app.clearCallout(); app.selection.clear(); app.showTab('callouts')")
        await pg.wait_for_timeout(200)
        pts = await pg.evaluate(f"""['{cid}', '{bid}'].map(id => {{ const it = app.annotations.items.find(i => i.id === id); const r = app.viewer.renderer.domElement.getBoundingClientRect();
            return [r.left + it.x + it.w / 2, r.top + it.y + it.h / 2]; }})""")
        await pg.mouse.click(*pts[0])
        await pg.keyboard.down("Control"); await pg.mouse.click(*pts[1]); await pg.keyboard.up("Control")
        await pg.evaluate("app.showTab('callouts')")  # a plain click opened the Part tab (Callout box)
        await pg.wait_for_timeout(250)
        nsel = await pg.evaluate("[...app.calloutSel].sort().join(',')")
        rows = await pg.evaluate("document.querySelectorAll('#calloutPanel .grow-item.selected').length")
        await pg.click("#calloutPanel button:has-text('Left')")
        await pg.wait_for_timeout(150)
        xs = await pg.evaluate(f"['{cid}', '{bid}'].map(id => app.annotations.items.find(i => i.id === id).x)")
        check("Ctrl+click selects 2 callouts (rows highlighted); Align left lines up the left edges", nsel == ",".join(sorted([cid, bid])) and rows == 2 and abs(xs[0] - xs[1]) < 0.01, [nsel, rows, xs])
        await pg.evaluate("document.activeElement.blur()")
        await pg.keyboard.press("Delete")
        nd = await pg.evaluate("app.model.globals.callouts.length")
        await pg.keyboard.press("Control+z")
        nu = await pg.evaluate("app.model.globals.callouts.length")
        check("Delete key deletes the selected callouts; undo brings them back", nd == 0 and nu == 2, [nd, nu])
        v2 = await pg.evaluate("""() => { const s = app.saveSession(); s.version = 2; delete s.globals.callouts; s.globals.labels.mode = 'marked'; delete s.globals.labels.show;
            s.parts.forEach(p => { p.label = {text: null, show: null, dx: null, dy: null, anchor: null, size: null}; });
            const i = s.parts.findIndex(p => p.name === 'shaft'); s.parts[i].label = {text: 'Old shaft', show: true, dx: 30, dy: -20, anchor: null, size: 14};
            s.globals.notes = [{id: 'n1', text: 'Old note', parts: ['p0', 'p1'], pos: [0.2, 0.2], show: true}];
            const n0 = app.stack.undoList.length; app.loadSession(s); app.viewer.render();
            const cs = app.model.globals.callouts, items = app.annotations.layout();
            const r = [cs.length, cs.map(c => app.model.calloutText(c)).join('|'), JSON.stringify(cs[0].off), cs[0].size, cs[1].targets.length, JSON.stringify(cs[1].free), items.length,
              app.stack.undoList.length - n0];
            app.stack.undo(); return r; }""")
        check("old v2 session with a label and a note loads as 2 callouts (text, place, size, parts)",
              v2[0] == 2 and v2[1] == "Old shaft|Old note" and v2[2] == "[30,-20]" and v2[3] == 14 and v2[4] == 2 and v2[5] == "[0.2,0.2]" and v2[6] == 2 and v2[7] == 1, v2)
        await pg.evaluate("app.showTab('part')")

        # --- Distribute (3 callouts), Arrange (removes overlap), branch leader drawing
        cu0 = await pg.evaluate("app.stack.undoList.length")
        three = await pg.evaluate("""() => { const ids = [];
            for (const i of [0, 3, 5]) { app.selection.set([app.model.parts[i].id]); app.labelSelected(); ids.push(app.model.globals.callouts.at(-1).id); }
            app.selection.clear(); app.viewer.render(); return ids; }""")
        move = f"""(spec) => {{ const its = app.annotations.layout(); const ch = [];
            {three!r}.forEach((id, i) => {{ const it = its.find(x => x.id === id); ch.push(app._centerChange(it, spec[i][0], spec[i][1])); }});
            app.change('test place', ch); app.viewer.render(); }}"""
        rects = f"""() => app.annotations.layout().filter(it => {three!r}.includes(it.id)).map(it => [it.x, it.y, it.w + it.qw, it.h])"""
        await pg.evaluate(f"({move})([[300, 300], [305, 306], [310, 303]])")
        await pg.evaluate(f"app.calloutSel = new Set({three!r}); app.showTab('callouts')")
        await pg.wait_for_timeout(250)
        await pg.click("#calloutPanel button:has-text('Arrange selected')")
        await pg.wait_for_timeout(150)
        rc = await pg.evaluate(f"({rects})()")
        ov = [(i, j) for i in range(3) for j in range(i + 1, 3)
              if rc[i][0] < rc[j][0] + rc[j][2] and rc[j][0] < rc[i][0] + rc[i][2] and rc[i][1] < rc[j][1] + rc[j][3] and rc[j][1] < rc[i][1] + rc[i][3]]
        check("Arrange selected: three stacked callouts no longer overlap (one undo step)", not ov and await pg.evaluate("app.stack.undoList.at(-1).label") == "Arrange callouts", [rc, ov])
        await pg.evaluate(f"({move})([[120, 200], [160, 200], [420, 200]])")
        await pg.evaluate(f"app.calloutSel = new Set({three!r}); app.showTab('callouts')")
        await pg.wait_for_timeout(250)
        await pg.click("#calloutPanel button:has-text('Horizontal')")
        await pg.wait_for_timeout(150)
        rd = sorted(await pg.evaluate(f"({rects})()"))
        g1, g2 = rd[1][0] - (rd[0][0] + rd[0][2]), rd[2][0] - (rd[1][0] + rd[1][2])
        check("Distribute horizontal: equal gaps between 3 callouts, outer ones stay (one undo step)",
              abs(g1 - g2) < 0.5 and abs(rd[0][0] - (120 - rd[0][2] / 2)) < 1 and await pg.evaluate("app.stack.undoList.at(-1).label") == "Distribute callouts", [rd, g1, g2])
        # branch leader: 1 trunk + 4 branches (one more line than "each"), trunk ends at the junction 40 % toward the box
        await pg.evaluate("app.calloutSel = new Set(); app.callout = null")
        br = await pg.evaluate("""() => { const b = app.model.parts.filter(p => p.srcName.startsWith('bolt')).map(p => p.id);
            app.selection.set(b); app.labelSelected(); const id = app.model.globals.callouts.at(-1).id; app.selection.clear();
            const rec = () => { const c = document.createElement('canvas'); c.width = app.annotations.canvas.width; c.height = app.annotations.canvas.height;
              const g = c.getContext('2d'), log = { moves: [], lines: 0 };
              const px = new Proxy(g, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { if (k === 'moveTo') log.moves.push(a); if (k === 'lineTo') log.lines++; return t[k](...a); } : t[k]),
                set: (t, k, v) => { t[k] = v; return true; } });
              app.annotations.draw(px, 1); return log; };
            app.setCallout(id, 'leader', 'each', 'Callout leader'); app.viewer.render(); const each = rec();
            app.setCallout(id, 'leader', 'branch', 'Callout leader'); app.viewer.render(); const br = rec();
            const it = app.annotations.layout().find(x => x.id === id);
            const jx = it.gx + 0.4 * (it.cx - it.gx), jy = it.gy + 0.4 * (it.cy - it.gy);
            const atJ = br.moves.filter(m => Math.abs(m[0] - jx) < 0.01 && Math.abs(m[1] - jy) < 0.01).length;
            return [it.anchors.length, br.lines - each.lines, atJ]; }""")
        check("branch leader draws a trunk and 4 branches (one more line than separate leaders; 4 start at the junction)", br == [4, 1, 4], br)
        while await pg.evaluate("app.stack.undoList.length") > cu0:
            await pg.evaluate("app.stack.undo()")
        await pg.evaluate("app.calloutSel = new Set(); app.callout = null; app.selection.clear(); app.showTab('part')")

        # --- version 1 session file: labels, notes and colors
        v1 = await pg.evaluate("""() => { const before = app.model.parts.map(p => '#' + app.viewer.meshes.get(p.id).material.color.getHexString());
            const s = app.saveSession(); s.version = 1; delete s.globals.callouts; delete s.globals.colorScheme; delete s.globals.colorSameName; s.globals.colorMode = 'step';
            s.parts.forEach(p => { p.label = {text: null, show: null, dx: null, dy: null, anchor: null, size: null}; });
            s.globals.labels.mode = 'marked'; delete s.globals.labels.show;
            s.parts[1].label = {text: 'V1 pin', show: true, dx: 20, dy: -10, anchor: null, size: null};
            s.globals.notes = [{id: 'n1', text: 'V1 note', parts: [s.parts[2].id], pos: [0.3, 0.3], show: true}];
            const n0 = app.stack.undoList.length; app.loadSession(s); app.viewer.render();
            const after = app.model.parts.map(p => '#' + app.viewer.meshes.get(p.id).material.color.getHexString());
            const cs = app.model.globals.callouts;
            const r = [cs.length, cs.map(c => app.model.calloutText(c)).join('|'), JSON.stringify(before) === JSON.stringify(after), app.annotations.layout().length];
            app.stack.undo(); return r; }""")
        check("v1 session file loads with 2 callouts (label and note) and the same colors", v1 == [2, "V1 pin|V1 note", True, 2], v1)

        # --- BOM: tab, overrides, balloons with item numbers, table in the view (drag, screenshot), automatic callout places
        u0 = await pg.evaluate("app.stack.undoList.length")
        await pg.evaluate("app.clearCallout(); app.selection.clear(); app.viewer.setView('iso'); app.showTab('bom')")
        await pg.wait_for_timeout(200)
        rows = await pg.evaluate("[...document.querySelectorAll('#bomPanel .bom-item[data-src]')].map(r => [r.dataset.src, r.querySelector('[data-key=qty]').value, r.querySelector('[data-key=no]').value].join(':'))")
        check("BOM tab: 7 items (one per source name) with the real quantities of the sample",
              rows == ["base_plate:1:1", "top_plate:1:2", "spacer_tube:4:3", "bolt_M10x90:4:4", "washer_M10:4:5", "nut_M10:4:6", "shaft:1:7"], rows)
        row = "#bomPanel .bom-item[data-src='bolt_M10x90']"
        await pg.fill(row + " [data-key=no]", "12"); await pg.press(row + " [data-key=no]", "Enter")
        await pg.wait_for_timeout(200)
        await pg.fill(row + " [data-key=desc]", "Hex bolt"); await pg.press(row + " [data-key=desc]", "Enter")
        await pg.wait_for_timeout(100)
        ov = await pg.evaluate("""() => { const i = app.model.bomItems().find(x => x.src === 'bolt_M10x90'); const r = document.querySelector("#bomPanel .bom-item[data-src='bolt_M10x90']");
            return [i.no, i.desc, i.qty, r.querySelector('[data-key=no]').classList.contains('auto'), r.querySelector('[data-key=qty]').classList.contains('auto'), app.stack.undoList.length - %d]; }""" % u0)
        check("BOM: typing sets an override (one undo step each); automatic values stay grey", ov == [12, "Hex bolt", 4, False, True, 2], ov)
        await pg.click("#bomPanel button:has-text('Balloon all items')")
        bl = await pg.evaluate("""() => { const m = app.model, cs = m.globals.callouts.filter(c => c.style === 'balloon'); const bolt = cs.find(c => m.calloutById(c.id).targets.length === 4 && m.partById.get(c.targets[0].part).srcName === 'bolt_M10x90');
            const it = app.annotations.layout().find(i => i.id === bolt.id); return [cs.length, m.calloutText(bolt), it && it.lines.join('|'), it && it.qty, it && it.anchors.length]; }""")
        check("Balloon all items: one balloon per item; the bolt balloon shows the override item no 12, qty 4X, 4 leaders", bl == [7, "12", "12", "4X", 4], bl)
        await pg.click("#bomPanel button:has-text('Show table in view')")
        await pg.wait_for_timeout(200)
        tb = await pg.evaluate("(() => { const b = app.annotations.bomBox; return b && [b.x, b.y, b.w, b.h, b.head.join('|'), b.rows.length, b.rows[6].join('|')]; })()")
        check("BOM table in the view: header, 7 rows, override values; default place bottom right",
              tb and tb[4] == "ITEM NO.|PART NUMBER|DESCRIPTION|QTY" and tb[5] == 7 and tb[6] == "12|bolt_M10x90|Hex bolt|4"
              and await pg.evaluate("(b) => b[0] + b[2] > app.annotations.size().w - 20 && b[1] + b[3] > app.annotations.size().h - 20", tb), tb)
        sh = await pg.evaluate("""async () => { const c = app.capture; c.scale.value = '1'; c.transparent.checked = false; c.labels.checked = true; await c.capture();
            const s = c.shots.at(-1), bm = await createImageBitmap(s.blob), cv = new OffscreenCanvas(bm.width, bm.height), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
            const b = app.annotations.bomBox, k = bm.width / app.annotations.size().w; const d = g.getImageData(Math.floor(b.x * k), Math.floor(b.y * k), Math.ceil(b.w * k), Math.ceil(b.h * k)).data;
            let dark = 0, white = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] < 90 && d[i+1] < 90) dark++; else if (d[i] > 250 && d[i+1] > 250 && d[i+2] > 250) white++; }
            c.shots.pop(); return [dark, white, d.length / 4]; }""")
        check("BOM table is in the screenshot (white cells, dark text and grid)", sh[0] > 150 and sh[1] > 0.4 * sh[2], sh)
        await pg.screenshot(path=os.path.join(TMP, "bom_balloons.png"))
        # drag the table (one undo step), then reset its place
        n1 = await pg.evaluate("app.stack.undoList.length")
        cx, cy = await pg.evaluate("(() => { const b = app.annotations.bomBox, r = app.viewer.renderer.domElement.getBoundingClientRect(); return [r.left + b.x + b.w / 2, r.top + b.y + b.h / 2]; })()")
        await pg.mouse.move(cx, cy); await pg.mouse.down()
        for k in range(1, 9): await pg.mouse.move(cx - 15 * k, cy - 20 * k)
        await pg.mouse.up()
        mv = await pg.evaluate("[app.model.globals.bom.pos, app.stack.undoList.length, app.stack.undoList.at(-1).label, app.selection.ids.size]")
        check("drag the BOM table: new place saved, one undo step, no part moved", mv[0] and mv[1] == n1 + 1 and mv[2] == "Move BOM table" and mv[3] == 0, mv)
        await pg.evaluate("app.stack.undo()")
        check("undo puts the BOM table back at the default place", await pg.evaluate("app.model.globals.bom.pos") is None)
        # automatic callout places: not over the model (zoomed out so that there is room around it)
        await pg.evaluate("""() => { app.deleteCallouts(app.model.globals.callouts.map(c => c.id)); app.addCalloutsForVisible('part');
            const v = app.viewer, cam = v.camera; if (cam.isOrthographicCamera) cam.zoom *= 0.5; else { const t = v.controls.target; cam.position.sub(t).multiplyScalar(2).add(t); }
            cam.updateProjectionMatrix(); v.controls.update(); v.render(); }""")
        ap = await pg.evaluate("""() => { const a = app.annotations, r = a._modelRect(app.model), items = a.layout().filter(i => !i.c.off && !i.c.free);
            const inside = items.filter(i => i.x < r.x1 && i.x + i.w > r.x0 && i.y < r.y1 && i.y + i.h > r.y0).map(i => i.lines[0]);
            let ov = 0; for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const A = items[i], B = items[j];
              if (A.x < B.x + B.w && B.x < A.x + A.w && A.y < B.y + B.h && B.y < A.y + A.h) ov++; }
            return [items.length, inside, ov, r.x1 - r.x0 < a.size().w * 0.8]; }""")
        check("automatic callout places: 19 boxes, none over the model rectangle, none overlapping", ap[0] == 19 and ap[1] == [] and ap[2] == 0 and ap[3], ap)
        await pg.screenshot(path=os.path.join(TMP, "bom_auto_places.png"))
        await pg.evaluate("app.showTab('part')")
        while await pg.evaluate("app.stack.undoList.length") > u0: await pg.evaluate("app.stack.undo()")

        # --- section: cutaway, caps, pick on a cap, traces clipped
        await pg.evaluate("""() => { app.selection.clear(); app.change('ex', [{kind:'global', id:'', key:'explode', value: 0.6}]);
           app.setGlobal('sec','section',{mode:'cutaway', caps: true, planes:[{axis:'x',on:true,pos:0.5,flip:false},{axis:'y',on:true,pos:0.5,flip:true},{axis:'z',on:false,pos:0.5,flip:false}]});
           app.viewer.setView('iso'); }""")
        await pg.wait_for_timeout(300)
        caps = await pg.evaluate("[...app.viewer.caps.values()].filter(c => c.cap.visible).length")
        check("section caps made for cut parts", caps > 0, caps)
        tr = await pg.evaluate("app.viewer.traces[0].material.clippingPlanes?.length || 0")
        check("trace lines of cut parts are clipped by the section", tr == 2, tr)
        # click on the shaft cap: the cut face at x=0..r, y=-r..0 region near the axis
        cxy = await pg.evaluate(f"(() => {{ const p = app.model.partById.get('{shaft}'); const d = app.model.displacement(p); return ({scr})([3 + d[0], -3 + d[1], p.center[2] + d[2] + 20]); }})()")
        hit = await pg.evaluate(f"(() => {{ const h = app.viewer.pick({cxy[0]}, {cxy[1]}); return h && [app.model.partById.get(h.partId).name, h.faceIndex]; }})()")
        check("pick on a section cap selects that part", hit is not None and hit[0] == "shaft" and hit[1] == -1, hit)
        await pg.screenshot(path=os.path.join(TMP, "cutaway.png"))
        await pg.evaluate("app.setCut(app.model.parts.map(p=>p.id), false, [app.model.parts.find(p=>p.name==='shaft').id])")
        nc = await pg.evaluate("app.model.parts.filter(p => p.cut).length")
        check("cut selected parts only", nc == 1)

        # --- traces: per part, hidden behind parts
        await pg.evaluate("app.setGlobal('s','section',{planes: app.model.globals.section.planes.map(p => ({...p, on:false}))}); app.change('ex', [{kind:'global', id:'', key:'explode', value: 0.6}])")
        n0 = await pg.evaluate("app.viewer.traces.reduce((s, t) => s + (t.visible ? t.geometry.attributes.instanceStart.count : 0), 0)")
        nut = await pg.evaluate("app.model.parts.find(p => p.name === 'nut_M10').id")
        await pg.evaluate(f"app.change('tr', [{{kind:'part', id:'{nut}', key:'trace', value:false}}])")
        n1 = await pg.evaluate("app.viewer.traces.reduce((s, t) => s + (t.visible ? t.geometry.attributes.instanceStart.count : 0), 0)")
        check("trace line can be hidden per part", n1 == n0 - 1, [n0, n1])
        await pg.evaluate("app.setGlobal('t','traces',{behind:'hidden', type:'phantom'})")
        tinfo = await pg.evaluate("[app.viewer.traces[1].material.depthTest, app.viewer.traces[3].visible, app.viewer.traces[1].material.uniforms.dashPat.value.filter(v=>v>0).length]")
        check("traces: depth tested, hidden-line pass, phantom pattern (6 parts)", tinfo == [True, True, 6], tinfo)

        # --- section grid, origin, hatch
        await pg.evaluate("app.showTab('section')")
        await pg.wait_for_timeout(100)
        await pg.locator("#sectionPanel .plane-row .numfield input").nth(2).fill("12.34")
        await pg.locator("#sectionPanel .plane-row .numfield input").nth(2).press("Enter")
        at = await pg.evaluate("app.model.globals.section.planes[2]")
        check("plane position snaps to the 0.1 mm grid", abs(at["at"] - 12.3) < 1e-9 and at["on"], at)
        await pg.locator("#sectionPanel .plane-btns").nth(2).locator("text=Origin").click()
        check("Origin button puts the plane at 0", await pg.evaluate("app.model.globals.section.planes[2].at") == 0)
        await pg.evaluate(f"app.setGlobal('h','section',{{hatch: {{...app.model.globals.section.hatch, on: true}}}}); app.change('hs', [{{kind:'part', id:'{shaft}', key:'hatch', value:{{type:'ansi37', angle:30, spacing:2, color:'#000000', width:1}}}}])")
        hu = await pg.evaluate(f"(() => {{ const c = [...app.viewer.caps.entries()].find(([k, c]) => k.startsWith('{shaft}|') && c.cap.visible); return c && c[1].cap.material.userData.hatch.hType.value; }})()")
        check("per-part hatch (ANSI37) on the shaft cap", hu == 4, hu)
        check("section plane outline shows", await pg.evaluate("app.viewer.planeVis[2].visible"))
        await pg.evaluate("app.setGlobal('s','section',{planes: app.model.globals.section.planes.map(p => ({...p, on:false}))}); app.change('ex', [{kind:'global', id:'', key:'explode', value: 0}])")

        # --- explode: distance, set from current place, steps
        await pg.evaluate("app.resetAll(); app.setGlobal('s','section',{planes: app.model.globals.section.planes.map(p => ({...p, on:false}))})")
        nutp = await pg.evaluate("app.model.parts.find(p => p.name === 'nut_M10 (2)').id")
        await pg.evaluate(f"app.selection.set(['{nutp}'], '{nutp}'); app.change('mv', [{{kind:'part', id:'{nutp}', key:'offset', value:-123.4}}]); app.setExplodeFromCurrent(app.selectedUnits())")
        ex = await pg.evaluate(f"(() => {{ const p = app.model.partById.get('{nutp}'); return [p.explodeDir, p.explodeDist, p.offset]; }})()")
        check("Set from current place: distance = the move, offset 0", ex == ['dist', -123.4, 0], ex)
        await pg.evaluate("app.change('ex', [{kind:'global', id:'', key:'explode', value: 1}])")
        al = await pg.evaluate(f"(() => {{ const m = app.model, p = m.partById.get('{nutp}'); const d = m.displacement(p), a = m.axisOf(p).dir; return d[0]*a[0]+d[1]*a[1]+d[2]*a[2]; }})()")
        check("Explode 100 % puts the part at its set place", abs(al + 123.4) < 1e-6, al)
        await pg.evaluate(f"app.change('st', [{{kind:'part', id:'{nutp}', key:'explodeStep', value: 1}}]); app.change('ex', [{{kind:'global', id:'', key:'explode', value: 0.5}}])")
        al2 = await pg.evaluate(f"(() => {{ const m = app.model, p = m.partById.get('{nutp}'); const d = m.displacement(p); return Math.hypot(...d); }})()")
        check("explode step 1 has not started at 50 %", al2 < 1e-9, al2)
        await pg.evaluate("app.change('ex', [{kind:'global', id:'', key:'explode', value: 0}])")

        # --- distinct auto color, selection glow (not in screenshots)
        await pg.evaluate(f"app.showTab('part'); app.selection.set(['{nutp}'], '{nutp}')")
        await pg.wait_for_timeout(150)
        before_c = await pg.evaluate(f"app.model.displayColor(app.model.partById.get('{nutp}'))")
        await pg.locator("#props .cf-button").first.click()
        await pg.locator(".cf-pop .cf-distinct").click()
        after_c = await pg.evaluate(f"app.model.partById.get('{nutp}').color")
        check("Auto distinct color sets a new palette color", after_c and after_c != before_c, [before_c, after_c])
        glow = await pg.evaluate(f"(() => {{ const o = app.viewer.meshes.get('{nutp}').userData.outline; return !!o && o.every(x => x.visible); }})()")
        check("selected part has the glow outline", glow)
        await pg.evaluate("app.capture.selHl.checked = false")
        hid = await pg.evaluate("""(async () => { let seen = null; const v = app.viewer; const f = () => { seen = v.hideSelection; }; v.addEventListener('render', f, {once: true});
            await app.capture.capture(); return seen; })()""")
        check("selection highlight is hidden in screenshots (default)", hid is True and await pg.evaluate("app.viewer.hideSelection") is False, hid)

        # --- color source: Part tab text, swatch marks in the parts list, clear part colors
        src = lambda: pg.inner_text("#props [data-role=color-src]")
        mark = lambda pid: pg.evaluate("(id) => document.querySelector(`.trow.part[data-id='${id}'] .swatch`).className", pid)
        await pg.wait_for_timeout(100)
        s1 = await src()
        check("color source text: 'From: part color' for a part with its own color", s1 == "From: part color" and "own" in await mark(nutp), s1)
        bolts = await pg.evaluate("app.model.parts.filter(p => /^bolt/.test(p.name)).map(p => p.id)")
        await pg.evaluate("""(ids) => { app.selection.set(ids); app.createGroup(); const g = [...app.model.groups.keys()].at(-1);
            app.change('Rename group', [{kind:'group', id:g, key:'name', value:'Fasteners'}]);
            app.change('Group color', [{kind:'group', id:g, key:'color', value:'#00cc44'}]); }""", bolts)
        await pg.evaluate("(id) => { app.change('Color scheme', [{kind:'global', id:'', key:'colorScheme', value:'distinct'}]); app.selection.set([id], id); }", bolts[0])
        await pg.wait_for_timeout(150)
        s2 = await src()
        m2 = await mark(bolts[0])
        await pg.screenshot(path=os.path.join(TMP, "color_source.png"))
        plate = await pg.evaluate("app.model.parts.find(p => p.name === 'top_plate').id")
        await pg.evaluate("(id) => app.selection.set([id], id)", plate)
        await pg.wait_for_timeout(150)
        s3 = await src()
        m3 = await mark(plate)
        check("color source text: group and scheme ('From: group 'Fasteners'', 'From: scheme (Distinct)'), swatch marks",
              s2 == "From: group 'Fasteners'" and s3 == "From: scheme (Distinct)" and "grp" in m2 and "own" not in m2 and "grp" not in m3 and "own" not in m3, [s2, s3, m2, m3])
        two = [plate, bolts[1]]
        await pg.evaluate("(ids) => { app.change('c', ids.map(id => ({kind:'part', id, key:'color', value:'#123456'}))); app.selection.set(ids); }", two)
        await pg.wait_for_timeout(150)
        u0 = await pg.evaluate("app.stack.undoList.length")
        await pg.click("#props button:text-is('Clear part colors')")
        cl = await pg.evaluate("([ids, b]) => [ids.map(id => app.model.partById.get(id).color), app.viewer.meshes.get(b).material.color.getHexString(), app.stack.undoList.length]", [two, bolts[1]])
        check("Clear part colors (selected): own colors gone, group color shows, one undo step, nut keeps its color",
              cl[0] == [None, None] and cl[1] == "00cc44" and cl[2] == u0 + 1 and await pg.evaluate("(id) => !!app.model.partById.get(id).color", nutp), cl)
        await pg.evaluate("app.stack.undo()")
        await pg.wait_for_timeout(150)
        await pg.click("#props button:text-is('Clear all part colors')")
        check("Clear all part colors", await pg.evaluate("app.model.parts.every(p => p.color === null)"))
        await pg.evaluate("app.stack.undo()")
        check("undo Clear all part colors brings them back", await pg.evaluate("([a, b]) => app.model.partById.get(a).color === '#123456' && !!app.model.partById.get(b).color", [plate, nutp]))

        # --- an old (version 2) session with colorMode 'group' or 'part' loads with the same colors
        old_cols = await pg.evaluate("""async () => {
            const S = await import('./js/session.js'), C = await import('./js/colors.js');
            const m = app.model, ids = m.parts.map(p => p.id);
            const json = JSON.parse(JSON.stringify(S.serializeSession(m)));
            json.version = 2; delete json.globals.colorScheme; delete json.globals.colorSameName;
            for (const p of json.parts) p.color = null;
            json.parts[0].color = '#654321';
            const gids = [...m.groups.keys()];
            json.groups = gids.map((id, i) => ({ ...json.groups[i], color: i ? '#3366ff' : '#00cc44', paint: false }));
            const wash = new Set(m.parts.filter(p => /^washer/.test(p.name)).map(p => p.id));
            json.parts.forEach((p, i) => { if (wash.has(ids[i])) p.group = gids.at(-1); });
            const mesh = () => m.parts.map(p => '#' + app.viewer.meshes.get(p.id).material.color.getHexString());
            const gcol = (sp) => (sp.group ? json.groups.find(g => g.id === sp.group).color : null);
            // By group (old rule): part color, else the group color (paint or not), else the STEP color.
            json.globals.colorMode = 'group';
            const expG = json.parts.map((sp, i) => sp.color || gcol(sp) || m.parts[i].stepColor || '#a7adb5');
            app.loadSession(json);
            const gotG = mesh();
            // By part (old rule): part color, else painted group color (none here), else distinct colors, same name off.
            json.globals.colorMode = 'part'; json.globals.colorSeed = 0;
            app.loadSession(json);
            const dm = C.partModeColors(m, false, 0);
            const expP = m.parts.map((p, i) => json.parts[i].color || dm.get(p.id));
            const gotP = mesh();
            return [expG, gotG, expP, gotP, m.globals.colorScheme, m.globals.colorSameName];
        }""")
        check("old v2 session, colorMode 'group': same part colors after load (STEP + group overrides)", old_cols[0] == old_cols[1],
              [(i, a, b) for i, (a, b) in enumerate(zip(old_cols[0], old_cols[1])) if a != b])
        check("old v2 session, colorMode 'part': same part colors after load (Distinct, same name off)", old_cols[2] == old_cols[3] and old_cols[4] == "distinct" and old_cols[5] is False,
              [old_cols[4], old_cols[5]] + [(i, a, b) for i, (a, b) in enumerate(zip(old_cols[2], old_cols[3])) if a != b])
        await pg.evaluate("app.resetSession()")

        # --- far part still gets its section cap
        sh2 = await pg.evaluate("app.model.parts.find(p => p.name === 'shaft').id")
        await pg.evaluate(f"app.change('far', [{{kind:'part', id:'{sh2}', key:'axis', value:{{mode:'x', dir:[1,0,0], origin:null, flip:false}}}}, {{kind:'part', id:'{sh2}', key:'offset', value: 600}}]); app.setGlobal('s','section',{{planes:[{{axis:'x',on:false,at:null,flip:false}},{{axis:'y',on:true,at:0,flip:false}},{{axis:'z',on:false,at:null,flip:false}}]}})")
        fc = await pg.evaluate(f"[...app.viewer.caps.entries()].some(([k, c]) => k.startsWith('{sh2}|') && c.cap.visible && c.cap.position.distanceTo(app.viewer.meshes.get('{sh2}').getWorldPosition(c.cap.position.clone())) < 200)")
        check("part moved 600 mm still gets a cap at the part", fc)
        await pg.evaluate("app.resetSession()")

        # --- camera: view cube, Space, frame, normal to, ortho, fixed scale
        await pg.evaluate("document.activeElement.blur(); app.viewer.setView('iso')")
        await pg.keyboard.press("Space")
        check("Space opens the large view cube", await pg.evaluate("app.viewCube.big"))
        await pg.keyboard.press("Escape")
        cube_xy = await pg.evaluate("""(() => { const vc = app.viewCube; vc.render(); const v = new (app.viewer.camera.position.constructor)(0.5, 0, 0).applyMatrix4(vc.cube.matrix).project(vc.camera);
            const r = vc.canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; })()""")
        await pg.mouse.click(*cube_xy)
        await pg.wait_for_timeout(100)
        vd = await pg.evaluate("app.viewer.viewDir().toArray()")
        check("click RIGHT on the cube gives the right view (+X)", abs(vd[0] - 1) < 1e-3, vd)
        await pg.evaluate("app.setFrame([0, 1, 0], [0, 0, 1]); app.viewer.setView('front')")
        vd = await pg.evaluate("app.viewer.viewDir().toArray()")
        check("model frame +Y up: Front looks from +Z", abs(vd[2] - 1) < 1e-3, vd)
        await pg.evaluate("app.setFrame([0, 0, 1], [0, -1, 0]); app.viewer.setView('iso'); app.startPick('normal')")
        tp = await pg.evaluate(f"(() => {{ const p = app.model.parts.find(q => q.name === 'top_plate'); return ({scr})([60, 30, 68]); }})()")
        await pg.mouse.click(*tp)
        vd = await pg.evaluate("app.viewer.viewDir().toArray()")
        check("Normal to face (top of plate) looks along Z", abs(abs(vd[2]) - 1) < 1e-3, vd)
        await pg.evaluate("app.setViewOption({projection: 'ortho'})")
        check("orthographic camera", await pg.evaluate("app.viewer.camera.isOrthographicCamera === true"))
        await pg.evaluate("app.setViewOption({fixedScale: true, scaleA: 1, scaleB: 1, dpi: 96})")
        ppu = await pg.evaluate("""(() => { const a = app.viewer.project([0, 0, 0]), b = app.viewer.project([10, 0, 0]), c = app.viewer.project([0, 10, 0]);
            const k = app.viewer.basePixelRatio(); return Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - a.x, c.y - a.y)) * k / 10; })()""")
        check("fixed scale 1:1 at 96 dpi = 3.78 px per mm in the image", abs(ppu - 96 / 25.4) < 0.01, ppu)
        await pg.evaluate("app.setViewOption({fixedScale: false, projection: 'persp'})")

        # --- extra features smoke
        await pg.evaluate("app.setViewOption({edges: true, supersample: true}); app.applyTheme('dark');")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(TMP, "dark.png"))
        await pg.evaluate("app.setViewOption({supersample: false}); app.applyTheme('classic');")
        # --- every theme: no console errors, no horizontal overflow, 3D background follows the theme, screenshot
        nerr = len(errs)
        for tid in ["classic", "dark", "modern", "moderndark", "fluent", "m3", "glass"]:
            await pg.evaluate("t => app.applyTheme(t)", tid)
            await pg.wait_for_timeout(150)
            r = await pg.evaluate("""() => ({ th: document.documentElement.dataset.theme, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
                bg: '#' + app.viewer.background.getHexString(), css: getComputedStyle(document.documentElement).getPropertyValue('--view-bg').trim() })""")
            check("theme %s: applied, no horizontal overflow, 3D background = theme --view-bg" % tid,
                  r["th"] == tid and r["sw"] <= r["cw"] and r["bg"] == r["css"], r)
            await pg.screenshot(path=os.path.join(TMP, "theme_%s.png" % tid))
        check("themes load without console errors", len(errs) == nerr, errs[nerr:nerr + 3])
        await pg.evaluate("app.applyTheme('classic')")
        rt = await pg.evaluate("""() => { const strip = (o) => { o = JSON.parse(JSON.stringify(o)); delete o.camera; return JSON.stringify(o); };
            app.change('x', [{kind:'global', id:'', key:'explode', value: 0.3}]); const s1 = app.saveSession(); app.resetSession(); const mid = strip(app.saveSession());
            app.loadSession(JSON.parse(JSON.stringify(s1))); return [strip(s1) === strip(app.saveSession()), mid !== strip(s1)]; }""")
        check("reset session, then load session restores everything (callouts, section, groups)", rt[0] and rt[1], rt)
        vl = await pg.evaluate("""() => { const c = app.capture, inp = c.secs.querySelector('input'), r = {};
            inp.value = '0.5'; inp.dispatchEvent(new Event('change')); inp.dispatchEvent(new Event('blur'));
            for (const m of ['both', 'out', 'in']) { c.vmode.value = m; c.vmode.dispatchEvent(new Event('change')); r[m] = c.videoSeconds(); }
            c.vmode.value = 'both'; c.vmode.dispatchEvent(new Event('change')); r.note = c.lenNote.textContent; return r; }""")
        check("video time 0.5 s: explode then assemble = 1 s, one motion = 0.5 s", vl["both"] == 1 and vl["out"] == 0.5 and vl["in"] == 0.5 and "1 s" in vl["note"], vl)
        async with pg.expect_download(timeout=20000) as dl2:
            await pg.evaluate("app.capture.record()")
        v = await dl2.value
        vp = os.path.join(TMP, v.suggested_filename)
        await v.save_as(vp)
        check("WebM recording downloads", vp.endswith(".webm") and os.path.getsize(vp) > 1000)

        # --- video options: format, fps, scale, transparent
        import base64
        async def rec_video(fmt, fps, scale, transp, secs=0.2):
            await pg.evaluate("""([f, r, s, t, s_]) => { const c = app.capture, set = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('change')); };
                const inp = c.secs.querySelector('input'); inp.value = String(s_); inp.dispatchEvent(new Event('change')); inp.dispatchEvent(new Event('blur'));
                c.vmode.value = 'out'; c.vmode.dispatchEvent(new Event('change'));
                set(c.vformat, f); set(c.vfps, r); set(c.vscale, s); c.vtransparent.checked = t; c.vtransparent.dispatchEvent(new Event('change')); }""", [fmt, fps, scale, transp, secs])
            async with pg.expect_download(timeout=60000) as d:
                await pg.evaluate("app.capture.record()")
            dv = await d.value
            path = os.path.join(TMP, dv.suggested_filename)
            await dv.save_as(path)
            return path
        view_w = await pg.evaluate("Math.round(app.viewer.renderer.domElement.clientWidth * app.viewer.basePixelRatio())")
        dec_gif = """async (b64) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const bmp = await createImageBitmap(new Blob([bin], {type: 'image/gif'})); const c = document.createElement('canvas');
            c.width = bmp.width; c.height = bmp.height; const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
            return {w: bmp.width, a: x.getImageData(0, 0, 1, 1).data[3], mid: x.getImageData(bmp.width >> 1, bmp.height >> 1, 1, 1).data[3]}; }"""
        dec_webm = """async (b64) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(new Blob([bin], {type: 'video/webm'}));
            await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('decode')); });
            const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d');
            x.drawImage(v, 0, 0); return {w: v.videoWidth, a: x.getImageData(0, 0, 1, 1).data[3], mid: x.getImageData(v.videoWidth >> 1, v.videoHeight >> 1, 1, 1).data[3]}; }"""
        b64 = lambda path: base64.b64encode(open(path, "rb").read()).decode()
        gp = await rec_video("gif", 10, 0.5, False)
        gd = await pg.evaluate(dec_gif, b64(gp))
        check("GIF at 0.5x downloads, starts with GIF89a, width is half the view",
              gp.endswith(".gif") and open(gp, "rb").read(6) == b"GIF89a" and abs(gd["w"] - view_w / 2) <= 1, [gd, view_w])
        gp2 = await rec_video("gif", 10, 0.5, True)
        gd2 = await pg.evaluate(dec_gif, b64(gp2))
        check("transparent GIF: corner of the first frame has alpha 0", gd2["a"] == 0, gd2)
        wp = await rec_video("webm", 10, 0.5, False)
        wd = await pg.evaluate(dec_webm, b64(wp))
        check("WebM at 0.5x: video width is half the view", abs(wd["w"] - view_w / 2) <= 1, [wd, view_w])
        wp2 = await rec_video("webm", 10, 0.5, True)
        wd2 = await pg.evaluate(dec_webm, b64(wp2))
        check("transparent WebM: corner has alpha 0", wd2["a"] == 0, wd2)
        wp3 = await rec_video("webm", 60, 0.5, False, 1)
        dur = await pg.evaluate("""async (b64) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const v = document.createElement('video'); v.src = URL.createObjectURL(new Blob([bin], {type: 'video/webm'}));
            await new Promise((ok) => { v.onloadedmetadata = ok; }); if (!isFinite(v.duration)) { v.currentTime = 1e9; await new Promise((ok) => { v.ontimeupdate = ok; }); }
            return v.duration; }""", b64(wp3))
        check("WebM at 60 fps: duration is right (1 s, +-10 %)", 0.9 <= dur <= 1.1 + 0.02, dur)
        # --- pauses: Speed = Video Time (one setting), pause at 0 % and 100 %, video length and the real files
        tm = await pg.evaluate("""() => { const c = app.capture, q = (sel) => document.querySelector('#explodePanel ' + sel);
            const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); el.dispatchEvent(new Event('blur')); };
            app.showTab('explode');
            set(q('[data-role=speed] input'), '0.5');
            const r = {video: c.secs.querySelector('input').value};
            set(c.secs.querySelector('input'), '0.5'); r.exp = q('[data-role=speed] input').value;
            const on = c.videoEl.querySelector('[data-role=pause-on]'); on.checked = true; on.dispatchEvent(new Event('change'));
            set(c.videoEl.querySelector('[data-role=pause-secs] input'), '0.25');
            r.expOn = q('[data-role=pause-on]').checked; r.expSecs = q('[data-role=pause-secs] input').value;
            c.vmode.value = 'both'; c.vmode.dispatchEvent(new Event('change'));
            r.both = c.videoSeconds(); r.note = c.lenNote.textContent;
            c.vmode.value = 'out'; c.vmode.dispatchEvent(new Event('change')); r.out = c.videoSeconds();
            r.prefs = [localStorage.getItem('sev.playSpeed'), localStorage.getItem('sev.pauseOn'), localStorage.getItem('sev.pauseSecs')];
            return r; }""")
        check("Speed and Video Time are one setting; pause on/off and time are shared and kept per browser",
              tm["video"] == "0.5" and tm["exp"] == "0.5" and tm["expOn"] and tm["expSecs"] == "0.25" and tm["prefs"] == ["0.5", "1", "0.25"], tm)
        check("video length with pause 0.25 s, Speed 0.5 s: both = 1.75 s, one motion = 1 s (note shows it)",
              tm["both"] == 1.75 and tm["out"] == 1 and "1.75 s" in tm["note"], tm)
        check("video length note shows the estimated size; the overlay note is there",
              re.search(r"Video length: 1\.75 s, about [\d.]+ (kB|MB) \(estimate\)\.", tm["note"]) is not None
              and await pg.locator("#explodePanel [data-role=video-overlay-note]").inner_text() == "The video uses the overlay options of the Screenshot box (Output tab): callouts, arrows and traces, section planes, selection highlight.", tm["note"])
        await pg.evaluate("""() => { const c = app.capture; c.vmode.value = 'out'; c.vmode.dispatchEvent(new Event('change')); }""")
        # one motion, Speed 0.5 s, pause 0.25 s = 1.0 s
        async def rec_now(fmt, fps, scale=0.5):
            await pg.evaluate("""([f, r, s]) => { const c = app.capture, set = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('change')); };
                set(c.vformat, f); set(c.vfps, r); set(c.vscale, s); c.vtransparent.checked = false; c.vtransparent.dispatchEvent(new Event('change')); }""", [fmt, fps, scale])
            EST[0] = await pg.evaluate("app.capture.videoInfo().bytes")
            async with pg.expect_download(timeout=60000) as d:
                await pg.evaluate("app.capture.record()")
            dv = await d.value
            path = os.path.join(TMP, dv.suggested_filename)
            await dv.save_as(path)
            return path
        EST = [0]
        wpp = await rec_now("webm", 30)
        durp = await pg.evaluate("""async (b64) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const v = document.createElement('video'); v.src = URL.createObjectURL(new Blob([bin], {type: 'video/webm'}));
            await new Promise((ok) => { v.onloadedmetadata = ok; }); if (!isFinite(v.duration)) { v.currentTime = 1e9; await new Promise((ok) => { v.ontimeupdate = ok; }); }
            return v.duration; }""", b64(wpp))
        check("WebM with pauses (one motion 0.5 s + 2 x 0.25 s): duration is 1 s (+-10 %)", 0.9 <= durp <= 1.1 + 0.04, durp)
        check("WebM file size is near the estimate (0.5x to 2x)", 0.5 <= os.path.getsize(wpp) / EST[0] <= 2, [os.path.getsize(wpp), EST[0]])
        gpp = await rec_now("gif", 20)
        raw = open(gpp, "rb").read()
        delays = [raw[i + 4] | (raw[i + 5] << 8) for i in range(len(raw) - 7) if raw[i:i + 3] == b"\x21\xf9\x04"]
        check("GIF with pauses: sum of frame delays is the video length (1 s + one frame, +-10 %)", 0.9 <= sum(delays) / 100 <= 1.1 + 0.05, [sum(delays), len(delays)])
        check("GIF file size is near the estimate (0.5x to 2x)", 0.5 <= os.path.getsize(gpp) / EST[0] <= 2, [os.path.getsize(gpp), EST[0]])
        check("GIF with pauses: the repeated pictures are stored once (fewer frames than the 21 video frames)", len(delays) < 21, len(delays))
        await pg.evaluate("""() => { const c = app.capture; const on = c.videoEl.querySelector('[data-role=pause-on]'); on.checked = false; on.dispatchEvent(new Event('change'));
            c.vformat.value = 'webm'; c.vformat.dispatchEvent(new Event('change')); c.vfps.value = '60'; c.vfps.dispatchEvent(new Event('change')); }""")
        mig = await pg.evaluate("""async () => { localStorage.removeItem('sev.playSpeed'); localStorage.setItem('sev.playSeconds', '3');
            const m = await import('./js/play.js'); const a = m.loadPlaySpeed((k) => localStorage.getItem('sev.' + k), (k, v) => localStorage.setItem('sev.' + k, v));
            const b = m.loadPlaySpeed((k) => localStorage.getItem('sev.' + k), (k, v) => localStorage.setItem('sev.' + k, v));
            localStorage.setItem('sev.playSpeed', '0.5'); return [a, b]; }""")
        check("old playSeconds (a full loop) is halved once on load", mig == [1.5, 1.5], mig)
        await pg.evaluate("app.setPause({on: false}); app.setPlaySeconds(3)")
        gfps = await pg.evaluate("""() => { const c = app.capture; c.vformat.value = 'gif'; c.vformat.dispatchEvent(new Event('change'));
            const r = [[...c.vfps.options].map(o => o.value).join(','), c.vfps.value, c.fpsNote.textContent];
            c.vformat.value = 'webm'; c.vformat.dispatchEvent(new Event('change')); return r; }""")
        check("GIF fps list stops at 50, 60 switches to 50 with a note", gfps[0] == "10,15,20,25,30,50" and gfps[1] == "50" and "50 fps max" in gfps[2], gfps)
        sc = await pg.evaluate("[...app.capture.vscale.options].map(o => o.value + ':' + o.textContent).join(',')")
        check("Video Scale options: 0.25x, 0.5x, 0.75x, 1x, 1.5x, 2x", sc == "0.25:0.25x,0.5:0.5x,0.75:0.75x,1:1x,1.5:1.5x,2:2x", sc)
        # --- big videos: low memory limits force the safe paths (GIF: render twice, WebM: live rendering)
        await pg.evaluate("""async () => { const m = await import('./js/screenshot.js'); window.__lim = m.LIMITS; m.LIMITS.gifKeepBytes = 1; m.LIMITS.webmKeepBytes = 1;
            app.setPause({on: false}); app.setPlaySeconds(0.3); const c = app.capture; c.vmode.value = 'out'; c.vmode.dispatchEvent(new Event('change')); }""")
        gbig = await rec_now("gif", 10)
        gdb = await pg.evaluate(dec_gif, b64(gbig))
        check("GIF over the memory limit (palette from samples, frames rendered twice) still gives a valid GIF at half size",
              open(gbig, "rb").read(6) == b"GIF89a" and abs(gdb["w"] - view_w / 2) <= 1 and gdb["mid"] == 255, gdb)
        wbig = await rec_now("webm", 10)
        wdb = await pg.evaluate(dec_webm, b64(wbig))
        check("WebM over the memory limit (live rendering) still gives a valid video at half size", abs(wdb["w"] - view_w / 2) <= 1, wdb)
        await pg.evaluate("window.__lim.gifKeepBytes = 256e6; window.__lim.webmKeepBytes = 500e6")
        # --- Cancel: button, Esc. Nothing downloads, explode value and view come back.
        dls = []
        pg.on("download", lambda d: dls.append(d.suggested_filename))
        await pg.evaluate("""() => { app.setPlaySeconds(30); app.change('x', [{kind: 'global', id: '', key: 'explode', value: 0.4}]);
            const c = app.capture, set = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('change')); };
            c.vmode.value = 'both'; c.vmode.dispatchEvent(new Event('change')); set(c.vformat, 'gif'); set(c.vfps, 50); set(c.vscale, 1); }""")
        await pg.wait_for_timeout(500)
        await pg.evaluate("window.__cam = JSON.stringify(app.viewer.getCameraState())")
        for how in ["button", "escape"]:
            await pg.evaluate("window.__rec = app.capture.record(); 0")
            await pg.wait_for_function("app.capture.recBtn.textContent === 'Cancel' && /frame \\d+ of/.test(document.getElementById('status').textContent)", timeout=20000)
            if how == "button":
                await pg.evaluate("app.capture.recBtn.click()")
            else:
                await pg.keyboard.press("Escape")
            await pg.evaluate("window.__rec")
            await pg.wait_for_timeout(1200)
            cz = await pg.evaluate("""() => [document.getElementById('status').textContent, app.model.globals.explode, app.capture.recBtn.textContent, app.capture.recording,
                JSON.stringify(app.viewer.getCameraState()) === window.__cam || [window.__cam, JSON.stringify(app.viewer.getCameraState())], app.viewer.renderer.domElement.clientWidth > 0]""")
            check("Cancel by %s: status 'Recording canceled.', no download, explode value and view restored, button back" % how,
                  "Recording canceled." in cz[0] and cz[1] == 0.4 and cz[2] == "Record GIF" and not cz[3] and cz[4] and not dls, [cz, dls])
        await pg.evaluate("""() => { app.change('x0', [{kind: 'global', id: '', key: 'explode', value: 0}]); app.setPlaySeconds(3);
            const c = app.capture, set = (el, v) => { el.value = String(v); el.dispatchEvent(new Event('change')); }; set(c.vformat, 'webm'); set(c.vfps, 60); set(c.vscale, 1); }""")

        # --- layout: tabs. Left: Parts | Groups | Callouts | BOM. Right: Part | Explode | Display | Camera | Section | Output.
        left_tabs = await pg.evaluate("[...document.querySelectorAll('#left .tab')].map(t => t.textContent)")
        right_tabs = await pg.evaluate("[...document.querySelectorAll('#right .tab')].map(t => t.textContent)")
        check("left tabs are Parts | Groups | Callouts | BOM", left_tabs == ["Parts", "Groups", "Callouts", "BOM"], left_tabs)
        check("right tabs are Part | Explode | Display | Camera | Section | Output", right_tabs == ["Part", "Explode", "Display", "Camera", "Section", "Output"], right_tabs)
        await pg.evaluate("""() => { const m = app.model, ids = m.parts.map(p => p.id);
            app.stack.clear();
            app.change('setup', [{kind: 'part', id: ids[5], key: 'explodeStep', value: 2}, {kind: 'part', id: ids[6], key: 'explodeDir', value: 'dist'},
              {kind: 'part', id: ids[6], key: 'explodeDist', value: -78.0037}, {kind: 'part', id: ids[7], key: 'explodeStep', value: 1}, {kind: 'part', id: ids[8], key: 'offset', value: 12.34}]);
            app.setBom('show', {show: true}); }""")

        # --- Explode tab: the explode value follows the toolbar, Speed sets app.playSeconds, the sequence table is in step order
        await pg.evaluate("app.showTab('explode')")
        await pg.wait_for_timeout(200)
        await pg.fill("#explodePanel .numfield input >> nth=0", "40")
        await pg.keyboard.press("Enter")
        await pg.wait_for_timeout(100)
        xs = await pg.evaluate("[app.model.globals.explode, document.getElementById('explode').value, document.getElementById('explodeNum').value]")
        check("Explode tab: % field sets the explode value and the toolbar follows", abs(xs[0] - 0.4) < 1e-9 and xs[1] == "40" and xs[2] == "40", xs)
        await pg.evaluate("""() => { const e = document.getElementById('explode'); e.value = 70; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }""")
        await pg.wait_for_timeout(100)
        xs = await pg.evaluate("[document.querySelector('#explodePanel [data-role=explode-slider]').value, document.querySelector('#explodePanel .numfield input').value]")
        check("Explode tab: slider and % field follow the toolbar slider", xs == ["70", "70"], xs)
        await pg.fill("#explodePanel [data-role=speed] input", "5")
        await pg.keyboard.press("Enter")
        ps = await pg.evaluate("[app.playSeconds, localStorage.getItem('sev.playSpeed')]")
        check("Explode tab: Speed field sets app.playSeconds, one motion (kept per browser)", ps == [5, "5"], ps)
        await pg.fill("#explodePanel [data-role=speed] input", "3")
        await pg.keyboard.press("Enter")
        await pg.wait_for_timeout(100)
        await pg.evaluate("app.change('e0', [{kind: 'global', id: '', key: 'explode', value: 0}]); app.selection.clear()")
        await pg.wait_for_timeout(150)
        seq = await pg.evaluate("""() => { const m = app.model;
            const units = new Set(m.parts.map(p => m.unitOf(p)));
            const want = [...units].filter(u => u.explodeDir !== 'auto' || u.explodeDist != null || (u.explodeStep || 0) > 0 || Math.abs(u.offset) > 1e-9)
              .sort((a, b) => (a.explodeStep || 0) - (b.explodeStep || 0) || a.name.localeCompare(b.name)).map(u => u.id);
            const rows = [...document.querySelectorAll('#explodePanel .seq-row')];
            return {want, got: rows.map(r => r.dataset.unit), steps: rows.map(r => r.querySelector('.numfield input').value), n: want.length}; }""")
        check("Explode tab: sequence table lists the moved units in step order (step shown from 1)",
              seq["got"] == seq["want"] and seq["n"] >= 3 and seq["steps"] == sorted(seq["steps"]) and seq["steps"][0] == "1" and seq["steps"][-1] == "3", seq)
        first_id = seq["got"][1]
        await pg.locator("#explodePanel .seq-row .name").nth(1).click()
        await pg.wait_for_timeout(150)
        sel = await pg.evaluate("[...app.selection.ids]")
        check("Explode tab: click a sequence row selects its unit (row highlighted)", sel == [first_id] and await pg.evaluate("document.querySelectorAll('#explodePanel .seq-row.selected').length") == 1, [sel, first_id, seq["got"]])
        await pg.evaluate("app.selection.clear()")
        await pg.wait_for_timeout(150)
        n0 = await pg.evaluate("app.stack.undoList.length")
        await pg.locator("#explodePanel .seq-row").nth(0).locator(".nf-btn").nth(1).click()
        await pg.wait_for_timeout(150)
        st2 = await pg.evaluate(f"[app.model.unitOf(app.model.partById.get('{seq['got'][0]}')).explodeStep, app.stack.undoList.length - {n0}]")
        check("Explode tab: step [+] in a row sets the step (stored from 0) in one undo step", st2 == [1, 1], st2)
        await pg.evaluate("app.stack.undo()")
        # step 0 typed in a row: clamps to step 1 (stored 0), nothing breaks
        r1 = seq["got"][-1]
        row_in = pg.locator(f"#explodePanel .seq-row[data-unit='{r1}'] .numfield input").first
        await row_in.fill("0")
        await pg.keyboard.press("Enter")
        await pg.wait_for_timeout(150)
        z = await pg.evaluate(f"""() => {{ const u = app.model.unitOf(app.model.partById.get('{r1}')); const e = app.model.globals.explode;
            const t = app.model.explodeT(u); return [u.explodeStep, e, isFinite(t) && t >= 0, app.model.explodeSteps(),
              document.querySelectorAll('#explodePanel .seq-row').length]; }}""")
        check("Explode tab: typing step 0 in a row stores step 0 (shown 1), no negative value, explode stays finite",
              z[0] == 0 and z[2] and z[3] >= 1, z)
        await pg.evaluate("app.stack.undo()")
        await pg.wait_for_timeout(150)
        # no inner scroll box; Video box above Sequence; selection filters the rows
        lay = await pg.evaluate("""() => { const l = document.querySelector('#explodePanel .seq-list'), cs = getComputedStyle(l);
            const fs = [...document.querySelectorAll('#explodePanel fieldset')].map(f => f.querySelector('legend').textContent.split(' (')[0]);
            return {ov: cs.overflowY, mh: cs.maxHeight, fs, all: l.children.length, rows: l.querySelectorAll('.seq-row').length}; }""")
        check("Explode tab: Sequence has no inner scroll box and comes after the Video box",
              lay["ov"] in ("visible", "clip") and lay["mh"] == "none" and lay["fs"].index("Sequence") > lay["fs"].index("Video"), lay)
        await pg.evaluate(f"app.selection.set(['{r1}'], '{r1}')")
        await pg.wait_for_timeout(200)
        flt = await pg.evaluate("""() => ({rows: document.querySelectorAll('#explodePanel .seq-row').length, note: !!document.querySelector('#explodePanel [data-role=seq-filter]'),
            legend: document.querySelector('#explodePanel [data-role=sequence] legend').textContent})""")
        check("Explode tab: with a selection only the rows of the selected units show (with a note)",
              flt["rows"] == 1 and flt["note"] and "1 of %d" % lay["rows"] in flt["legend"], [flt, lay["rows"]])
        await pg.evaluate("app.selection.clear()")
        await pg.wait_for_timeout(200)
        check("Explode tab: clearing the selection shows all rows again",
              await pg.evaluate("document.querySelectorAll('#explodePanel .seq-row').length") == lay["rows"])
        check("Explode tab: Video box with the record button is here, not in the Output tab",
              await pg.is_visible("#explodePanel button:has-text('Record WebM')") and await pg.locator("#capture button:has-text('Record WebM')").count() == 0)

        # --- Part tab: Step shown from 1 (of N), numbers rounded for display, different values show the placeholder and typing sets all
        ids9 = await pg.evaluate("app.model.parts.map(p => p.id)")
        await pg.evaluate(f"app.showTab('part'); app.clearCallout(); app.selection.set(['{ids9[6]}'], '{ids9[6]}')")
        await pg.wait_for_timeout(200)
        pv = await pg.evaluate("""() => [...document.querySelectorAll('#props .field')].map(f => [f.querySelector('label').textContent, (f.querySelector('input[type=text]') || {}).value, f.textContent])
            .filter(x => ['Distance', 'Step', 'Offset'].includes(x[0]))""")
        check("Part tab: Distance -78.0037 shows rounded to the 0.1 mm grid (-78); the model keeps full precision",
              any(x[0] == "Distance" and x[1] == "-78" for x in pv), pv)
        check("Part tab: explode step is shown from 1 as 'Step 1 of 3'", any(x[0] == "Step" and x[1] == "1" and "of 3" in x[2] for x in pv), pv)
        nu0 = await pg.evaluate("app.stack.undoList.length")
        await pg.locator("#props .field:has(label:text-is('Distance')) input[type=text]").focus()
        await pg.evaluate("document.activeElement.blur()")
        check("focus and leave a rounded field changes nothing (no undo step, full precision kept)",
              await pg.evaluate(f"[app.model.partById.get('{ids9[6]}').explodeDist, app.stack.undoList.length]") == [-78.0037, nu0])
        # step 0 typed in the Part tab: clamps to step 1 (stored 0)
        await pg.evaluate(f"app.selection.set(['{ids9[5]}'], '{ids9[5]}')")
        await pg.wait_for_timeout(200)
        s5 = await pg.evaluate(f"app.model.partById.get('{ids9[5]}').explodeStep")
        await pg.fill("#props .field:has(label:text-is('Step')) input[type=text]", "0")
        await pg.keyboard.press("Enter")
        await pg.wait_for_timeout(150)
        s5b = await pg.evaluate(f"""() => [app.model.partById.get('{ids9[5]}').explodeStep,
            [...document.querySelectorAll('#props .field')].find(f => f.querySelector('label').textContent === 'Step').querySelector('input[type=text]').value]""")
        check("Part tab: typing step 0 stores step 0 (shown 1), not -1", s5 == 2 and s5b == [0, "1"], [s5, s5b])
        await pg.evaluate("app.stack.undo()")
        await pg.evaluate(f"app.selection.set(['{ids9[8]}', '{ids9[0]}'], '{ids9[0]}')")
        await pg.wait_for_timeout(200)
        mv = await pg.evaluate("[document.querySelector('#props [data-role=offset] input').value, document.querySelector('#props [data-role=offset] input').placeholder]")
        check("multi-selection: different offsets show empty with the placeholder (em dash)", mv == ["", "—"], mv)
        await pg.fill("#props [data-role=offset] input", "5")
        await pg.keyboard.press("Enter")
        await pg.wait_for_timeout(100)
        check("multi-selection: typing a value sets all selected parts",
              await pg.evaluate(f"[app.model.partById.get('{ids9[8]}').offset, app.model.partById.get('{ids9[0]}').offset]") == [5, 5])
        await pg.evaluate("app.stack.undo()")
        await pg.evaluate("app.selection.clear()")

        # --- every left and right tab at 1280x720 and 1366x768: no clipping, no horizontal overflow
        await pg.evaluate("""() => { app.viewer.setView('iso'); const m = app.model; app.selection.set(m.parts.slice(2, 4).map(p => p.id));
            if (!m.globals.callouts.length) app.addCalloutsForVisible('part'); app.selectCallout(m.globals.callouts[0].id); }""")
        for (vw, vh) in [(1280, 720), (1366, 768)]:
            await pg.set_viewport_size({"width": vw, "height": vh})
            await pg.wait_for_timeout(250)
            bad_all = {}
            for tab in ["parts", "groups", "callouts", "bom", "part", "explode", "display", "camera", "section", "output"]:
                await pg.evaluate("t => app.showTab(t)", tab)
                await pg.wait_for_timeout(150)
                r = await pg.evaluate("""(tab) => { const page = document.getElementById('tab-' + tab), q = page.getBoundingClientRect(), bad = [];
                    const pane = page.parentElement.getBoundingClientRect();
                    for (const e of page.querySelectorAll('*')) {
                      if (e.closest('.tree') || e.tagName === 'OPTION') continue;
                      const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
                      if (r.right > q.right + 1.5 || r.left < q.left - 1.5) bad.push('out:' + e.tagName + '.' + e.className);
                      if ((e.tagName === 'INPUT' && /text|search/.test(e.type) || e.tagName === 'SELECT') && e.scrollWidth > e.clientWidth + 1) bad.push('clip:' + e.tagName + '.' + (e.value || '').slice(0, 14));
                      if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) bad.push('btn:' + e.textContent);
                    }
                    const tabs = [...page.parentElement.querySelectorAll('.tab')].map(t => t.getBoundingClientRect());
                    if (tabs.some(t => t.right > pane.right + 1 || t.left < pane.left - 1)) bad.push('tabbar');
                    return {sw: page.scrollWidth, cw: page.clientWidth, w: Math.round(q.width), bad: bad.slice(0, 4)}; }""", tab)
                if r["sw"] > r["cw"] or r["bad"]:
                    bad_all[tab] = r
            check("no clipping or horizontal overflow in any left or right tab at %dx%d" % (vw, vh), not bad_all, bad_all)
        await pg.set_viewport_size({"width": 1366, "height": 768})
        await pg.evaluate("app.clearCallout(); app.selection.clear(); app.showTab('parts'); app.showTab('part')")

        # --- fieldset fold: click the legend; the state stays after a reload (per browser); default open
        pg2 = await ctx.new_page()
        await pg2.goto(BASE + "index.html")
        await pg2.wait_for_function("window.app")
        await pg2.evaluate("app.showTab('display')")
        await pg2.wait_for_timeout(200)
        open0 = await pg2.evaluate("document.querySelectorAll('#right fieldset.folded').length")
        await pg2.locator("#tab-display legend:has-text('Edges')").click()
        f1 = await pg2.evaluate("""() => { const fs = [...document.querySelectorAll('#tab-display fieldset')].find(f => f.querySelector('legend').textContent === 'Edges');
            return [fs.classList.contains('folded'), getComputedStyle(fs.querySelector('.btn-row')).display]; }""")
        check("fieldsets are open by default; a click on the legend folds the box", open0 == 0 and f1 == [True, "none"], [open0, f1])
        await pg2.reload()
        await pg2.wait_for_function("window.app")
        await pg2.wait_for_timeout(300)
        f2 = await pg2.evaluate("""() => { const fs = [...document.querySelectorAll('#tab-display fieldset')].find(f => f.querySelector('legend').textContent === 'Edges');
            return [app.tab, fs.classList.contains('folded'), fs.querySelector('legend').getAttribute('aria-expanded')]; }""")
        check("fieldset fold state persists after a reload", f2 == ["display", True, "false"], f2)
        await pg2.locator("#tab-display legend:has-text('Edges')").click()
        check("a second click opens the box again (state saved)", await pg2.evaluate("document.querySelectorAll('#right fieldset.folded').length") == 0
              and "Edges" not in (await pg2.evaluate("localStorage.getItem('sev.fold')")))
        await pg2.close()
        await pg.bring_to_front()

        # --- cancel a load: the old model stays
        await pg.evaluate("""async () => { const buf = await (await fetch('samples/stress_201.step')).arrayBuffer(); app.stack.clear(); app._loadBuffer(buf, 'stress_201.step'); }""")
        await pg.click("#btnCancelLoad")
        await pg.wait_for_timeout(1500)
        check("cancel load keeps the old model", await pg.evaluate("app.model.fileName === 'sample_assembly.step' && document.getElementById('progress').hidden"))

        # --- close model
        await pg.evaluate("app.closeModel()")
        check("File > Close empties the window", await pg.evaluate("app.model === null && app.viewer.meshes.size === 0 && document.querySelectorAll('.trow').length === 0")
              and await pg.is_visible("#dropHint .big"))

        # --- 200-part assembly with edges: load + render time
        await pg.evaluate("""async () => { const buf = await (await fetch('samples/stress_201.step')).arrayBuffer(); app._loadBuffer(buf, 'stress_201.step'); }""")
        await pg.wait_for_function("app.model && app.model.fileName === 'stress_201.step'", timeout=120000)
        await pg.wait_for_timeout(400)
        perf = await pg.evaluate("""() => { const v = app.viewer; const tt = []; for (let i=0;i<20;i++){ v.camera.position.x += 1; const s=performance.now(); v.render(); v.renderer.getContext().finish(); tt.push(performance.now()-s);}
            const pk = []; const r = v.renderer.domElement.getBoundingClientRect(); for (let i=0;i<10;i++){ const s=performance.now(); v.pick(r.left + r.width/2, r.top + r.height/2); pk.push(performance.now()-s);}
            pk.sort((a, b) => a - b); tt.sort((a, b) => a - b);
            return {parts: app.model.parts.length, msRender: tt[10], msPick: pk[5]}; }""")
        check("200-part assembly loads", perf["parts"] == 201, perf)
        print("   software GL (no GPU), median: %.1f ms per frame with edges, %.1f ms per pick" % (perf["msRender"], perf["msPick"]))

        # --- SpaceMouse: fake device through the report handler
        await pg.evaluate("app.selection.set([])")
        await pg.click("[data-tab=camera]")
        await pg.wait_for_selector("[data-role=sm-connect]")
        check("SpaceMouse box in the Camera tab", await pg.is_visible("[data-role=sm-connect]") and "Not connected" in (await pg.inner_text("[data-role=sm-status]"))
              or "SpaceMouse needs" in (await pg.inner_text("[data-role=sm-status]")))
        def rep(*v):
            return list(struct.pack("<%dh" % len(v), *v))
        cam = """() => { const c = app.viewer.camera, q = c.quaternion, t = app.viewer.controls.target;
            const R = new c.position.constructor(1, 0, 0).applyQuaternion(q), D = new c.position.constructor(0, 0, -1).applyQuaternion(q);
            return {p: c.position.toArray(), t: t.toArray(), R: R.toArray(), D: D.toArray(), zoom: app.viewer.orthoCam.zoom}; }"""
        await pg.evaluate("app.spacemouse.set({speed: 1, rotate: true, panzoom: true, dominant: false, invert: [false,false,false,false,false,false], button1: 'fit', button2: 'iso', raw: false})")
        undo0 = await pg.evaluate("app.stack.undoList.length")
        c0 = await pg.evaluate(cam)
        await pg.evaluate("b => { app.spacemouse._feed(1, b); app.spacemouse._tick(0.1); app.spacemouse._tick(0.1); }", rep(300, 0, 0))
        c1 = await pg.evaluate(cam)
        mv = [a - b for a, b in zip(c1["p"], c0["p"])]
        tv = [a - b for a, b in zip(c1["t"], c0["t"])]
        dr = sum(a * b for a, b in zip(mv, c0["R"]))
        check("SpaceMouse: push right moves the model right (camera left), target moves along", dr < 0 and max(abs(a - b) for a, b in zip(mv, tv)) < 1e-6, [dr, mv, tv])
        await pg.evaluate("app.spacemouse.set({invert: [true,false,false,false,false,false]})")
        await pg.evaluate("() => { app.spacemouse._tick(0.1); app.spacemouse._tick(0.1); }")
        c2 = await pg.evaluate(cam)
        check("SpaceMouse: invert Move X flips the direction", sum((a - b) * r for a, b, r in zip(c2["p"], c1["p"], c0["R"])) > 0)
        await pg.evaluate("app.spacemouse.set({invert: [false,false,false,false,false,false]})")
        await pg.evaluate("b => { app.spacemouse._feed(1, b); for (let i = 0; i < 12; i++) app.spacemouse._tick(0.05); }", rep(0, 0, 0))
        c3 = await pg.evaluate(cam)
        await pg.evaluate("() => app.spacemouse._tick(0.05)")
        check("SpaceMouse: zero report stops the motion", await pg.evaluate(cam) == c3 and not await pg.evaluate("app.spacemouse._moving()"))
        await pg.evaluate("b => { app.spacemouse._feed(2, b); for (let i = 0; i < 4; i++) app.spacemouse._tick(0.1); }", rep(0, 0, 300))
        c4 = await pg.evaluate(cam)
        check("SpaceMouse: rotation report turns the view", sum(a * b for a, b in zip(c4["D"], c3["D"])) < 0.999, c4["D"])
        await pg.evaluate("b => { app.spacemouse._feed(2, b); app.spacemouse._feed(1, [0,0,0,0,0,0]); }", rep(0, 0, 0))
        zc = await pg.evaluate("b => { app.spacemouse._feed(1, b); app.spacemouse._tick(0.2); return app.viewer.camera.position.distanceTo(app.viewer.controls.target); }", rep(0, 300, 0))
        d0 = float(sum((a - b) ** 2 for a, b in zip(c4["p"], c4["t"])) ** 0.5)
        check("SpaceMouse: pull zooms in (perspective)", zc < d0, [zc, d0])
        await pg.evaluate("b => app.spacemouse._feed(1, b)", rep(0, 0, 0))
        await pg.evaluate("app.viewer.setOptions({projection: 'ortho'})")
        z0 = (await pg.evaluate(cam))["zoom"]
        await pg.evaluate("b => { app.spacemouse._feed(1, b); app.spacemouse._tick(0.2); app.spacemouse._feed(1, [0,0,0,0,0,0]); }", rep(0, 300, 0))
        check("SpaceMouse: pull zooms in (orthographic)", (await pg.evaluate(cam))["zoom"] > z0)
        await pg.evaluate("app.viewer.setOptions({projection: 'persp'})")
        # the frame loop moves the camera on its own while the cap is pushed, and idles after
        a0 = await pg.evaluate(cam)
        await pg.evaluate("b => app.spacemouse._feed(1, b)", rep(300, 0, 0))
        await pg.wait_for_timeout(300)
        a1 = await pg.evaluate(cam)
        await pg.evaluate("b => app.spacemouse._feed(1, b)", rep(0, 0, 0))
        await pg.wait_for_timeout(500)
        a2 = await pg.evaluate(cam)
        await pg.wait_for_timeout(150)
        check("SpaceMouse: the frame loop moves the camera, then idles", a1["p"] != a0["p"] and a2 == await pg.evaluate(cam))
        await pg.evaluate("app.viewer.setView('top'); app.spacemouse._feed(1, [0,0,0,0,0,0]); app.spacemouse.stop()")
        await pg.evaluate("b => { app.spacemouse._feed(1, b); app.spacemouse._tick(0.1); app.spacemouse._feed(1, [0,0,0,0,0,0]); app.spacemouse.stop(); }", rep(300, 0, 0))
        await pg.evaluate("app.spacemouse._feed(3, [1, 0, 0, 0])")
        fit = await pg.evaluate("""() => { const t = app.viewer.controls.target, c = app.viewer._bounds(null).center; return t.distanceTo(c); }""")
        check("SpaceMouse: button 1 runs Fit", fit < 1e-6, fit)
        await pg.evaluate("app.spacemouse._feed(3, [0, 0, 0, 0]); app.spacemouse._feed(3, [2, 0, 0, 0])")
        iso = await pg.evaluate("(() => { const d = app.viewer.viewDir(); return [d.x, d.y, d.z]; })()")
        check("SpaceMouse: button 2 runs Iso", abs(abs(iso[0]) - abs(iso[1])) < 1e-3 and abs(iso[2]) > 0.3, iso)
        check("SpaceMouse: no new undo steps", await pg.evaluate("app.stack.undoList.length") == undo0)
        # --- SpaceMouse: wheel events from 3DxWare are ignored while the cap moves
        await pg.evaluate("app.spacemouse.stop(); app.spacemouse.set({speed: 20, ignoreWheel: true}); app.viewer.setOptions({projection: 'persp'}); app.viewer.fit()")
        await pg.wait_for_timeout(400)
        dist = "() => app.viewer.camera.position.distanceTo(app.viewer.controls.target)"
        wheel = "() => { const c = app.viewer.renderer.domElement, r = c.getBoundingClientRect(); c.dispatchEvent(new WheelEvent('wheel', {deltaY: -300, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true})); }"
        w0 = await pg.evaluate(dist)
        await pg.evaluate("b => app.spacemouse._feed(1, b)", rep(0, 0, 200))
        await pg.evaluate(wheel)
        await pg.wait_for_timeout(50)
        check("SpaceMouse: a wheel event is ignored while the cap moves", abs(await pg.evaluate(dist) - w0) < 1e-9, [await pg.evaluate(dist), w0])
        await pg.evaluate("b => app.spacemouse._feed(1, b)", rep(0, 0, 0))
        await pg.wait_for_timeout(500)
        await pg.evaluate(wheel)
        await pg.wait_for_timeout(100)
        check("SpaceMouse: the wheel zooms again when the cap is at rest", await pg.evaluate(dist) < w0 - 1e-6, [await pg.evaluate(dist), w0])
        await pg.evaluate("app.spacemouse.set({ignoreWheel: false})")
        await pg.evaluate("b => app.spacemouse._feed(1, b)", rep(0, 0, 200))
        w1 = await pg.evaluate(dist)
        await pg.evaluate(wheel)
        await pg.wait_for_timeout(50)
        check("SpaceMouse: with the option off the wheel still works", await pg.evaluate(dist) < w1 - 1e-6)
        await pg.evaluate("app.spacemouse.set({ignoreWheel: true}); app.spacemouse.stop()")
        # combined zoom and rotation: smooth path (no single-tick spikes)
        await pg.evaluate("app.viewer.fit()")
        path = await pg.evaluate("""() => {
          const sm = app.spacemouse, v = app.viewer, out = [], rp = (...a) => Array.from(new Uint8Array(new Int16Array(a).buffer)); sm.stop();
          let pd = v.camera.position.distanceTo(v.controls.target), pdir = v.camera.getWorldDirection(new v.camera.position.constructor());
          for (let i = 0; i < 80; i++) {
            if (i === 0) { sm._feed(1, [0, 0, 0, 0, 0, 0]); }
            const k = i < 60 ? 1 : 0;
            sm._feed(1, rp(0, 300 * k, 0)); sm._feed(2, rp(0, 0, 250 * k));
            sm._tick(0.016 + (i % 3) * 0.008);
            const d = v.camera.position.distanceTo(v.controls.target), dir = v.camera.getWorldDirection(new v.camera.position.constructor());
            out.push([Math.abs(Math.log(d / pd)), Math.acos(Math.min(1, dir.dot(pdir)))]); pd = d; pdir = dir;
          }
          sm.stop(); return out; }""")
        mz = max(p[0] for p in path); ma = max(p[1] for p in path)
        check("SpaceMouse: zoom and rotation together move smoothly (no spikes)", mz < 0.41 and ma < 0.36 and path[0][1] < 0.7 * ma and path[10][0] > 0 and path[10][1] > 0
              and max(abs(path[i][1] - path[i - 1][1]) for i in range(1, 60)) < 0.2, [mz, ma])
        # the default speed is 20 (fresh browser context)
        ctx3 = await b.new_context(viewport={"width": 1366, "height": 768})
        pg5 = await ctx3.new_page()
        await pg5.goto(BASE + "index.html")
        await pg5.wait_for_function("window.app")
        await pg5.click("[data-tab=camera]")
        shown = await pg5.evaluate("document.querySelector('[data-role=sm-speed]').value")
        check("SpaceMouse: default Speed is 20", await pg5.evaluate("app.spacemouse.settings.speed") == 20 and shown == "20", shown)
        await ctx3.close()
        # settings: persist after a reload
        await pg.evaluate("app.spacemouse.set({speed: 2.5, rotate: false, dominant: true, invert: [false,true,false,false,false,true], button1: 'top', button2: 'none', raw: true})")
        await pg.evaluate("app.spacemouse._feed(1, [1,0,2,0,3,0])")
        check("SpaceMouse: raw values shown", "Move 1 2 3" in (await pg.inner_text("[data-role=sm-rawtext]")) and await pg.is_visible("[data-role=sm-rawtext]"), await pg.evaluate("document.querySelector('[data-role=sm-rawtext]').outerHTML"))
        pg3 = await ctx.new_page()
        pg3.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg3.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
        await pg3.goto(BASE + "index.html")
        await pg3.wait_for_function("window.app")
        await pg3.click("[data-tab=camera]")
        st = await pg3.evaluate("app.spacemouse.settings")
        check("SpaceMouse: settings persist after a reload", st["speed"] == 2.5 and st["rotate"] is False and st["dominant"] is True and st["invert"] == [False, True, False, False, False, True]
              and st["button1"] == "top" and st["button2"] == "none" and st["raw"] is True, st)
        ui = await pg3.evaluate("[document.querySelector('[data-role=sm-button1]').value, document.querySelector('[data-role=sm-inv1]').checked, document.querySelector('[data-role=sm-rawtext]:not([type])') ? 1 : 0]")
        check("SpaceMouse: the controls show the saved values", ui[0] == "top" and ui[1] is True, ui)
        await pg3.close()
        # a browser without WebHID: the note shows
        ctx2 = await b.new_context(viewport={"width": 1366, "height": 768})
        await ctx2.add_init_script("Object.defineProperty(navigator, 'hid', {value: undefined, configurable: true})")
        pg4 = await ctx2.new_page()
        pg4.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
        await pg4.goto(BASE + "index.html")
        await pg4.wait_for_function("window.app")
        await pg4.click("[data-tab=camera]")
        check("SpaceMouse: without WebHID the note shows and Connect is off",
              "SpaceMouse needs Chrome or Edge (WebHID)." in (await pg4.inner_text("[data-role=sm-status]")) and await pg4.is_disabled("[data-role=sm-connect]"))
        await ctx2.close()
        await pg.evaluate("app.spacemouse.set({speed: 1, rotate: true, dominant: false, invert: [false,false,false,false,false,false], button1: 'fit', button2: 'iso', raw: false})")

        # --- axis indicator: six half-axes draw without error and put ink in the corner
        tri = await pg.evaluate("""() => { const a = app.annotations, cv = document.createElement('canvas');
            cv.width = a.canvas.width; cv.height = a.canvas.height; const g = cv.getContext('2d');
            a._drawTriad(g, 1); const d = g.getImageData(0, 0, cv.width, cv.height).data; let n = 0;
            for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; }""")
        check("axis indicator draws six half-axes", tri > 200, tri)

        check("no console errors", len([e for e in errs if "GPU stall" not in e]) == 0, errs[:5])
        await b.close()
    ok = sum(1 for _, o in RESULTS if o)
    print("\n%d/%d checks passed (screenshots in %s)" % (ok, len(RESULTS), TMP))
    return 0 if ok == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
