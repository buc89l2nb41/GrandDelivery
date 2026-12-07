// Character pipeline: Blender/MPFB skinned GLB -> game GLB (METHODS §18.5)
//   resample (drop redundant animation keys) -> dedup/prune -> textures resized
//   -> KTX2 (ETC1S for colour, UASTC for normal maps) -> meshopt (geometry + animation)
//   + material fixes the Blender exporter can't express: hair/eyebrows = alphaTest MASK, double sided.
// usage: node tools/build_chars.mjs assets_src/chars public/chars [maxTex=1024]
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, prune, dedup, resample } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const [inDir, outDir, maxTexArg] = process.argv.slice(2);
const maxTex = +(maxTexArg || 1024);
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
    const n = m.getName().toLowerCase();
    if (/(short|long|bob|braid|ponytail|afro|eyebrow|eyelash|atlas)/.test(n)) {
      m.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true);
    } else {
      m.setAlphaMode('OPAQUE');
    }
  }
  await doc.transform(
    resample({ tolerance: 1e-4 }), dedup(), prune(),
    textureCompress({ encoder: sharp, resize: f.startsWith('crowd') ? [1536, 1024] : [maxTex, maxTex], targetFormat: 'png' }),
    ktx2({ isUASTC: true, slots: /normalTexture/, generateMipmap: true, isNormalMap: true, enableRDO: true, rdoQualityLevel: 2, needSupercompression: true, imageDecoder }),
    ktx2({ isUASTC: false, slots: /^(?!normalTexture).*/, qualityLevel: 180, generateMipmap: true, imageDecoder }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const bytes = await io.writeBinary(doc);
  await fs.writeFile(path.join(outDir, f), bytes);
  const before = (await fs.stat(path.join(inDir, f))).size;
  const anims = doc.getRoot().listAnimations().map((a) => a.getName()).join(',');
  console.log(f, (before / 1e6).toFixed(2), '->', (bytes.length / 1e6).toFixed(2), 'MB', anims);
}
