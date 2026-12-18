// The page: look around, step between stops, unrolled wall. Plan: section 8.5 program 8; step2plus "Viewer".
import { PanoView, loadBitmap, rayFor, clockDeg } from './pano.js';
import { drawWall, wallRange } from './wall.js';
import { Tube } from './tube.js';

const $ = id => document.getElementById(id);
const state = { index: 0, yaw: 0, pitch: 0, fov: 75 * Math.PI / 180, tint: false };
const STATIC = !!window.STATIC_SITE;       // the demo site (tools/make_static_site.py): no server, so no place, time, photo or finding calls
let set, view, tube, info, gaps = [], dead = [], seen = [], request = 0, queued = false;      // info: the memory's answer to /api/info, absent without --memory
const chosen = { spot: null, a: null, b: null, edit: null };

function fail(error) {
  $('error').textContent = String(error.message || error);
  $('error').hidden = false;
}

function draw() {
  const canvas = $('view'), ratio = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  view.draw(state.yaw, state.pitch, state.fov, state.tint);
  if (info) paintGaps();
  const ray = rayFor(0, 0, state.yaw, state.pitch, state.fov, 1);
  const off = Math.hypot(ray[0], ray[1]);
  $('looking').textContent = off < 0.05
    ? (ray[2] > 0 ? 'ahead' : 'back')
    : `clock ${clockDeg(ray).toFixed(0)}°, ${(Math.atan2(off, ray[2]) * 180 / Math.PI).toFixed(0)}° from ahead`;
}

// Wall point (s, clock) -> position on the 360 canvas (px), or null when it is behind the viewer. Inverse of rayFor.
function project(s, clock) {
  const stop = set.stops[state.index], a = clock * Math.PI / 180, c = $('overlay');
  const X = info.radius_mm * Math.sin(a) - stop.C_mm[0], Y = -info.radius_mm * Math.cos(a) - stop.C_mm[1], Z = s - stop.s_mm;
  const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch), cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
  const z1 = X * sy + Z * cy, x = X * cy - Z * sy, y = Y * cp + z1 * sp, z = -Y * sp + z1 * cp, t = Math.tan(state.fov / 2);
  return z <= 1e-6 ? null : [(x / z / (t * c.width / c.height) + 1) / 2 * c.width, (1 - (-y / z / t)) / 2 * c.height];
}

// Gap patches near this stop in the gap colour, and the selected spot. Gaps are drawn, never filled in.
function paintGaps() {
  const c = $('overlay'), g = c.getContext('2d'), stop = set.stops[state.index];
  c.width = $('view').width; c.height = $('view').height;
  const grey = new Set(dead.map(([i, j]) => `${i},${j}`));   // grey cells are also in gaps: paint each cell once, in one colour
  for (const [colour, cells] of [['#f0f', gaps.filter(([i, j]) => !grey.has(`${i},${j}`))], ['#6e6e6e', dead], ['#ffaa00', seen]]) {
   g.fillStyle = colour;
   for (const [i, j] of cells) {
    if (Math.abs((i + 0.5) * info.ds_mm - stop.s_mm) > 300) continue;
    const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => project(a * info.ds_mm, b * info.dclock_deg));
    if (q.includes(null)) continue;
    g.beginPath(); q.forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y)); g.fill();
   }
  }
  const p = chosen.spot && project(chosen.spot.s, chosen.spot.clock);
  if (p) { g.strokeStyle = '#0ff'; g.lineWidth = 2; g.beginPath(); g.arc(p[0], p[1], 9, 0, 2 * Math.PI); g.stroke(); }
}

