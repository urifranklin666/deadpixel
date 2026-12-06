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

const ADJUST_INDEX = {
  'brightness-contrast': 0, invert: 1, desaturate: 2, posterize: 3,
  threshold: 4, vibrance: 5, 'photo-filter': 6, exposure: 7,
  hsl: 8, levels: 9, colorize: 10,
};

const ADJUST_DEFAULTS = {
  'brightness-contrast': { brightness: 0, contrast: 0 },
  invert: {},
  desaturate: {},
  posterize: { levels: 4 },
  threshold: { level: 128 },
  vibrance: { amount: 25 },
  'photo-filter': { warmth: 10, tint: 0 },
  exposure: { stops: 0, offset: 0 },
  hsl: { hue: 0, saturation: 0, lightness: 0 },
  levels: { inBlack: 0, inWhite: 255, gamma: 100, outBlack: 0, outWhite: 255 },
  colorize: { hue: 354, saturation: 80 },
};

function adjustParams(filter, params) {
  const p = { ...ADJUST_DEFAULTS[filter], ...(params || {}) };
  switch (filter) {
    case 'brightness-contrast': return [[p.brightness, p.contrast, 0, 0], [0, 0, 0, 0]];
    case 'hsl': return [[p.hue, p.saturation, p.lightness, 0], [0, 0, 0, 0]];
    case 'levels': return [[p.inBlack, p.inWhite, p.gamma, p.outBlack], [p.outWhite, 0, 0, 0]];
    case 'posterize': return [[p.levels, 0, 0, 0], [0, 0, 0, 0]];
    case 'threshold': return [[p.level, 0, 0, 0], [0, 0, 0, 0]];
    case 'colorize': return [[p.hue, p.saturation, 0, 0], [0, 0, 0, 0]];
    case 'vibrance': return [[p.amount, 0, 0, 0], [0, 0, 0, 0]];
    case 'photo-filter': return [[p.warmth, p.tint, 0, 0], [0, 0, 0, 0]];
    case 'exposure': return [[p.stops, p.offset, 0, 0], [0, 0, 0, 0]];
    default: return [[0, 0, 0, 0], [0, 0, 0, 0]];
  }
}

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

export function gpuPolicy() {
  const query = queryFlag();
  if (query === '0') return 'off';
  if (query === '1') return 'on';
  const stored = storageFlag();
  if (stored === 'on') return 'on';
  if (stored === 'off') return 'off';
  return 'auto';
}

export function gpuRequested() {
  return gpuPolicy() === 'on';
}

const MAX_GPU_DEPTH = 4;

function treeSupported(nodes, depth = 0) {
  if (depth > MAX_GPU_DEPTH) return false;
  const lastClipped = nodes.reduce((last, node, index) => (
    node.visible !== false && (node.opacity == null ? 1 : node.opacity) > 0 && node.clipped ? index : last
  ), -1);
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.visible === false || node.opacity === 0) continue;
    if (node.type === 'group') {
      if ((node.effects || []).length) return false;
      if (node.blend !== 'pass-through' && !(node.blend in BLEND_MODE)) return false;
      if (!treeSupported(node.children || [], depth + 1)) return false;
    } else if (node.type === 'raster' || node.type === 'text') {
      if ((node.effects || []).length) return false;
      if (node.blend === 'pass-through') return false;
      if (!(node.blend in BLEND_MODE)) return false;
    } else if (node.type === 'adjust') {
      if ((node.effects || []).length) return false;
      if (!(node.filter in ADJUST_INDEX)) return false;
      if (node.clipped) return false;
      if (node.blend && node.blend !== 'source-over') return false;
      if (index < lastClipped) return false;
    } else {
      return false;
    }
  }
  return true;
}

export function gpuEligible(doc) {
  if (!doc || !doc.width || !doc.height) return false;
  if ((doc.effects || []).length) return false;
  return treeSupported(doc.layers || [], 0);
}

