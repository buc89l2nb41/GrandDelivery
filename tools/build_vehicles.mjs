// Vehicle pipeline: tools/bl_vehicles.py GLB -> game GLB (METHODS §20)
//   material fixes the Blender exporter can't express (glass = BLEND, thin canopy double-sided)
//   -> weld/dedup/prune -> meshopt (quantised positions/normals). No textures: materials are flat PBR,
//   so the KTX2 step of build_chars.mjs is skipped automatically (it would run if textures appear).
// usage: node tools/build_vehicles.mjs assets_src/vehicles public/vehicles
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune, dedup, weld, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const [inDir = 'assets_src/vehicles', outDir = 'public/vehicles'] = process.argv.slice(2);
const imageDecoder = async (buf) => {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
await fs.mkdir(outDir, { recursive: true });

for (const f of await fs.readdir(inDir)) {
  if (!f.endsWith('.glb')) continue;
  const doc = await io.read(path.join(inDir, f));
  for (const m of doc.getRoot().listMaterials()) {
    const n = m.getName();
    if (n === 'glass') m.setAlphaMode('BLEND').setDoubleSided(true);
    else m.setAlphaMode('OPAQUE');
    if (n === 'canopy') m.setDoubleSided(true);
  }
  const steps = [weld(), dedup(), prune()];
  if (doc.getRoot().listTextures().length) {
    steps.push(
      textureCompress({ encoder: sharp, resize: [512, 512], targetFormat: 'png' }),
      ktx2({ isUASTC: false, slots: /.*/, qualityLevel: 180, generateMipmap: true, imageDecoder }),
    );
  }
  steps.push(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await doc.transform(...steps);
  const bytes = await io.writeBinary(doc);
  await fs.writeFile(path.join(outDir, f), bytes);
  const before = (await fs.stat(path.join(inDir, f))).size;
  const nodes = doc.getRoot().listNodes().map((n) => n.getName()).join(',');
  const mats = doc.getRoot().listMaterials().map((m) => m.getName()).join(',');
  console.log(f, (before / 1e6).toFixed(2), '->', (bytes.length / 1e6).toFixed(3), 'MB | nodes', nodes, '| mats', mats);
}