// Where a pixel of the 360 view meets the wall: the ray from the stop against the fitted cylinder.
function wallPoint(px, py) {
  const stop = set.stops[state.index], c = $('view');
  const d = rayFor(px, py, state.yaw, state.pitch, state.fov, c.clientWidth / c.clientHeight), R = info.radius_mm;
  const [cx, cy] = stop.C_mm, a = d[0] ** 2 + d[1] ** 2, b = 2 * (cx * d[0] + cy * d[1]), k = cx ** 2 + cy ** 2 - R * R;
  if (a < 1e-9) return null;                               // looking along the tunnel: no wall point
  const t = (-b + Math.sqrt(b * b - 4 * a * k)) / (2 * a);
  return { s: stop.s_mm + t * d[2], clock: clockDeg([cx + t * d[0], cy + t * d[1]]) };
}

const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
const secs = us => us == null ? 'none' : `${(us / 1e6).toFixed(3)} s`;
const num = (v, unit, n = 2) => v == null ? 'unknown' : `${v.toFixed(n)} ${unit}`;

async function api(path, options) {
  const response = await fetch(path, options), body = await response.json();
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

function showPlace(out) {
  const p = out.patch, zone = { before_mouth: 'before the mouth of the tunnel: cannot be recorded, not a gap',
    outside_mapped: 'outside the mapped section: not a gap', not_mapped: 'mapping failed here: a gap', mapped: '' }[out.zone];
  $('where').textContent = `s ${chosen.spot.s.toFixed(0)} mm, clock ${chosen.spot.clock.toFixed(0)}°  (patch ${p.i}, ${p.j})`;
  $('facts').innerHTML = row('Status', p.status.toUpperCase() + (p.gap_reason ? `: ${p.gap_reason}` : '') + (p.recordable === false ? '<br>cannot be recorded from any position: not a gap' : '') + (zone ? `<br>${zone}` : ''))
    + row('First seen', secs(p.first_seen_us)) + row('Best seen', secs(p.best_seen_us)) + row('Last seen', secs(p.last_seen_us))
    + row('Resolution', num(p.mm_per_px, 'mm/px', 3)) + row('Focus blur', num(p.focus_blur_mm, 'mm')) + row('Viewing angle', num(p.view_angle_deg, '°', 0))
    + row('Views', `${p.n_good_views} good of ${p.n_views}`) + row('Positions', info.position_source);
  $('photos').replaceChildren(...out.photos.map(ph => {
    const a = document.createElement('a'), img = document.createElement('img');
    a.href = img.src = ph.url; a.target = '_blank'; a.title = `${ph.frame_id}, ${secs(ph.t_us)}, ${ph.mm_per_px.toFixed(3)} mm/px${ph.good ? '' : ', not a good view'}`;
    img.alt = a.title; img.loading = 'lazy'; a.append(img); return a;
  }));
}

// A spot chosen in any view: look it up, mark it in all three, show its details.
async function select(s, clock, aim) {
  chosen.spot = { s, clock };
  window.selected = { s_mm: s, clock_deg: clock };        // for the scripted click check
  tube.select(s, clock);
  const spot = $('spot');
  spot.hidden = false; spot.style.left = `${100 * (s - info.s0_mm) / (info.s1_mm - info.s0_mm)}%`; spot.style.top = `${100 * (1 - clock / 360)}%`;
  $('detail').hidden = STATIC;
  if (aim) await aimAt(s, clock);
  else draw();
  if (STATIC) return;
  try { showPlace(await api(`./api/place?s=${s}&clock=${clock}`)); } catch (error) { fail(error); }
}

// Step to the stop nearest the spot and turn to it, so a click in the wall or the tube shows in the 360 view too.
async function aimAt(s, clock) {
  let best = 0;
  set.stops.forEach((stop, i) => { if (Math.abs(stop.s_mm - s) < Math.abs(set.stops[best].s_mm - s)) best = i; });
  await go(best);
  const stop = set.stops[best], a = clock * Math.PI / 180;
  const d = [info.radius_mm * Math.sin(a) - stop.C_mm[0], -info.radius_mm * Math.cos(a) - stop.C_mm[1], s - stop.s_mm];
  state.yaw = Math.atan2(d[0], d[2]);
  state.pitch = Math.asin(-d[1] / Math.hypot(...d));
  draw();
}

async function showTime(us) {
  try {
    const out = await api(`./api/time?t_us=${Math.round(us)}`);
    $('timeout').replaceChildren(...(out.found ? out.frame.patches : []).slice(0, 24).map(p => {
      const b = document.createElement('button');
      b.textContent = `${p.s_mm.toFixed(0)} mm / ${p.clock_deg.toFixed(0)}° ${p.status}`;
      b.onclick = () => select(p.s_mm, p.clock_deg, true);
      return b;
    }));
    if (!out.found) $('timeout').textContent = 'No frame at that time.';
  } catch (error) { fail(error); }
}

function spots() {
  $('pts').textContent = ['a', 'b'].map(k => chosen[k] ? `${k === 'a' ? 'start' : 'end'}: s ${chosen[k].s.toFixed(0)}, ${chosen[k].clock.toFixed(0)}°` : '').filter(Boolean).join('; ');
  $('save').disabled = !chosen.a;
}

async function listFindings() {
  const list = (await api('./api/findings')).findings;
  $('findings').replaceChildren(...list.map(f => {
    const d = document.createElement('div'), go1 = document.createElement('button'), edit = document.createElement('button');
    go1.textContent = `${f.kind} v${f.version}`; go1.onclick = () => select(f.s_mm, f.clock_deg, true);
    edit.textContent = 'Edit'; edit.onclick = () => { chosen.edit = f.finding_id; $('notes').value = f.notes; $('kind').value = f.kind; $('by').value = f.marked_by; $('saved').textContent = `Editing ${f.finding_id}: Save writes version ${f.version + 1}.`; };
    d.append(go1, ' ', edit, f.distance_mm == null ? ' point' : ` ${f.distance_mm.toFixed(1)} ± ${f.size_sigma_mm.toFixed(1)} mm`, ` by ${f.marked_by} (${f.position_source} positions)`);
    return d;
  }));
}

async function save() {
  const points = [chosen.a, chosen.b].filter(Boolean).map(p => [p.s, p.clock]);
  const body = { kind: $('kind').value, points, notes: $('notes').value, marked_by: $('by').value };
  if (chosen.edit) body.edit_of = chosen.edit;
  try {
    const f = await api('./api/finding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    localStorage.setItem('marked_by', $('by').value);
    $('saved').textContent = `Saved ${f.finding_id} (version ${f.version}).`;
    chosen.edit = chosen.a = chosen.b = null; spots(); await listFindings();
  } catch (error) { $('saved').textContent = String(error.message); }
}

function mark(s) {
  const { s0, s1 } = wallRange(set);
  const inside = s >= s0 && s <= s1;
  $('marker').hidden = !inside;
  $('marker').style.left = `${100 * (s - s0) / (s1 - s0)}%`;
  $('walltext').textContent = `Unrolled wall, ${s0.toFixed(0)} to ${s1.toFixed(0)} mm: ceiling at the bottom and top, floor in the middle.`
    + (inside ? '' : ' This stop is outside the mapped wall.')
    + set.failed_sections.map(f => ` Not mapped ${f.s0_mm.toFixed(0)} to ${f.s1_mm.toFixed(0)} mm: ${f.reason}.`).join('');
}

async function go(index) {
  if (index < 0 || index >= set.stops.length) return;
  const mine = ++request, stop = set.stops[index];
  try {
    const [pano, source] = await Promise.all([
      loadBitmap(`./data/${encodeURI(stop.file)}`), loadBitmap(`./data/${encodeURI(stop.provenance_file)}`)]);
    if (mine !== request) return;      // a later step overtook this one
    state.index = index;
    view.setImages(pano, source);
  } catch (error) { if (mine === request) fail(error); return; }
  $('error').hidden = true;
  $('stop').textContent = `${stop.stop_id}  (${index + 1} of ${set.stops.length})`;
  $('s').textContent = `${stop.s_mm.toFixed(1)} mm`;
  $('time').textContent = `${(stop.t_us / 1e6).toFixed(6)} s`;
  $('gap').textContent = `${(100 * stop.no_data_fraction).toFixed(2)} % of this panorama`;
  $('frames').textContent = stop.source_frames.length;
  $('slider').value = index;
  mark(stop.s_mm);
  $('back').disabled = index === 0;
  $('forward').disabled = index === set.stops.length - 1;
  draw();
}

// Dragging redraws once per animation frame, however many pointer events arrive (the operator view's frame rate, N10).
function schedule() {
  if (queued) return;
  queued = true;
  window.requestAnimationFrame(() => { queued = false; draw(); });
}

function look(dx, dy) {
  const perPixel = state.fov / $('view').clientHeight;
  state.yaw -= dx * perPixel;
  state.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, state.pitch + dy * perPixel));
  schedule();
}

