/* DEADPIXEL WebGL2 compositor for flat documents.
 *
 * This is the first GPU path from ADR 0005: raster/text leaves with no groups,
 * masks, clipping, adjustment layers, or Signal Rack effects render into two
 * ping-pong RGBA framebuffers, one shader pass per layer. Canvas2D remains the
 * reference implementation and the fallback for every unsupported document.
 *
 * The GPU canvas is copied into the compositor's 2D frame so existing call
 * sites (readback, navigator, export) keep working unchanged.
 */

const BLEND_MODE = {
  'source-over': 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5,
  'color-dodge': 6, 'color-burn': 7, 'hard-light': 8, 'soft-light': 9,
  difference: 10, exclusion: 11, hue: 12, saturation: 13, color: 14, luminosity: 15,
};

function storageFlag() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem('deadpixel.gpu');
  } catch (_) { return null; }
}

function queryFlag() {
  try {
    if (typeof location === 'undefined') return null;
    return new URLSearchParams(location.search).get('gpu');
  } catch (_) { return null; }
}

export function gpuRequested() {
  const query = queryFlag();
  if (query === '0') return false;
  if (query === '1') return true;
  return storageFlag() === 'on';
}

function containsGroup(nodes) {
  return nodes.some((node) => node.type === 'group' || (node.children && containsGroup(node.children)));
}

/* Flatten the tree for the GPU path. Only pass-through groups with normal
   opacity and no mask/effects/clipping can be inlined; everything else asks
   the caller to use Canvas2D. Clipping is allowed only in a flat document
   because a clipped layer above a group changes the Canvas2D list semantics. */
export function gpuLayers(doc) {
  const nodes = doc?.layers || [];
  const allowClip = !containsGroup(nodes);
  const out = [];
  const walk = (list) => {
    for (const node of list) {
      if (node.visible === false || node.opacity === 0) continue;
      if (node.type === 'group') {
        if (node.blend !== 'pass-through' || node.opacity < 1 || node.mask || node.clipped || (node.effects || []).length) return false;
        if (!walk(node.children || [])) return false;
      } else if (node.type === 'raster' || node.type === 'text') {
        if (node.clipped && !allowClip) return false;
        out.push(node);
      } else {
        return false;
      }
    }
    return true;
  };
  return walk(nodes) ? out : null;
}

export function gpuEligible(doc) {
  if (!doc || !doc.width || !doc.height) return false;
  if ((doc.effects || []).length) return false;
  const layers = gpuLayers(doc);
  if (!layers || !layers.length) return false;
  let visibleBase = false;
  for (const layer of layers) {
    if ((layer.effects || []).length) return false;
    if (layer.blend === 'pass-through') return false;
    if (!(layer.blend in BLEND_MODE)) return false;
    if (layer.clipped && !visibleBase) return false;
    if (!layer.clipped) visibleBase = true;
  }
  return true;
}

export function shouldUseGPU(doc) {
  return gpuEligible(doc) && gpuRequested();
}

const VERTEX = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_backdrop;
uniform sampler2D u_layer;
uniform sampler2D u_mask;
uniform sampler2D u_clip;
uniform sampler2D u_clipMask;
uniform float u_opacity;
uniform int u_mode;
uniform int u_hasMask;
uniform int u_hasClip;
uniform int u_hasClipMask;

float lum(vec3 c) { return dot(c, vec3(0.30, 0.59, 0.11)); }

vec3 clipColor(vec3 c) {
  float l = lum(c);
  float n = min(min(c.r, c.g), c.b);
  float x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + ((c - l) * l) / (l - n);
  if (x > 1.0) c = l + ((c - l) * (1.0 - l)) / (x - l);
  return c;
}

vec3 setLum(vec3 c, float l) { return clipColor(c + (l - lum(c))); }

float sat(vec3 c) { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }

vec3 setSat(vec3 c, float s) {
  float mn = min(min(c.r, c.g), c.b);
  float mx = max(max(c.r, c.g), c.b);
  if (mx <= mn) return vec3(0.0);
  float mid = (c.r + c.g + c.b) - mn - mx;
  float newMid = ((mid - mn) / (mx - mn)) * s;
  vec3 outColor;
  outColor.r = c.r == mn ? 0.0 : (c.r == mx ? s : newMid);
  outColor.g = c.g == mn ? 0.0 : (c.g == mx ? s : newMid);
  outColor.b = c.b == mn ? 0.0 : (c.b == mx ? s : newMid);
  return outColor;
}

vec3 overlay(vec3 cb, vec3 cs) {
  return mix(2.0 * cb * cs, 1.0 - 2.0 * (1.0 - cb) * (1.0 - cs), step(0.5, cb));
}

vec3 softLight(vec3 cb, vec3 cs) {
  vec3 d = mix(((16.0 * cb - 12.0) * cb + 4.0) * cb, sqrt(cb), step(0.25, cb));
  return mix(cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb), cb + (2.0 * cs - 1.0) * (d - cb), step(0.5, cs));
}

