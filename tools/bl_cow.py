"""
bl_cow.py — procedural, rigged, animated zebu (Indian humped cattle), headless Blender. METHODS §19.

  blender -b --factory-startup -P tools/bl_cow.py -- assets_src/chars/cow.glb [preview_prefix]

1. Anatomy as a graph of named points (x lateral, -y forward, z up). Body = metaball ellipsoids/capsules
   placed on that graph -> mesh -> voxel remesh -> smooth. Horns, ears, tail = tubes with fixed weights.
2. Bones are made from the SAME graph edges (so every limb segment has a bone), auto weights
   (bone heat) bind the mesh.
3. Vertex colours paint the coat (light grey body, darker hump/neck, black muzzle/hooves/tail switch)
   with value noise; material = Principled with Color Attribute -> exported as glTF COLOR_0.
4. Clips (idle, walk, graze) are keyed procedurally with armature-space deltas (same trick as anim_gait).
"""
import bpy, bmesh, sys, os, math, random
from mathutils import Vector, Quaternion, Matrix, noise

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else "assets_src/chars/cow.glb")
PREVIEW = argv[1] if len(argv) > 1 else None
random.seed(7)
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

# ------------------------------------------------------------------ 1. anatomy graph
# name: (position, (radius_a, radius_b))   radius_b ~ vertical for horizontal segments
P = {
    "tailroot": ((0, 0.80, 1.16), (0.10, 0.10)),
    "hips":     ((0, 0.55, 1.08), (0.25, 0.28)),
    "belly":    ((0, 0.05, 0.98), (0.30, 0.34)),
    "chest":    ((0, -0.40, 1.02), (0.27, 0.33)),
    "hump":     ((0, -0.34, 1.36), (0.11, 0.13)),
    "neck":     ((0, -0.72, 1.12), (0.15, 0.20)),
    "dewlap":   ((0, -0.72, 0.78), (0.04, 0.10)),
    "poll":     ((0, -0.98, 1.24), (0.10, 0.11)),
    "muzzle":   ((0, -1.30, 0.98), (0.075, 0.08)),
    "nose":     ((0, -1.36, 0.93), (0.07, 0.065)),
    "tail1":    ((0, 0.86, 0.92), (0.035, 0.035)),
    "tail2":    ((0, 0.88, 0.62), (0.025, 0.025)),
    "tail3":    ((0, 0.88, 0.42), (0.05, 0.05)),
}
for s, sx in (("L", 1), ("R", -1)):
    P.update({
        f"shoulder{s}": ((0.15 * sx, -0.43, 0.88), (0.10, 0.12)),
        f"elbow{s}":    ((0.15 * sx, -0.42, 0.62), (0.075, 0.075)),
        f"knee{s}":     ((0.15 * sx, -0.44, 0.33), (0.05, 0.05)),
        f"fetF{s}":     ((0.15 * sx, -0.43, 0.10), (0.045, 0.045)),
        f"hoofF{s}":    ((0.15 * sx, -0.47, 0.02), (0.05, 0.055)),
        f"hip{s}":      ((0.16 * sx, 0.52, 0.86), (0.11, 0.13)),
        f"stifle{s}":   ((0.16 * sx, 0.40, 0.62), (0.08, 0.09)),
        f"hock{s}":     ((0.16 * sx, 0.60, 0.38), (0.05, 0.05)),
        f"fetH{s}":     ((0.16 * sx, 0.56, 0.10), (0.045, 0.045)),
        f"hoofH{s}":    ((0.16 * sx, 0.52, 0.02), (0.05, 0.055)),
        f"horn{s}":     ((0.08 * sx, -0.98, 1.36), (0.03, 0.03)),
        f"hornT{s}":    ((0.10 * sx, -0.93, 1.48), (0.012, 0.012)),
        f"ear{s}":      ((0.23 * sx, -1.00, 1.18), (0.03, 0.07)),
    })
E = [("tailroot", "hips"), ("hips", "belly"), ("belly", "chest"), ("chest", "neck"), ("neck", "poll"),
     ("poll", "muzzle"), ("muzzle", "nose"), ("chest", "hump"), ("neck", "dewlap"),
     ("tailroot", "tail1"), ("tail1", "tail2"), ("tail2", "tail3")]
