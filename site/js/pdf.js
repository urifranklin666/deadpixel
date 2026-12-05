/* DEADPIXEL PDF export — one page, one embedded JPEG.
 *
 * A raster editor does not need a PDF layout engine: the flattened frame goes
 * into a DCTDecode image XObject and the page maps it 1:1 at 72 DPI. The file
 * is deliberately dependency-free and deterministic so it can be unit-tested
 * from Node.
 */

const MAX_DIMENSION = 32768;
const encoder = new TextEncoder();

function join(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function pdfNumber(value) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
}

export function encodePdf({ width, height, jpeg, title = 'DEADPIXEL' }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new Error('invalid PDF page dimensions');
  }
  if (!(jpeg instanceof Uint8Array) || !jpeg.length) throw new Error('PDF export needs JPEG image data');
  const safeTitle = String(title || 'DEADPIXEL').replace(/[^\x20-\x7E]/g, '').replace(/[\\()]/g, '');
  const content = encoder.encode(`q\n${pdfNumber(width)} 0 0 ${pdfNumber(height)} 0 0 cm\n/Im0 Do\nQ\n`);
  const objects = [
    null,
    encoder.encode('<< /Type /Catalog /Pages 2 0 R >>'),
    encoder.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    encoder.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNumber(width)} ${pdfNumber(height)}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`),
    join([
      encoder.encode(`<< /Length ${content.length} >>\nstream\n`),
      content,
      encoder.encode('endstream'),
    ]),
    join([
      encoder.encode(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      encoder.encode('\nendstream'),
    ]),
    encoder.encode(`<< /Title (${safeTitle}) /Producer (DEADPIXEL) >>`),
  ];

  const header = join([
    encoder.encode('%PDF-1.4\n'),
    Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a),
  ]);
  const chunks = [header];
  let offset = header.length;
  const offsets = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = offset;
    const object = join([encoder.encode(`${id} 0 obj\n`), objects[id], encoder.encode('\nendobj\n')]);
    chunks.push(object);
    offset += object.length;
  }
  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(encoder.encode(xref), encoder.encode(trailer));
  return join(chunks);
}
