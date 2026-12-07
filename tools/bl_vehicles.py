"""
bl_vehicles.py — procedural auto-rickshaw + commuter motorbike, headless Blender. METHODS §20.

  blender -b --factory-startup -P tools/bl_vehicles.py -- assets_src/vehicles [D:/abs/preview_prefix]

Everything is built from four mesh generators (no hand modelling, no textures):
  loft(sections)   rounded-rectangle (superellipse) cross-sections bridged along the forward axis
                   -> body tubs, nose cowl, fuel tank, seats, muffler
  lathe(profile)   a 2D (radius, axial) profile revolved around the wheel axle -> tyres (with tread),
                   rims, hubs, headlamp buckets, mudguards (partial revolve)
  tube(points)     a circle swept along a polyline -> frame, handlebars, forks, exhaust pipe, spokes
  rbox(...)        bevelled box -> plates, panels, engine covers
plus FONT curves converted to mesh for the fictional "CHAKRA" brand and plates.

Conventions: Blender x = right side of the vehicle, -y = forward, z = up, metres.
The glTF exporter turns that into three.js +z forward / +y up (same as the characters and the cow).
Each vehicle exports as one GLB with nodes:
  body       every static part joined, one primitive per material
  wheel_*    one node per wheel, origin on the axle centre, so the runtime can spin it about local X.
Material names are the runtime contract (src/vehicles.js): paint (tinted per vehicle), canopy (auto,
tinted), chrome, alu, steel, rubber, plastic, vinyl, glass, lamp, lamp_red, lamp_amber, plate, ink.
"""
import bpy, bmesh, sys, os, math
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = os.path.abspath(argv[0] if argv else "assets_src/vehicles")
PREVIEW = argv[1] if len(argv) > 1 else None
os.makedirs(OUT_DIR, exist_ok=True)


def P(x, f, u):
    """(side, forward, up) -> Blender vector. Keeps all the numbers below in 'vehicle' terms."""
    return Vector((x, -f, u))


def reset():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)
    for c in list(bpy.data.curves):
        bpy.data.curves.remove(c)


# ------------------------------------------------------------------ materials
MATS = {}


def material(name, color, metal=0.0, rough=0.5, coat=0.0, coat_rough=0.05, emit=None, emit_strength=0.0, alpha=1.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = coat_rough
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    b.inputs["Alpha"].default_value = alpha
    m.diffuse_color = (*color, 1)  # workbench preview colour
    MATS[name] = m
    return m


def make_materials():
    MATS.clear()
    # paint/canopy are white so the runtime can tint them (material.color / instanceColor multiply)
    material("paint", (0.8, 0.8, 0.8), rough=0.32, coat=1.0, coat_rough=0.04)
    material("canopy", (0.8, 0.8, 0.8), rough=0.75)            # vinyl/canvas hood, tinted at runtime
    material("chrome", (0.92, 0.92, 0.92), metal=1.0, rough=0.12)
    material("alu", (0.62, 0.62, 0.6), metal=1.0, rough=0.42)  # engine castings
    material("steel", (0.45, 0.46, 0.47), metal=0.7, rough=0.38)  # pressed-steel rims, frame bits
    material("rubber", (0.022, 0.022, 0.022), rough=0.92)
    material("plastic", (0.03, 0.03, 0.032), rough=0.55)        # black plastic / black frame paint
    material("vinyl", (0.05, 0.035, 0.03), rough=0.48)          # seats
    material("glass", (0.55, 0.62, 0.64), rough=0.04, alpha=0.32)
    material("lamp", (0.95, 0.93, 0.85), rough=0.08, emit=(1.0, 0.95, 0.8), emit_strength=0.6)
    material("lamp_red", (0.6, 0.03, 0.02), rough=0.15, emit=(1.0, 0.05, 0.02), emit_strength=0.4)
    material("lamp_amber", (0.85, 0.42, 0.02), rough=0.15, emit=(1.0, 0.5, 0.0), emit_strength=0.3)
    material("plate", (0.85, 0.66, 0.05), rough=0.45)           # commercial plates are yellow
    material("plate_w", (0.85, 0.85, 0.83), rough=0.45)          # private plates are white
    material("ink", (0.015, 0.015, 0.015), rough=0.5)


# ------------------------------------------------------------------ object helpers
def obj_from_bm(name, bm, mat, smooth=True, sharp_deg=38):
    """bmesh -> object with one material; faces smooth, edges sharper than sharp_deg marked sharp."""
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = smooth
    if smooth:
        lim = math.radians(sharp_deg)
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0) > lim:
                e.smooth = False
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(MATS[mat] if isinstance(mat, str) else mat)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def superellipse(hw, hh, n, ex):
    pts = []
    for i in range(n):
        a = 2 * math.pi * (i + 0.5) / n
        c, s = math.cos(a), math.sin(a)
        pts.append((hw * math.copysign(abs(c) ** (2 / ex), c), hh * math.copysign(abs(s) ** (2 / ex), s)))
    return pts