vec3 colorDodge(vec3 cb, vec3 cs) {
  vec3 outColor;
  outColor.r = cb.r == 0.0 ? 0.0 : (cs.r >= 1.0 ? 1.0 : min(1.0, cb.r / (1.0 - cs.r)));
  outColor.g = cb.g == 0.0 ? 0.0 : (cs.g >= 1.0 ? 1.0 : min(1.0, cb.g / (1.0 - cs.g)));
  outColor.b = cb.b == 0.0 ? 0.0 : (cs.b >= 1.0 ? 1.0 : min(1.0, cb.b / (1.0 - cs.b)));
  return outColor;
}

vec3 colorBurn(vec3 cb, vec3 cs) {
  vec3 outColor;
  outColor.r = cb.r >= 1.0 ? 1.0 : (cs.r == 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - cb.r) / cs.r));
  outColor.g = cb.g >= 1.0 ? 1.0 : (cs.g == 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - cb.g) / cs.g));
  outColor.b = cb.b >= 1.0 ? 1.0 : (cs.b == 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - cb.b) / cs.b));
  return outColor;
}

vec3 blendColor(int mode, vec3 cb, vec3 cs) {
  if (mode == 1) return cb * cs;
  if (mode == 2) return cb + cs - cb * cs;
  if (mode == 3) return overlay(cb, cs);
  if (mode == 4) return min(cb, cs);
  if (mode == 5) return max(cb, cs);
  if (mode == 6) return colorDodge(cb, cs);
  if (mode == 7) return colorBurn(cb, cs);
  if (mode == 8) return overlay(cs, cb);
  if (mode == 9) return softLight(cb, cs);
  if (mode == 10) return abs(cb - cs);
  if (mode == 11) return cb + cs - 2.0 * cb * cs;
  if (mode == 12) return setLum(setSat(cs, sat(cb)), lum(cb));
  if (mode == 13) return setLum(setSat(cb, sat(cs)), lum(cb));
  if (mode == 14) return setLum(cs, lum(cb));
  if (mode == 15) return setLum(cb, lum(cs));
  return cs;
}

