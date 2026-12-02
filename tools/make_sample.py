#!/usr/bin/env python3
"""Make samples/sample_assembly.step (AP214, millimetre, 19 bodies).

Standard library only. This writes exact B-rep solids (planes and
cylinders) and an assembly tree with instanced parts and colors.

    python tools/make_sample.py

(tools/make_sample_cadquery.py makes a similar model with CadQuery,
if you have CadQuery.)
"""
import math
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "samples" / "sample_assembly.step"


def fnum(v):
    """STEP real number format."""
    v = float(v)
    if abs(v) < 1e-12:
        v = 0.0
    s = repr(round(v, 9))
    if "e" in s or "E" in s:
        m, e = s.lower().split("e")
        if "." not in m:
            m += "."
        return "%sE%s" % (m, e)
    if "." not in s:
        s += "."
    return s


class Writer:
    """Collects STEP entities and gives them ids."""

    def __init__(self):
        self.lines = []

    def add(self, text):
        self.lines.append(text)
        return "#%d" % len(self.lines)

    # --- geometry helpers ---
    def pt(self, p):
        return self.add("CARTESIAN_POINT('',(%s));" % ",".join(fnum(c) for c in p))

    def dir(self, d):
        n = math.sqrt(sum(c * c for c in d))
        return self.add("DIRECTION('',(%s));" % ",".join(fnum(c / n) for c in d))

    def axis(self, origin, z=(0, 0, 1), x=(1, 0, 0)):
        return self.add("AXIS2_PLACEMENT_3D('',%s,%s,%s);" % (self.pt(origin), self.dir(z), self.dir(x)))

    def vertex(self, p):
        return self.add("VERTEX_POINT('',%s);" % self.pt(p))

    def line_edge(self, v1, p1, v2, p2):
        d = [b - a for a, b in zip(p1, p2)]
        ln = math.sqrt(sum(c * c for c in d))
        vec = self.add("VECTOR('',%s,%s);" % (self.dir(d), fnum(ln)))
        line = self.add("LINE('',%s,%s);" % (self.pt(p1), vec))
        return self.add("EDGE_CURVE('',%s,%s,%s,.T.);" % (v1, v2, line))

    def oe(self, edge, fwd):
        return self.add("ORIENTED_EDGE('',*,*,%s,%s);" % (edge, ".T." if fwd else ".F."))

    def loop(self, oedges):
        return self.add("EDGE_LOOP('',(%s));" % ",".join(oedges))

    def face(self, outer, inners, surface, same_sense=True):
        bounds = [self.add("FACE_OUTER_BOUND('',%s,.T.);" % outer)]
        bounds += [self.add("FACE_BOUND('',%s,.T.);" % lp) for lp in inners]
        return self.add("ADVANCED_FACE('',(%s),%s,%s);" % (",".join(bounds), surface, ".T." if same_sense else ".F."))

    def plane(self, origin, normal, xdir=None):
        if xdir is None:
            xdir = (1, 0, 0) if abs(normal[0]) < 0.9 else (0, 1, 0)
            # make xdir orthogonal to the normal
            dot = sum(a * b for a, b in zip(xdir, normal))
            xdir = [a - dot * b for a, b in zip(xdir, normal)]
        return self.add("PLANE('',%s);" % self.axis(origin, normal, xdir))


class Ring:
    """Closed profile edges at one height. Profile: polygon or circle."""

    def __init__(self, w, prof, z):
        self.prof, self.z = prof, z
        if prof[0] == "circle":
            _, cx, cy, r = prof
            self.p0 = (cx + r, cy, z)
            self.verts = [w.vertex(self.p0)]
            circ = w.add("CIRCLE('',%s,%s);" % (w.axis((cx, cy, z)), fnum(r)))
            self.edges = [w.add("EDGE_CURVE('',%s,%s,%s,.T.);" % (self.verts[0], self.verts[0], circ))]
        else:
            pts = prof[1]
            self.pts = [(x, y, z) for x, y in pts]
            self.verts = [w.vertex(p) for p in self.pts]
            n = len(pts)
            self.edges = [w.line_edge(self.verts[i], self.pts[i], self.verts[(i + 1) % n], self.pts[(i + 1) % n])
                          for i in range(n)]

    def loop_ccw(self, w, ccw):
        """Loop seen from +Z: ccw=True follows the profile, else reversed."""
        if ccw:
            return w.loop([w.oe(e, True) for e in self.edges])
        return w.loop([w.oe(e, False) for e in reversed(self.edges)])


