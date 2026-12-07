"""
bl_human.py — build a game-ready, rigged, animated human with MPFB2 (MakeHuman for Blender), headless.

Run (from hero-scene/):
  set BLENDER_USER_RESOURCES=D:/Claude/GTAIndia/_blender_user
  blender -b -P tools/bl_human.py -- tools/chars/player_m.json

What it does (see docs/METHODS.md §18):
  1. MPFB HumanService.deserialize_from_dict(): phenotype macros + proxy body + clothes/hair/eyes + game_engine rig.
  2. Bakes clothing masks into real geometry (deletes hidden body faces), drops the high-res basemesh.
  3. Builds plain Principled-BSDF materials from the .mhmat textures, with texture work done in numpy:
     skin = lerp of two MakeHuman skin textures (South-Asian tone), clothes/hair recolor by luminance.
  4. Procedural animation (idle / walk / run / sit / ride / chat) keyed on the rig from code (anim_gait.py).
  5. Exports one skinned GLB with all actions; optional workbench preview renders.
"""
import bpy, sys, os, json, math, importlib
import numpy as np
from mathutils import Vector
import addon_utils

addon_utils.enable("bl_ext.user_default.mpfb", default_set=True)
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.assetservice import AssetService

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import anim_gait
importlib.reload(anim_gait)
import drape
importlib.reload(drape)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
spec = json.load(open(argv[0], encoding="utf-8"))
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, spec["out"])
TEXDIR = os.path.join(os.path.dirname(OUT), "tex_" + spec["name"])
os.makedirs(TEXDIR, exist_ok=True)
TEX = int(spec.get("texsize", 1024))

# ---------------------------------------------------------------- 1. human
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

ph = TargetService.get_default_macro_info_dict()
for k, v in spec["phenotype"].items():
    ph[k] = v
hi = HumanService._create_default_human_info_dict()
hi.update({
    "name": spec["name"], "phenotype": ph, "rig": "game_engine",
    "eyes": spec.get("eyes", "low-poly.mhclo"), "eyebrows": spec.get("eyebrows", ""),
    "eyelashes": "", "hair": spec.get("hair", ""), "proxy": spec["proxy"],
    "clothes": spec.get("clothes", []), "skin_mhmat": "", "skin_material_type": "NONE",
    "alternative_materials": {},
})
st = HumanService.get_default_deserialization_settings()
st["subdiv_levels"] = 0
basemesh = HumanService.deserialize_from_dict(hi, st)
arm = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
arm.name = spec["name"]

# ---------------------------------------------------------------- 2. bake masks, drop basemesh
def delete_verts_in_group(obj, gname, invert):
    import bmesh
    vg = obj.vertex_groups.get(gname)
    if vg is None:
        return 0
    idx = vg.index
    me = obj.data
    bm = bmesh.new(); bm.from_mesh(me)
    dl = bm.verts.layers.deform.verify()
    kill = []
    for v in bm.verts:
        inside = idx in v[dl] and v[dl][idx] > 0.0
        # MASK modifier keeps verts IN the group; invert keeps verts NOT in group
        keep = (not inside) if invert else inside
        if not keep:
            kill.append(v)
    bmesh.ops.delete(bm, geom=kill, context="VERTS")
    bm.to_mesh(me); bm.free()
    return len(kill)

meshes = [o for o in bpy.data.objects if o.type == "MESH"]
proxy = None
for o in meshes:
    if o is basemesh:
        continue
    for m in list(o.modifiers):
        if m.type == "MASK":
            n = delete_verts_in_group(o, m.vertex_group, m.invert_vertex_group)
            print("MASK", o.name, m.vertex_group, "deleted", n)
            o.modifiers.remove(m)
    if "1591" in o.name or "1605" in o.name or "generic" in o.name or "proxy741" in o.name or "muscle" in o.name:
        proxy = o

