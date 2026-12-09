// Save data in localStorage (METHODS §24.4): money, side-job records (best + wins), the time-trial ghost
// and the settings. One JSON blob, versioned; a corrupt or missing blob falls back to defaults.
const KEY = 'grandDelivery.save.v1';
// a phone starts on low quality (§83): pixel ratio 0.75, no GTAO, 1024 shadows; it can be raised in the menu
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const DEFAULTS = () => ({ money: 1250, records: {}, ghost: null, settings: { volume: 0.8, music: 0.7, sens: 1, quality: PHONE ? 'low' : 'high', bright: 1 } });

export function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (!s || typeof s !== 'object') return DEFAULTS();
    const d = DEFAULTS();
    return { ...d, ...s, settings: { ...d.settings, ...(s.settings || {}) }, records: s.records || {} };
  } catch { return DEFAULTS(); }
}

export function writeSave(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

export function clearSave() { try { localStorage.removeItem(KEY); } catch { /* private mode */ } }