export function shouldUseGPU(doc) {
  if (!gpuEligible(doc)) return false;
  const policy = gpuPolicy();
  if (policy === 'off') return false;
  if (policy === 'on') return true;
  return doc.width * doc.height >= 4_000_000 && GLCompositor.hardwareAccelerated();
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

const ADJUST_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_source;
uniform sampler2D u_mask;
uniform int u_hasMask;
uniform float u_opacity;
uniform int u_adjust;
uniform vec4 u_p0;
uniform vec4 u_p1;

vec3 rgb2hsl(vec3 c) {
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  float l = (mx + mn) * 0.5;
  float h = 0.0, s = 0.0;
  if (mx > mn) {
    float d = mx - mn;
    s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  float h = hsl.x, s = hsl.y, l = hsl.z;
  if (s <= 0.0) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0 / 3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0 / 3.0)
  );
}

vec3 adjustColor(vec3 c) {
  if (u_adjust == 0) {
    float br = u_p0.x * 1.275 / 255.0;
    float con = clamp(u_p0.y / 100.0, -1.0, 1.0);
    float f = con >= 0.0 ? 1.0 / max(0.0001, 1.0 - con) : 1.0 + con;
    return clamp((c - 0.5019608) * f + 0.5019608 + br, 0.0, 1.0);
  }
  if (u_adjust == 1) return 1.0 - c;
  if (u_adjust == 2) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    return vec3(l);
  }
  if (u_adjust == 3) {
    float n = max(u_p0.x - 1.0, 1.0);
    return floor(floor(c * n + 0.5) / n * 255.0 + 0.5) / 255.0;
  }
  if (u_adjust == 4) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    return vec3(l * 255.0 >= u_p0.x ? 1.0 : 0.0);
  }
  if (u_adjust == 5) {
    float amount = u_p0.x / 220.0;
    float mx = max(max(c.r, c.g), c.b);
    float mn = min(min(c.r, c.g), c.b);
    float sat = mx - mn;
    float s = 1.0 + amount * (1.0 - sat);
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    return clamp(vec3(l) + (c - vec3(l)) * s, 0.0, 1.0);
  }
  if (u_adjust == 6) {
    float wr = u_p0.x * 0.014;
    float wb = -u_p0.x * 0.012;
    float gt = u_p0.y * 0.012;
    vec3 outColor;
    outColor.r = c.r * (1.0 + wr) + wr * (20.0 / 255.0);
    outColor.g = c.g * (1.0 + gt * 0.4) + gt * (8.0 / 255.0);
    outColor.b = c.b * (1.0 + wb) + wb * (24.0 / 255.0);
    return clamp(outColor, 0.0, 1.0);
  }
  if (u_adjust == 7) {
    float gain = pow(2.0, u_p0.x / 10.0);
    float off = u_p0.y * 2.0 / 255.0;
    return clamp(c * gain + off, 0.0, 1.0);
  }
  if (u_adjust == 8) {
    vec3 hsl = rgb2hsl(c);
    hsl.x = fract(hsl.x + u_p0.x / 360.0);
    float ds = u_p0.y / 100.0;
    hsl.y = clamp(hsl.y * (1.0 + ds) + max(ds, 0.0) * 0.25, 0.0, 1.0);
    float dl = u_p0.z / 100.0;
    hsl.z = clamp(dl >= 0.0 ? hsl.z + (1.0 - hsl.z) * dl : hsl.z * (1.0 + dl), 0.0, 1.0);
    return hsl2rgb(hsl);
  }
  if (u_adjust == 9) {
    float ib = u_p0.x / 255.0;
    float iw = max(u_p0.y, u_p0.x + 1.0) / 255.0;
    float gamma = max(u_p0.z / 100.0, 0.1);
    float ob = u_p0.w / 255.0;
    float ow = u_p1.x / 255.0;
    vec3 t = clamp((c - ib) / (iw - ib), 0.0, 1.0);
    t = pow(t, vec3(1.0 / gamma));
    return ob + t * (ow - ob);
  }
  if (u_adjust == 10) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    return hsl2rgb(vec3(u_p0.x / 360.0, u_p0.y / 100.0, l));
  }
  return c;
}

