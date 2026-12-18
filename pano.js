// Panorama drawing. Plan: section 8.5 program 8; step2plus "Viewer" / N7.
// Directions are in the tunnel frame of contracts/units.py: x right, y DOWN, z forward.
// Panorama: image centre = +z, right of centre = +x, above centre = -y.

export const GAP = [1, 0, 1];  // shown where provenance is 255, never filled in (N7)

// Look direction -> panorama position (0..1, from the left and from the top).
export function dirToUv([x, y, z]) {
  return [Math.atan2(x, z) / (2 * Math.PI) + 0.5, 0.5 + Math.asin(y / Math.hypot(x, y, z)) / Math.PI];
}

// yaw turns right, pitch looks up (radians); fov is the vertical field of view.
// px, py: -1..1 on the canvas, right and up. This must match the shader below.
export function rayFor(px, py, yaw, pitch, fov, aspect) {
  const t = Math.tan(fov / 2);
  const x = px * t * aspect, y = -py * t, z = 1;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const y1 = y * cp - z * sp, z1 = y * sp + z * cp;
  return [x * cy + z1 * sy, y1, -x * sy + z1 * cy];
}

// Clock angle (0 ceiling, 90 right, 180 floor) of a look direction.
export function clockDeg([x, y]) {
  return (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
}

const VERTEX = `#version 300 es
in vec2 p; out vec2 q;
void main() { q = p; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 q; out vec4 colour;
uniform sampler2D pano, source;
uniform float yaw, pitch, t, aspect;
uniform vec3 gap;
uniform bool tint;
const float PI = 3.14159265358979;
void main() {
  vec3 d = vec3(q.x * t * aspect, -q.y * t, 1.0);
  float cp = cos(pitch), sp = sin(pitch), cy = cos(yaw), sy = sin(yaw);
  d = vec3(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp);
  d = normalize(vec3(d.x * cy + d.z * sy, d.y, -d.x * sy + d.z * cy));
  vec2 uv = vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, 0.5 + asin(clamp(d.y, -1.0, 1.0)) / PI);
  float s = texture(source, uv).r * 255.0;
  vec3 c = textureLod(pano, uv, 0.0).rgb;
  if (tint && s > 0.5) c = mix(c, vec3(0.2, 0.6, 1.0), 0.35);   // from this stop's own frame
  if (s > 1.5) c = gap;                                          // no data
  colour = vec4(c, 1.0);
}`;

export class PanoView {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('This browser has no WebGL 2');
    this.canvas = canvas;
    const program = this.program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    this.textures = [this.makeTexture(0, gl.LINEAR), this.makeTexture(1, gl.NEAREST)];
    gl.uniform1i(this.at('pano'), 0);
    gl.uniform1i(this.at('source'), 1);
    gl.uniform3fv(this.at('gap'), GAP);
    this.loaded = false;
  }

  at(name) { return this.gl.getUniformLocation(this.program, name); }

  makeTexture(unit, filter) {
    const gl = this.gl, texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  // Bitmaps must be decoded without colour conversion: provenance values are codes, not colours.
  setImages(pano, source) {
    const gl = this.gl;
    for (const [unit, image] of [[0, pano], [1, source]]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    this.loaded = true;
  }

  draw(yaw, pitch, fov, tint) {
    const gl = this.gl, { width, height } = this.canvas;
    gl.viewport(0, 0, width, height);
    if (!this.loaded) { gl.clearColor(0.1, 0.1, 0.1, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    gl.uniform1f(this.at('yaw'), yaw);
    gl.uniform1f(this.at('pitch'), pitch);
    gl.uniform1f(this.at('t'), Math.tan(fov / 2));
    gl.uniform1f(this.at('aspect'), width / height);
    gl.uniform1i(this.at('tint'), tint ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

export async function loadBitmap(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}