def loft(name, secs, mat, n=28, ex=3.2, smooth=True, sharp_deg=50):
    """secs: list of (f, u, hw, hh[, ex[, x]]) cross-sections, ordered along the forward axis.
    Superellipse exponent ex: 2 = ellipse, 4+ = rounded box. Ends are closed with a fan."""
    bm = bmesh.new()
    rings = []
    for s in secs:
        f, u, hw, hh = s[:4]
        e = s[4] if len(s) > 4 else ex
        x0 = s[5] if len(s) > 5 else 0.0
        if hw < 1e-4 or hh < 1e-4:
            rings.append([bm.verts.new(P(x0, f, u))])
            continue
        rings.append([bm.verts.new(P(x0 + x, f, u + y)) for x, y in superellipse(hw, hh, n, e)])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[j], b[i]))
            elif len(b) == 1:
                bm.faces.new((a[i], a[j], b[0]))
            else:
                bm.faces.new((a[i], a[j], b[j], b[i]))
    for r in (rings[0], rings[-1]):
        if len(r) > 1:
            c = bm.verts.new(sum((v.co for v in r), Vector()) / len(r))
            for i in range(n):
                bm.faces.new((r[i], r[(i + 1) % n], c))
    return obj_from_bm(name, bm, mat, smooth, sharp_deg)


def lathe(name, profile, mat, seg=32, a0=0.0, a1=2 * math.pi, closed=True, tread=None, smooth=True, sharp_deg=40):
    """Revolve a (radius, axial) profile around the local X axis (the axle).
    closed: the profile is a closed loop. a0..a1 < 2pi gives an arc (mudguards) with end caps.
    tread: (amount, profile indices) — alternate segments pushed out to make visible tyre tread."""
    full = abs(a1 - a0 - 2 * math.pi) < 1e-6
    bm = bmesh.new()
    nseg = seg if full else seg + 1
    rings = []
    for k in range(nseg):
        a = a0 + (a1 - a0) * k / seg
        ring = []
        for idx, (r, ax) in enumerate(profile):
            rr = r
            if tread and idx in tread[1] and k % 2 == 0:
                rr += tread[0]
            ring.append(bm.verts.new((ax, rr * math.cos(a), rr * math.sin(a))))
        rings.append(ring)
    m = len(profile)
    pairs = list(zip(rings, rings[1:])) + ([(rings[-1], rings[0])] if full else [])
    for A, B in pairs:
        for i in range(m if closed else m - 1):
            j = (i + 1) % m
            try:
                bm.faces.new((A[i], A[j], B[j], B[i]))
            except ValueError:
                pass
    if not full and closed:
        for r in (rings[0], rings[-1]):
            try:
                bm.faces.new(r)
            except ValueError:
                pass
    return obj_from_bm(name, bm, mat, smooth, sharp_deg)


def tube(name, pts, r, mat, n=10, cap=True, smooth=True):
    """Circle swept along a polyline of P() points (parallel-transported frame, no twist)."""
    bm = bmesh.new()
    pts = [Vector(p) for p in pts]
    rad = r if isinstance(r, (list, tuple)) else [r] * len(pts)
    prev_n = None
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if prev_n is None:
            ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
            nrm = t.cross(ref).normalized()
        else:
            nrm = (prev_n - t * prev_n.dot(t)).normalized()
        prev_n = nrm
        bnm = t.cross(nrm)
        rings.append([bm.verts.new(p + (nrm * math.cos(2 * math.pi * k / n) + bnm * math.sin(2 * math.pi * k / n)) * rad[i]) for k in range(n)])
    for A, B in zip(rings, rings[1:]):
        for k in range(n):
            bm.faces.new((A[k], A[(k + 1) % n], B[(k + 1) % n], B[k]))
    if cap:
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1])
    return obj_from_bm(name, bm, mat, smooth, 60)


