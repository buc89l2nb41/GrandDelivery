// Asset pipeline: JPG/PNG -> KTX2 (Basis ETC1S, UASTC for normal maps), props GLB -> resize + KTX2 + meshopt.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import { ktx2 } from 'ktx2-encoder/gltf-transform';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, prune, dedup, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

// usage: node tools/build_assets.mjs <texSrcDir> <texOutDir> <propsGlbDir> <modelsOutDir>
const [texDir, texOut, propsIn, modelsOut] = process.argv.slice(2);
await fs.mkdir(texOut, { recursive: true });
const imageDecoder = async (buf) => {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};

let tIn = 0, tOut = 0;
for (const f of await fs.readdir(texDir)) {
  if (!/\.(jpg|png)$/.test(f)) continue;
  const p = path.join(texDir, f);
  const src = await fs.readFile(p);
  const normal = /nor_gl/.test(f);
  const out = await encodeToKTX2(new Uint8Array(src), {
    isUASTC: normal, isNormalMap: normal, needSupercompression: true, enableRDO: normal, rdoQualityLevel: 1.5,
    qualityLevel: 160, compressionLevel: 2, generateMipmap: true, isPerceptual: !normal && !/rough/.test(f), imageDecoder,
  });
  await fs.writeFile(path.join(texOut, f.replace(/\.(jpg|png)$/, '.ktx2')), out);
  tIn += src.length; tOut += out.length;
}
console.log(`textures: ${(tIn / 1e6).toFixed(1)} MB -> ${(tOut / 1e6).toFixed(1)} MB KTX2`);

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
await fs.mkdir(modelsOut, { recursive: true });
for (const f of await fs.readdir(propsIn)) {
  if (!f.endsWith('.glb') || /tree/.test(f)) continue;
  const doc = await io.read(path.join(propsIn, f));
  await doc.transform(dedup(), prune(), weld(),
    textureCompress({ encoder: sharp, resize: [512, 512], targetFormat: 'png' }),
    ktx2({ isUASTC: false, qualityLevel: 160, generateMipmap: true, imageDecoder }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const bytes = await io.writeBinary(doc);
  await fs.writeFile(path.join(modelsOut, f), bytes);
  const before = (await fs.stat(path.join(propsIn, f))).size;
  console.log(f, (before / 1e6).toFixed(2), '->', (bytes.length / 1e6).toFixed(2), 'MB');
}