function controls() {
  const canvas = $('view');
  let down = null;
  canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', e => {
    if (!info || STATIC || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const r = canvas.getBoundingClientRect(), hit = wallPoint(2 * (e.clientX - r.left) / r.width - 1, 1 - 2 * (e.clientY - r.top) / r.height);
    if (hit) select(hit.s, hit.clock, false);
  });
  canvas.addEventListener('pointermove', e => { if (e.buttons & 1) look(e.movementX, e.movementY); });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    state.fov = Math.max(0.35, Math.min(1.9, state.fov * Math.exp(e.deltaY * 0.001)));
    draw();
  }, { passive: false });
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    const turn = 5 * Math.PI / 180;
    if (e.key === 'ArrowUp' || e.key === 'w') go(state.index + 1);
    else if (e.key === 'ArrowDown' || e.key === 's') go(state.index - 1);
    else if (e.key === 'ArrowLeft') { state.yaw -= turn; draw(); }
    else if (e.key === 'ArrowRight') { state.yaw += turn; draw(); }
    else return;
    e.preventDefault();
  });
  $('forward').onclick = () => go(state.index + 1);
  $('back').onclick = () => go(state.index - 1);
  $('ahead').onclick = () => { state.yaw = state.pitch = 0; draw(); };
  $('behind').onclick = () => { state.yaw = Math.PI; state.pitch = 0; draw(); };
  $('slider').oninput = e => go(Number(e.target.value));
  $('tint').onchange = e => { state.tint = e.target.checked; draw(); };
  window.addEventListener('resize', draw);
  $('wall').addEventListener('click', e => {
    if (!info) return;
    const r = $('wall').getBoundingClientRect();
    select(info.s0_mm + (e.clientX - r.left) / r.width * (info.s1_mm - info.s0_mm), 360 * (1 - (e.clientY - r.top) / r.height), true);
  });
  $('attime').onclick = () => showTime(Number($('t').value) * 1e6);
  $('pointa').onclick = () => { chosen.a = chosen.spot; spots(); };
  $('pointb').onclick = () => { chosen.b = chosen.spot; spots(); };
  $('save').onclick = save;
  $('by').value = localStorage.getItem('marked_by') || '';
}