def rbox(name, center, size, mat, bevel=0.01, seg=2, rot=None):
    """Bevelled box. center = P(), size = (x, forward, up). rot = (rx, ry, rz) Euler in radians."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((size[0], size[1], size[2])), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    if rot:
        bmesh.ops.rotate(bm, verts=bm.verts, cent=Vector(), matrix=Matrix.Rotation(rot[0], 3, 'X') @ Matrix.Rotation(rot[1], 3, 'Y') @ Matrix.Rotation(rot[2], 3, 'Z'))
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return obj_from_bm(name, bm, mat, True, 40)


def text(name, s, mat, size, loc, rot, extrude=0.002):
    """FONT curve -> mesh. The text lies in its local XY plane facing +Z before rot."""
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = s
    cu.size = size
    cu.extrude = extrude
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.resolution_u = 2
    o = bpy.data.objects.new(name + "_c", cu)
    bpy.context.scene.collection.objects.link(o)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    bpy.data.objects.remove(o)
    me.materials.clear()
    me.materials.append(MATS[mat])
    t = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(t)
    t.location = loc
    t.rotation_euler = rot
    for poly in me.polygons:
        poly.use_smooth = False
    return t


def place(o, loc):
    o.location = loc
    return o


def mirror_x(o, name=None):
    """Copy of an object mirrored across the vehicle centre plane (x -> -x), normals fixed."""
    me = o.data.copy()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(o.location) @ o.rotation_euler.to_matrix().to_4x4(), verts=bm.verts)
    bmesh.ops.scale(bm, vec=Vector((-1, 1, 1)), verts=bm.verts)
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    c = bpy.data.objects.new(name or o.name + "_m", me)
    bpy.context.scene.collection.objects.link(c)
    return c


def join(name, objs, origin=None):
    """Join objects (materials merge into slots) and apply transforms; origin = world point for the pivot."""
    objs = [o for o in objs if o]
    for o in objs:
        o.data = o.data.copy() if o.data.users > 1 else o.data
        o.data.transform(o.matrix_basis)
        if o.matrix_basis.determinant() < 0:  # mirrored (scale -1): flip winding back outwards
            o.data.flip_normals()
        o.matrix_basis = Matrix()
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs):
        bpy.ops.object.join()
    o = objs[0]
    o.name = name
    o.data.name = name
    if origin is not None:
        o.data.transform(Matrix.Translation(-Vector(origin)))
        o.location = origin
    return o


# ------------------------------------------------------------------ wheels
def wheel_auto(name):
    """4.00-8 tyre on a pressed-steel split rim: r 0.225, width 0.11. Built at the origin, axle = X."""
    R, W, rr = 0.225, 0.11, 0.128
    tyre_prof = [(rr, -0.045), (rr + 0.012, -0.056), (0.19, -0.057), (0.215, -0.050), (R, -0.030), (R, 0.0),
                 (R, 0.030), (0.215, 0.050), (0.19, 0.057), (rr + 0.012, 0.056), (rr, 0.045)]
    parts = [lathe(name + "_tyre", tyre_prof, "rubber", seg=40, tread=(0.006, (4, 5, 6)))]
    rim_prof = [(0.04, 0.03), (rr + 0.004, 0.035), (rr + 0.012, 0.05), (rr + 0.012, 0.045), (rr, 0.028), (0.06, 0.012),
                (0.06, -0.012), (rr, -0.028), (rr + 0.012, -0.045), (rr + 0.012, -0.05), (rr + 0.004, -0.035), (0.04, -0.03)]
    parts.append(lathe(name + "_rim", rim_prof, "steel", seg=32, sharp_deg=30))
    parts.append(lathe(name + "_hub", [(0.0, 0.06), (0.035, 0.06), (0.045, 0.04), (0.045, -0.04), (0.035, -0.06), (0.0, -0.06)], "alu", seg=16))
    for k in range(5):  # wheel nuts
        a = 2 * math.pi * k / 5
        parts.append(place(lathe(f"{name}_nut{k}", [(0, 0.075), (0.008, 0.075), (0.008, 0.055), (0, 0.055)], "chrome", seg=6),
                           Vector((0, 0.072 * math.cos(a), 0.072 * math.sin(a)))))
    return join(name, parts)


def wheel_bike(name, drum=0.065):
    """2.75-18 tyre on a chrome rim with 36 spokes and a drum hub: r 0.30."""
    R, rr = 0.30, 0.235
    tyre_prof = [(rr, -0.028), (rr + 0.010, -0.036), (0.27, -0.038), (0.292, -0.028), (R, -0.012), (R, 0.012),
                 (0.292, 0.028), (0.27, 0.038), (rr + 0.010, 0.036), (rr, 0.028)]
    parts = [lathe(name + "_tyre", tyre_prof, "rubber", seg=48, tread=(0.005, (4, 5)))]
    rim_prof = [(rr - 0.012, 0.012), (rr + 0.006, 0.022), (rr + 0.006, 0.018), (rr - 0.004, 0.006), (rr - 0.004, -0.006),
                (rr + 0.006, -0.018), (rr + 0.006, -0.022), (rr - 0.012, -0.012)]
    parts.append(lathe(name + "_rim", rim_prof, "chrome", seg=48, sharp_deg=30))
    hub = [(0.0, 0.06), (0.03, 0.06), (0.035, 0.045), (drum, 0.04), (drum, 0.005), (0.04, 0.0), (0.04, -0.035), (0.05, -0.04),
           (0.05, -0.05), (0.03, -0.06), (0.0, -0.06)]
    parts.append(lathe(name + "_hub", hub, "alu", seg=24))
    n = 36
    for k in range(n):
        side = 1 if k % 2 else -1
        a_hub = 2 * math.pi * k / n
        a_rim = a_hub + side * 0.35  # tangential (crossed) lacing
        hub_r = 0.045
        p0 = Vector((side * 0.035, hub_r * math.cos(a_hub), hub_r * math.sin(a_hub)))
        p1 = Vector((side * 0.004, (rr - 0.01) * math.cos(a_rim), (rr - 0.01) * math.sin(a_rim)))
        parts.append(tube(f"{name}_sp{k}", [p0, p1], 0.0022, "chrome", n=4, cap=False))
    return join(name, parts)


def axle(name, make, loc):
    """Empty 'wheel_X' on the axle + the wheel mesh as its child at identity.
    Why an empty: meshopt quantisation (build_vehicles.mjs) folds its dequantise scale/offset into the
    MESH node's transform. With the mesh on its own child node, the empty keeps the clean axle pivot
    that the runtime spins about; the child's odd transform is baked into the geometry on load."""
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = loc
    w = make(name + "_mesh")
    w.parent = e
    return [e, w]


# ------------------------------------------------------------------ auto-rickshaw
AUTO = dict(front_f=1.05, rear_f=-0.85, track=0.60, wheel_r=0.225, seat_top=0.97, seat_f=0.55)