# clothes "Delete.*" groups live on the basemesh; transfer them to the proxy by nearest basemesh vertex
if proxy is not None:
    from mathutils.kdtree import KDTree
    bme = basemesh.data
    kd = KDTree(len(bme.vertices))
    for v in bme.vertices:
        kd.insert(v.co, v.index)
    kd.balance()
    dgroups = [g for g in basemesh.vertex_groups if g.name.startswith("Delete.")]
    if dgroups:
        dset = {g.index for g in dgroups}
        hidden = set()
        for v in bme.vertices:
            if any(e.group in dset and e.weight > 0 for e in v.groups):
                hidden.add(v.index)
        import bmesh
        bm = bmesh.new(); bm.from_mesh(proxy.data)
        kill = []
        for f in bm.faces:
            # a proxy face is hidden only if all its corners map onto hidden base verts
            if all(kd.find(v.co)[1] in hidden for v in f.verts):
                kill.append(f)
        bmesh.ops.delete(bm, geom=kill, context="FACES_ONLY")
        loose = [v for v in bm.verts if not v.link_faces]
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
        bm.to_mesh(proxy.data); bm.free()
        print("PROXY hidden faces removed", len(kill))
    bpy.data.objects.remove(basemesh)
    body = proxy
else:
    # no proxy: keep basemesh but bake its masks (helpers + clothes deletes)
    for m in list(basemesh.modifiers):
        if m.type == "MASK":
            delete_verts_in_group(basemesh, m.vertex_group, m.invert_vertex_group)
            basemesh.modifiers.remove(m)
    if basemesh.data.shape_keys:
        basemesh.shape_key_clear()
    body = basemesh
body.name = spec["name"] + ".body"

# ---------------------------------------------------------------- 3. materials
DATA = AssetService.get_asset_roots("clothes")[0].rsplit("clothes", 1)[0]

def mhmat_textures(path):
    d = os.path.dirname(path); out = {}
    for line in open(path, encoding="utf-8", errors="ignore"):
        p = line.split()
        if len(p) >= 2 and p[0] in ("diffuseTexture", "normalmapTexture"):
            f = os.path.join(d, os.path.basename(p[1]))
            if os.path.exists(f):
                out[p[0]] = f
    return out

