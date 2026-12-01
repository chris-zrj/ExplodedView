#!/usr/bin/env python3
"""Make a big test assembly (default 200 bodies) for the speed test.

    python tools/make_stress.py [count] [out.step]

Standard library only. Uses the STEP writer from make_sample.py.
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_sample as ms  # noqa: E402


def main():
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 200
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / "samples" / "stress_%d.step" % count
    w = ms.Writer()
    app = w.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes');")
    w.add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,%s);" % app)
    pctx = w.add("PRODUCT_CONTEXT('',%s,'mechanical');" % app)
    pdctx = w.add("PRODUCT_DEFINITION_CONTEXT('part definition',%s,'design');" % app)
    mm = w.add("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );")
    rad = w.add("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );")
    sr = w.add("( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() );")
    unc = w.add("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),%s,'distance_accuracy_value','confusion accuracy');" % mm)
    ctx = w.add("( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((%s)) "
                "GLOBAL_UNIT_ASSIGNED_CONTEXT((%s,%s,%s)) REPRESENTATION_CONTEXT('Context3D','3D Context') );" % (unc, mm, rad, sr))
    styled = []

    def product(name):
        p = w.add("PRODUCT('%s','%s','',(%s));" % (name, name, pctx))
        pdf = w.add("PRODUCT_DEFINITION_FORMATION('','',%s);" % p)
        pd = w.add("PRODUCT_DEFINITION('design','',%s,%s);" % (pdf, pdctx))
        return pd, w.add("PRODUCT_DEFINITION_SHAPE('','',%s);" % pd)

    def part(name, segs, rgb, holes=()):
        pd, pds = product(name)
        brep = ms.solid(w, name, segs, holes)
        origin = w.axis((0, 0, 0))
        rep = w.add("ADVANCED_BREP_SHAPE_REPRESENTATION('%s',(%s,%s),%s);" % (name, origin, brep, ctx))
        w.add("SHAPE_DEFINITION_REPRESENTATION(%s,%s);" % (pds, rep))
        col = w.add("COLOUR_RGB('',%s,%s,%s);" % tuple(ms.fnum(c) for c in rgb))
        fas = w.add("FILL_AREA_STYLE('',(%s));" % w.add("FILL_AREA_STYLE_COLOUR('',%s);" % col))
        sss = w.add("SURFACE_SIDE_STYLE('',(%s));" % w.add("SURFACE_STYLE_FILL_AREA(%s);" % fas))
        psa = w.add("PRESENTATION_STYLE_ASSIGNMENT((%s));" % w.add("SURFACE_STYLE_USAGE(.BOTH.,%s);" % sss))
        styled.append(w.add("STYLED_ITEM('color',(%s),%s);" % (psa, brep)))
        return {"pd": pd, "rep": rep, "origin": origin}

    # 10 bolt lengths (unique shapes), one nut shape, one plate.
    n_pairs = max(1, (count - 1) // 2)
    side = math.ceil(math.sqrt(n_pairs))
    pitch = 30.0
    plate = part("plate", [(ms.rect(side * pitch + 20, side * pitch + 20), 0, 10)], (0.3, 0.45, 0.7))
    bolts = [part("bolt_L%d" % (40 + 5 * k), [(ms.circle(5), 0, 40 + 5 * k), (ms.hexagon(16), 40 + 5 * k, 47 + 5 * k)], (0.65, 0.66, 0.7))
             for k in range(10)]
    nut = part("nut", [(ms.hexagon(16), 0, 8)], (0.35, 0.35, 0.38), holes=[ms.circle(5)])

    pd_root, pds_root = product("stress_assembly")
    origin_root = w.axis((0, 0, 0))
    inst = [(plate, "plate", (0, 0, 0))]
    x0 = -(side - 1) * pitch / 2
    for i in range(n_pairs):
        x, y = x0 + (i % side) * pitch, x0 + (i // side) * pitch
        k = i % 10
        inst.append((bolts[k], "bolt_%d" % (i + 1), (x, y, 10 - (40 + 5 * k) + 40)))
        inst.append((nut, "nut_%d" % (i + 1), (x, y, -8)))
    plcs = [w.axis(pos) for _, _, pos in inst]
    rep_root = w.add("SHAPE_REPRESENTATION('root',(%s),%s);" % (",".join([origin_root] + plcs), ctx))
    w.add("SHAPE_DEFINITION_REPRESENTATION(%s,%s);" % (pds_root, rep_root))
    for n, ((child, name, _), plc) in enumerate(zip(inst, plcs)):
        nauo = w.add("NEXT_ASSEMBLY_USAGE_OCCURRENCE('N%d','%s','',%s,%s,$);" % (n, name, pd_root, child["pd"]))
        pds = w.add("PRODUCT_DEFINITION_SHAPE('','',%s);" % nauo)
        idt = w.add("ITEM_DEFINED_TRANSFORMATION('','',%s,%s);" % (child["origin"], plc))
        rr = w.add("( REPRESENTATION_RELATIONSHIP('','',%s,%s) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(%s) "
                   "SHAPE_REPRESENTATION_RELATIONSHIP() );" % (child["rep"], rep_root, idt))
        w.add("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(%s,%s);" % (rr, pds))
    w.add("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(%s),%s);" % (",".join(styled), ctx))
    head = ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION(('stress test'),'2;1');",
            "FILE_NAME('%s','2026-12-01T00:00:00',(''),(''),'','','');" % out.name,
            "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", "ENDSEC;", "DATA;"]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(head + ["#%d = %s" % (i + 1, t) for i, t in enumerate(w.lines)] + ["ENDSEC;", "END-ISO-10303-21;", ""]), encoding="ascii")
    print("Wrote", out, "with", len(inst), "bodies")


if __name__ == "__main__":
    main()