def build_auto():
    reset()
    make_materials()
    A = AUTO
    p = []
    # rear tub: passenger compartment/engine bay. Bottom above the rear wheels (dark chassis below).
    p.append(loft("tub", [
        (-1.34, 0.74, 0.0, 0.0),
        (-1.33, 0.74, 0.50, 0.26, 3.0),
        (-1.28, 0.75, 0.62, 0.31, 3.6),
        (-1.10, 0.75, 0.66, 0.30, 4.0),
        (-0.60, 0.68, 0.665, 0.22, 4.5),
        (-0.30, 0.66, 0.66, 0.20, 4.5),
        (-0.24, 0.66, 0.60, 0.17, 4.0),
        (-0.22, 0.66, 0.0, 0.0),
    ], "paint", n=32))
    # floorboard between the seats and the nose, and the dark chassis/belly
    p.append(rbox("floor", P(0, 0.20, 0.44), (1.10, 1.10, 0.05), "plastic", bevel=0.02))
    p.append(rbox("belly", P(0, -0.75, 0.40), (0.86, 1.0, 0.16), "plastic", bevel=0.03))
    p.append(rbox("sill_l", P(0.56, 0.18, 0.47), (0.06, 1.0, 0.07), "paint", bevel=0.02))
    p.append(mirror_x(p[-1]))
    # front cowl: tall tapered nose, open to the floor at the back, headlamp at the front
    p.append(loft("cowl", [
        (0.62, 0.86, 0.0, 0.0),
        (0.64, 0.86, 0.37, 0.36, 3.0),
        (0.74, 0.87, 0.39, 0.37, 3.6),
        (1.00, 0.89, 0.38, 0.36, 3.6),
        (1.22, 0.93, 0.31, 0.31, 3.0),
        (1.32, 0.95, 0.24, 0.24, 2.6),
        (1.37, 0.97, 0.14, 0.16, 2.4),
        (1.39, 0.98, 0.0, 0.0),
    ], "paint", n=32))
    # dashboard lip + windscreen in a black frame up to the roof
    p.append(rbox("dash", P(0, 0.70, 1.20), (0.84, 0.16, 0.06), "plastic", bevel=0.02))
    ws = bmesh.new()
    cols = 9
    vs = []
    for row, (f, u) in enumerate(((0.79, 1.22), (0.86, 1.72))):
        vs.append([ws.verts.new(P(-0.48 + 0.96 * c / (cols - 1), f - 0.05 * (abs(-0.48 + 0.96 * c / (cols - 1)) / 0.48) ** 2, u)) for c in range(cols)])
    for c in range(cols - 1):
        ws.faces.new((vs[0][c], vs[0][c + 1], vs[1][c + 1], vs[1][c]))
    bmesh.ops.solidify(ws, geom=list(ws.faces), thickness=0.006)
    p.append(obj_from_bm("windscreen", ws, "glass"))
    p.append(tube("ws_frame", [P(-0.49, 0.74, 1.21), P(-0.5, 0.80, 1.72), P(0, 0.86, 1.74), P(0.5, 0.80, 1.72), P(0.49, 0.74, 1.21)], 0.018, "plastic", n=8, cap=True))
    # canopy: roof with a rolled front lip, sloping down at the back, rear hood and quarter panels
    p.append(loft("roof", [
        (-1.36, 1.70, 0.0, 0.0),
        (-1.35, 1.70, 0.64, 0.08, 3.0),
        (-1.25, 1.78, 0.70, 0.07, 4.0),
        (0.70, 1.82, 0.71, 0.055, 4.5),
        (0.88, 1.79, 0.70, 0.05, 4.0),
        (0.93, 1.76, 0.64, 0.04, 3.0),
        (0.94, 1.76, 0.0, 0.0),
    ], "canopy", n=32))
    # rear hood closing the back of the canopy (a small glass window sits on it)
    p.append(loft("hood_back", [(-1.33, 1.38, 0.0, 0.0), (-1.32, 1.38, 0.63, 0.34, 4.0), (-1.27, 1.38, 0.66, 0.36, 5.0), (-1.22, 1.38, 0.66, 0.36, 5.0), (-1.21, 1.38, 0.0, 0.0)], "canopy", n=32))
    p.append(rbox("rear_window", P(0, -1.335, 1.46), (0.62, 0.012, 0.18), "glass", bevel=0.004, seg=1))
    for sx in (1, -1):
        p.append(loft(f"quarter{sx}", [(-1.25, 1.36, 0.0, 0.0, 4, 0.675 * sx), (-1.24, 1.36, 0.012, 0.38, 4, 0.675 * sx),
                                         (-0.62, 1.38, 0.012, 0.38, 4, 0.675 * sx), (-0.60, 1.38, 0.0, 0.0, 4, 0.675 * sx)], "canopy", n=12))
        # pillars: windscreen sides and the B-pillar behind the driver, all chrome-black tubes
        p.append(tube(f"pillarB{sx}", [P(0.66 * sx, -0.30, 0.82), P(0.67 * sx, -0.32, 1.80)], 0.018, "plastic", n=8))
        p.append(tube(f"grab{sx}", [P(0.64 * sx, 0.40, 0.48), P(0.66 * sx, 0.42, 1.10), P(0.68 * sx, 0.55, 1.79)], 0.014, "chrome", n=8))
    # driver's seat on a pedestal, passenger bench + backrest
    p.append(loft("seat_d", [(0.42, 0.935, 0.0, 0.0), (0.43, 0.935, 0.21, 0.035, 3.0), (0.47, 0.935, 0.23, 0.045, 4.0), (0.66, 0.935, 0.23, 0.045, 4.0), (0.70, 0.93, 0.20, 0.035, 3.0), (0.71, 0.93, 0.0, 0.0)], "vinyl", n=24))
    p.append(rbox("seat_d_post", P(0, 0.56, 0.68), (0.30, 0.24, 0.46), "plastic", bevel=0.03))
    p.append(loft("bench", [(-1.12, 0.92, 0.0, 0.0), (-1.11, 0.92, 0.58, 0.05, 3.0), (-1.05, 0.93, 0.62, 0.06, 4.0), (-0.48, 0.93, 0.62, 0.06, 4.0), (-0.42, 0.92, 0.58, 0.05, 3.0), (-0.41, 0.92, 0.0, 0.0)], "vinyl", n=24))
    p.append(rbox("backrest", P(0, -1.15, 1.20), (1.18, 0.10, 0.42), "vinyl", bevel=0.04, seg=3, rot=(math.radians(-8), 0, 0)))
    # handlebar (scooter-style) on a steering column out of the dash
    p.append(tube("column", [P(0, 0.80, 0.98), P(0, 0.86, 1.15)], 0.025, "plastic", n=10))
    p.append(tube("bar", [P(-0.36, 0.80, 1.17), P(-0.25, 0.86, 1.16), P(0, 0.88, 1.15), P(0.25, 0.86, 1.16), P(0.36, 0.80, 1.17)], 0.012, "chrome", n=10))
    for sx in (1, -1):
        p.append(tube(f"grip{sx}", [P(0.30 * sx, 0.83, 1.165), P(0.40 * sx, 0.77, 1.172)], 0.018, "rubber", n=10))
        p.append(tube(f"mirror_arm{sx}", [P(0.46 * sx, 0.80, 1.20), P(0.60 * sx, 0.84, 1.40)], 0.006, "chrome", n=6))
        p.append(place(loft(f"mirror{sx}", [(0.835, 0, 0, 0), (0.84, 0, 0.06, 0.04, 2.2), (0.86, 0, 0.06, 0.04, 2.2), (0.865, 0, 0, 0)], "plastic", n=16), Vector((0.62 * sx, 0, 1.42))))
    # front: headlamp in a chrome ring, amber indicators, fork + mudguard, bumper and plate
    lamp = lathe("headlamp", [(0, 0.0), (0.075, 0.0), (0.085, -0.01), (0.085, -0.05), (0, -0.05)], "chrome", seg=24)
    lamp.rotation_euler = (0, 0, math.radians(-90))  # lathe axis X -> forward (-Y)
    p.append(place(lamp, P(0, 1.40, 1.02)))
    lens = lathe("lens", [(0, 0.012), (0.07, 0.004), (0.07, 0.0), (0, 0.0)], "lamp", seg=24)
    lens.rotation_euler = (0, 0, math.radians(-90))
    p.append(place(lens, P(0, 1.405, 1.02)))
    for sx in (1, -1):
        p.append(rbox(f"ind{sx}", P(0.22 * sx, 1.28, 1.12), (0.07, 0.04, 0.04), "lamp_amber", bevel=0.012))
        p.append(rbox(f"tail{sx}", P(0.54 * sx, -1.335, 0.66), (0.12, 0.03, 0.08), "lamp_red", bevel=0.012))
        p.append(rbox(f"rind{sx}", P(0.54 * sx, -1.335, 0.76), (0.08, 0.03, 0.05), "lamp_amber", bevel=0.01))
    p.append(tube("fork", [P(0, 0.98, 0.62), P(0, 1.03, 0.30)], 0.03, "chrome", n=10))
    p.append(lathe("guard_f", [(0.25, -0.065), (0.265, -0.065), (0.265, 0.065), (0.25, 0.065)], "paint", seg=14, a0=math.radians(30), a1=math.radians(160)))
    p[-1].location = P(0, A["front_f"], A["wheel_r"])
    p[-1].rotation_euler = (0, 0, 0)
    p.append(tube("bumper_r", [P(-0.62, -1.30, 0.40), P(-0.60, -1.40, 0.42), P(0.60, -1.40, 0.42), P(0.62, -1.30, 0.40)], 0.025, "chrome", n=10))
    p.append(rbox("plate_f", P(0, 1.33, 0.62), (0.26, 0.012, 0.12), "plate", bevel=0.006, seg=1, rot=(math.radians(-12), 0, 0)))
    p.append(rbox("plate_r", P(0, -1.345, 0.52), (0.34, 0.012, 0.15), "plate", bevel=0.006, seg=1))
    p.append(text("plate_r_t", "KX 07 R 2741", "ink", 0.05, P(0, -1.353, 0.52), (math.radians(90), 0, math.radians(180))))
    p.append(text("plate_f_t", "KX 07 R 2741", "ink", 0.035, P(0, 1.338, 0.62), (math.radians(78), 0, 0)))
    # fictional brand: rear hood and the nose
    p.append(text("brand_r", "CHAKRA", "chrome", 0.075, P(0, -1.338, 0.88), (math.radians(90), 0, math.radians(180)), extrude=0.003))
    p.append(text("brand_f", "CHAKRA", "chrome", 0.05, P(0, 1.36, 1.15), (math.radians(80), 0, 0), extrude=0.003))
    # rear axle housing + exhaust stub (left side, under the tub)
    p.append(tube("axle", [P(-0.55, A["rear_f"], A["wheel_r"]), P(0.55, A["rear_f"], A["wheel_r"])], 0.03, "plastic", n=10))
    p.append(tube("exhaust", [P(-0.2, -0.6, 0.36), P(-0.35, -1.0, 0.34), P(-0.40, -1.36, 0.36)], 0.022, "steel", n=10))
    p.append(tube("spare_mount", [P(-0.3, -1.34, 0.95), P(0.3, -1.34, 0.95)], 0.012, "plastic", n=6))
    body = join("body", p)
    return [body,
            *axle("wheel_F", wheel_auto, P(0, A["front_f"], A["wheel_r"])),
            *axle("wheel_RL", wheel_auto, P(A["track"], A["rear_f"], A["wheel_r"])),
            *axle("wheel_RR", wheel_auto, P(-A["track"], A["rear_f"], A["wheel_r"]))]


