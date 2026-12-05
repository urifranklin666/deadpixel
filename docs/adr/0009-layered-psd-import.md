# ADR 0009 — Layered PSD import/export with a flattened fallback

- **Status:** accepted
- **Depends on:** ADR 0007, Phase 2 roadmap

## Context

ADR 0007 shipped flattened PSD import first because a single validated
composite was safer than a partial layer tree. The parser now reads the layer
and mask section too, but PSD can express effects, vector masks, and adjustment
layers that DEADPIXEL does not reproduce. Importing those as bare rasters would
show a document that looks different from Photoshop.

## Decision

1. Attempt a layered parse: names, offsets, visibility, opacity, blend modes,
   clipping, layer masks, and section-divider groups become editable nodes.
2. If the file uses a construct the layer pass does not reproduce, reject the
   layered result and use the already-validated flattened composite. This keeps
   the visible document correct at the cost of the tree.
3. The import toast states which path ran (`· N LAYERS` vs `(FLATTENED)`).
4. Export writes a layered PSD (`Export Layered PSD…`): raster/text layers,
   groups, masks, clipping, blend, opacity, and visibility round-trip. Text is
   rasterized and adjustment layers must be flattened first.
5. The flattened PSD exporter remains for the baked composite.

## Consequences

- Ordinary layered files gain editable layers without a second project model.
- Effects-heavy files degrade visually correctly instead of silently losing
  shadows, glows, strokes, or vector masks.
- The flattened parser stays the reference implementation and the fallback for
  any malformed layer section.
- Layered export makes the tree portable; text and adjustment layers are the
  declared lossy cases.