def load_px(path):
    img = bpy.data.images.load(path, check_existing=False)
    if img.size[0] != TEX:
        img.scale(TEX, TEX)
    a = np.empty(TEX * TEX * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(TEX, TEX, 4)

def save_px(px, name):
    path = os.path.join(TEXDIR, name + ".png")
    img = bpy.data.images.new(name, TEX, TEX, alpha=True)
    img.pixels.foreach_set(px.astype(np.float32).ravel())
    img.filepath_raw = path; img.file_format = "PNG"; img.save()
    bpy.data.images.remove(img)
    return path

def recolor(px, rgb, keep=0.0, gamma=1.0):
    """luminance-preserving recolor: keeps folds/AO of the source, replaces hue."""
    lum = px[..., 0] * 0.299 + px[..., 1] * 0.587 + px[..., 2] * 0.114
    m = max(float(np.median(lum[px[..., 3] > 0.5])) if (px[..., 3] > 0.5).any() else 0.5, 1e-3)
    l = np.clip(lum / m, 0, 2.2) ** gamma
    out = px.copy()
    for c in range(3):
        out[..., c] = np.clip(px[..., c] * keep + l * rgb[c] * (1 - keep), 0, 1)
    return out

def make_material(name, color_path, normal_path=None, alpha=False, rough=0.8):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree; bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Specular IOR Level"].default_value = 0.35
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(color_path)
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if alpha:
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
        mat.surface_render_method = "DITHERED"
    if normal_path:
        nimg = bpy.data.images.load(normal_path); nimg.colorspace_settings.name = "Non-Color"
        nt2 = nt.nodes.new("ShaderNodeTexImage"); nt2.image = nimg
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(nt2.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat

def find_mhmat(objname):
    """the .mhmat next to the asset's .mhclo (file names don't always match the asset name)"""
    import glob
    key = objname.split(".", 1)[-1]
    for sub in ("clothes", "hair", "eyebrows", "eyelashes"):
        p = AssetService.find_asset_absolute_path(key + ".mhclo", asset_subdir=sub)
        if p:
            mats = sorted(glob.glob(os.path.join(os.path.dirname(p), "*.mhmat")))
            if mats:
                return mats[0], sub
    return None, None

# skin: mix two MakeHuman skin textures for a South-Asian tone, then a warm multiply
sk = spec["skin"]
pa = mhmat_textures(AssetService.find_asset_absolute_path(sk["a"] + ".mhmat", "skins"))["diffuseTexture"]
pb = mhmat_textures(AssetService.find_asset_absolute_path(sk["b"] + ".mhmat", "skins"))["diffuseTexture"]
skin = load_px(pa) * (1 - sk["mix"]) + load_px(pb) * sk["mix"]
skin[..., :3] *= np.array(sk.get("mul", [1, 1, 1]), dtype=np.float32)
skin[..., 3] = 1
skin = np.clip(skin, 0, 1)

# gather every part as (object, pixels, kind, normal-map path)
parts = [(body, skin, "skin", None)]
tints = spec.get("tints", {})
for o in [o for o in bpy.data.objects if o.type == "MESH" and o is not body]:
    key = o.name.split(".", 1)[-1]
    if key in ("low-poly", "high-poly"):
        ep = AssetService.find_asset_absolute_path(spec.get("eye_color", "brown") + ".mhmat", "eyes")
        parts.append((o, load_px(mhmat_textures(ep)["diffuseTexture"]), "eyes", None))
        continue
    mp, sub = find_mhmat(o.name)
    if not mp:
        print("WARN no mhmat for", o.name); continue
    t = mhmat_textures(mp)
    px = load_px(t["diffuseTexture"])
    if key in tints:
        tt = tints[key]
        px = recolor(px, tt["rgb"], tt.get("keep", 0.0), tt.get("gamma", 1.0))
    kind = sub if sub != "clothes" else ("shoes" if key.startswith("shoes") else "outfit")
    if kind not in ("hair", "eyebrows", "eyelashes"):
        px[..., 3] = 1
    parts.append((o, px, kind, t.get("normalmapTexture") if kind in ("outfit", "shoes") else None))

if not spec.get("atlas"):
    # ---- hero/player path: one Principled material per part, own textures + clothes normal maps
    for o, px, kind, nrm in parts:
        o.data.materials.clear()
        alpha = kind in ("hair", "eyebrows", "eyelashes")
        nm = spec["name"] + "_" + ("skin" if kind == "skin" else o.name.split(".", 1)[-1])
        if kind == "eyes":
            nm = spec["name"] + "_eyes"
        o.data.materials.append(make_material(nm, save_px(px, nm), nrm if spec.get("normals", True) else None,
                                              alpha=alpha, rough={"skin": 0.62, "hair": 0.55, "eyes": 0.2}.get(kind, 0.85)))
else:
    # ---- crowd path (METHODS §18.4): ONE mesh, ONE material, ONE atlas texture per variant.
    # Atlas cells (3x2): 0 skin | 1 outfit-upper | 2 outfit-lower
    #                    3 hair | 4 shoes        | 5 eyes
    # The outfit texture is put in two cells; mesh islands above the hip use cell 1, below use cell 2,
    # so the runtime shader can tint top and bottom garments separately (cell id is derived from UV).
    import bmesh
    C = TEX; atlas = np.zeros((2 * C, 3 * C, 4), dtype=np.float32); atlas[..., 3] = 1
    def put(cell, px):
        cx, cy = cell % 3, 1 - cell // 3           # Blender image rows go bottom-up; row 0 = top cells
        atlas[cy * C:(cy + 1) * C, cx * C:(cx + 1) * C] = px
    def remap(o, cell_of_face):
        me = o.data; uv = me.uv_layers.active.data
        pad = 0.012
        for poly in me.polygons:
            cell = cell_of_face(poly)
            cx, cy = cell % 3, 1 - cell // 3
            for li in poly.loop_indices:
                u, v = uv[li].uv
                u = min(max(u, 0.0), 1.0); v = min(max(v, 0.0), 1.0)
                uv[li].uv = ((cx + pad + u * (1 - 2 * pad)) / 3.0, (cy + pad + v * (1 - 2 * pad)) / 2.0)
    def remap_rect(o, rect, faces=None):
        """map each face's own 0..1 UVs into an atlas rectangle (u0, u1, v0, v1) in 0..1 atlas space"""
        uv = o.data.uv_layers.active.data
        for poly in o.data.polygons:
            if faces is not None and poly.index not in faces:
                continue
            for li in poly.loop_indices:
                u, v = uv[li].uv
                u = min(max(u, 0.0), 1.0); v = min(max(v, 0.0), 1.0)
                uv[li].uv = (rect[0] + (rect[1] - rect[0]) * u, rect[2] + (rect[3] - rect[2]) * v)
    PAD = 0.012
    # cell 5 is split: left half = eyes, right half = gold zari trim strip (untinted)
    EYES_RECT = ((2 + PAD) / 3, (2.5 - PAD) / 3, PAD / 2, (1 - PAD) / 2)
    TRIM_RECT = ((2.5 + PAD) / 3, (3 - PAD) / 3, PAD / 2, (1 - PAD) / 2)
    def cell_rect(cell, inset=0.25):
        cx, cy = cell % 3, 1 - cell // 3
        return ((cx + inset) / 3, (cx + 1 - inset) / 3, (cy + inset) / 2, (cy + 1 - inset) / 2)
    def zari(h, w):
        """procedural zari border: maroon edges, gold body with woven ripple and a dark centre line.
        Varies only along v (rows), so any u inside the strip samples the same band."""
        v = (np.arange(h, dtype=np.float32) + 0.5) / h
        gold = np.stack([0.80 + 0 * v, 0.58 + 0 * v, 0.20 + 0 * v], -1) * (0.82 + 0.18 * np.sin(v * 70.0))[:, None]
        maroon = np.array([0.34, 0.05, 0.07], np.float32)
        col = np.where(((v < 0.14) | (v > 0.86))[:, None], maroon, gold)
        col = np.where(((v > 0.47) & (v < 0.53))[:, None], np.array([0.45, 0.28, 0.08], np.float32), col)
        out = np.ones((h, w, 4), np.float32); out[..., :3] = col[:, None, :]
        return out
    hip = arm.data.bones["thigh_l"].head_local.z + 0.02
    desat = spec["atlas"].get("desat", {"upper": 0.85, "lower": 0.0})
    def grey(px, amount, level=0.78):
        lum = px[..., 0] * 0.299 + px[..., 1] * 0.587 + px[..., 2] * 0.114
        m = max(float(np.median(lum)), 1e-3)
        g = np.clip(lum / m * level, 0, 1)
        out = px.copy()
        for c in range(3):
            out[..., c] = px[..., c] * (1 - amount) + g * amount
        return out
    for o, px, kind, nrm in parts:
        if kind == "skin":
            if spec.get("long_skirt"):
                # legs live inside the long skirt: delete them so they can't poke through when walking
                bm = bmesh.new(); bm.from_mesh(o.data)
                kill = [f for f in bm.faces if 0.13 < f.calc_center_median().z < hip - 0.02
                        and abs(f.calc_center_median().x) < 0.22]
                bmesh.ops.delete(bm, geom=kill, context="FACES")
                bm.to_mesh(o.data); bm.free()
            put(0, px); remap(o, lambda f: 0)
        elif kind == "outfit":
            up = grey(px, desat["upper"])
            if spec["atlas"].get("blur_upper"):
                # plain blouse/kurta: box-blur away the printed stripes, keep the broad folds
                r = int(spec["atlas"]["blur_upper"])
                for ax in (0, 1):
                    cs = np.cumsum(np.pad(up, [(r + 1, r) if a == ax else (0, 0) for a in range(3)], mode="edge"), axis=ax)
                    up = (np.take(cs, range(2 * r + 1, cs.shape[ax]), axis=ax) - np.take(cs, range(0, cs.shape[ax] - 2 * r - 1), axis=ax)) / (2 * r + 1)
            lo = grey(px, desat["lower"])
            if spec["atlas"].get("blur_lower"):
                r = int(spec["atlas"]["blur_lower"])
                for ax in (0, 1):
                    cs = np.cumsum(np.pad(lo, [(r + 1, r) if a == ax else (0, 0) for a in range(3)], mode="edge"), axis=ax)
                    lo = (np.take(cs, range(2 * r + 1, cs.shape[ax]), axis=ax) - np.take(cs, range(0, cs.shape[ax] - 2 * r - 1), axis=ax)) / (2 * r + 1)
            put(1, up); put(2, lo)
            bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
            cell = {}
            low_faces = set()
            seen = set()
            for f in bm.faces:                   # connected islands -> classify by mean height
                if f.index in seen: continue
                stack, isl = [f], []
                seen.add(f.index)
                while stack:
                    g = stack.pop(); isl.append(g.index)
                    for e in g.edges:
                        for h in e.link_faces:
                            if h.index not in seen:
                                seen.add(h.index); stack.append(h)
                z = sum(bm.faces[i].calc_center_median().z for i in isl) / len(isl)
                for i in isl:
                    cell[i] = 1 if z > hip else spec.get("lower_cell", 2)   # kameez: lower_cell 1
                    if z <= hip: low_faces.add(i)
            if spec.get("long_skirt"):
                # stretch the skirt islands down to the ankles (lehenga / long-skirt silhouette) and
                # blend their weights toward the pelvis so the hem sways instead of following each thigh
                lower = set()
                for fi in low_faces:
                    lower.update(v.index for v in bm.faces[fi].verts)
                bm.verts.ensure_lookup_table()
                hem = min(bm.verts[i].co.z for i in lower) if lower else hip
                hem_goal = spec["long_skirt"].get("hem", 0.1)
                k = (hip - hem_goal) / max(hip - hem, 1e-3)
                bm.verts.ensure_lookup_table()
                cy = sum(bm.verts[i].co.y for i in lower) / max(len(lower), 1)
                pel = o.vertex_groups.get("pelvis") or o.vertex_groups.new(name="pelvis")
                flare = spec["long_skirt"].get("flare", 0.35)
                for i in lower:
                    co = o.data.vertices[i].co
                    if co.z >= hip:
                        continue
                    z = hip - (hip - co.z) * k
                    t = min(1.0, (hip - z) / max(hip - hem_goal, 1e-3))
                    co.x *= 1 + flare * t * t
                    co.y = cy + (co.y - cy) * (1 + flare * 0.8 * t * t)
                    co.z = z
                    a = 0.2 + 0.45 * t
                    for g in o.data.vertices[i].groups:
                        g.weight *= (1 - a)
                    pel.add([i], a, "ADD")
                print("SKIRT stretched k=%.2f verts=%d" % (k, len(lower)))
            bm.free()
            remap(o, lambda f: cell[f.index])
            if spec.get("hem_trim") and spec.get("long_skirt"):
                # zari band around the hem: faces in the lowest 8 cm get the trim strip, v from height
                # zari band = NEW geometry: a 7 cm strip extruded up from the skirt's open hem edge,
                # 3 mm outside the cloth, trim UVs (v = 0 at hem .. 1 at top), weights copied from
                # the hem vertices. (Re-mapping existing faces gave a zig-zag band: their edges are diagonal.)
                keep = (o.vertex_groups.get("keep") or o.vertex_groups.new(name="keep")).index
                bm = bmesh.new(); bm.from_mesh(o.data)
                dl = bm.verts.layers.deform.verify(); uvl = bm.loops.layers.uv.verify()
                zmin = min(v.co.z for v in bm.verts)
                hem_edges = [e for e in bm.edges if e.is_boundary and all(v.co.z < zmin + 0.3 for v in e.verts)]  # whole hem loop (its height wobbles after the stretch)
                cxy = Vector((sum(v.co.x for v in bm.verts) / len(bm.verts), sum(v.co.y for v in bm.verts) / len(bm.verts), 0))
                made = {}
                def lift(v, h):
                    key = (v.index, h)
                    if key not in made:
                        out = Vector((v.co.x - cxy.x, v.co.y - cxy.y, 0)).normalized()
                        nv = bm.verts.new(v.co + out * 0.004 + Vector((0, 0, h)))
                        nv[dl].clear()
                        for g, w in v[dl].items():
                            if g != keep: nv[dl][g] = w
                        nv[dl][keep] = 1.0            # protects the strip from the later decimate
                        made[key] = nv
                    return made[key]
                for e in hem_edges:
                    a_, b_ = e.verts
                    f = bm.faces.new((lift(a_, -0.005), lift(b_, -0.005), lift(b_, 0.065), lift(a_, 0.065)))
                    f.smooth = True
                    for lp in f.loops:
                        h = 0.0 if lp.vert in (made[(a_.index, -0.005)], made[(b_.index, -0.005)]) else 1.0
                        lp[uvl].uv = ((TRIM_RECT[0] + TRIM_RECT[1]) / 2, TRIM_RECT[2] + (TRIM_RECT[3] - TRIM_RECT[2]) * h)
                bm.to_mesh(o.data); bm.free()
                print("HEM trim edges", len(hem_edges))
        elif kind == "hair":
            put(3, px); remap(o, lambda f: 3)
        elif kind == "shoes":
            if spec.get("bare_feet"):
                # MakeHuman shoes all come with white socks; under a sari/kameez paint the socks in
                # the skin tone so they read as bare feet in dark sandals
                lum = px[..., 0] * 0.299 + px[..., 1] * 0.587 + px[..., 2] * 0.114
                sk_col = np.median(skin[skin.shape[0] // 3:, :, :3].reshape(-1, 3), axis=0)
                m = np.clip((lum - 0.45) / 0.15, 0, 1)[..., None]
                px = px.copy(); px[..., :3] = px[..., :3] * (1 - m) + sk_col * (0.7 + 0.3 * lum[..., None]) * m
            put(4, px); remap(o, lambda f: 4)
        elif kind == "eyes":
            atlas[0:C, 2 * C:2 * C + C // 2] = px[:, ::2]
            remap_rect(o, EYES_RECT)
        else:
            bpy.data.objects.remove(o)          # eyebrows/lashes: too small for crowd LOD
    atlas[0:C, 2 * C + C // 2:3 * C] = zari(C, C - C // 2)
    apath = os.path.join(TEXDIR, spec["name"] + "_atlas.png")
    img = bpy.data.images.new(spec["name"] + "_atlas", 3 * C, 2 * C, alpha=True)
    img.pixels.foreach_set(np.clip(atlas, 0, 1).ravel()); img.filepath_raw = apath; img.file_format = "PNG"; img.save()
    bpy.data.images.remove(img)
    mat = make_material(spec["name"] + "_atlas", apath, alpha=True, rough=0.8)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in meshes:
        o.data.materials.clear(); o.data.materials.append(mat)
        o.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    tgt = spec["atlas"].get("faces", 3200)
    if len(body.data.polygons) > tgt:
        # collapse-decimate keeps vertex groups (skin weights) and UVs; hair cards survive at ~0.3 ratio
        dm = body.modifiers.new("dec", "DECIMATE"); dm.ratio = tgt / len(body.data.polygons)
        dm.use_collapse_triangulate = True
        if body.vertex_groups.get("keep"):
            dm.vertex_group = "keep"; dm.invert_vertex_group = True
        for m in list(body.modifiers):
            if m.type == "ARMATURE":
                body.modifiers.remove(m)
        bpy.ops.object.modifier_apply(modifier="dec")
        am = body.modifiers.new("Armature", "ARMATURE"); am.object = arm
    if body.vertex_groups.get("keep"):
        body.vertex_groups.remove(body.vertex_groups["keep"])
    # drapes (sari pallu / dupatta) are generated AFTER decimation so their thin trim strips survive;
    # the decimated body is both the collision surface and the source of their skin weights
    for d in spec.get("drapes", []):
        ob = drape.build(d["type"], arm, body, mat, cell_rect(d.get("cell", 2)), TRIM_RECT, spec["name"] + "." + d["type"])
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True); body.select_set(True); bpy.context.view_layer.objects.active = body
        bpy.ops.object.join()
    print("ATLAS joined verts", len(body.data.vertices), "faces", len(body.data.polygons))

# ---------------------------------------------------------------- 4. animation
anim_gait.build_all(arm, spec.get("anims", ["idle", "walk", "run", "sit", "ride", "chat"]))

# ---------------------------------------------------------------- 5. previews + export
if spec.get("preview"):
    anim_gait.render_previews(arm, os.path.join(ROOT, "shots", "char_" + spec["name"]), spec["preview"])

for o in bpy.data.objects:
    o.select_set(True)
bpy.context.view_layer.objects.active = arm
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format="GLB", use_selection=True,
    export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
    export_frame_step=1, export_anim_single_armature=True, export_reset_pose_bones=True,
    export_def_bones=False, export_skins=True, export_morph=False, export_apply=False,
    export_yup=True, export_image_format="AUTO",
)
tri = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
print("EXPORTED", OUT, "faces", tri, "objects", [o.name for o in bpy.data.objects])