# ------------------------------------------------------------------ motorbike
BIKE = dict(front_f=0.65, rear_f=-0.65, wheel_r=0.30, seat_top=0.89, seat_f=-0.05)


def build_bike():
    reset()
    make_materials()
    B = BIKE
    p = []
    head = P(0, 0.50, 0.98)          # steering head
    # frame: backbone (head -> under seat), down tube (head -> engine front), rear subframe
    p.append(tube("backbone", [head, P(0, 0.36, 0.90), P(0, 0.05, 0.74), P(0, -0.20, 0.62)], 0.026, "plastic", n=10))
    p.append(tube("downtube", [head, P(0, 0.45, 0.70), P(0, 0.34, 0.48)], 0.022, "plastic", n=10))
    for sx in (1, -1):
        p.append(tube(f"subframe{sx}", [P(0.07 * sx, -0.20, 0.62), P(0.09 * sx, -0.55, 0.74), P(0.09 * sx, -0.80, 0.78)], 0.014, "plastic", n=8))
        # swingarm from pivot to the rear axle, shock from axle to subframe
        p.append(tube(f"swing{sx}", [P(0.07 * sx, -0.12, 0.36), P(0.10 * sx, B["rear_f"], B["wheel_r"])], [0.018, 0.014], "plastic", n=8))
        p.append(tube(f"shock{sx}", [P(0.11 * sx, B["rear_f"] + 0.08, B["wheel_r"] + 0.06), P(0.10 * sx, -0.52, 0.74)], 0.014, "chrome", n=8))
        sa, sb = P(0.11 * sx, B["rear_f"] + 0.075, 0.42), P(0.10 * sx, -0.525, 0.70)
        spring = [sa.lerp(sb, t / 40) + Vector((0.024 * math.cos(t * 0.9), 0.024 * math.sin(t * 0.9), 0)) for t in range(41)]
        p.append(tube(f"spring{sx}", spring, 0.005, "chrome", n=5, cap=False))
        # forks: chrome stanchions + black sliders down to the front axle
        top = P(0.085 * sx, 0.48, 1.00)
        bot = P(0.085 * sx, B["front_f"], B["wheel_r"])
        mid = top.lerp(bot, 0.55)
        p.append(tube(f"fork_up{sx}", [top, mid], 0.017, "chrome", n=10))
        p.append(tube(f"fork_lo{sx}", [mid, bot], 0.022, "alu", n=10))
        # foot pegs (rider + pillion)
        p.append(tube(f"peg{sx}", [P(0.10 * sx, 0.05, 0.32), P(0.20 * sx, 0.05, 0.32)], 0.012, "rubber", n=6))
        p.append(tube(f"ppeg{sx}", [P(0.10 * sx, -0.42, 0.40), P(0.19 * sx, -0.42, 0.40)], 0.010, "rubber", n=6))
    # triple clamp, handlebar, grips, mirrors, levers
    p.append(rbox("clamp", P(0, 0.49, 1.00), (0.24, 0.07, 0.03), "alu", bevel=0.008))
    bar = [P(-0.36, 0.44, 1.10), P(-0.22, 0.48, 1.07), P(-0.08, 0.50, 1.04), P(0.08, 0.50, 1.04), P(0.22, 0.48, 1.07), P(0.36, 0.44, 1.10)]
    p.append(tube("bar", bar, 0.011, "chrome", n=10))
    for sx in (1, -1):
        p.append(tube(f"grip{sx}", [P(0.26 * sx, 0.465, 1.08), P(0.37 * sx, 0.435, 1.105)], 0.017, "rubber", n=10))
        p.append(tube(f"lever{sx}", [P(0.20 * sx, 0.50, 1.08), P(0.32 * sx, 0.50, 1.10)], 0.006, "alu", n=5))
        p.append(tube(f"marm{sx}", [P(0.20 * sx, 0.47, 1.08), P(0.26 * sx, 0.44, 1.21)], 0.005, "chrome", n=6))
        m = loft(f"mirror{sx}", [(-0.01, 0, 0, 0), (-0.005, 0, 0.05, 0.035, 2.2), (0.012, 0, 0.05, 0.035, 2.2), (0.016, 0, 0, 0)], "plastic", n=16)
        p.append(place(m, P(0.27 * sx, 0.44, 1.24)))
    # headlamp bucket + lens, speedo pod, amber indicators
    lamp = lathe("headlamp", [(0, 0.04), (0.06, 0.04), (0.085, 0.02), (0.088, -0.05), (0.075, -0.07), (0, -0.075)], "chrome", seg=24)
    lamp.rotation_euler = (0, 0, math.radians(-90))
    p.append(place(lamp, P(0, 0.60, 0.98)))
    lens = lathe("lens", [(0, 0.012), (0.078, 0.004), (0.078, 0.0), (0, 0.0)], "lamp", seg=24)
    lens.rotation_euler = (0, 0, math.radians(-90))
    p.append(place(lens, P(0, 0.64, 0.98)))
    p.append(loft("speedo", [(0.46, 1.10, 0, 0), (0.47, 1.10, 0.07, 0.05, 2.2), (0.53, 1.10, 0.075, 0.055, 2.2), (0.54, 1.10, 0, 0)], "plastic", n=16))
    for sx in (1, -1):
        p.append(tube(f"ind_f{sx}", [P(0.07 * sx, 0.56, 0.93), P(0.17 * sx, 0.57, 0.93)], 0.006, "plastic", n=6))
        p.append(rbox(f"indl_f{sx}", P(0.19 * sx, 0.58, 0.93), (0.04, 0.06, 0.035), "lamp_amber", bevel=0.012))
        p.append(tube(f"ind_r{sx}", [P(0.06 * sx, -0.86, 0.80), P(0.16 * sx, -0.87, 0.80)], 0.006, "plastic", n=6))
        p.append(rbox(f"indl_r{sx}", P(0.18 * sx, -0.88, 0.80), (0.04, 0.05, 0.035), "lamp_amber", bevel=0.012))
    # fuel tank (painted), knee pads, fictional brand on both sides
    p.append(loft("tank", [
        (0.47, 0.96, 0.0, 0.0),
        (0.46, 0.96, 0.08, 0.05, 2.4),
        (0.40, 0.95, 0.14, 0.09, 2.6),
        (0.25, 0.93, 0.165, 0.115, 2.8),
        (0.10, 0.90, 0.16, 0.11, 2.8),
        (0.02, 0.86, 0.13, 0.08, 2.6),
        (-0.01, 0.84, 0.0, 0.0),
    ], "paint", n=32))
    for sx in (1, -1):
        p.append(text(f"brand{sx}", "CHAKRA", "chrome", 0.045, P(0.172 * sx, 0.24, 0.94), (math.radians(90), 0, math.radians(90) * sx), extrude=0.002))
        p.append(loft(f"kneepad{sx}", [(0.17, 0.87, 0, 0, 2.4, 0.135 * sx), (0.16, 0.87, 0.012, 0.045, 2.4, 0.135 * sx), (0.04, 0.85, 0.012, 0.04, 2.4, 0.12 * sx), (0.03, 0.85, 0, 0, 2.4, 0.12 * sx)], "rubber", n=12))
    # seat (rider + pillion, one long saddle), grab rail, side panels, rear mudguard, tail lamp, plate
    p.append(loft("seat", [
        (0.10, 0.84, 0.0, 0.0),
        (0.09, 0.85, 0.09, 0.03, 2.4),
        (0.03, 0.855, 0.14, 0.04, 3.0),
        (-0.15, 0.85, 0.145, 0.04, 3.2),
        (-0.55, 0.86, 0.13, 0.04, 3.2),
        (-0.74, 0.86, 0.10, 0.035, 2.8),
        (-0.78, 0.85, 0.06, 0.025, 2.4),
        (-0.79, 0.85, 0.0, 0.0),
    ], "vinyl", n=28))
    p.append(tube("grabrail", [P(0.10, -0.40, 0.84), P(0.12, -0.70, 0.86), P(0.06, -0.86, 0.86), P(-0.06, -0.86, 0.86), P(-0.12, -0.70, 0.86), P(-0.10, -0.40, 0.84)], 0.011, "chrome", n=8, cap=True))
    p.append(loft("sidepanel", [(-0.05, 0.68, 0.0, 0.0), (-0.06, 0.68, 0.12, 0.09, 3.2), (-0.38, 0.72, 0.115, 0.08, 3.2), (-0.40, 0.72, 0.0, 0.0)], "paint", n=24))
    p.append(loft("tailcowl", [(-0.38, 0.77, 0.0, 0.0), (-0.40, 0.77, 0.11, 0.06, 3.0), (-0.80, 0.78, 0.09, 0.05, 3.0), (-0.88, 0.78, 0.05, 0.04, 2.4), (-0.89, 0.78, 0.0, 0.0)], "paint", n=24))
    p.append(rbox("taillamp", P(0, -0.885, 0.76), (0.12, 0.03, 0.05), "lamp_red", bevel=0.012))
    gr = lathe("guard_r", [(0.33, -0.05), (0.34, -0.05), (0.34, 0.05), (0.33, 0.05)], "plastic", seg=12, a0=math.radians(10), a1=math.radians(120))
    gr.location = P(0, B["rear_f"], B["wheel_r"])
    p.append(gr)
    p.append(rbox("plate_r", P(0, -0.92, 0.62), (0.22, 0.01, 0.12), "plate_w", bevel=0.005, seg=1, rot=(math.radians(10), 0, 0)))
    p.append(text("plate_r_t", "KX 05 M 8812", "ink", 0.032, P(0, -0.927, 0.62), (math.radians(100), 0, math.radians(180))))
    gf = lathe("guard_f", [(0.325, -0.042), (0.335, -0.042), (0.335, 0.042), (0.325, 0.042)], "paint", seg=12, a0=math.radians(35), a1=math.radians(150))
    gf.location = P(0, B["front_f"], B["wheel_r"])
    p.append(gf)
    # engine: finned cylinder leaning forward, crankcase, round side covers, carb, kick lever
    cyl_axis = Matrix.Rotation(math.radians(70), 4, 'X')  # lean the barrel forward (+Z -> forward-up)
    fins = []
    for k in range(7):
        r = 0.075 if k < 6 else 0.06
        fins.append(rbox(f"fin{k}", Vector((0, 0, 0.03 + k * 0.022)), (0.17, r * 2, 0.008), "alu", bevel=0.003, seg=1))
    fins.append(rbox("barrel", Vector((0, 0, 0.09)), (0.11, 0.10, 0.17), "alu", bevel=0.01))
    cyl = join("cylinder", fins)
    cyl.data.transform(cyl_axis)
    cyl.location = P(0, 0.22, 0.44)
    p.append(cyl)
    p.append(rbox("crankcase", P(0, 0.08, 0.40), (0.20, 0.36, 0.22), "alu", bevel=0.05, seg=3))
    for sx, rad, f in ((1, 0.10, 0.06), (-1, 0.085, 0.12)):
        c = lathe(f"cover{sx}", [(0, 0.0), (rad, 0.0), (rad + 0.006, -0.012), (rad - 0.01, -0.03), (0, -0.032)], "alu", seg=24)
        if sx < 0:
            c.scale = (-1, 1, 1)
        c.location = P(0.10 * sx, f, 0.38)
        p.append(c)
    p.append(rbox("carb", P(0.0, -0.05, 0.56), (0.07, 0.10, 0.07), "alu", bevel=0.015))
    p.append(loft("airbox", [(-0.06, 0.62, 0, 0), (-0.07, 0.62, 0.07, 0.07, 3), (-0.22, 0.62, 0.07, 0.07, 3), (-0.23, 0.62, 0, 0)], "plastic", n=16))
    p.append(tube("kick", [P(0.13, -0.10, 0.36), P(0.15, -0.22, 0.44)], 0.009, "steel", n=6))
    p.append(tube("stand", [P(-0.08, -0.05, 0.30), P(-0.20, 0.05, 0.03)], 0.011, "plastic", n=6))
    # chain guard on the left, exhaust on the right: header, muffler with black heat shield
    p.append(loft("chainguard", [(0.08, 0.36, 0, 0, 3, -0.075), (0.07, 0.36, 0.012, 0.05, 3, -0.075), (-0.60, 0.34, 0.012, 0.045, 3, -0.075), (-0.62, 0.34, 0, 0, 3, -0.075)], "plastic", n=12))
    hdr = [P(0.02, 0.37, 0.36), P(0.06, 0.40, 0.22), P(0.10, 0.25, 0.15), P(0.13, 0.0, 0.16), P(0.15, -0.18, 0.24)]
    p.append(tube("header", hdr, 0.020, "chrome", n=10))
    p.append(loft("muffler", [(-0.15, 0.25, 0, 0, 2, 0.16), (-0.16, 0.25, 0.035, 0.035, 2, 0.16), (-0.25, 0.27, 0.048, 0.048, 2, 0.16),
                              (-0.72, 0.33, 0.045, 0.045, 2, 0.16), (-0.76, 0.335, 0.03, 0.03, 2, 0.16), (-0.77, 0.335, 0, 0, 2, 0.16)], "chrome", n=20))
    p.append(loft("heatshield", [(-0.24, 0.29, 0, 0, 2.6, 0.205), (-0.25, 0.29, 0.008, 0.035, 2.6, 0.205), (-0.48, 0.31, 0.008, 0.035, 2.6, 0.205), (-0.49, 0.31, 0, 0, 2.6, 0.205)], "plastic", n=12))
    body = join("body", p)
    return [body,
            *axle("wheel_F", lambda n: wheel_bike(n, drum=0.06), P(0, B["front_f"], B["wheel_r"])),
            *axle("wheel_R", lambda n: wheel_bike(n, drum=0.075), P(0, B["rear_f"], B["wheel_r"]))]


