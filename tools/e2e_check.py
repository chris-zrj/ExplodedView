#!/usr/bin/env python3
"""Developer check (not needed to run the app): end-to-end acceptance tests in Chrome.

Needs: pip install playwright (and Chrome or Chromium).
    python run.py --no-browser --no-timeout --port 8765
    python tools/e2e_check.py [http://127.0.0.1:8765/]
Set CHROME=/path/to/chrome to use a given browser.
"""
import os, tempfile
import asyncio, json, sys, struct
from playwright.async_api import async_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/"
TMP = tempfile.mkdtemp()
OK = []
def check(name, cond, info=""):
    OK.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (("  " + str(info)) if info != "" else ""))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME") or None,
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = await b.new_context(viewport={"width":1366,"height":768}, accept_downloads=True)
        await ctx.grant_permissions(["clipboard-read","clipboard-write"], origin=BASE[:-1])
        pg = await ctx.new_page()
        errs=[]
        pg.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        pg.on("pageerror", lambda e: errs.append("pageerror: "+str(e)))
        await pg.goto(BASE+"index.html")
        await pg.wait_for_function("window.app")

        # --- bad file -> clear error
        await pg.set_input_files("#fileInput", files=[{"name":"bad.step","mimeType":"application/octet-stream","buffer":b"hello world, not a step file"}])
        await pg.wait_for_selector("#errorBox:not([hidden])", timeout=20000)
        check("bad file shows an error", "not a STEP" in (await pg.inner_text("#errorText")), await pg.inner_text("#errorText"))
        await pg.click("#btnErrClose")

        # --- load via drag and drop (DataTransfer with a File)
        await pg.evaluate("""async () => {
          const buf = await (await fetch('samples/sample_assembly.step')).arrayBuffer();
          const dt = new DataTransfer(); dt.items.add(new File([buf], 'sample_assembly.step'));
          window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt}));
          window.dispatchEvent(new DragEvent('drop', {dataTransfer: dt}));
        }""")
        await pg.wait_for_function("app.model && app.model.parts.length > 0", timeout=60000)
        await pg.wait_for_timeout(500)
        n = await pg.evaluate("[app.model.parts.length, document.querySelectorAll('.trow.part').length, app.viewer.modelRoot.children.length, app.model.geometries.length]")
        check("drop: all bodies in list and 3D (>=12)", n[0] >= 12 and n[0]==n[1]==n[2], n)
        st = await pg.inner_text("#status")
        check("status bar shows units and part count", "mm" in st and "19 parts" in st, st.replace("\n"," | "))
        check("drop overlay hidden after drop", await pg.is_hidden("#dropOverlay"))

        # --- drag a part with the mouse
        await pg.evaluate("app.viewer.setView('front')")
        await pg.wait_for_timeout(200)
        info = await pg.evaluate("""() => {
          const m = app.model, p = m.parts.find(q => q.name === 'top_plate');
          const v = app.viewer, THREE_V = v.camera.position.constructor;
          const c = new THREE_V(p.center[0]+60, p.center[1], p.center[2]).project(v.camera);
          const r = v.renderer.domElement.getBoundingClientRect();
          return {id: p.id, x: r.left + (c.x+1)/2*r.width, y: r.top + (1-c.y)/2*r.height, dir: m.axisOf(p).dir};
        }""")
        await pg.mouse.move(info["x"], info["y"]); await pg.mouse.down()
        for k in range(1, 11): await pg.mouse.move(info["x"] + 3*k, info["y"] - 6*k)
        await pg.mouse.up()
        await pg.wait_for_timeout(200)
        d = await pg.evaluate("""(id) => { const m = app.model, p = m.partById.get(id), mesh = app.viewer.meshes.get(id);
          const disp = [mesh.position.x-p.pos[0], mesh.position.y-p.pos[1], mesh.position.z-p.pos[2]];
          const dir = m.axisOf(p).dir; const c = [disp[1]*dir[2]-disp[2]*dir[1], disp[2]*dir[0]-disp[0]*dir[2], disp[0]*dir[1]-disp[1]*dir[0]];
          return {offset: p.offset, off_axis: Math.hypot(...c), sel: [...app.selection.ids], undo: app.stack.undoList.length, dir}; }""", info["id"])
        check("drag moves the part", abs(d["offset"]) > 1, d)
        check("drag keeps the part on its axis", d["off_axis"] < 1e-6, d["off_axis"])
        check("drag selected the part and made one undo step", d["sel"] == [info["id"]] and d["undo"] == 1)
        await pg.screenshot(path=TMP + "/a_drag.png")

        # --- click in 3D selects the list row
        sel_row = await pg.evaluate("document.querySelector('.trow.part.selected')?.dataset.id")
        check("3D selection highlights the list row", sel_row == info["id"])

        # --- explode + move others, then reset one + reset all
        await pg.evaluate("""() => { const e = document.getElementById('explode'); e.value = 80;
          e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }""")
        ids = await pg.evaluate("app.model.parts.map(p=>p.id)")
        await pg.evaluate("""() => app.change('test moves', app.model.parts.map((p,i)=>({kind:'part', id:p.id, key:'offset', value: (i%5)*7.3})))""")
        await pg.evaluate(f"app.selection.set(['{ids[3]}'])")
        await pg.click("#btnResetSel")
        one = await pg.evaluate(f"app.model.partById.get('{ids[3]}').offset")
        check("reset one part -> offset 0", one == 0)
        await pg.click("#btnResetAll")
        exact = await pg.evaluate("""() => app.model.parts.every(p => { const m = app.viewer.meshes.get(p.id);
           return m.position.x === p.pos[0] && m.position.y === p.pos[1] && m.position.z === p.pos[2]; })""")
        check("reset all -> exact start position (and explode 0)", exact and await pg.evaluate("app.model.globals.explode") == 0)

        # --- opacity of one part changes only that part
        await pg.evaluate(f"app.selection.set(['{ids[0]}'], '{ids[0]}')")
        await pg.wait_for_timeout(100)
        await pg.evaluate("""() => { const r = document.querySelector('#props input[type=range]'); r.value = 35;
          r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); }""")
        ops = await pg.evaluate("app.model.parts.map(p => [app.viewer.meshes.get(p.id).material.opacity, app.viewer.meshes.get(p.id).material.depthWrite])")
        check("opacity: only one part changes", abs(ops[0][0]-0.35) < 1e-6 and ops[0][1] is False and all(o[0]==1 and o[1] for o in ops[1:]), ops[:3])

        # --- color modes update at once
        before = await pg.evaluate("app.model.parts.map(p => app.viewer.meshes.get(p.id).material.color.getHexString())")
        await pg.select_option("#display select", "part")
        after = await pg.evaluate("app.model.parts.map(p => app.viewer.meshes.get(p.id).material.color.getHexString())")
        check("color mode 'By part' updates all colors", len(set(after)) == len(after) and after != before, len(set(after)))
        for mode in ["axis","single","group","step"]:
            await pg.select_option("#display select", mode)
        sw = await pg.evaluate("document.querySelector('.trow.part .swatch').style.background")
        check("color swatch in list follows the mode", sw != "")

        # --- undo / redo with keyboard
        await pg.evaluate("document.activeElement.blur()")
        cur = await pg.evaluate("[app.model.globals.colorMode, app.model.parts[0].opacity, app.model.globals.explode]")
        await pg.keyboard.press("Control+z")  # color mode back to 'group'
        m1 = await pg.evaluate("app.model.globals.colorMode")
        for _ in range(5): await pg.keyboard.press("Control+z")  # back through color modes + opacity
        o1 = await pg.evaluate("app.model.parts[0].opacity")
        await pg.keyboard.press("Control+Shift+z")
        o2 = await pg.evaluate("app.model.parts[0].opacity")
        check("undo/redo restore the correct states", m1 == "group" and o1 == 1 and abs(o2-0.35)<1e-9, [cur, m1, o1, o2])
        for _ in range(20): await pg.keyboard.press("Control+z")
        allzero = await pg.evaluate("app.model.parts.every(p => p.offset === 0 && p.opacity === 1) && app.model.globals.explode === 0 && !app.stack.canUndo")
        check("undo all returns to the loaded state", allzero)
        for _ in range(20): await pg.keyboard.press("Control+Shift+z")
        check("redo all returns to the last state", await pg.evaluate("app.model.globals.colorMode") == "step" and abs(await pg.evaluate("app.model.parts[0].opacity")-0.35)<1e-9)

        # --- screenshots
        async def shot(scale, transparent):
            await pg.evaluate(f"""async () => {{ const c = app.capture; c.scale.value = '{scale}'; c.transparent.checked = {str(transparent).lower()};
              await c.capture(); }}""")
            return await pg.evaluate("""async () => { const s = app.capture.shots.at(-1); const bm = await createImageBitmap(s.blob);
              const cv = new OffscreenCanvas(bm.width, bm.height); const g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
              const d = g.getImageData(0, 0, bm.width, bm.height).data; let a0 = 0, a255 = 0;
              for (let i = 3; i < d.length; i += 4) { if (d[i] === 0) a0++; else if (d[i] === 255) a255++; }
              const head = new Uint8Array(await s.blob.slice(0, 32).arrayBuffer());
              return {w: s.width, h: s.height, bw: bm.width, bh: bm.height, cw: app.viewer.renderer.domElement.width, ch: app.viewer.renderer.domElement.height,
                a0, a255, colorType: head[25], name: s.name}; }""")
        s1 = await shot(2, True)
        check("2x screenshot = 2 x canvas pixel size", s1["bw"] == 2*s1["cw"] and s1["bh"] == 2*s1["ch"], s1)
        check("transparent screenshot has real alpha (RGBA, alpha 0 present)", s1["colorType"] == 6 and s1["a0"] > 1000 and s1["a255"] > 1000)
        s2 = await shot(1, False)
        check("solid screenshot: no transparent pixels, 1x size", s2["a0"] == 0 and s2["bw"] == s2["cw"], s2)
        import re
        check("file name <model>_<YYYYMMDD-HHMMSS>.png", re.fullmatch(r"sample_assembly_\d{8}-\d{6}\.png", s2["name"]) is not None, s2["name"])
        check("canvas size restored after capture", await pg.evaluate("app.viewer.renderer.domElement.width") == s2["cw"])
        async with pg.expect_download() as dl:
            await pg.click("#btnZip")
        z = await dl.value
        zpath = TMP + "/" + z.suggested_filename; await z.save_as(zpath)
        import zipfile
        check("ZIP has all screenshots", len(zipfile.ZipFile(zpath).namelist()) == 2, zipfile.ZipFile(zpath).namelist())
        try:
            await pg.evaluate("app.capture.shots.at(-1) && navigator.clipboard.write([new ClipboardItem({'image/png': app.capture.shots.at(-1).blob})])")
            check("copy PNG to clipboard", True)
        except Exception as e:
            check("copy PNG to clipboard (headless may block)", False, e)
        await pg.keyboard.press("p")
        await pg.wait_for_timeout(300)
        check("shortcut P captures", await pg.evaluate("app.capture.shots.length") == 3)
        await pg.screenshot(path=TMP + "/a_thumbs.png")

        # --- groups move as one unit
        await pg.evaluate("""() => { const ids = app.model.parts.filter(p => p.name.startsWith('washer') || p.name.startsWith('bolt')).map(p=>p.id);
           app.selection.set(ids); app.createGroup(); }""")
        g = await pg.evaluate("""() => { const g = [...app.model.groups.values()][0];
           app.change('g move', [{kind:'group', id:g.id, key:'offset', value: 25}]);
           const ms = app.model.membersOf(g.id).map(p => { const m = app.viewer.meshes.get(p.id); return [m.position.x-p.pos[0], m.position.y-p.pos[1], m.position.z-p.pos[2]].map(v=>+v.toFixed(6)).join(','); });
           return [app.model.membersOf(g.id).length, new Set(ms).size, ms[0]]; }""")
        check("group of 8 moves as one unit", g[0] == 8 and g[1] == 1, g)

        # --- session round trip through the app
        rt = await pg.evaluate("""() => { const s1 = JSON.stringify(app.saveSession()); app.resetAll(); app.change('x', [{kind:'part', id:app.model.parts[0].id, key:'name', value:'zzz'}]);
            app.loadSession(JSON.parse(s1)); const strip = (t) => { const o = JSON.parse(t); delete o.camera; return JSON.stringify(o); };
            const s2 = JSON.stringify(app.saveSession()); return [strip(s1) === strip(s2), s1.length]; }""")
        check("session save -> change -> load restores everything", rt[0], rt)

        # --- extra features smoke test
        await pg.evaluate("""() => { app.viewer.setOptions({edges: true, labels: true, leaders: true});
           const e = document.getElementById('explode'); e.value = 100; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change'));
           app.selection.set([app.model.parts.find(p=>p.name==='shaft').id]); app.viewer.setView('iso'); }""")
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=TMP + "/a_explode.png")
        await pg.evaluate("app.viewer.setSection({enabled: true, axis: 'y', pos: 0.5}); app.viewer.setGhost(true);")
        await pg.wait_for_timeout(200)
        await pg.screenshot(path=TMP + "/a_section.png")
        await pg.evaluate("app.viewer.setSection({enabled: false}); app.viewer.setGhost(false);")
        # custom axis from a face: click on the top face of the base plate in top view
        await pg.evaluate("app.resetAll(); app.selection.set([app.model.parts.find(p=>p.name==='bolt_M10x90').id]); app.viewer.setView('top'); app.startPick('face')")
        await pg.wait_for_timeout(200)
        pt = await pg.evaluate("""() => { const v = app.viewer, p = app.model.parts.find(q=>q.name==='top_plate');
          const c = new (v.camera.position.constructor)(40, 20, 68).project(v.camera); const r = v.renderer.domElement.getBoundingClientRect();
          return [r.left + (c.x+1)/2*r.width, r.top + (1-c.y)/2*r.height]; }""")
        await pg.mouse.click(pt[0], pt[1])
        ax = await pg.evaluate("(() => { const p = app.model.parts.find(q=>q.name==='bolt_M10x90'); const u = app.model.unitOf(p); return [u.axis.mode, app.model.axisOf(u).dir]; })()")
        check("custom axis from a flat face (plate top -> Z)", ax[0] == 'custom' and abs(abs(ax[1][2]) - 1) < 1e-6, ax)
        await pg.evaluate("app.selection.set([app.model.parts.find(p=>p.name==='washer_M10').id]); app.viewer.setView('iso'); app.startPick('face')")
        await pg.wait_for_timeout(200)
        pt = await pg.evaluate("""() => { const v = app.viewer;
          const c = new (v.camera.position.constructor)(16*Math.cos(-0.6), 16*Math.sin(-0.6), 90).project(v.camera); const r = v.renderer.domElement.getBoundingClientRect();
          return [r.left + (c.x+1)/2*r.width, r.top + (1-c.y)/2*r.height]; }""")
        hit = await pg.evaluate(f"(() => {{ const h = app.viewer.pick({pt[0]}, {pt[1]}); return h && app.model.partById.get(h.partId).name; }})()")
        await pg.mouse.click(pt[0], pt[1])
        ax = await pg.evaluate("(() => { const p = app.model.parts.find(q=>q.name==='washer_M10'); const u = app.model.unitOf(p); return [u.axis.mode, app.model.axisOf(u).dir]; })()")
        check("custom axis from a round face (shaft -> Z)", hit == 'shaft' and ax[0] == 'custom' and abs(abs(ax[1][2]) - 1) < 1e-4, [hit, ax])
        await pg.evaluate("document.documentElement.dataset.theme = 'light'")
        await pg.click("#btnTheme")  # toggles from current
        await pg.wait_for_timeout(200)
        await pg.screenshot(path=TMP + "/a_theme.png")
        # webm (short)
        await pg.evaluate("app.capture.secs.innerHTML = '<option value=1>1</option>'")
        async with pg.expect_download(timeout=20000) as dl2:
            await pg.evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Record')).click()")
        v = await dl2.value
        vp = TMP + "/"+v.suggested_filename; await v.save_as(vp)
        check("WebM recording downloads", vp.endswith(".webm") and os.path.getsize(vp) > 1000, (v.suggested_filename, os.path.getsize(vp)))

        # --- 200-part assembly: load + rotation FPS
        await pg.evaluate("""async () => { const buf = await (await fetch('samples/stress_201.step')).arrayBuffer(); app._loadBuffer(buf, 'stress_201.step'); }""")
        await pg.wait_for_function("app.model && app.model.fileName === 'stress_201.step'", timeout=120000)
        await pg.wait_for_timeout(500)
        perf = await pg.evaluate("""() => new Promise(res => { const v = app.viewer; v.continuous = true; let f = 0; const t0 = performance.now();
          const tick = () => { const t = performance.now() - t0; v.controls.target.set(...app.model.center);
            const a = t/1000; v.camera.position.set(app.model.center[0]+600*Math.cos(a), app.model.center[1]+600*Math.sin(a), 400); v.controls.update(); f++;
            if (t < 3000) requestAnimationFrame(tick); else { v.continuous = false; const r = performance.now(); const tt = []; for (let i=0;i<20;i++){ const s=performance.now(); v.render(); v.renderer.getContext().finish(); tt.push(performance.now()-s);} 
              res({frames: f, fps: f/3, parts: app.model.parts.length, geoms: app.model.geometries.length, msPerRender: tt.reduce((a,b)=>a+b)/tt.length}); } };
          requestAnimationFrame(tick); })""")
        check("200-part assembly loads (parts, unique shapes)", perf["parts"] == 201, perf)
        print("   rotation FPS in headless software GL (no GPU):", round(perf["fps"],1), " ms/render:", round(perf["msPerRender"],1))
        await pg.screenshot(path=TMP + "/a_stress.png")

        check("no console errors", len([e for e in errs if 'GPU stall' not in e]) == 0, errs[:5])
        await b.close()
    print(f"\n{sum(1 for _,o in OK if o)}/{len(OK)} checks passed")
asyncio.run(main())
