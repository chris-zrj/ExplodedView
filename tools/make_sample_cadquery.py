#!/usr/bin/env python3
"""Optional: make the sample assembly with CadQuery.

    pip install cadquery
    python tools/make_sample_cadquery.py

Writes samples/sample_assembly_cq.step. The committed sample
(samples/sample_assembly.step) is made by tools/make_sample.py, which needs
only the standard library. Both have the same parts and layout.
Note: this script was not run in the build environment (CadQuery was not
available there).
"""
from pathlib import Path

import cadquery as cq

OUT = Path(__file__).resolve().parent.parent / "samples" / "sample_assembly_cq.step"
HOLES = [(-80, -40), (80, -40), (80, 40), (-80, 40)]


def plate(t):
    wp = cq.Workplane("XY").box(200, 120, t, centered=(True, True, False))
    wp = wp.faces(">Z").workplane().pushPoints(HOLES).hole(11)
    return wp.faces(">Z").workplane().hole(21)


def main():
    steel = cq.Color(0.62, 0.64, 0.68)
    bolt = (cq.Workplane("XY").circle(5).extrude(90)
            .faces(">Z").workplane().polygon(6, 16 / 0.866).extrude(7))
    washer = cq.Workplane("XY").circle(10).circle(5.4).extrude(2.5)
    nut = cq.Workplane("XY").polygon(6, 16 / 0.866).circle(5).extrude(8)
    spacer = cq.Workplane("XY").circle(9).circle(5.5).extrude(50)
    shaft = (cq.Workplane("XY").circle(10).extrude(50)
             .faces(">Z").workplane().circle(16).extrude(8)
             .faces(">Z").workplane().circle(10).extrude(82))

    frame = cq.Assembly(name="frame")
    frame.add(plate(10), name="base_plate", color=cq.Color(0.2, 0.4, 0.75))
    frame.add(plate(8), name="top_plate", loc=cq.Location((0, 0, 60)), color=cq.Color(0.85, 0.45, 0.15))
    fasteners = cq.Assembly(name="fasteners")
    for i, (x, y) in enumerate(HOLES, 1):
        frame.add(spacer, name="spacer_%d" % i, loc=cq.Location((x, y, 10)), color=cq.Color(0.25, 0.65, 0.35))
        fasteners.add(bolt, name="bolt_%d" % i, loc=cq.Location((x, y, -19.5), (0, 0, 1), 15 * (i - 1)), color=steel)
        fasteners.add(washer, name="washer_%d" % i, loc=cq.Location((x, y, 68)), color=cq.Color(0.8, 0.78, 0.55))
        fasteners.add(nut, name="nut_%d" % i, loc=cq.Location((x, y, -8)), color=cq.Color(0.35, 0.35, 0.38))
    root = cq.Assembly(name="sample_assembly")
    root.add(frame, name="frame")
    root.add(fasteners, name="fasteners")
    root.add(shaft, name="shaft", loc=cq.Location((0, 0, -30)), color=cq.Color(0.7, 0.15, 0.2))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    root.save(str(OUT), exportType="STEP")
    print("Wrote", OUT)


if __name__ == "__main__":
    main()
