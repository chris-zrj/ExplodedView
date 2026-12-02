#!/usr/bin/env python3
"""Make a desktop shortcut that starts the viewer with one click and no console.

    python tools/make_shortcut.py

Windows: "STEP Explode Viewer.lnk" on the desktop (runs pythonw.exe run.py).
macOS:   "STEP Explode Viewer.app" in ~/Applications and on the desktop.
Linux:   step-explode-viewer.desktop in the app menu and on the desktop.
Standard library only. Run it again if you move the folder.
"""
import os
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUN = ROOT / "run.py"
NAME = "STEP Explode Viewer"


def windows():
    exe = Path(sys.executable)
    pyw = exe.with_name("pythonw.exe")
    if not pyw.exists():
        pyw = exe  # fallback: a console shows
    ps = (
        "$d=[Environment]::GetFolderPath('Desktop');"
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d '%s.lnk'));"
        "$s.TargetPath='%s';$s.Arguments='\"%s\"';$s.WorkingDirectory='%s';"
        "$s.IconLocation='%s';$s.Description='Open STEP assemblies and make exploded views';$s.Save();"
        "Write-Output (Join-Path $d '%s.lnk')"
    ) % (NAME, pyw, RUN, ROOT, ROOT / "web" / "icon.ico", NAME)
    out = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                         capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip() or "PowerShell failed")
    return [out.stdout.strip()]


def macos():
    made = []
    py = shutil.which("python3") or sys.executable
    icns = mac_icon()
    for base in (Path.home() / "Applications", Path.home() / "Desktop"):
        if not base.is_dir():
            continue
        app = base / (NAME + ".app")
        macos_dir = app / "Contents" / "MacOS"
        macos_dir.mkdir(parents=True, exist_ok=True)
        launcher = macos_dir / "launch"
        # Start the viewer in the background and end at once: the launcher is not a window
        # app, so if it kept running the Dock icon would bounce until macOS gives up.
        launcher.write_text(
            '#!/bin/sh\n'
            'cd "%s" || exit 1\n'
            'nohup "%s" "%s" >/dev/null 2>&1 &\n'
            'exit 0\n' % (ROOT, py, RUN))
        launcher.chmod(launcher.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        res = app / "Contents" / "Resources"
        icon_key = ""
        if icns:
            res.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(icns, res / "icon.icns")
            icon_key = "<key>CFBundleIconFile</key><string>icon</string>\n"
        # LSUIElement: a helper without its own Dock icon (the app shows in the browser).
        (app / "Contents" / "Info.plist").write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
            '<plist version="1.0"><dict>\n'
            '<key>CFBundleName</key><string>%s</string>\n'
            '<key>CFBundleDisplayName</key><string>%s</string>\n'
            '<key>CFBundleExecutable</key><string>launch</string>\n'
            '<key>CFBundleIdentifier</key><string>local.step-explode-viewer</string>\n'
            '<key>CFBundlePackageType</key><string>APPL</string>\n'
            '<key>CFBundleVersion</key><string>2</string>\n'
            '<key>LSUIElement</key><true/>\n'
            '%s'
            '</dict></plist>\n' % (NAME, NAME, icon_key))
        # Tell macOS that the app changed (it caches Info.plist and icons).
        lsreg = ("/System/Library/Frameworks/CoreServices.framework/Frameworks/"
                 "LaunchServices.framework/Support/lsregister")
        if os.path.exists(lsreg):
            subprocess.run([lsreg, "-f", str(app)], capture_output=True)
        os.utime(app, None)
        made.append(str(app))
    return made


def mac_icon():
    """Make an .icns from the app icon with macOS iconutil. Returns its path or None."""
    if not shutil.which("iconutil"):
        return None
    sys.path.insert(0, str(ROOT / "tools"))
    try:
        import make_icon
        tmp = Path(tempfile.mkdtemp())
        iconset = tmp / "icon.iconset"
        iconset.mkdir()
        for size in (16, 32, 128, 256, 512):
            (iconset / ("icon_%dx%d.png" % (size, size))).write_bytes(make_icon.png(make_icon.draw(size)))
            (iconset / ("icon_%dx%d@2x.png" % (size, size))).write_bytes(make_icon.png(make_icon.draw(size * 2)))
        out = tmp / "icon.icns"
        r = subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out)], capture_output=True)
        return out if r.returncode == 0 and out.exists() else None
    except Exception:
        return None


def linux():
    entry = (
        "[Desktop Entry]\nType=Application\nName=%s\nComment=Open STEP assemblies and make exploded views\n"
        'Exec="%s" "%s"\nIcon=%s\nTerminal=false\nCategories=Graphics;Engineering;\n'
    ) % (NAME, sys.executable, RUN, ROOT / "web" / "icon.png")
    made = []
    apps = Path.home() / ".local" / "share" / "applications"
    targets = [apps / "step-explode-viewer.desktop"]
    desk = Path(os.environ.get("XDG_DESKTOP_DIR", Path.home() / "Desktop"))
    if desk.is_dir():
        targets.append(desk / "step-explode-viewer.desktop")
    for t in targets:
        t.parent.mkdir(parents=True, exist_ok=True)
        t.write_text(entry)
        t.chmod(0o755)
        # GNOME: mark the desktop file as trusted (no error if not possible).
        subprocess.run(["gio", "set", str(t), "metadata::trusted", "true"], capture_output=True) if shutil.which("gio") else None
        made.append(str(t))
    return made


def main():
    if sys.platform.startswith("win"):
        made = windows()
    elif sys.platform == "darwin":
        made = macos()
    else:
        made = linux()
    for m in made:
        print("Made:", m)
    print("Double-click the shortcut to start the viewer (no console window).")


if __name__ == "__main__":
    main()