for s in ("L", "R"):
    E += [("chest", f"shoulder{s}"), (f"shoulder{s}", f"elbow{s}"), (f"elbow{s}", f"knee{s}"), (f"knee{s}", f"fetF{s}"),
          (f"fetF{s}", f"hoofF{s}"), ("hips", f"hip{s}"), (f"hip{s}", f"stifle{s}"), (f"stifle{s}", f"hock{s}"),
          (f"hock{s}", f"fetH{s}"), (f"fetH{s}", f"hoofH{s}"), ("poll", f"horn{s}"), (f"horn{s}", f"hornT{s}"), ("poll", f"ear{s}")]

# ---- body = metaball union (smooth organic blend) -> mesh -> voxel remesh -> smooth.
# (A Skin-modifier tube was tried first: boxy torso and a visible seam at the neck. Metaballs blend.)
K = 1.74
mb = bpy.data.metaballs.new("cowmb"); mb.resolution = 0.03; mb.threshold = 0.6
mbo = bpy.data.objects.new("cowmb", mb); bpy.context.scene.collection.objects.link(mbo)
def ell(c, sx, sy, sz, r=1.0, stiff=2.0):
    e = mb.elements.new(type="ELLIPSOID"); e.co = c; e.radius = r * K; e.stiffness = stiff
    e.size_x, e.size_y, e.size_z = sx, sy, sz
def cap(a, b, r, stiff=2.0):
    a, b = Vector(a), Vector(b)
    e = mb.elements.new(type="CAPSULE"); e.co = (a + b) / 2; e.radius = r * K; e.stiffness = stiff
    e.size_x = (b - a).length / 2
    e.rotation = Vector((1, 0, 0)).rotation_difference((b - a).normalized())
pt = lambda n: Vector(P[n][0])
# a lone element's visible surface sits where stiffness*(1-d²/R²)³ = threshold -> d ≈ 0.575 R (stiff 2,
# thr 0.6), so radii below are "visible" sizes and get scaled by K before going into the metaball
ell((0, 0.08, 1.00), 0.25, 0.55, 0.27)              # barrel
ell((0, -0.36, 0.99), 0.24, 0.30, 0.31)             # deep chest
ell((0, 0.55, 1.06), 0.22, 0.26, 0.24)              # hindquarters
ell((0, -0.33, 1.27), 0.11, 0.15, 0.17, stiff=2.4)  # hump (zebu)
cap((0, -0.55, 1.08), (0, -0.86, 1.15), 0.185)      # neck: short and thick
ell((0, -0.66, 0.86), 0.03, 0.22, 0.13)             # dewlap: thin hanging fold
cap((0, -0.97, 1.20), (0, -1.21, 1.00), 0.12)       # skull: broad, short face
ell((0, -1.25, 0.96), 0.095, 0.08, 0.075)           # muzzle
for s in ("L", "R"):
    cap(pt(f"shoulder{s}") + Vector((0, 0, 0.08)), pt(f"elbow{s}"), 0.10)
    cap(pt(f"elbow{s}"), pt(f"knee{s}"), 0.06)
    cap(pt(f"knee{s}"), pt(f"fetF{s}"), 0.045)
    cap(pt(f"fetF{s}"), pt(f"hoofF{s}"), 0.05)
    cap(pt(f"hip{s}") + Vector((0, 0, 0.1)), pt(f"stifle{s}"), 0.12)
    cap(pt(f"stifle{s}"), pt(f"hock{s}"), 0.07)
    cap(pt(f"hock{s}"), pt(f"fetH{s}"), 0.045)
    cap(pt(f"fetH{s}"), pt(f"hoofH{s}"), 0.05)
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
me = bpy.data.meshes.new_from_object(mbo.evaluated_get(dg))
bpy.data.objects.remove(mbo)
cow = bpy.data.objects.new("cow", me)
bpy.context.scene.collection.objects.link(cow)
bpy.context.view_layer.objects.active = cow
cow.select_set(True)
rm = cow.modifiers.new("rm", "REMESH"); rm.mode = "VOXEL"; rm.voxel_size = 0.018
bpy.ops.object.modifier_apply(modifier="rm")
sm = cow.modifiers.new("sm", "SMOOTH"); sm.factor = 0.6; sm.iterations = 6
bpy.ops.object.modifier_apply(modifier="sm")
print("BODY verts", len(cow.data.vertices))

