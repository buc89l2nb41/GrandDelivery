# Blender headless: import glTF, report, decimate to a triangle budget, put origin at base centre, export GLB.
# usage: blender -b --factory-startup -P bl_clean.py -- in.gltf out.glb max_tris
import bpy, sys, mathutils
argv = sys.argv[sys.argv.index('--') + 1:]
src, dst, budget = argv[0], argv[1], int(argv[2])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)
total = sum(tris(o) for o in meshes)
ratio = min(1.0, budget / max(total, 1))
for o in meshes:
    if ratio < 1.0:
        m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = ratio
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=m.name)
# apply transforms and compute world bbox
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
mn = mathutils.Vector((1e9,)*3); mx = -mn
for o in meshes:
    for v in o.data.vertices:
        w = o.matrix_world @ v.co
        mn = mathutils.Vector(map(min, mn, w)); mx = mathutils.Vector(map(max, mx, w))
off = mathutils.Vector(((mn.x+mx.x)/2, (mn.y+mx.y)/2, mn.z))  # Blender Z-up
for o in meshes:
    o.data.transform(mathutils.Matrix.Translation(-off))
after = sum(tris(o) for o in meshes)
size = mx - mn
print(f"REPORT {src.split('/')[-1]} tris {total} -> {after} size(m) {size.x:.2f} {size.y:.2f} {size.z:.2f}")
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_apply=True, export_yup=True)
