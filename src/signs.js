// Painted shop signboards and a billboard, drawn on canvas. All names and brands are fictional
// (ordinary family names / generic trades, no real companies, no religious names).
import * as THREE from 'three';
import { fit } from './lowmem.js';

const SHOPS = [
  ['गुप्ता किराना स्टोर', 'GUPTA KIRANA STORE', 'राशन · दाल · मसाले'],
  ['राजू मोबाइल पॉइंट', 'RAJU MOBILE POINT', 'रिचार्ज · रिपेयर'],
  ['अजंता टेलर्स', 'AJANTA TAILORS', 'लेडीज़ एवं जेंट्स'],
  ['न्यू भारत मेडिकल', 'NEW BHARAT MEDICAL', 'दवाइयाँ उपलब्ध'],
  ['लकी चाय कॉर्नर', 'LUCKY CHAI CORNER', 'चाय · समोसा · पकौड़ा'],
  ['वर्मा इलेक्ट्रिकल्स', 'VERMA ELECTRICALS', 'पंखा · वायरिंग · बल्ब'],
  ['कुमार साइकिल वर्क्स', 'KUMAR CYCLE WORKS', 'पंचर · सर्विस'],
  ['रॉयल हेयर सैलून', 'ROYAL HAIR SALOON', 'कटिंग · शेविंग'],
  ['ताज़ा फ्रूट जूस', 'TAAZA FRUIT JUICE', 'गन्ना · मौसमी'],
  ['पटेल हार्डवेयर', 'PATEL HARDWARE', 'सीमेंट · पाइप · पेंट'],
  ['शर्मा स्वीट्स', 'SHARMA SWEETS', 'लड्डू · जलेबी · बर्फी'],
  ['सिंह ऑटो पार्ट्स', 'SINGH AUTO PARTS', 'टायर · बैटरी'],
  ['मीना फोटो स्टूडियो', 'MEENA PHOTO STUDIO', 'पासपोर्ट फोटो'],
  ['जय किसान बीज भंडार', 'JAI KISAN BEEJ BHANDAR', 'बीज · खाद'],
];
const STYLES = [
  ['#f2c230', '#b3261e', '#1d1d1d'], ['#1f5fa8', '#ffffff', '#ffe066'], ['#b3261e', '#fff4d6', '#ffe066'],
  ['#2e7d4f', '#ffffff', '#ffe9a8'], ['#ffffff', '#1f4fa0', '#c0392b'], ['#ff8f1f', '#1d1d1d', '#ffffff'],
  ['#6a2c8f', '#ffffff', '#ffd54f'], ['#e8e0cc', '#8a1c1c', '#2b4a7a'],
];
const FONT = '"Nirmala UI", "Noto Sans Devanagari", "Mangal", sans-serif';

function weather(g, w, h, seed) {
  let s = seed * 9973;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // sun fade + dust
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(255,240,210,0.10)'); grad.addColorStop(1, 'rgba(90,70,50,0.22)');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,245,230' : '60,45,30'},${r() * 0.12})`; g.fillRect(r() * w, r() * h, 2, 2); }
  // rust/rain streaks from the top edge
  for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(110,70,40,${0.05 + r() * 0.1})`; g.fillRect(r() * w, 0, 2 + r() * 4, h * (0.3 + r() * 0.7)); }
  // chipped paint
  for (let i = 0; i < 25; i++) { g.fillStyle = 'rgba(150,150,145,0.5)'; g.beginPath(); g.arc(r() * w, r() * h, 1 + r() * 5, 0, 7); g.fill(); }
}

const cache = new Map();
export function signMaterial(i) {
  const key = i % (SHOPS.length * 2);
  if (cache.has(key)) return cache.get(key);
  const [hi, en, sub] = SHOPS[key % SHOPS.length];
  const [bg, fg, accent] = STYLES[(key * 3 + 1) % STYLES.length];
  const w = 1024, h = 256;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = accent; g.lineWidth = 10; g.strokeRect(12, 12, w - 24, h - 24);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = fg; g.font = `bold 96px ${FONT}`;
  g.fillText(hi, w / 2, 92, w - 80);
  g.fillStyle = accent; g.font = `bold 44px ${FONT}`;
  g.fillText(en, w / 2, 170, w - 120);
  g.fillStyle = fg; g.font = `32px ${FONT}`;
  g.fillText(`${sub}   ☎ 98${(100 + key * 37) % 900 + 100}-XXXXX`, w / 2, 220, w - 120);
  weather(g, w, h, key + 1);
  const t = new THREE.CanvasTexture(fit(c));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.75 });
  cache.set(key, m);
  return m;
}

// Fictional brands only.
export function billboardMaterial() {
  const w = 1024, h = 512;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#ff7a1a'); grad.addColorStop(1, '#c2185b');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,0.15)';
  for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(800, 260, 60 + i * 45, 0, 7); g.lineWidth = 6; g.strokeStyle = 'rgba(255,255,255,0.12)'; g.stroke(); }
  g.fillStyle = '#ffffff'; g.font = `bold 120px ${FONT}`; g.textAlign = 'left';
  g.fillText('CHALO COLA', 50, 170);
  g.font = `bold 64px ${FONT}`; g.fillText('गर्मी में ठंडक का नाम', 54, 270);
  g.font = `40px ${FONT}`; g.fillText('सिर्फ ₹10 · हर दुकान पर', 56, 340);
  // bottle silhouette
  g.fillStyle = '#3b1f0f'; g.beginPath(); g.roundRect(760, 120, 110, 300, 30); g.fill(); g.fillRect(795, 70, 40, 60);
  g.fillStyle = '#ffde59'; g.fillRect(760, 230, 110, 60);
  weather(g, w, h, 77);
  const t = new THREE.CanvasTexture(fit(c));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
}

// Coach livery: blue with cream band, barred windows, grime and rust streaks. Fictional operator.
export function coachMaterial(n) {
  const w = 2048, h = 320;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#34506f'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e4d8b4'; g.fillRect(0, h * 0.72, w, h * 0.06);
  g.fillStyle = '#e4d8b4'; g.font = `bold 34px ${FONT}`;
  g.fillText(`KESARI RAIL · ${21000 + n * 137}   सामान्य श्रेणी`, 330, h * 0.9);
  // windows with bars
  for (let x = 230; x < w - 220; x += 166) {
    g.fillStyle = '#16181a'; g.fillRect(x, h * 0.28, 100, h * 0.32);
    g.fillStyle = '#7d858a';
    for (let b = 0; b < 6; b++) g.fillRect(x + 6 + b * 17, h * 0.28, 4, h * 0.32);
  }
  // doors
  for (const x of [40, w - 150]) { g.fillStyle = '#20262c'; g.fillRect(x, h * 0.12, 110, h * 0.78); }
  // grime: darker lower half, rust streaks under windows
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(40,30,20,0.05)'); grad.addColorStop(0.65, 'rgba(60,45,30,0.15)'); grad.addColorStop(1, 'rgba(70,50,30,0.55)');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  let s = n * 31 + 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(120,70,40,${0.08 + r() * 0.15})`; g.fillRect(r() * w, h * 0.6, 2 + r() * 3, h * 0.4 * r()); }
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(30,25,20,${r() * 0.12})`; g.fillRect(r() * w, r() * h, 2, 2); }
  const t = new THREE.CanvasTexture(fit(c));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, metalness: 0.25 });
}