# ---- thin parts as separate tubes with fixed weights: horns, ears, tail (+ black switch)
EXTRAS = []
def extra_tube(points, radii, groups, segs=8, name="x"):
    bm = bmesh.new(); rings = []
    for i, (p, r) in enumerate(zip(points, radii)):
        p = Vector(p)
        d = (Vector(points[min(i + 1, len(points) - 1)]) - Vector(points[max(i - 1, 0)])).normalized()
        q = Vector((0, 0, 1)).rotation_difference(d)
        rings.append([bm.verts.new(p + q @ Vector((math.cos(a) * r, math.sin(a) * r, 0)))
                      for a in [2 * math.pi * k / segs for k in range(segs)]])
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(segs):
            bm.faces.new((r0[k], r0[(k + 1) % segs], r1[(k + 1) % segs], r1[k]))
    tip = bm.verts.new(Vector(points[-1]) + (Vector(points[-1]) - Vector(points[-2])).normalized() * radii[-1])
    for k in range(segs):
        bm.faces.new((rings[-1][k], rings[-1][(k + 1) % segs], tip))
    m = bpy.data.meshes.new(name); bm.to_mesh(m); bm.free()
    o = bpy.data.objects.new(name, m); bpy.context.scene.collection.objects.link(o)
    for i in range(len(points)):
        g = o.vertex_groups.get(groups[i]) or o.vertex_groups.new(name=groups[i])
        g.add(list(range(i * segs, (i + 1) * segs)), 1.0, "REPLACE")
    o.vertex_groups.get(groups[-1]).add([len(points) * segs], 1.0, "REPLACE")
    for f in o.data.polygons: f.use_smooth = True
    EXTRAS.append(o)
    return o
for s, sx in (("L", 1), ("R", -1)):
    extra_tube([(0.07 * sx, -0.97, 1.27), (0.09 * sx, -0.96, 1.36), (0.11 * sx, -0.92, 1.45), (0.115 * sx, -0.88, 1.5)],
               [0.035, 0.028, 0.018, 0.01], ["head"] * 4, name="horn" + s)
    ear = extra_tube([(0.10 * sx, -1.0, 1.17), (0.18 * sx, -1.0, 1.13), (0.25 * sx, -1.0, 1.07), (0.29 * sx, -1.0, 1.03)],
                     [0.03, 0.05, 0.045, 0.02], ["head", "ear" + s, "ear" + s, "ear" + s], name="ear" + s)
    for v in ear.data.vertices:                     # flatten vertically into a drooping leaf
        t = min(1, max(0, (abs(v.co.x) - 0.10) / 0.19))
        az = 1.17 + (1.03 - 1.17) * t
        v.co.z = az + (v.co.z - az) * 0.3
        v.co.y = -1.0 + (v.co.y + 1.0) * 1.2
extra_tube([(0, 0.78, 1.15), (0, 0.85, 1.0), (0, 0.87, 0.78), (0, 0.88, 0.6), (0, 0.88, 0.47), (0, 0.88, 0.40), (0, 0.88, 0.34)],
           [0.045, 0.03, 0.022, 0.02, 0.05, 0.055, 0.03], ["spine0", "tail1", "tail2", "tail2", "tail3", "tail3", "tail3"], name="tail")

# ------------------------------------------------------------------ 2. armature from the graph
arm_d = bpy.data.armatures.new("cowrig")
arm = bpy.data.objects.new("cow_rig", arm_d)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
eb = arm_d.edit_bones
root = eb.new("root"); root.head = (0, 0, 0); root.tail = (0, 0, 0.3)
def bone(name, a, b, parent):
    x = eb.new(name); x.head = P[a][0]; x.tail = P[b][0]; x.parent = eb[parent] if parent else None
    x.use_connect = False
    return x
