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

        # --- opacity of one part
        await pg.evaluate(f"app.showTab('part'); app.selection.set(['{ids[0]}'], '{ids[0]}')")
        await pg.wait_for_timeout(100)
        await pg.evaluate("""() => { const r = document.querySelector('#props input[type=range]'); r.value = 35;
          r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); }""")
        ops = await pg.evaluate("app.model.parts.map(p => [app.viewer.meshes.get(p.id).material.opacity, app.viewer.meshes.get(p.id).material.depthWrite])")
        check("opacity: only one part changes (depthWrite off)", abs(ops[0][0] - 0.35) < 1e-6 and ops[0][1] is False and all(o[0] == 1 and o[1] for o in ops[1:]))

        # --- hex color input in the Part tab
        await pg.wait_for_timeout(100)
        hexf = pg.locator("#props .color-field input[type=text]")
        await hexf.fill("#12a")
        await hexf.press("Enter")
        c = await pg.evaluate(f"[app.model.partById.get('{ids[0]}').color, app.viewer.meshes.get('{ids[0]}').material.color.getHexString()]")
        check("hex input sets the part color (#12a -> #1122aa)", c[0] == "#1122aa" and c[1] == "1122aa", c)
        await hexf.fill("#zzzzzz")
        await hexf.press("Enter")
        check("bad hex is refused", await pg.evaluate(f"app.model.partById.get('{ids[0]}').color") == "#1122aa" and "bad" in (await hexf.get_attribute("class") or ""))

        # --- color modes update at once
        async def mode(v):
            await pg.evaluate(f"app.change('Color mode', [{{kind:'global', id:'', key:'colorMode', value:'{v}'}}])")
        before = await pg.evaluate("app.model.parts.map(p => app.viewer.meshes.get(p.id).material.color.getHexString())")
        await mode("part")
        after = await pg.evaluate("app.model.parts.map(p => app.viewer.meshes.get(p.id).material.color.getHexString())")
        check("color mode 'By part' updates colors", len(set(after[1:])) == len(after) - 1 and after != before)
        for m in ["axis", "single", "group", "step"]:
            await mode(m)

        # --- painted group: only the members change color, in step mode
        await pg.evaluate("""() => { const ids = app.model.parts.filter(p => /bolt|washer/.test(p.name)).map(p=>p.id); app.selection.set(ids); app.createGroup(); }""")
        await pg.wait_for_timeout(100)
        gh = pg.locator("#groupList .color-field input[type=text]").first
        await gh.fill("#00cc44")
        await gh.press("Enter")
        cols = await pg.evaluate("""() => app.model.parts.map(p => [p.name, app.viewer.meshes.get(p.id).material.color.getHexString(), p.stepColor])""")
        members = [c for c in cols if re.match(r"(bolt|washer)", c[0])]
        others = [c for c in cols if not re.match(r"(bolt|washer)", c[0]) and c[0] != 'base_plate']
        check("group color (hex) paints only its 8 members", len(members) == 8 and all(c[1] == "00cc44" for c in members)
              and all(c[1] != "00cc44" for c in others))

        # --- undo / redo with keyboard
        await pg.evaluate("document.activeElement.blur()")
        await pg.keyboard.press("Control+z")
        un = await pg.evaluate("[...app.model.groups.values()][0].paint")
        await pg.keyboard.press("Control+Shift+z")
        re_ = await pg.evaluate("[...app.model.groups.values()][0].paint")
        check("undo/redo (group paint)", un is False and re_ is True, [un, re_])
        for _ in range(40):
            await pg.keyboard.press("Control+z")
        check("undo all returns to the loaded state",
              await pg.evaluate("app.model.parts.every(p => p.offset === 0 && p.opacity === 1 && p.color === null) && app.model.groups.size === 0 && !app.stack.canUndo"))
        for _ in range(40):
            await pg.keyboard.press("Control+Shift+z")
        check("redo all returns to the last state", await pg.evaluate("app.model.groups.size === 1 && app.model.parts[0].color === '#1122aa'"))

        # --- labels: show, drag, anchor drag, edit text
        await pg.evaluate("app.viewer.setView('iso'); app.selection.clear()")
        shaft = await pg.evaluate("app.model.parts.find(p=>p.name==='shaft').id")
        await pg.evaluate(f"app.markLabels(['{shaft}'], true)")
        await pg.wait_for_timeout(200)
        it = await pg.evaluate(f"(() => {{ const it = app.annotations.items.find(i => i.partId === '{shaft}'); const r = app.viewer.renderer.domElement.getBoundingClientRect(); return it && [r.left + it.x + it.w/2, r.top + it.y + it.h/2, it.dx, it.dy]; }})()")
        check("label shows for a marked part", it is not None)
        await pg.mouse.move(it[0], it[1]); await pg.mouse.down()
        for k in range(1, 9):
            await pg.mouse.move(it[0] + 5 * k, it[1] + 4 * k)
        await pg.mouse.up()
        lab = await pg.evaluate(f"app.model.partById.get('{shaft}').label")
        cam_same = await pg.evaluate("app.stack.undoList.at(-1).label")
        check("drag a label moves only the label (one undo step)", abs(lab["dx"] - (it[2] + 40)) < 1.5 and abs(lab["dy"] - (it[3] + 32)) < 1.5 and cam_same == "Move label", [lab["dx"], lab["dy"], cam_same])
        # anchor drag: the part is selected now (click on label selects); drag the anchor square onto the top plate area of the shaft
        anc = await pg.evaluate(f"(() => {{ const it = app.annotations.items.find(i => i.partId === '{shaft}'); const r = app.viewer.renderer.domElement.getBoundingClientRect(); return [r.left + it.ax, r.top + it.ay]; }})()")
        sel_now = await pg.evaluate("[...app.selection.ids]")
        target = await pg.evaluate(f"(() => {{ const p = app.model.partById.get('{shaft}'); return ({scr})([p.center[0], p.center[1] - 9.9, p.center[2] + 40]); }})()")
        await pg.mouse.move(*anc); await pg.mouse.down()
        for k in range(1, 11):
            await pg.mouse.move(anc[0] + (target[0] - anc[0]) * k / 10, anc[1] + (target[1] - anc[1]) * k / 10)
        await pg.mouse.up()
        lab2 = await pg.evaluate(f"app.model.partById.get('{shaft}').label")
        check("drag the anchor puts it on the part surface", sel_now == [shaft] and lab2["anchor"] is not None, lab2["anchor"])
        await pg.mouse.dblclick(it[0] + 40, it[1] + 32)
        await pg.wait_for_selector("textarea.label-edit")
        await pg.fill("textarea.label-edit", "Main shaft\nØ20")
        await pg.keyboard.press("Enter")
        txt = await pg.evaluate(f"app.model.partById.get('{shaft}').label.text")
        check("double-click edits the label text (2 lines)", txt == "Main shaft\nØ20", txt)

        # --- screenshots (labels are in the PNG)
        async def shot(scale, transparent, labels=True):
            await pg.evaluate(f"""async () => {{ const c = app.capture; c.scale.value = '{scale}'; c.transparent.checked = {str(transparent).lower()};
              c.labels.checked = {str(labels).lower()}; await c.capture(); }}""")
            return await pg.evaluate("""async () => { const s = app.capture.shots.at(-1); const bm = await createImageBitmap(s.blob);
              const cv = new OffscreenCanvas(bm.width, bm.height); const g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
              const d = g.getImageData(0, 0, bm.width, bm.height).data; let a0 = 0, a255 = 0;
              for (let i = 3; i < d.length; i += 4) { if (d[i] === 0) a0++; else if (d[i] === 255) a255++; }
              const it = app.annotations.items[0]; const k = bm.width / app.viewer.renderer.domElement.clientWidth;
              const lx = Math.round((it.x + 2) * k), ly = Math.round((it.y + it.h / 2) * k); const li = (ly * bm.width + lx) * 4;
              const head = new Uint8Array(await s.blob.slice(0, 32).arrayBuffer());
              return {bw: bm.width, bh: bm.height, cw: app.viewer.renderer.domElement.width, ch: app.viewer.renderer.domElement.height,
                a0, a255, colorType: head[25], name: s.name, labelPx: [d[li], d[li+1], d[li+2], d[li+3]]}; }""")
        s1 = await shot(2, True)
        check("2x screenshot = 2 x canvas pixel size", s1["bw"] == 2 * s1["cw"] and s1["bh"] == 2 * s1["ch"], [s1["bw"], s1["cw"]])
        check("transparent screenshot has real alpha", s1["colorType"] == 6 and s1["a0"] > 1000 and s1["a255"] > 1000)
        check("label box is in the screenshot (white fill)", s1["labelPx"][:3] == [255, 255, 255] and s1["labelPx"][3] == 255, s1["labelPx"])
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

        # --- extra features smoke
        await pg.evaluate("app.setViewOption({edges: true, supersample: true}); app.applyTheme('dark');")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(TMP, "dark.png"))
        await pg.evaluate("app.setViewOption({supersample: false}); app.applyTheme('classic');")
        rt = await pg.evaluate("""() => { const strip = (o) => { o = JSON.parse(JSON.stringify(o)); delete o.camera; return JSON.stringify(o); };
            const s1 = app.saveSession(); app.resetSession(); const mid = strip(app.saveSession());
            app.loadSession(JSON.parse(JSON.stringify(s1))); return [strip(s1) === strip(app.saveSession()), mid !== strip(s1)]; }""")
        check("reset session, then load session restores everything (labels, section, groups)", rt[0] and rt[1], rt)
        await pg.evaluate("app.capture.secs.innerHTML = '<option value=1>1</option>'")
        async with pg.expect_download(timeout=20000) as dl2:
            await pg.evaluate("app.capture.record()")
        v = await dl2.value
        vp = os.path.join(TMP, v.suggested_filename)
        await v.save_as(vp)
        check("WebM recording downloads", vp.endswith(".webm") and os.path.getsize(vp) > 1000)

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

        check("no console errors", len([e for e in errs if "GPU stall" not in e]) == 0, errs[:5])
        await b.close()
    ok = sum(1 for _, o in RESULTS if o)
    print("\n%d/%d checks passed (screenshots in %s)" % (ok, len(RESULTS), TMP))
    return 0 if ok == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
