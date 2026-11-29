/* DEADPIXEL share links — AES-GCM in the browser, ciphertext on the server.
   The key lives in the URL fragment and is never sent. The server only sees an
   opaque blob, an expiry, and a size. */

export const SHARE_MAX_BYTES = 64 * 1024 * 1024;
export const SHARE_TTL_HOURS = [24, 168, 720];


export function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text) {
  let value = String(text).replaceAll('-', '+').replaceAll('_', '/');
  while (value.length % 4) value += '=';
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function generateKey() {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return { key, keyText: toBase64Url(raw) };
}

/* payload = 12-byte IV || AES-GCM ciphertext */
export async function encryptShare(bytes) {
  const { key, keyText } = await generateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const payload = new Uint8Array(iv.length + cipher.length);
  payload.set(iv, 0);
  payload.set(cipher, iv.length);
  return { payload, keyText };
}

export async function decryptShare(payload, keyText) {
  const raw = fromBase64Url(keyText);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  const iv = payload.subarray(0, 12);
  const cipher = payload.subarray(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new Uint8Array(plain);
}

export async function uploadShare(payload, { ttlHours = 168 } = {}) {
  if (payload.byteLength > SHARE_MAX_BYTES) throw new Error('PROJECT TOO LARGE FOR A SHARE LINK');
  let response;
  try {
    response = await fetch('/v1/share', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Share-TTL': String(ttlHours),
      },
      body: payload,
    });
  } catch (_) {
    throw new Error('SHARE SERVICE UNREACHABLE — CHECK THE NETWORK');
  }
  if (!response.ok) {
    let detail = '';
    try { detail = (await response.json()).error || ''; } catch (_) { /* no body */ }
    throw new Error(detail || 'SHARE UPLOAD REJECTED (' + response.status + ')');
  }
  return response.json();
}

export function shareLink(id, keyText) {
  return `${location.origin}/s/${id}#${keyText}`;
}

export function shareIdFromPath(path = location.pathname) {
  const match = String(path).match(/\/s\/([A-Za-z0-9_-]{16,64})\/?$/);
  return match ? match[1] : null;
}

/* Local ledger of shares created on this browser. The delete token is stored
   here so the operator can revoke a link without an account. */
const LEDGER = 'deadpixel.shares';

export function listShares() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const stored = JSON.parse(localStorage.getItem(LEDGER) || '[]');
    return Array.isArray(stored) ? stored.filter((entry) => entry && typeof entry.id === 'string') : [];
  } catch { return []; }
}

export function rememberShare(record) {
  if (typeof localStorage === 'undefined') return;
  try {
    const next = [record, ...listShares().filter((entry) => entry.id !== record.id)].slice(0, 50);
    localStorage.setItem(LEDGER, JSON.stringify(next));
  } catch { /* private mode or quota */ }
}

export function forgetShare(id) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LEDGER, JSON.stringify(listShares().filter((entry) => entry.id !== id)));
  } catch { /* ignore */ }
}

export async function revokeShare(id, deleteToken) {
  const response = await fetch('/v1/share/' + id, {
    method: 'DELETE',
    headers: { 'X-Delete-Token': deleteToken },
  });
  if (!response.ok && response.status !== 404) {
    let detail = '';
    try { detail = (await response.json()).error || ''; } catch (_) { /* no body */ }
    throw new Error(detail || 'REVOKE REJECTED (' + response.status + ')');
  }
  forgetShare(id);
}
