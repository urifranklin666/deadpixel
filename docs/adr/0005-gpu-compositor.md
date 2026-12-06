# ADR 0005 — GPU compositor with a Canvas2D fallback

- **Status:** accepted (partial)
- **Depends on:** Phase 2 roadmap

## Context

The compositor uses Canvas2D and recomposes the full document on invalidation.
Blend modes are delegated to the browser; custom kernels run on the CPU in
workers. That is correct and portable, but it does not scale to 4K/16-bit
documents with many layers, and `boundsOf()` scans every pixel when it needs
content bounds.

## Decision

Introduce a WebGL2 compositor behind a runtime flag:

1. Each layer owns a texture cache keyed by revision.
2. Blend modes become shaders (the same list as `BLEND_MODES`).
3. Groups render to framebuffer textures; adjustment layers sample the
   backdrop texture.
4. Invalidation tracks dirty tiles so a brush dab does not re-upload or
   re-blend the whole document.
5. Canvas2D remains the fallback and the reference implementation for tests.

WebGPU is deferred until WebGL2 ships and is measured.

## Implementation status

`site/js/gl-compositor.js` ships steps 1, 2, 3, 4 (dirty rectangles), and 5 for
raster/text documents, layer masks, clipping, groups up to four levels deep, and
every built-in adjustment filter: revision-keyed textures, one shader pass per
layer with every `BLEND_MODES` mode, pooled group framebuffers, and a Canvas2D
fallback. Brush and mask strokes upload only their dirty sub-rectangle and
recompose under a scissor test. Pass-through groups render inline; isolated
groups render to a pair and blend back with their own opacity, mask, clipping,
and blend mode. The policy is automatic for 4-megapixel-and-up documents on
hardware-accelerated WebGL2; explicit `VIEW ▸ Toggle GPU Compositor`,
`deadpixel.gpu`, or `?gpu=1`/`?gpu=0` overrides it.

Clipped adjustment layers, non-Normal adjustment blends, tile-level invalidation
beyond one rectangle, and Signal Rack effects still use Canvas2D. Canvas2D has
its own dirty-rect path that covers groups, masks, clipping, and adjustments
without a GPU. Context loss disables the GPU path for the session and recomposes
on the next frame.

## Consequences

- Large documents become usable; memory moves from JS heaps to GPU textures.
- A second rendering path must match the Canvas2D output bit-for-bit enough for
  exports and tests. Golden-image tests become necessary.
- Context loss is a real failure mode and needs recovery.
- Drivers vary; the flag can be disabled per session.