bone("spine0", "hips", "tailroot", "root")      # pelvis: hips -> tail root
eb["spine0"].head, eb["spine0"].tail = Vector(P["belly"][0]), Vector(P["hips"][0])
bone("spine1", "belly", "chest", "root")
bone("neck", "chest", "neck", "spine1"); eb["neck"].head = Vector(P["chest"][0]) + Vector((0, -0.25, 0.08))
bone("neck2", "neck", "poll", "neck")
bone("head", "poll", "muzzle", "neck2")
bone("hump", "chest", "hump", "spine1")
bone("dewlap", "neck", "dewlap", "neck")
bone("tail1", "tailroot", "tail1", "spine0")
bone("tail2", "tail1", "tail2", "tail1")
bone("tail3", "tail2", "tail3", "tail2")
for s in ("L", "R"):
    bone(f"ear{s}", "poll", f"ear{s}", "head")
    bone(f"horn{s}", f"horn{s}", f"hornT{s}", "head")
    bone(f"fl1{s}", f"shoulder{s}", f"elbow{s}", "spine1")
    bone(f"fl2{s}", f"elbow{s}", f"knee{s}", f"fl1{s}")
    bone(f"fl3{s}", f"knee{s}", f"fetF{s}", f"fl2{s}")
    bone(f"fl4{s}", f"fetF{s}", f"hoofF{s}", f"fl3{s}")
    bone(f"hl1{s}", f"hip{s}", f"stifle{s}", "spine0")
    bone(f"hl2{s}", f"stifle{s}", f"hock{s}", f"hl1{s}")
    bone(f"hl3{s}", f"hock{s}", f"fetH{s}", f"hl2{s}")
    bone(f"hl4{s}", f"fetH{s}", f"hoofH{s}", f"hl3{s}")
    eb[f"fl1{s}"].head = Vector(P[f"shoulder{s}"][0]) + Vector((0, 0, 0.1))
    eb[f"hl1{s}"].head = Vector(P[f"hip{s}"][0]) + Vector((0, 0, 0.12))
eb["spine1"].parent = eb["root"]; eb["spine0"].parent = eb["root"]
bpy.ops.object.mode_set(mode="OBJECT")
eb = None
arm_d.bones["root"].use_deform = False

# eyes: two small dark spheres, rigidly bound to the head
for s in (1, -1):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=0.022)
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((0.085 * s, -1.08, 1.18)))
    em = bpy.data.meshes.new("eye"); bm.to_mesh(em); bm.free()
    eo = bpy.data.objects.new("eye", em); bpy.context.scene.collection.objects.link(eo)
    eo["is_eye"] = 1

# ------------------------------------------------------------------ 3. vertex colours (coat)
def coat(co, is_eye=False):
    if is_eye:
        return (0.02, 0.015, 0.012)
    base = Vector((0.50, 0.48, 0.44))                    # off-white / light grey (linear-ish)
    dark = Vector((0.15, 0.145, 0.14))
    # darker hump, neck and shoulders (typical zebu bull shading)
    t = max(0.0, 1 - ((co - Vector((0, -0.5, 1.15))).length / 0.62)) ** 1.3
    c = base.lerp(dark, 0.75 * t)
    c = c * (0.82 + 0.18 * min(1, max(0, (co.z - 0.7) / 0.5)))       # belly/underside darker (dirt + AO)
    if co.y < -1.25: c = c.lerp(Vector((0.08, 0.07, 0.07)), min(1, (-1.25 - co.y) / 0.08))     # muzzle
    if co.z < 0.14 and abs(co.y) > 0.3: c = c.lerp(Vector((0.05, 0.045, 0.04)), min(1, (0.14 - co.z) / 0.06))  # hooves
    if co.z > 1.3 and co.y < -0.85 and abs(co.x) < 0.14: c = c.lerp(Vector((0.18, 0.14, 0.11)), 0.9)        # horns
    if co.y > 0.82 and co.z < 0.55: c = c.lerp(Vector((0.06, 0.05, 0.05)), min(1, (0.55 - co.z) / 0.1))     # tail switch
    c = c.lerp(Vector((0.45, 0.38, 0.30)), min(0.8, max(0, 0.65 - co.z) * 1.4))        # dusty, muddy legs
    n = noise.noise(co * 7.0) * 0.06 + noise.noise(co * 23.0) * 0.03
    return tuple(max(0, min(1, x * (1 + n))) for x in c)