async function start() {
  const response = await fetch('./data/panorama_set.json');
  if (!response.ok) throw new Error(`panorama_set.json: HTTP ${response.status}`);
  set = await response.json();
  view = new PanoView($('view'));
  $('slider').max = set.stops.length - 1;
  $('positions').textContent = set.position_source === 'truth' ? 'true positions (simulated)' : 'ESTIMATED positions (step 5 accuracy limits apply)';
  $('run').textContent = set.run_id;
  controls();
  const known = await fetch('./api/info');                  // 404 when the viewer runs without --memory
  if (known.ok) info = await known.json();
  await go(0);
  await drawWall($('wall'), set);
  if (info) await memoryViews();
  document.body.dataset.ready = 'yes';
}

// Gap patches on the wall (same colour, never filled in), the tube, and the memory's own panel.
async function memoryViews() {
  const patches = await api('./api/patches');
  gaps = patches.gaps; dead = patches.unrecordable; seen = patches.seen;
  $('source').textContent = info.position_source === 'TRUE' ? 'Positions are TRUE (simulated).' : 'Positions are ESTIMATED: step 5 accuracy limits apply.';
  $('count').textContent = `${dead.length} of ${patches.cells} patches cannot be recorded with this camera.`;
  const wall = $('wall'), g = wall.getContext('2d'), scale = wall.width / (info.s1_mm - info.s0_mm);
  for (const [colour, cells] of [['#f0f', gaps], ['#6e6e6e', dead], ['#ffaa00', seen]]) {
   g.fillStyle = colour;
   for (const [i, j] of cells) {
    const x0 = Math.max(0, (i * info.ds_mm - info.s0_mm) * scale), x1 = Math.min(wall.width, ((i + 1) * info.ds_mm - info.s0_mm) * scale);
    g.fillRect(Math.floor(x0), Math.floor(wall.height * (1 - (j + 1) * info.dclock_deg / 360)), Math.max(1, Math.ceil(x1) - Math.floor(x0)), Math.ceil(wall.height * info.dclock_deg / 360));
   }
  }
  $('legend').hidden = $('tubebox').hidden = false;
  tube = new Tube($('tube'), (s, clock) => select(s, clock, true));
  tube.setWall(wall, info.s0_mm, info.s1_mm, info.radius_mm);
  $('t').value = (set.stops[state.index].t_us / 1e6).toFixed(3);
  if (!STATIC) await listFindings();
  draw();
}

