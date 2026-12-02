# Double-click this file (Windows) to start the viewer with no console window.
# It runs run.py with pythonw. Output goes to step-explode-viewer.log in the temp folder.
import runpy
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here))
sys.argv = [str(here / "run.py")] + sys.argv[1:]
runpy.run_path(str(here / "run.py"), run_name="__main__")