void main() {
  vec4 source = texture(u_source, v_uv);
  float amount = u_opacity;
  if (u_hasMask == 1) amount *= texture(u_mask, v_uv).a;
  outColor = vec4(mix(source.rgb, adjustColor(source.rgb), amount), source.a);
}`;

export class GLCompositor {
  static #available = null;
  static #hardware = null;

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

  static hardwareAccelerated() {
    if (GLCompositor.#hardware != null) return GLCompositor.#hardware;
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { alpha: true, antialias: false });
      if (!gl) { GLCompositor.#hardware = false; return false; }
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      GLCompositor.#hardware = !/swiftshader|llvmpipe|software|basic render/i.test(renderer);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (_) {
      GLCompositor.#hardware = false;
    }
    return GLCompositor.#hardware;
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
      this.adjustProgram = null;
      this.quad = null;
      this.textures = new WeakMap();
      this.masks = new WeakMap();
      this.white = null;
      this.pairs = [];
      this.outputPair = null;
      this.lastFrame = null;
      this.#releaseTargets();
      this.#initProgram();
    });
    this.textures = new WeakMap();
    this.masks = new WeakMap();
    this.white = null;
    this.pairs = [];
    this.outputPair = null;
    this.lastFrame = null;
    this.dirty = null;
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

    const adjust = gl.createProgram();
    gl.attachShader(adjust, this.#compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(adjust, this.#compile(gl.FRAGMENT_SHADER, ADJUST_FRAGMENT));
    gl.linkProgram(adjust);
    if (!gl.getProgramParameter(adjust, gl.LINK_STATUS)) {
      throw new Error('WebGL adjustment program: ' + gl.getProgramInfoLog(adjust));
    }
    this.adjustProgram = adjust;
    this.adjustUniforms = {
      source: gl.getUniformLocation(adjust, 'u_source'),
      mask: gl.getUniformLocation(adjust, 'u_mask'),
      hasMask: gl.getUniformLocation(adjust, 'u_hasMask'),
      opacity: gl.getUniformLocation(adjust, 'u_opacity'),
      adjust: gl.getUniformLocation(adjust, 'u_adjust'),
      p0: gl.getUniformLocation(adjust, 'u_p0'),
      p1: gl.getUniformLocation(adjust, 'u_p1'),
    };
    this.adjustPosition = gl.getAttribLocation(adjust, 'a_pos');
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
    const frames = [];
    if (this.outputPair) frames.push(this.outputPair.frameA, this.outputPair.frameB);
    for (const pair of this.pairs || []) frames.push(pair.frameA, pair.frameB);
    for (const frame of frames) {
      if (!frame) continue;
      gl.deleteTexture(frame.texture);
      gl.deleteFramebuffer(frame.framebuffer);
    }
    this.pairs = [];
    this.outputPair = null;
    this.lastFrame = null;
    this.lastPartial = false;
    this.lastRect = null;
    this.dirty = null;
    this.width = this.height = 0;
  }

  #ensureTargets(width, height) {
    if (this.outputPair && this.width === width && this.height === height) return;
    this.#releaseTargets();
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    const a = this.#texture(width, height);
    const b = this.#texture(width, height);
    this.outputPair = {
      frameA: { texture: a, framebuffer: this.#framebuffer(a) },
      frameB: { texture: b, framebuffer: this.#framebuffer(b) },
    };
    this.lastFrame = null;
    this.lastPartial = false;
    this.lastRect = null;
  }

  #acquirePair() {
    let pair = this.pairs.find((entry) => !entry.busy);
    if (!pair) {
      const a = this.#texture(this.width, this.height);
      const b = this.#texture(this.width, this.height);
      pair = {
        frameA: { texture: a, framebuffer: this.#framebuffer(a) },
        frameB: { texture: b, framebuffer: this.#framebuffer(b) },
        busy: false,
      };
      this.pairs.push(pair);
    }
    pair.busy = true;
    return pair;
  }

  #releasePair(pair) {
    if (pair) pair.busy = false;
  }

  #clearPair(pair) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, pair.frameA.framebuffer);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  #subTexture(texture, source, rect, width, height) {
    const gl = this.gl;
    const x = Math.max(0, Math.floor(rect.x));
    const y = Math.max(0, Math.floor(rect.y));
    const w = Math.min(width, Math.ceil(rect.x + rect.w)) - x;
    const h = Math.min(height, Math.ceil(rect.y + rect.h)) - y;
    if (w <= 0 || h <= 0 || w * h >= width * height * 0.75) return false;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(source, -x, -y);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, height - y - h, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    return true;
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
    } else if (this.dirty?.layer === layer && !this.dirty.mask && entry.width === width && entry.height === height) {
      if (this.#subTexture(entry.texture, layer.canvas, this.dirty.rect, width, height)) {
        entry.revision = layer.revision;
        return entry.texture;
      }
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
    } else if (this.dirty?.layer === layer && this.dirty.mask && entry.width === width && entry.height === height) {
      if (this.#subTexture(entry.texture, layer.mask, this.dirty.rect, width, height)) {
        entry.revision = layer.maskRevision;
        return entry.texture;
      }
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

  #drawPass(state, texture, { mode, opacity, mask = null, clip = null, clipping = false }) {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(this.position);
    gl.vertexAttribPointer(this.position, 2, gl.FLOAT, false, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.target.framebuffer);
    gl.viewport(0, 0, this.width, this.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.backdrop.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, mask || this.#whiteTexture());
    const clipped = !!(clipping && clip?.texture);
    const clipMasked = clipped && !!clip.mask;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, clipped ? clip.texture : this.#whiteTexture());
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, clipMasked ? clip.mask : this.#whiteTexture());
    gl.uniform1i(this.uniforms.backdrop, 0);
    gl.uniform1i(this.uniforms.layer, 1);
    gl.uniform1i(this.uniforms.mask, 2);
    gl.uniform1i(this.uniforms.clip, 3);
    gl.uniform1i(this.uniforms.clipMask, 4);
    gl.uniform1i(this.uniforms.hasMask, mask ? 1 : 0);
    gl.uniform1i(this.uniforms.hasClip, clipped ? 1 : 0);
    gl.uniform1i(this.uniforms.hasClipMask, clipMasked ? 1 : 0);
    gl.uniform1f(this.uniforms.opacity, opacity == null ? 1 : opacity);
    gl.uniform1i(this.uniforms.mode, BLEND_MODE[mode] ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const swap = state.backdrop;
    state.backdrop = state.target;
    state.target = swap;
  }

  #drawAdjust(state, node) {
    const gl = this.gl;
    const masked = !!(node.mask && node.maskEnabled !== false);
    gl.useProgram(this.adjustProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(this.adjustPosition);
    gl.vertexAttribPointer(this.adjustPosition, 2, gl.FLOAT, false, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.target.framebuffer);
    gl.viewport(0, 0, this.width, this.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.backdrop.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, masked ? this.#maskTexture(node) : this.#whiteTexture());
    gl.uniform1i(this.adjustUniforms.source, 0);
    gl.uniform1i(this.adjustUniforms.mask, 1);
    gl.uniform1i(this.adjustUniforms.hasMask, masked ? 1 : 0);
    gl.uniform1f(this.adjustUniforms.opacity, node.opacity == null ? 1 : node.opacity);
    gl.uniform1i(this.adjustUniforms.adjust, ADJUST_INDEX[node.filter] ?? 0);
    const [p0, p1] = adjustParams(node.filter, node.params);
    gl.uniform4fv(this.adjustUniforms.p0, p0);
    gl.uniform4fv(this.adjustUniforms.p1, p1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const swap = state.backdrop;
    state.backdrop = state.target;
    state.target = swap;
  }

  #renderList(nodes, state, depth) {
    const visible = nodes.filter((node) => node.visible !== false && (node.opacity == null ? 1 : node.opacity) > 0);
    const lastClipped = visible.findLastIndex((node) => node.clipped);
    const retained = [];
    const dropRetained = () => { for (const pair of retained) this.#releasePair(pair); };
    let clip = null;

    for (let index = 0; index < visible.length; index++) {
      const node = visible[index];
      const laterClipped = index < lastClipped;
      if (node.type === 'adjust') {
        if (laterClipped) { dropRetained(); return false; }
        this.#drawAdjust(state, node);
        continue;
      }
      if (node.type === 'group') {
        const inline = node.blend === 'pass-through' && (node.opacity == null ? 1 : node.opacity) >= 1
          && !node.mask && !(node.effects || []).length && !node.clipped && !laterClipped;
        if (inline) {
          if (!this.#renderList(node.children || [], state, depth + 1)) { dropRetained(); return false; }
          continue;
        }
        if (depth >= MAX_GPU_DEPTH) { dropRetained(); return false; }
        const pair = this.#acquirePair();
        this.#clearPair(pair);
        const childState = { backdrop: pair.frameA, target: pair.frameB };
        if (!this.#renderList(node.children || [], childState, depth + 1)) {
          this.#releasePair(pair);
          dropRetained();
          return false;
        }
        const texture = childState.backdrop.texture;
        const mask = node.mask && node.maskEnabled !== false ? this.#maskTexture(node) : null;
        const mode = node.blend === 'pass-through' ? 'source-over' : node.blend;
        this.#drawPass(state, texture, { mode, opacity: node.opacity, mask, clip, clipping: node.clipped });
        if (!node.clipped) {
          clip = { texture, mask };
          if (index < lastClipped) retained.push(pair);
          else this.#releasePair(pair);
        } else {
          this.#releasePair(pair);
        }
        continue;
      }
      const texture = this.#layerTexture(node);
      const mask = node.mask && node.maskEnabled !== false ? this.#maskTexture(node) : null;
      this.#drawPass(state, texture, { mode: node.blend, opacity: node.opacity, mask, clip, clipping: node.clipped });
      if (!node.clipped) clip = { texture, mask };
    }
    dropRetained();
    return true;
  }

  /* Render into this.canvas. Returns false when the document cannot be drawn
     by this path; the caller must then use Canvas2D. */
  render(doc, dirty = null) {
    if (this.lost || !this.gl) return false;
    const gl = this.gl;
    const { width, height } = doc;
    if (!width || !height || width > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
        height > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return false;
    try {
      this.#ensureTargets(width, height);
      this.#initProgram();
      this.dirty = dirty;
      this.lastPartial = false;
      this.lastRect = null;
      gl.disable(gl.BLEND);
      gl.useProgram(this.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(this.position);
      gl.vertexAttribPointer(this.position, 2, gl.FLOAT, false, 0, 0);
      const pair = this.outputPair;
      const rect = dirty?.rect ? {
        x: Math.max(0, Math.floor(dirty.rect.x)),
        y: Math.max(0, Math.floor(dirty.rect.y)),
        w: Math.min(width, Math.ceil(dirty.rect.x + dirty.rect.w)) - Math.max(0, Math.floor(dirty.rect.x)),
        h: Math.min(height, Math.ceil(dirty.rect.y + dirty.rect.h)) - Math.max(0, Math.floor(dirty.rect.y)),
      } : null;
      const partial = !!(rect && rect.w > 0 && rect.h > 0 && !(rect.w >= width && rect.h >= height)
        && this.lastFrame && (this.lastFrame === pair.frameA || this.lastFrame === pair.frameB));

      if (partial) {
        const target = this.lastFrame === pair.frameA ? pair.frameB : pair.frameA;
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(rect.x, height - rect.y - rect.h, rect.w, rect.h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.lastFrame.framebuffer);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const state = { backdrop: this.lastFrame, target };
        if (!this.#renderList(doc.layers || [], state, 0)) {
          gl.disable(gl.SCISSOR_TEST);
          this.lastFrame = null;
          this.dirty = null;
          return false;
        }
        this.dirty = null;
        const final = state.backdrop;
        gl.disable(gl.SCISSOR_TEST);
        if (final !== this.lastFrame) {
          const sx = rect.x, sy = height - rect.y - rect.h;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, final.framebuffer);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.lastFrame.framebuffer);
          gl.blitFramebuffer(sx, sy, sx + rect.w, sy + rect.h, sx, sy, sx + rect.w, sy + rect.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        }
        const sx = rect.x, sy = height - rect.y - rect.h;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.lastFrame.framebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(sx, sy, sx + rect.w, sy + rect.h, sx, sy, sx + rect.w, sy + rect.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.lastPartial = true;
        this.lastRect = { ...rect };
        return true;
      }

      gl.disable(gl.SCISSOR_TEST);
      this.#clearPair(pair);
      const state = { backdrop: pair.frameA, target: pair.frameB };
      if (!this.#renderList(doc.layers || [], state, 0)) { this.dirty = null; return false; }
      this.dirty = null;
      const final = state.backdrop;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, final.framebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.lastFrame = final;
      this.lastPartial = false;
      this.lastRect = null;
      return true;
    } catch (error) {
      console.error('DEADPIXEL GPU compositor fell back to Canvas2D', error);
      this.lost = true;
      this.dirty = null;
      this.#releaseTargets();
      return false;
    }
  }
}