def side_faces(w, bot, top, outward=True):
    """Faces between two rings of the same profile."""
    faces = []
    if bot.prof[0] == "circle":
        _, cx, cy, r = bot.prof
        seam = w.line_edge(bot.verts[0], bot.p0, top.verts[0], top.p0)
        cyl = w.add("CYLINDRICAL_SURFACE('',%s,%s);" % (w.axis((cx, cy, bot.z)), fnum(r)))
        if outward:
            lp = w.loop([w.oe(bot.edges[0], True), w.oe(seam, True), w.oe(top.edges[0], False), w.oe(seam, False)])
        else:
            lp = w.loop([w.oe(seam, True), w.oe(top.edges[0], True), w.oe(seam, False), w.oe(bot.edges[0], False)])
        faces.append(w.face(lp, [], cyl, outward))
        return faces
    n = len(bot.pts)
    vert = [w.line_edge(bot.verts[i], bot.pts[i], top.verts[i], top.pts[i]) for i in range(n)]
    for i in range(n):
        j = (i + 1) % n
        p, q = bot.pts[i], bot.pts[j]
        d = (q[0] - p[0], q[1] - p[1], 0)
        nrm = (d[1], -d[0], 0) if outward else (-d[1], d[0], 0)
        surf = w.plane(p, nrm, d)
        if outward:
            lp = w.loop([w.oe(bot.edges[i], True), w.oe(vert[j], True), w.oe(top.edges[i], False), w.oe(vert[i], False)])
        else:
            lp = w.loop([w.oe(vert[i], True), w.oe(top.edges[i], True), w.oe(vert[j], False), w.oe(bot.edges[i], False)])
        faces.append(w.face(lp, [], surf, True))
    return faces


def solid(w, name, segments, holes=()):
    """Stack of prisms along +Z.

    segments: [(profile, z0, z1)], z1 of one = z0 of the next.
    holes: circle profiles cut through all (single segment only).
    """
    faces = []
    rings = []
    for prof, z0, z1 in segments:
        b = rings[-1][1] if rings and rings[-1][1].prof == prof else Ring(w, prof, z0)
        t = Ring(w, prof, z1)
        rings.append((b, t))
        faces += side_faces(w, b, t, True)
    hole_rings = [(Ring(w, h, segments[0][1]), Ring(w, h, segments[-1][2])) for h in holes]
    for hb, ht in hole_rings:
        faces += side_faces(w, hb, ht, False)
    # bottom cap (normal -Z)
    z0 = segments[0][1]
    faces.append(w.face(rings[0][0].loop_ccw(w, False), [hb.loop_ccw(w, True) for hb, _ in hole_rings],
                        w.plane((0, 0, z0), (0, 0, -1)), True))
    # top cap (normal +Z)
    z1 = segments[-1][2]
    faces.append(w.face(rings[-1][1].loop_ccw(w, True), [ht.loop_ccw(w, False) for _, ht in hole_rings],
                        w.plane((0, 0, z1), (0, 0, 1)), True))
    # joint faces between segments
    for k in range(len(segments) - 1):
        low_top = rings[k][1]
        up_bot = rings[k + 1][0]
        z = segments[k][2]
        low_big = size(segments[k][0]) > size(segments[k + 1][0])
        if low_big:  # exposed face looks up
            faces.append(w.face(low_top.loop_ccw(w, True), [up_bot.loop_ccw(w, False)], w.plane((0, 0, z), (0, 0, 1)), True))
        else:  # exposed face looks down
            faces.append(w.face(up_bot.loop_ccw(w, False), [low_top.loop_ccw(w, True)], w.plane((0, 0, z), (0, 0, -1)), True))
    shell = w.add("CLOSED_SHELL('',(%s));" % ",".join(faces))
    return w.add("MANIFOLD_SOLID_BREP('%s',%s);" % (name, shell))