# ------------------------------------------------------------------ preview + export
def preview(prefix, objs, ortho):
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "MATERIAL"
    sc.display.shading.show_shadows = True
    sc.render.resolution_x, sc.render.resolution_y = 640, 440
    sc.render.film_transparent = False
    cd = bpy.data.cameras.new("cam")
    cd.type = "ORTHO"
    cd.ortho_scale = ortho
    cam = bpy.data.objects.new("cam", cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    for tag, d in (("side", Vector((1, 0, 0))), ("q34", Vector((1, -1.2, 0.6))), ("rear", Vector((-0.6, 1, 0.45))), ("top", Vector((0.01, 0, 1)))):
        tgt = Vector((0, 0, 0.75))
        cam.location = tgt + d.normalized() * 8
        cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = f"{prefix}_{tag}.png"
        bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)


def export(name, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    out = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_apply=True,
                              export_yup=True, export_texcoords=False, export_normals=True, export_materials="EXPORT")
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs if o.type == "MESH")
    print(f"[vehicles] {name}: {tris} tris -> {out}")


for name, build, ortho in (("auto", build_auto, 3.4), ("bike", build_bike, 2.4)):
    objs = build()
    if PREVIEW:
        preview(f"{PREVIEW}_{name}", objs, ortho)
    export(name, objs)