start().catch(fail);

// ---- ruler (tools/measure.py): click two points on the wall; distances are along the wall surface, mm.
const truth = await (await fetch('./data/truth.json')).json();
let marks = [], showTruth = false, next = 0;
const over = document.createElement('canvas');
over.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
$('main').append(over);
const panel = document.createElement('div');
panel.style.cssText = 'position:absolute;bottom:12px;left:12px;width:300px;background:#16181bee;padding:10px 14px;border-radius:6px';
panel.innerHTML = '<b>Ruler</b><p id="out"></p><button id="clear">Clear</button> <button id="nextc">Go to next crack</button>'
  + '<p><label><input id="showt" type="checkbox"> Show the true cracks (green)</label></p>';
$('main').append(panel);

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const angle = p => Math.atan2(p[0], -p[1]);
const surface = (p, q) => Math.hypot(q[2] - p[2], truth.r * wrap(angle(q) - angle(p)));

// where the ray from C leaves the pipe of radius r about the z axis
function hit(C, d) {
  const a = d[0] ** 2 + d[1] ** 2, b = C[0] * d[0] + C[1] * d[1], c = C[0] ** 2 + C[1] ** 2 - truth.r ** 2;
  if (a < 1e-9 || b * b < a * c) return null;
  const t = (-b + Math.sqrt(b * b - a * c)) / a;
  return C.map((v, i) => v + t * d[i]);
}

// inverse of rayFor: tunnel point -> canvas pixel, or null when behind
function screen(P, C, w, h) {
  const [dx, dy, dz] = P.map((v, i) => v - C[i]);
  const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw), cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
  const x = dx * cy - dz * sy, z1 = dx * sy + dz * cy, y = dy * cp + z1 * sp, z = -dy * sp + z1 * cp;
  if (z <= 1e-6) return null;
  const t = Math.tan(state.fov / 2);
  return [(x / z / (t * w / h) + 1) / 2 * w, (1 + y / z / t) / 2 * h];
}

// wall distance from m to the polyline, not just to its corner points (a painted line has only two)
function near(points, m) {
  const flat = p => [p[2] - m[2], truth.r * wrap(angle(p) - angle(m))];
  return Math.min(...points.map((p, i) => {
    const [x, y] = flat(p), [u, v] = flat(points[Math.max(i - 1, 0)]), dx = u - x, dy = v - y;
    const k = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x + k * dx, y + k * dy);
  }));
}

function path(g, points, C, colour) {
  g.strokeStyle = colour; g.lineWidth = 2; g.beginPath();
  let pen = false;
  for (const P of points) {
    const q = screen(P, C, over.width, over.height);
    if (q) g[pen ? 'lineTo' : 'moveTo'](...q);
    pen = !!q;
  }
  g.stroke();
}