def size(prof):
    if prof[0] == "circle":
        return prof[3]
    return max(math.hypot(x, y) for x, y in prof[1])


def hexagon(af):
    """Hexagon profile by width across flats."""
    r = af / math.sqrt(3)
    return ("poly", [(r * math.cos(math.radians(30 + 60 * i)), r * math.sin(math.radians(30 + 60 * i))) for i in range(6)])


def rect(w_, h_):
    return ("poly", [(-w_ / 2, -h_ / 2), (w_ / 2, -h_ / 2), (w_ / 2, h_ / 2), (-w_ / 2, h_ / 2)])


def circle(r, cx=0.0, cy=0.0):
    return ("circle", cx, cy, r)


def main():
    w = Writer()
    app = w.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes');")
    w.add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,%s);" % app)
    pctx = w.add("PRODUCT_CONTEXT('',%s,'mechanical');" % app)
    pdctx = w.add("PRODUCT_DEFINITION_CONTEXT('part definition',%s,'design');" % app)
    mm = w.add("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );")
    rad = w.add("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );")
    sr_ = w.add("( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() );")
    unc = w.add("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),%s,'distance_accuracy_value','confusion accuracy');" % mm)
    ctx = w.add("( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((%s)) "
                "GLOBAL_UNIT_ASSIGNED_CONTEXT((%s,%s,%s)) REPRESENTATION_CONTEXT('Context3D','3D Context') );"
                % (unc, mm, rad, sr_))
    styled = []

    def product(name):
        p = w.add("PRODUCT('%s','%s','',(%s));" % (name, name, pctx))
        w.add("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(%s));" % p)
        pdf = w.add("PRODUCT_DEFINITION_FORMATION('','',%s);" % p)
        pd = w.add("PRODUCT_DEFINITION('design','',%s,%s);" % (pdf, pdctx))
        pds = w.add("PRODUCT_DEFINITION_SHAPE('','',%s);" % pd)
        return pd, pds

    def color_style(item, rgb):
        col = w.add("COLOUR_RGB('',%s,%s,%s);" % tuple(fnum(c) for c in rgb))
        fac = w.add("FILL_AREA_STYLE_COLOUR('',%s);" % col)
        fas = w.add("FILL_AREA_STYLE('',(%s));" % fac)
        sfa = w.add("SURFACE_STYLE_FILL_AREA(%s);" % fas)
        sss = w.add("SURFACE_SIDE_STYLE('',(%s));" % sfa)
        ssu = w.add("SURFACE_STYLE_USAGE(.BOTH.,%s);" % sss)
        psa = w.add("PRESENTATION_STYLE_ASSIGNMENT((%s));" % ssu)
        styled.append(w.add("STYLED_ITEM('color',(%s),%s);" % (psa, item)))

    def part(name, segments, rgb, holes=()):
        pd, pds = product(name)
        brep = solid(w, name, segments, holes)
        origin = w.axis((0, 0, 0))
        rep = w.add("ADVANCED_BREP_SHAPE_REPRESENTATION('%s',(%s,%s),%s);" % (name, origin, brep, ctx))
        w.add("SHAPE_DEFINITION_REPRESENTATION(%s,%s);" % (pds, rep))
        color_style(brep, rgb)
        return {"pd": pd, "rep": rep, "origin": origin}

    def assembly(name):
        pd, pds = product(name)
        origin = w.axis((0, 0, 0))
        return {"pd": pd, "pds": pds, "origin": origin, "name": name, "items": [], "inst": []}

    counter = [0]

    def place(parent, child, inst_name, pos, z=(0, 0, 1), x=(1, 0, 0)):
        parent["inst"].append((child, inst_name, pos, z, x))

    def finish(asm):
        """Write the assembly representation and its instance links."""
        placements = [w.axis(pos, z, x) for (_, _, pos, z, x) in asm["inst"]]
        rep = w.add("SHAPE_REPRESENTATION('%s',(%s),%s);" % (asm["name"], ",".join([asm["origin"]] + placements), ctx))
        w.add("SHAPE_DEFINITION_REPRESENTATION(%s,%s);" % (asm["pds"], rep))
        for (child, inst_name, _, _, _), plc in zip(asm["inst"], placements):
            counter[0] += 1
            nauo = w.add("NEXT_ASSEMBLY_USAGE_OCCURRENCE('NAUO%d','%s','',%s,%s,$);" % (counter[0], inst_name, asm["pd"], child["pd"]))
            pds = w.add("PRODUCT_DEFINITION_SHAPE('','',%s);" % nauo)
            idt = w.add("ITEM_DEFINED_TRANSFORMATION('','',%s,%s);" % (child["origin"], plc))
            rr = w.add("( REPRESENTATION_RELATIONSHIP('','',%s,%s) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(%s) "
                       "SHAPE_REPRESENTATION_RELATIONSHIP() );" % (child["rep"], rep, idt))
            w.add("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(%s,%s);" % (rr, pds))
        asm["rep"] = rep
        return asm

    # ---- parts (local coordinates, Z up) ----
    hole_xy = [(-80, -40), (80, -40), (80, 40), (-80, 40)]
    steel = (0.62, 0.64, 0.68)
    zinc = (0.80, 0.78, 0.55)
    base = part("base_plate", [(rect(200, 120), 0, 10)], (0.20, 0.40, 0.75),
                holes=[circle(5.5, x, y) for x, y in hole_xy] + [circle(10.5)])
    top = part("top_plate", [(rect(200, 120), 0, 8)], (0.85, 0.45, 0.15),
               holes=[circle(5.5, x, y) for x, y in hole_xy] + [circle(10.5)])
    spacer = part("spacer_tube", [(circle(9), 0, 50)], (0.25, 0.65, 0.35), holes=[circle(5.5)])
    bolt = part("bolt_M10x90", [(circle(5), 0, 90), (hexagon(16), 90, 97)], steel)
    washer = part("washer_M10", [(circle(10), 0, 2.5)], zinc, holes=[circle(5.4)])
    nut = part("nut_M10", [(hexagon(16), 0, 8)], (0.35, 0.35, 0.38), holes=[circle(5)])
    shaft = part("shaft", [(circle(10), 0, 50), (circle(16), 50, 58), (circle(10), 58, 140)], (0.70, 0.15, 0.20))

    # ---- sub-assemblies ----
    frame = assembly("frame")
    place(frame, base, "base_plate", (0, 0, 0))
    place(frame, top, "top_plate", (0, 0, 60))
    for i, (x, y) in enumerate(hole_xy):
        place(frame, spacer, "spacer_%d" % (i + 1), (x, y, 10))
    finish(frame)

    fasteners = assembly("fasteners")
    for i, (x, y) in enumerate(hole_xy):
        # head sits on the washer; each bolt turns a bit about Z
        a = math.radians(15 * i)
        place(fasteners, bolt, "bolt_%d" % (i + 1), (x, y, 70.5 - 90), (0, 0, 1), (math.cos(a), math.sin(a), 0))
        place(fasteners, washer, "washer_%d" % (i + 1), (x, y, 68))
        place(fasteners, nut, "nut_%d" % (i + 1), (x, y, -8))
    finish(fasteners)

    root = assembly("sample_assembly")
    place(root, frame, "frame", (0, 0, 0))
    place(root, fasteners, "fasteners", (0, 0, 0))
    place(root, shaft, "shaft", (0, 0, -30))
    finish(root)

    w.add("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(%s),%s);" % (",".join(styled), ctx))

    head = [
        "ISO-10303-21;",
        "HEADER;",
        "FILE_DESCRIPTION(('STEP Explode Viewer sample assembly'),'2;1');",
        "FILE_NAME('sample_assembly.step','2026-12-01T00:00:00',('make_sample.py'),(''),'make_sample.py','make_sample.py','');",
        "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
        "ENDSEC;",
        "DATA;",
    ]
    body = ["#%d = %s" % (i + 1, t) for i, t in enumerate(w.lines)]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(head + body + ["ENDSEC;", "END-ISO-10303-21;", ""]), encoding="ascii")
    print("Wrote", OUT, "(%d entities)" % len(w.lines))


if __name__ == "__main__":
    main()