for o in [cow] + EXTRAS + [o for o in bpy.data.objects if o.get("is_eye")]:
    ca = o.data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly in o.data.polygons:
        for li in poly.loop_indices:
            vco = o.data.vertices[o.data.loops[li].vertex_index].co
            ca.data[li].color = (*coat(vco, bool(o.get("is_eye"))), 1)

mat = bpy.data.materials.new("cow_coat")
mat.use_nodes = True
nt = mat.node_tree; bsdf = nt.nodes["Principled BSDF"]
ca_node = nt.nodes.new("ShaderNodeVertexColor"); ca_node.layer_name = "Col"
nt.links.new(ca_node.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.85
bsdf.inputs["Specular IOR Level"].default_value = 0.3
for o in [cow] + EXTRAS + [o for o in bpy.data.objects if o.get("is_eye")]:
    o.data.materials.append(mat)

# decimate the body, bind it with automatic (bone heat) weights, then join the pre-weighted
# extras + eyes (join merges vertex groups by name, so their fixed weights survive)
bpy.ops.object.select_all(action="DESELECT")
cow.select_set(True); bpy.context.view_layer.objects.active = cow
dm = cow.modifiers.new("dec", "DECIMATE"); dm.ratio = min(1.0, 5000 / len(cow.data.polygons))
bpy.ops.object.modifier_apply(modifier="dec")
bpy.ops.object.shade_smooth()
bpy.ops.object.select_all(action="DESELECT")
cow.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm
bpy.ops.object.parent_set(type="ARMATURE_AUTO")
for o in [o for o in bpy.data.objects if o.get("is_eye")]:
    o.vertex_groups.new(name="head").add(list(range(len(o.data.vertices))), 1.0, "REPLACE")
bpy.ops.object.select_all(action="DESELECT")
for o in EXTRAS + [o for o in bpy.data.objects if o.get("is_eye")]:
    o.select_set(True)
cow.select_set(True); bpy.context.view_layer.objects.active = cow
bpy.ops.object.join()
print("COW verts", len(cow.data.vertices), "faces", len(cow.data.polygons), "groups", len(cow.vertex_groups))

# ------------------------------------------------------------------ 4. animation
R = {b.name: b.matrix_local.to_quaternion() for b in arm_d.bones}
order = []
def walk(b):
    order.append(b.name)
    for c in b.children: walk(c)
for b in arm_d.bones:
    if b.parent is None: walk(b)
I = Quaternion()
X = Vector((1, 0, 0)); Z = Vector((0, 0, 1)); Y = Vector((0, 1, 0))
def rx(d): return Quaternion(X, -math.radians(d))  # +: hanging limb swings FORWARD (-y); forward-pointing head pitches UP
def rz(d): return Quaternion(Z, math.radians(d))   # yaw (+ turns the head toward +x = left side)
def ry(d): return Quaternion(Y, math.radians(d))

def apply(D, off=Vector()):
    eff = {}
    for n in order:
        pb = arm.pose.bones[n]
        par = pb.parent.name if pb.parent else None
        Dp = eff[par] if par else I
        Db = D.get(n, Dp); eff[n] = Db
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = R[n].inverted() @ Dp.inverted() @ Db @ R[n]
        pb.location = R[n].inverted() @ off if n == "root" else Vector()

def bump(p, c, w):
    d = (p - c + 0.5) % 1.0 - 0.5
    return math.exp(-(d * d) / (2 * w * w))

def leg(D, pre, s, swing, flex, foot, base=I):
    D[f"{pre}1{s}"] = base @ rx(swing)
    if pre == "fl":   # carpus bends backward (like a wrist)
        D[f"{pre}2{s}"] = base @ rx(swing)
        D[f"{pre}3{s}"] = base @ rx(swing - flex)
        D[f"{pre}4{s}"] = base @ rx(swing - flex + foot)
    else:             # hock: lower leg bends forward relative to the thigh
        D[f"{pre}2{s}"] = base @ rx(swing - flex * 0.6)
        D[f"{pre}3{s}"] = base @ rx(swing + flex * 0.4)
        D[f"{pre}4{s}"] = base @ rx(swing + flex * 0.4 + foot)

def tail(D, t, amp=25):
    D["tail1"] = rz(amp * 0.3 * math.sin(t * 2.1)) @ rx(-8)
    D["tail2"] = rz(amp * 0.7 * math.sin(t * 2.1 - 0.6)) @ rx(-5)
    D["tail3"] = rz(amp * math.sin(t * 2.1 - 1.2))

def ears(D, t, head):
    fl = bump((t / 3.7) % 1, 0.5, 0.03)
    D["earL"] = head @ rx(-10 * fl) @ rz(12 * fl)
    D["earR"] = head @ rx(-8 * bump((t / 4.3) % 1, 0.3, 0.03))

def pose_walk(p, t):
    D = {}
    # lateral-sequence 4-beat walk: LH 0, LF .25, RH .5, RF .75
    for pre, s, off in (("hl", "L", 0.0), ("fl", "L", 0.25), ("hl", "R", 0.5), ("fl", "R", 0.75)):
        ph = (p - off) % 1.0
        swing = 14 * math.cos(2 * math.pi * ph) + 2
        flex = 55 * bump(ph, 0.7, 0.11) if pre == "fl" else 40 * bump(ph, 0.7, 0.12)
        leg(D, pre, s, swing, flex, -12 * bump(ph, 0.55, 0.06))
    bob = math.sin(4 * math.pi * p)
    D["spine0"] = ry(2.5 * math.sin(2 * math.pi * p)) @ rx(1.2 * bob)
    D["spine1"] = ry(-2 * math.sin(2 * math.pi * p)) @ rx(-1 * bob)
    D["neck"] = D["spine1"] @ rx(-6 + 4 * bob) @ rz(3 * math.sin(2 * math.pi * p))
    D["neck2"] = D["neck"] @ rx(2 * bob)
    D["head"] = D["neck2"] @ rx(-3 * bob)
    D["hump"] = D["spine1"] @ rz(2 * math.sin(2 * math.pi * p + 0.5))
    D["dewlap"] = D["neck"] @ rx(6 * math.sin(4 * math.pi * p - 0.8)) @ rz(5 * math.sin(2 * math.pi * p))
    tail(D, t, 12)
    ears(D, t, D["head"])
    return D, Vector((0, 0, 0.012 * bob))

def pose_idle(p, t):
    D = {}
    for pre, s in (("fl", "L"), ("fl", "R"), ("hl", "L"), ("hl", "R")):
        leg(D, pre, s, 0, 0, 0)
    look = math.sin(2 * math.pi * p)
    chew = math.sin(t * 9.0)
    D["spine1"] = rx(0.6 * math.sin(t * 1.7))                   # breathing
    D["neck"] = rx(-4 + 3 * math.sin(2 * math.pi * p * 2 + 1)) @ rz(14 * look)
    D["neck2"] = D["neck"] @ rz(6 * look)
    D["head"] = D["neck2"] @ rx(1.2 * chew) @ ry(-4 * look)        # chewing cud: small rhythmic nod
    D["dewlap"] = D["neck"] @ rx(2 * chew)
    tail(D, t, 30)
    ears(D, t, D["head"])
    return D, Vector()

def pose_graze(p, t):
    D = {}
    for pre, s in (("fl", "L"), ("fl", "R"), ("hl", "L"), ("hl", "R")):
        leg(D, pre, s, 0, 0, 0)
    leg(D, "fl", "L", 6, 0, 0)
    sweep = math.sin(2 * math.pi * p)
    D["spine1"] = rx(-3)
    D["neck"] = D["spine1"] @ rx(-42) @ rz(10 * sweep)
    D["neck2"] = D["neck"] @ rx(-22)
    D["head"] = D["neck2"] @ rx(-10 + 4 * math.sin(t * 6)) @ rz(6 * sweep)
    D["dewlap"] = D["neck"]
    tail(D, t, 25)
    ears(D, t, D["head"])
    return D, Vector()

# ---- knocked down by a vehicle (METHODS §56): fall<s> (1.0 s, once), down<s> (3.0 s loop), getup<s> (2.4 s, once),
# for s = L (lands on its left flank, +x) and R. Built from a few body parameters keyed over the clip and eased:
#   roll   degrees about the body's long axis (Y) — 90 = flat on its side; the top goes to the side that lands
#   pitch  nose down (+) / up, degrees about X
#   ox, oz root offset: sideways (towards the landing side, m) and up/down (m). The rotation pivots at the root
#          (on the ground under the belly), so on its side the barrel (belly 0.98 m up, ~0.38 m half-width) is
#          lifted back to rest ON the ground: ox -0.43, oz +0.38 at roll 90.
#   front  (swing, flex) of both front legs, hind (swing, flex) of both hind legs — same leg() as the gaits
#   neck   (pitch, side): side bends the neck towards the landing side (head resting on the ground)
# Cattle get up hindquarters first, kneeling on the front knees (carpi), then push up in front: getup follows that.
def ease(u): return u * u * (3 - 2 * u)
def keyed1(u, keys):
    """non-looping eased interpolation of tuples: keys = [(t, (v...)), ...], t ascending in [0,1]"""
    if u <= keys[0][0]: return keys[0][1]
    for (t0, a), (t1, b) in zip(keys, keys[1:]):
        if u <= t1:
            k = ease((u - t0) / (t1 - t0))
            return tuple(x + (y - x) * k for x, y in zip(a, b))
    return keys[-1][1]
# fFa = forearm swing (elbow→knee), apart from the upper arm, so the front legs can fold UNDER the chest when
# lying sternal (upper arm back, forearm forward, cannon tucked back) instead of sticking out in front.
#            roll pitch  ox     oz     fSw fFl  hSw hFl  nP   nS   fFa
STAND   =   (0,   0,    0,     0,     0,  0,   0,  0,   -4,  0,   0)
BUCKLE  =   (12,  14,   0.0,  -0.18,  14, 95,  -4, 18,  10,  -6,  14)
TIP     =   (55,  6,   -0.15,  0.05,  28, 40,  12, 30,  18,  -12, 28)
FLAT    =   (90,  0,   -0.43,  0.38,  10, 30,  -6, 26,  -6,  16,  10)
STERNAL =   (0,   -4,   0,    -0.56, -35, 170, 62, 150, 6,   0,   80)
KNEEL   =   (0,   18,   0,    -0.30,  5,  150, -8, 30,  14,  0,   0)
def pose_down_param(D, v, s, t, kick=0.0):
    roll, pitch, ox, oz, fsw, ffl, hsw, hfl, nP, nS, ffa = v
    sg = 1 if s == "L" else -1
    B = ry(sg * roll) @ rx(-pitch)
    D["root"] = B
    D["spine0"] = B; D["spine1"] = B @ rx(0.8 * math.sin(t * 2.6))
    for side in ("L", "R"):
        k = kick * math.sin(t * 7 + (0 if side == "L" else 1.7))
        D[f"fl1{side}"] = B @ rx(fsw + 6 * k)
        D[f"fl2{side}"] = B @ rx(ffa + 6 * k)
        D[f"fl3{side}"] = D[f"fl4{side}"] = B @ rx(ffa + 6 * k - ffl - 14 * k)
        leg(D, "hl", side, hsw - 6 * k, hfl + 12 * k, 0, base=B)
    D["neck"] = D["spine1"] @ rx(nP) @ rz(sg * nS)
    D["neck2"] = D["neck"] @ rx(nP * 0.3) @ rz(sg * nS * 0.4)
    D["head"] = D["neck2"]
    D["hump"] = D["spine1"]; D["dewlap"] = D["neck"]
    D["tail1"] = B @ rz(10 * math.sin(t * 2.1)) @ rx(-8); D["tail2"] = D["tail1"] @ rx(-5); D["tail3"] = D["tail2"]
    ears(D, t, D["head"])
    return D, Vector((sg * ox, 0, oz))
def pose_fall(s):
    def fn(p, t):
        v = keyed1(p, [(0.0, STAND), (0.22, BUCKLE), (0.6, TIP), (0.8, FLAT), (1.0, FLAT)])
        v = list(v)
        if p > 0.8: v[0] += 5 * math.exp(-(p - 0.8) * 30) * math.sin((p - 0.8) * 60)   # thud and a rock on landing
        flail = math.sin(math.pi * min(1, max(0, (p - 0.2) / 0.6)))
        return pose_down_param({}, v, s, t, kick=0.8 * flail)
    return fn
def pose_down(s):
    def fn(p, t):
        v = list(FLAT)
        lift = bump(p, 0.55, 0.09)                      # tries to lift its head once a loop
        v[9] = FLAT[9] - 34 * lift; v[8] = FLAT[8] + 12 * lift
        v[3] = FLAT[3] + 0.012 * math.sin(2 * math.pi * p * 3)     # heavy breathing
        return pose_down_param({}, v, s, t, kick=0.25 * bump(p, 0.2, 0.06))
    return fn
def pose_getup(s):
    def fn(p, t):
        v = keyed1(p, [(0.0, FLAT), (0.32, STERNAL), (0.42, STERNAL), (0.7, KNEEL), (0.78, KNEEL), (1.0, STAND)])
        return pose_down_param({}, v, s, t)
    return fn

CLIPS = {"idle": (8.0, pose_idle), "walk": (1.3, pose_walk), "graze": (6.0, pose_graze)}
for s in ("L", "R"):
    CLIPS["fall" + s] = (1.0, pose_fall(s))
    CLIPS["down" + s] = (3.0, pose_down(s))
    CLIPS["getup" + s] = (2.4, pose_getup(s))
ONCE = {"fallL", "fallR", "getupL", "getupR"}   # one-shots: the last frame is the end pose, not the first again
arm.animation_data_create()
FPS = 30
for name, (secs, fn) in CLIPS.items():
    n = round(secs * FPS)
    act = bpy.data.actions.new(name); act.use_fake_user = True
    arm.animation_data.action = act
    for f in range(n + 1):
        p = f / n if name in ONCE else (f % n) / n
        D, off = fn(p, p * secs)
        apply(D, off)
        for b in order:
            pb = arm.pose.bones[b]
            pb.keyframe_insert("rotation_quaternion", frame=f, group=b)
            if b == "root": pb.keyframe_insert("location", frame=f, group=b)
arm.animation_data.action = None
for pb in arm.pose.bones:
    pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)