function overlay() {
  if (!set) return;
  over.width = $('view').width; over.height = $('view').height;   // same backing size as the picture, not the box's shape
  const g = over.getContext('2d'), C = set.stops[state.index].C_mm;
  if (showTruth) for (const o of truth.objects) if (o.kind === 'crack') path(g, o.points_mm, C, '#3f6');
  if (marks.length === 2) path(g, marks, C, '#ff0');
  for (const P of marks) {
    const q = screen(P, C, over.width, over.height);
    if (q) { g.strokeStyle = '#ff0'; g.lineWidth = 2; g.beginPath(); g.arc(...q, 6, 0, 7); g.stroke(); }
  }
}
const plainDraw = draw;
draw = function () { plainDraw(); overlay(); };
window.addEventListener('resize', overlay);   // the viewer's own resize listener holds the old draw

function report() {
  if (marks.length < 2) { $('out').textContent = marks.length ? 'Now click the second point.' : 'Click the first point.'; return; }
  const [a, b] = marks, mine = surface(a, b);
  if (!truth.objects.length) { $('out').textContent = `You measured: ${mine.toFixed(1)} mm\nThis scene has no true objects.`; return; }
  const o = truth.objects.map(o => [near(o.points_mm, a) + near(o.points_mm, b), o]).sort((x, y) => x[0] - y[0])[0][1];
  const first = o.points_mm[0], last = o.points_mm[o.points_mm.length - 1];
  let text = `You measured: ${mine.toFixed(1)} mm\nNearest true object: ${o.id} (${o.kind})`;
  if (o.points_mm.length > 1) {
    const ends = surface(first, last);
    const off = Math.min(surface(a, first) + surface(b, last), surface(a, last) + surface(b, first)) / 2;
    text += `\nTrue end to end: ${ends.toFixed(1)} mm (difference ${(mine - ends).toFixed(1)})`
      + `\nTrue length along the crack: ${o.length_mm?.toFixed(1) ?? '-'} mm`
      + `\nYour clicks are about ${off.toFixed(1)} mm from its ends`;
  }
  if (o.width_mm) text += `\nTrue width: ${o.width_mm} mm`;
  $('out').style.whiteSpace = 'pre-line';
  $('out').textContent = text;
}

let down = null;
$('view').addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
$('view').addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;    // a drag looks around
  const c = $('view'), ray = rayFor(2 * e.offsetX / c.clientWidth - 1, 1 - 2 * e.offsetY / c.clientHeight,
    state.yaw, state.pitch, state.fov, c.width / c.height);   // the shape the shader drew, which the box may stretch
  const P = hit(set.stops[state.index].C_mm, ray);
  if (!P) return;
  marks = marks.length === 2 ? [P] : [...marks, P];
  report(); overlay();
});
$('clear').onclick = () => { marks = []; report(); overlay(); };
$('showt').onchange = e => { showTruth = e.target.checked; overlay(); };
$('nextc').onclick = async () => {
  const { s0, s1 } = wallRange(set);                      // only cracks that are on the mapped wall
  const cracks = truth.objects.filter(o => o.kind === 'crack' && o.points_mm.every(p => p[2] > s0 + truth.r / 4 && p[2] < s1));
  if (!cracks.length) { $('out').textContent = 'No crack on the mapped wall.'; return; }
  const o = cracks[next++ % cracks.length], P = o.points_mm[Math.floor(o.points_mm.length / 2)];
  let i = 0;                                             // the last stop at least one radius behind the crack
  set.stops.forEach((s, k) => { if (s.s_mm <= P[2] - truth.r) i = k; });
  await go(i);
  const d = P.map((v, k) => v - set.stops[i].C_mm[k]);
  state.yaw = Math.atan2(d[0], d[2]); state.pitch = -Math.atan2(d[1], Math.hypot(d[0], d[2])); state.fov = 0.7;
  marks = []; report(); draw();
};
report();
