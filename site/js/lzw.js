/* TIFF LZW encoder.
 *
 * 9..12-bit MSB-first codes, clear code 256, EOI 257. The dictionary grows
 * until 4096 entries, then a clear code resets it. Used by the TIFF writer and
 * by the test fixtures so the encoder and reader are exercised together.
 */

export function encodeLzw(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let dictionary = new Map();
  let nextCode = 258;
  let codeSize = 9;
  const codes = [];
  const emit = (code) => codes.push({ code, size: codeSize });
  const reset = () => {
    dictionary = new Map();
    for (let i = 0; i < 256; i++) dictionary.set(String.fromCharCode(i), i);
    nextCode = 258;
    codeSize = 9;
  };
  reset();
  emit(256);
  if (bytes.length) {
    let current = String.fromCharCode(bytes[0]);
    for (let i = 1; i < bytes.length; i++) {
      const char = String.fromCharCode(bytes[i]);
      const joined = current + char;
      if (dictionary.has(joined)) {
        current = joined;
        continue;
      }
      emit(dictionary.get(current));
      if (nextCode < 4096) {
        dictionary.set(joined, nextCode++);
        if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(256);
        reset();
      }
      current = char;
    }
    emit(dictionary.get(current));
  }
  emit(257);
  const out = [];
  let bits = 0;
  let count = 0;
  for (const { code, size } of codes) {
    for (let bit = size - 1; bit >= 0; bit--) {
      bits = (bits << 1) | ((code >> bit) & 1);
      if (++count === 8) { out.push(bits); bits = 0; count = 0; }
    }
  }
  if (count) out.push(bits << (8 - count));
  return Uint8Array.from(out);
}