void main() {
  vec4 backdrop = texture(u_backdrop, v_uv);
  vec4 layer = texture(u_layer, v_uv);
  layer.a *= u_opacity;
  if (u_hasMask == 1) layer.a *= texture(u_mask, v_uv).a;
  if (u_hasClip == 1) {
    layer.a *= texture(u_clip, v_uv).a;
    if (u_hasClipMask == 1) layer.a *= texture(u_clipMask, v_uv).a;
  }
  if (layer.a <= 0.0) { outColor = backdrop; return; }
  vec3 blended = blendColor(u_mode, backdrop.rgb, layer.rgb);
  blended = mix(layer.rgb, blended, backdrop.a);
  float alpha = layer.a + backdrop.a * (1.0 - layer.a);
  vec3 rgb = (blended * layer.a + backdrop.rgb * backdrop.a * (1.0 - layer.a)) / max(alpha, 1e-6);
  outColor = vec4(rgb, alpha);
}`;

export class GLCompositor {
  static #available = null;

  static available() {
    if (GLCompositor.#available != null) return GLCompositor.#available;
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { alpha: true, antialias: false });
      GLCompositor.#available = !!gl;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (_) {
      GLCompositor.#available = false;
    }
    return GLCompositor.#available;
  }

  constructor() {
    this.canvas = document.createElement('canvas');
    this.gl = this.canvas.getContext('webgl2', {
      alpha: true, antialias: false, premultipliedAlpha: false,
      preserveDrawingBuffer: true, depth: false, stencil: false,
    });
    if (!this.gl) throw new Error('WebGL2 is not available');
    this.lost = false;
    this.canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
      this.#releaseTargets();
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.program = null;
      this.quad = null;
      this.textures = new WeakMap();
      this.masks = new WeakMap();
      this.white = null;
      this.#releaseTargets();
      this.#initProgram();
    });
    this.textures = new WeakMap();
    this.masks = new WeakMap();
    this.white = null;
    this.width = 0;
    this.height = 0;
    this.#initProgram();
  }

  #compile(type, source) {
    const shader = this.gl.createShader(type);
    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);
    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      throw new Error('WebGL shader: ' + this.gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  #initProgram() {
    const gl = this.gl;
    if (!gl || this.program) return;
    const program = gl.createProgram();
    gl.attachShader(program, this.#compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, this.#compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('WebGL program: ' + gl.getProgramInfoLog(program));
    }
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1,
      -1, 1, 1, -1, 1, 1,
    ]), gl.STATIC_DRAW);
    this.program = program;
    this.quad = quad;
    this.uniforms = {
      backdrop: gl.getUniformLocation(program, 'u_backdrop'),
      layer: gl.getUniformLocation(program, 'u_layer'),
      mask: gl.getUniformLocation(program, 'u_mask'),
      clip: gl.getUniformLocation(program, 'u_clip'),
      clipMask: gl.getUniformLocation(program, 'u_clipMask'),
      opacity: gl.getUniformLocation(program, 'u_opacity'),
      mode: gl.getUniformLocation(program, 'u_mode'),
      hasMask: gl.getUniformLocation(program, 'u_hasMask'),
      hasClip: gl.getUniformLocation(program, 'u_hasClip'),
      hasClipMask: gl.getUniformLocation(program, 'u_hasClipMask'),
    };
    this.position = gl.getAttribLocation(program, 'a_pos');
  }

  #texture(width, height) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return texture;
  }

  #framebuffer(texture) {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('WebGL framebuffer is incomplete');
    }
    return framebuffer;
  }

  #releaseTargets() {
    const gl = this.gl;
    if (!gl) return;
    if (this.frameA) { gl.deleteTexture(this.frameA.texture); gl.deleteFramebuffer(this.frameA.framebuffer); }
    if (this.frameB) { gl.deleteTexture(this.frameB.texture); gl.deleteFramebuffer(this.frameB.framebuffer); }
    this.frameA = this.frameB = null;
    this.width = this.height = 0;
  }

  #ensureTargets(width, height) {
    if (this.frameA && this.width === width && this.height === height) return;
    this.#releaseTargets();
    const gl = this.gl;
    const a = this.#texture(width, height);
    const b = this.#texture(width, height);
    this.frameA = { texture: a, framebuffer: this.#framebuffer(a) };
    this.frameB = { texture: b, framebuffer: this.#framebuffer(b) };
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  #layerTexture(layer) {
    const gl = this.gl;
    const width = layer.canvas.width;
    const height = layer.canvas.height;
    let entry = this.textures.get(layer);
    if (entry && entry.revision === layer.revision && entry.width === width && entry.height === height) {
      return entry.texture;
    }
    if (!entry) {
      entry = { texture: this.#texture(width, height), revision: -1, width: 0, height: 0 };
      this.textures.set(layer, entry);
    }
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, layer.canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    entry.revision = layer.revision;
    entry.width = width;
    entry.height = height;
    return entry.texture;
  }

  #whiteTexture() {
    if (this.white) return this.white;
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.of(255, 255, 255, 255));
    this.white = texture;
    return texture;
  }

  #maskTexture(layer) {
    const gl = this.gl;
    const width = layer.mask.width;
    const height = layer.mask.height;
    let entry = this.masks.get(layer);
    if (entry && entry.revision === layer.maskRevision && entry.width === width && entry.height === height) {
      return entry.texture;
    }
    if (!entry) {
      entry = { texture: this.#texture(width, height), revision: -1, width: 0, height: 0 };
      this.masks.set(layer, entry);
    }
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, layer.mask);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    entry.revision = layer.maskRevision;
    entry.width = width;
    entry.height = height;
    return entry.texture;
  }

  /* Render into this.canvas. Returns false when the document cannot be drawn
     by this path; the caller must then use Canvas2D. */
  render(doc) {
    if (this.lost || !this.gl) return false;
    const gl = this.gl;
    const { width, height } = doc;
    if (!width || !height || width > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
        height > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return false;
    try {
      this.#ensureTargets(width, height);
      this.#initProgram();
      gl.disable(gl.BLEND);
      gl.useProgram(this.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(this.position);
      gl.vertexAttribPointer(this.position, 2, gl.FLOAT, false, 0, 0);
      let backdrop = this.frameA;
      let target = this.frameB;
      gl.bindFramebuffer(gl.FRAMEBUFFER, backdrop.framebuffer);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      const layers = gpuLayers(doc);
      if (!layers) return false;
      let clipBase = null;
      for (const layer of layers) {
        const texture = this.#layerTexture(layer);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.viewport(0, 0, width, height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, backdrop.texture);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        const masked = !!(layer.mask && layer.maskEnabled !== false);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, masked ? this.#maskTexture(layer) : this.#whiteTexture());
        const clipped = !!(layer.clipped && clipBase);
        const clipMasked = clipped && !!(clipBase.mask && clipBase.maskEnabled !== false);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, clipped ? this.#layerTexture(clipBase) : this.#whiteTexture());
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, clipMasked ? this.#maskTexture(clipBase) : this.#whiteTexture());
        gl.uniform1i(this.uniforms.backdrop, 0);
        gl.uniform1i(this.uniforms.layer, 1);
        gl.uniform1i(this.uniforms.mask, 2);
        gl.uniform1i(this.uniforms.clip, 3);
        gl.uniform1i(this.uniforms.clipMask, 4);
        gl.uniform1i(this.uniforms.hasMask, masked ? 1 : 0);
        gl.uniform1i(this.uniforms.hasClip, clipped ? 1 : 0);
        gl.uniform1i(this.uniforms.hasClipMask, clipMasked ? 1 : 0);
        gl.uniform1f(this.uniforms.opacity, layer.opacity);
        gl.uniform1i(this.uniforms.mode, BLEND_MODE[layer.blend] ?? 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (!layer.clipped) clipBase = layer;
        const swap = backdrop;
        backdrop = target;
        target = swap;
      }

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, backdrop.framebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return true;
    } catch (error) {
      console.error('DEADPIXEL GPU compositor fell back to Canvas2D', error);
      this.lost = true;
      return false;
    }
  }
}
