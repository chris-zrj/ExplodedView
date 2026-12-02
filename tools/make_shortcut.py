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
    for base in (Path.home() / "Applications", Path.home() / "Desktop"):
        if not base.is_dir():
            continue
        app = base / (NAME + ".app")
        macos_dir = app / "Contents" / "MacOS"
        macos_dir.mkdir(parents=True, exist_ok=True)
        launcher = macos_dir / "launch"
        launcher.write_text('#!/bin/sh\ncd "%s"\nexec "%s" "%s" >/dev/null 2>&1\n' % (ROOT, py, RUN))
        launcher.chmod(launcher.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        (app / "Contents" / "Info.plist").write_text(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
            '<plist version="1.0"><dict>\n'
            '<key>CFBundleName</key><string>%s</string>\n'
            '<key>CFBundleExecutable</key><string>launch</string>\n'
            '<key>CFBundleIdentifier</key><string>local.step-explode-viewer</string>\n'
            '<key>CFBundlePackageType</key><string>APPL</string>\n'
            '</dict></plist>\n' % NAME)
        made.append(str(app))
    return made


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
