# ADR 0005 — GPU compositor with a Canvas2D fallback

- **Status:** proposed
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

## Consequences

- Large documents become usable; memory moves from JS heaps to GPU textures.
- A second rendering path must match the Canvas2D output bit-for-bit enough for
  exports and tests. Golden-image tests become necessary.
- Context loss is a real failure mode and needs recovery.
- Drivers vary; the flag can be disabled per session.