# ------------------------------------------------------------------ previews
if PREVIEW:
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "STUDIO"; sc.display.shading.color_type = "VERTEX"
    sc.render.resolution_x, sc.render.resolution_y = 560, 400
    cd = bpy.data.cameras.new("c"); cd.type = "ORTHO"; cd.ortho_scale = 3.0
    cam = bpy.data.objects.new("c", cd); sc.collection.objects.link(cam); sc.camera = cam
    shots = [("idle", 0.2, (4, -0.2, 0.8)), ("walk", 0.0, (4, -0.2, 0.8)), ("walk", 0.5, (4, -0.2, 0.8)),
             ("graze", 0.3, (4, -0.2, 0.8)), ("idle", 0.0, (2.6, -2.8, 1.5))]
    if os.environ.get("COW_FALL_SHOTS"):   # §56: the knock-down clips, from the front-left
        shots = [(c, ph, (2.6, -2.8, 1.5)) for c, ph in (("fallL", 0.22), ("fallL", 0.6), ("fallL", 1.0), ("downL", 0.55),
                 ("getupL", 0.37), ("getupL", 0.74), ("getupL", 1.0))] + [(c, ph, (4, -0.2, 0.8)) for c, ph in (("fallL", 0.22), ("getupL", 0.37), ("getupL", 0.74))]
    for clip, ph, loc in shots:
        arm.animation_data.action = bpy.data.actions[clip]
        sc.frame_set(int(ph * bpy.data.actions[clip].frame_range[1]))
        cam.location = loc
        cam.rotation_euler = (Vector((0, -0.2, 0.75)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = f"{PREVIEW}_{clip}_{int(ph*100):02d}_{int(loc[0])}.png"
        bpy.ops.render.render(write_still=True)
    arm.animation_data.action = None
    bpy.data.objects.remove(cam)

# ------------------------------------------------------------------ export
bpy.ops.object.select_all(action="SELECT")
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_animations=True,
                          export_animation_mode="ACTIONS", export_force_sampling=True, export_skins=True,
                          export_def_bones=False, export_vertex_color="ACTIVE", export_yup=True,
                          export_reset_pose_bones=True)
print("EXPORTED", OUT)
