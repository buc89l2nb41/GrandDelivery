"""
drape.py — procedural sari pallu and dupatta for MPFB characters (METHODS §22).

A drape is a RIBBON mesh swept along a path of anatomical control points that are defined relative
to the rig's rest-pose bones (pelvis, spine_01..03, neck_01, upperarm_l/r) — so it fits any body
the spec produces. Steps:
  1. control points (+ width, + "snap" flag) -> Catmull-Rom centreline, N samples
  2. width direction = tangent x outward-normal (outward = away from the spine axis)
  3. "drape solve" (cheap, no cloth sim): repeat { snap/push vertices to body surface + offset
     via BVH nearest; smooth along the length } so the fabric hugs the chest/shoulder and
     hanging ends fall clear of the back
  4. faint fold ripples across the width
  5. UVs straight into the character atlas: fabric columns -> the tinted garment cell,
     edge columns -> the gold zari trim strip (cell 5 right half)
  6. skin weights: inverse-distance blend of the 4 nearest TORSO vertices of the body
     (arms excluded so the shoulder drape doesn't stretch when arms swing); below the hip the
     hanging ends fade to pelvis/spine_01 so they sway with the hips, not with one thigh.
"""
import bpy, bmesh, math
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

TORSO = {"pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "clavicle_l", "clavicle_r"}


def catmull(pts, t):
    n = len(pts) - 1
    i = min(int(t * n), n - 1); u = t * n - i
    p0, p1, p2, p3 = pts[max(i - 1, 0)], pts[i], pts[i + 1], pts[min(i + 2, n)]
    return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u ** 3)


def lerp_list(vals, t):
    n = len(vals) - 1
    i = min(int(t * n), n - 1); u = t * n - i
    return vals[i] * (1 - u) + vals[i + 1] * u


def paths(arm, kind):
    b = arm.data.bones
    hd = lambda n: b[n].head_local.copy()
    L, F, Z = Vector((1, 0, 0)), Vector((0, -1, 0)), Vector((0, 0, 1))
    if (b["ball_l"].head_local - b["foot_l"].head_local).y > 0:
        F = -F
    if b["upperarm_l"].head_local.x < 0:
        L = -L
    H, S1, S2, S3, N = hd("pelvis"), hd("spine_01"), hd("spine_02"), hd("spine_03"), hd("neck_01")
    shoulder = lambda s: N.lerp(hd("upperarm_" + s), 0.55) + Z * 0.07
    knee_z = hd("calf_l").z
    hip_z = hd("thigh_l").z
    if kind == "pallu":
        # right hip -> across the front waist -> up over the left breast -> over the LEFT shoulder -> down the back
        P = [H - L * 0.14 + F * 0.12 + Z * 0.05, S1 - L * 0.02 + F * 0.14 + Z * 0.02, S3 + L * 0.06 + F * 0.14 - Z * 0.05,
             shoulder("l"), S3 + L * 0.09 - F * 0.14 - Z * 0.03, S1 + L * 0.10 - F * 0.15 - Z * 0.06,
             Vector(((S1 + L * 0.11).x, (S1 - F * 0.2).y, knee_z + 0.05))]
        W = [0.16, 0.24, 0.26, 0.13, 0.28, 0.34, 0.38]
        snap = [1, 1, 1, 1, 1, 0.5, 0]
    else:  # dupatta: ends hang down the back, U across the chest, over both shoulders
        P, W, snap = [], [], []
        half = [(Vector(((L * 0.14).x, (S2 - F * 0.17).y, hip_z - 0.25)), 0.30, 0),
                (S2 + L * 0.10 - F * 0.15, 0.22, 1), (shoulder("l"), 0.12, 1),
                (S3 + L * 0.10 + F * 0.14 - Z * 0.04, 0.20, 1)]
        for p, w, s in half:
            P.append(p); W.append(w); snap.append(s)
        P.append(S2 + F * 0.17 - Z * 0.02); W.append(0.24); snap.append(1)
        for p, w, s in reversed(half):
            m = p.copy(); m.x = 2 * S2.x - m.x   # mirror across the spine
            P.append(m); W.append(w); snap.append(s)
    axis = (H, N)
    return P, W, snap, axis, hip_z


