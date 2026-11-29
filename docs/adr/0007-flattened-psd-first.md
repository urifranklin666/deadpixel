# ADR 0007 — Ship flattened PSD before layered PSD

- **Status:** accepted, 2026-11-29
- **Context:** Photoshop interoperability

## Context

A full layered PSD reader is a large, risky subsystem: layer records, channel
planning, masks, group dividers, offsets, blend modes, 8/16/32-bit data, and
unsupported constructs. A flattened composite reader is small, testable, and
covers the most common "open this file and start working" case.

## Decision

1. `site/js/psd.js` reads and writes **flattened** PSDs: RGB or grayscale,
   8/16-bit input, raw or PackBits RLE input, 8-bit RGBA output.
2. PSB, CMYK, indexed, Lab, and ZIP-compressed image data fail with an explicit
   message; the UI surfaces that message instead of a generic toast.
3. Layer trees, masks, groups, and Photoshop adjustment layers are a follow-up
   (issue #27). The importer does not pretend to preserve them.
4. The reader is ordinary validated input: dimensions, channels, depth, and
   section lengths are bounded before allocation.

## Consequences

- Users can open and export the composite immediately, without a dependency.
- Layered editing still needs Photoshop (or the follow-up issue).
- The flattened path remains a reference and fixture source for the layered
  reader.
- 16-bit input is downsampled to 8-bit for editing; the color-management work
  (issue #28) owns the wider pipeline.
