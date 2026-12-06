/* DEADPIXEL recipe hashes: the Signal Rack state carried in a URL fragment. */

export function recipeToHash(doc) {
  const payload = {
    v: 1, s: doc.signalSeed >>> 0,
    e: (doc.effects || []).map(x => [x.filter, x.params || {}, x.enabled !== false, !!x.locked, x.paramLocks || {}, x.mix == null ? 1 : x.mix]),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let raw = ''; bytes.forEach(b => raw += String.fromCharCode(b));
  return '#r=' + btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function recipeFromHash(hash = location.hash) {
  if (!hash.startsWith('#r=')) return null;
  try {
    let raw = hash.slice(3).replaceAll('-', '+').replaceAll('_', '/');
    while (raw.length % 4) raw += '=';
    const bin = atob(raw), bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes));
    if (p.v !== 1 || !Array.isArray(p.e)) return null;
    return { seed: p.s >>> 0, effects: p.e.map((x, i) => ({ id: `shared_${i}`, filter: x[0], params: x[1] || {}, enabled: x[2] !== false, locked: !!x[3], paramLocks: x[4] || {}, mix: x[5] == null ? 1 : x[5] })) };
  } catch { return null; }
}