def build(kind, arm, collider, mat, fabric_rect, trim_rect, name, N=56, M=10, offset=0.013):
    P, W, SNAP, (A, B), hip_z = paths(arm, kind)
    dg = bpy.context.evaluated_depsgraph_get()
    bvh = BVHTree.FromObject(collider, dg)
    rows = []
    for i in range(N + 1):
        t = i / N
        c = catmull(P, t)
        tan = (catmull(P, min(1, t + 0.01)) - catmull(P, max(0, t - 0.01))).normalized()
        ab = B - A; k = max(0.0, min(1.0, (c - A).dot(ab) / ab.length_squared))
        out = (c - (A + ab * k)); out = out.normalized() if out.length > 1e-4 else Vector((0, 0, 1))
        w = tan.cross(out).normalized()
        half = lerp_list(W, t) / 2
        rows.append([c + w * (-half + 2 * half * j / M) for j in range(M + 1)])
    snapw = [lerp_list(SNAP, i / N) for i in range(N + 1)]

    # drape solve: snap / push out, then smooth along the length
    for it in range(8):
        for i, row in enumerate(rows):
            for j, v in enumerate(row):
                loc, nrm, _, d = bvh.find_nearest(v)
                if loc is None:
                    continue
                side = (v - loc).dot(nrm)
                target = loc + nrm * offset
                if side < offset:                      # inside or touching: push out
                    row[j] = target
                elif snapw[i] > 0:                     # snapped regions hug the body
                    row[j] = v.lerp(target, 0.6 * snapw[i])
        for i in range(1, N):
            for j in range(M + 1):
                rows[i][j] = rows[i][j] * 0.5 + (rows[i - 1][j] + rows[i + 1][j]) * 0.25
    # fold ripples (2 folds across, drifting along the length) and a soft gather at the edges
    for i, row in enumerate(rows):
        c = sum(row, Vector()) / len(row)
        loc, nrm, _, _ = bvh.find_nearest(c)
        nrm = nrm if nrm is not None else Vector((0, 0, 1))
        for j in range(M + 1):
            a = j / M
            row[j] = row[j] + nrm * (0.009 * math.sin(a * math.pi * 4 + i * 0.35) * math.sin(a * math.pi))

    bm = bmesh.new()
    vs = [[bm.verts.new(v) for v in row] for row in rows]
    bm.verts.ensure_lookup_table()
    uvl = bm.loops.layers.uv.new("UVMap")
    trimc = 1  # trim columns at each edge
    for i in range(N):
        for j in range(M):
            f = bm.faces.new((vs[i][j], vs[i][j + 1], vs[i + 1][j + 1], vs[i + 1][j]))
            f.smooth = True
            is_trim = j < trimc or j >= M - trimc
            for lp in f.loops:
                vi = next(r for r in range(N + 1) if lp.vert in vs[r])
                vj = vs[vi].index(lp.vert)
                if is_trim:
                    # trim texture varies only along v (bands parallel to the edge): u is constant
                    e = vj / trimc if vj <= trimc else (M - vj) / trimc
                    u0, u1, v0, v1 = trim_rect
                    lp[uvl].uv = ((u0 + u1) / 2, v0 + (v1 - v0) * min(1, max(0, e)))
                else:
                    u0, u1, v0, v1 = fabric_rect
                    lp[uvl].uv = (u0 + (u1 - u0) * (vj / M), v0 + (v1 - v0) * (vi / N))
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(mat)

    # weights from nearest torso vertices of the collider
    cg = {g.index: g.name for g in collider.vertex_groups}
    pts = []
    for v in collider.data.vertices:
        ws = {cg[g.group]: g.weight for g in v.groups if cg.get(g.group) in TORSO and g.weight > 0}
        if ws:
            pts.append((v.co.copy(), ws))
    kd = KDTree(len(pts))
    for k, (co, _) in enumerate(pts):
        kd.insert(co, k)
    kd.balance()
    groups = {}
    for v in me.vertices:
        acc = {}
        for co, k, d in kd.find_n(v.co, 4):
            for g, w in pts[k][1].items():
                acc[g] = acc.get(g, 0) + w / (d + 0.01)
        if v.co.z < hip_z:                       # hanging ends sway with the hips
            t = min(1, (hip_z - v.co.z) / 0.3)
            s = sum(acc.values()) or 1
            acc = {g: w / s * (1 - t) for g, w in acc.items()}
            acc["pelvis"] = acc.get("pelvis", 0) + 0.7 * t
            acc["spine_01"] = acc.get("spine_01", 0) + 0.3 * t
        s = sum(acc.values()) or 1
        for g, w in acc.items():
            if g not in groups:
                groups[g] = ob.vertex_groups.new(name=g)
            groups[g].add([v.index], w / s, "REPLACE")
    am = ob.modifiers.new("Armature", "ARMATURE"); am.object = arm
    ob.parent = arm
    print("DRAPE", kind, len(me.vertices), "verts")
    return ob
