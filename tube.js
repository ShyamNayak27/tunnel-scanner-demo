// 3D tube: the unrolled wall (gaps included) on a cylinder, seen from outside as a cutaway, orbitable and clickable.
// Plan: §10 step 6 / V3; geometry as pano.js: x right, y DOWN, z forward; clock 0 = ceiling (-y), 90 = right (+x).
const VERTEX = `#version 300 es
in vec3 p; in vec2 t;
uniform mat4 m; out vec3 q; out vec2 uv;
void main() { q = p; uv = t; gl_Position = m * vec4(p, 1.0); gl_PointSize = 10.0; }`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 q; in vec2 uv; out vec4 colour;
uniform sampler2D wall; uniform vec3 eye, flat_colour; uniform bool flat_on;
void main() {
  if (flat_on) { colour = vec4(flat_colour, 1.0); return; }
  if (dot(vec3(q.xy, 0.0), eye - q) > 0.0) discard;   // the near half seen from outside: cut away
  colour = vec4(texture(wall, uv).rgb, 1.0);
}`;
const AROUND = 96;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => a.map(v => v / Math.hypot(...a));

export class Tube {
  constructor(canvas, onPick) {
    const gl = this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('This browser has no WebGL 2');
    this.canvas = canvas;
    this.yaw = 0.6; this.pitch = 0.5; this.dist = 1; this.fov = 50 * Math.PI / 180; this.sel = null;
    const program = this.program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.buffer = gl.createBuffer();
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],   // never smooth a gap
                          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.ready = false;
    let down = null;
    canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      if (!(e.buttons & 1) || !this.ready) return;
      this.yaw -= e.movementX * 0.01;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + e.movementY * 0.01));
      this.draw();
    });
    canvas.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || !this.ready) return;
      const r = canvas.getBoundingClientRect(), hit = this.pick(2 * (e.clientX - r.left) / r.width - 1, 1 - 2 * (e.clientY - r.top) / r.height);
      if (hit) onPick(hit.s, hit.clock);
    });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.dist = Math.max(this.radius * 1.2, this.dist * Math.exp(e.deltaY * 0.001));
      this.draw();
    }, { passive: false });
  }

  // wall: the unrolled-wall canvas (width = s, height 360 = clock, row 0 = clock 360); radius in mm.
  setWall(wall, s0, s1, radius) {
    const gl = this.gl;
    Object.assign(this, { s0, s1, radius, mid: (s0 + s1) / 2 });
    this.dist = Math.max(s1 - s0, 4 * radius) * 0.7;
    const v = [], vert = (s, c) => { const a = c * Math.PI / 180; return [radius * Math.sin(a), -radius * Math.cos(a), s - this.mid, s === s1 ? 1 : 0, 1 - c / 360]; };
    for (let k = 0; k < AROUND; k++) {
      const c0 = 360 * k / AROUND, c1 = 360 * (k + 1) / AROUND;
      const [A, B, C, D] = [vert(s0, c0), vert(s1, c0), vert(s1, c1), vert(s0, c1)];
      for (const p of [A, B, C, A, C, D]) v.push(...p);
    }
    this.n = v.length / 5;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wall);
    this.ready = true;
    this.draw();
  }

  select(s, clock) { this.sel = s === null ? null : { s, clock }; if (this.ready) this.draw(); }

  basis() {
    const cp = Math.cos(this.pitch), eye = [this.dist * cp * Math.sin(this.yaw), this.dist * Math.sin(this.pitch), this.dist * cp * Math.cos(this.yaw)];
    const f = unit(eye.map(v => -v)), r = unit(cross(f, [0, -1, 0])), u = cross(r, f);   // y is down, so up is -y
    return { eye, f, r, u };
  }

  draw() {
    const gl = this.gl, c = this.canvas, ratio = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * ratio), h = Math.round(c.clientHeight * ratio);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.09, 0.1, 0.11, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.ready) return;
    const { eye, f, r, u } = this.basis(), N = this.radius * 0.05, F = this.dist * 4 + (this.s1 - this.s0);
    const k = 1 / Math.tan(this.fov / 2), ka = k * h / w, P = (F + N) / (F - N), Q = 2 * F * N / (F - N);
    const m = new Float32Array([   // column-major view-projection: x by r, y by u, depth by f
      r[0] * ka, u[0] * k, f[0] * P, f[0],  r[1] * ka, u[1] * k, f[1] * P, f[1],  r[2] * ka, u[2] * k, f[2] * P, f[2],
      -dot(r, eye) * ka, -dot(u, eye) * k, -dot(f, eye) * P - Q, -dot(f, eye)]);
    const at = n => gl.getAttribLocation(this.program, n), U = n => gl.getUniformLocation(this.program, n);
    gl.uniformMatrix4fv(U('m'), false, m); gl.uniform3fv(U('eye'), eye); gl.uniform1i(U('wall'), 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(at('p')); gl.vertexAttribPointer(at('p'), 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(at('t')); gl.vertexAttribPointer(at('t'), 2, gl.FLOAT, false, 20, 12);
    gl.uniform1i(U('flat_on'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, this.n);
    if (!this.sel) return;
    // marker: a ring at the selected s and a dot at the selected spot, drawn over the wall
    const { s, clock } = this.sel, z = s - this.mid, a = clock * Math.PI / 180, ring = [];
    for (let i = 0; i <= 48; i++) ring.push(this.radius * Math.sin(i * Math.PI / 24), -this.radius * Math.cos(i * Math.PI / 24), z, 0, 0);
    const dotAt = [this.radius * Math.sin(a), -this.radius * Math.cos(a), z, 0, 0];
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...ring, ...dotAt]), gl.STREAM_DRAW);
    gl.vertexAttribPointer(at('p'), 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(at('t'), 2, gl.FLOAT, false, 20, 12);
    gl.uniform1i(U('flat_on'), 1); gl.uniform3f(U('flat_colour'), 0, 1, 1);
    gl.drawArrays(gl.LINE_STRIP, 0, 49); gl.drawArrays(gl.POINTS, 49, 1);
    gl.deleteBuffer(buffer);
  }

  // NDC (-1..1, up) -> {s, clock} on the far inner wall, or null.
  pick(nx, ny) {
    const { eye, f, r, u } = this.basis(), t = Math.tan(this.fov / 2), aspect = this.canvas.width / this.canvas.height;
    const d = [0, 1, 2].map(i => f[i] + nx * t * aspect * r[i] + ny * t * u[i]);
    const a = d[0] ** 2 + d[1] ** 2, b = 2 * (eye[0] * d[0] + eye[1] * d[1]), c = eye[0] ** 2 + eye[1] ** 2 - this.radius ** 2;
    const disc = b * b - 4 * a * c;
    if (a < 1e-12 || disc < 0) return null;
    const hit = (-b + Math.sqrt(disc)) / (2 * a);      // the far root: the inside of the far wall
    if (hit <= 0) return null;
    const x = eye[0] + hit * d[0], y = eye[1] + hit * d[1], s = this.mid + eye[2] + hit * d[2];
    return s < this.s0 || s > this.s1 ? null : { s, clock: (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 };
  }
}
