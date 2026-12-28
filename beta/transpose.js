// 읽어 둔 코드와 음표를 새 키로 옮겨 악보 그림 위에 다시 그린다. 가사와 나머지는 원본 그대로 둔다.
import { flatten, blobs, stepOf, middleOf, openSymbols, wholeSymbols } from './image.js';

const NATURAL = [0, 2, 4, 5, 7, 9, 11], LETTERS = 'CDEFGAB', SHARPS = [3, 0, 4, 1, 5, 2, 6]; // 파도솔레라미시
const mod = (a, n) => ((a % n) + n) % n;
export const MAJORS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], MINORS = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

export function parseKey(text) { // "Bb", "F#m" → { step, semi, minor, fifths }
  const m = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(m(?!aj)|min|-)?/.exec(text || '');
  if (!m) return null;
  const step = LETTERS.indexOf(m[1].toUpperCase()), alter = /[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0, minor = !!m[3];
  return { step, semi: mod(NATURAL[step] + alter, 12), minor, fifths: SHARPS.indexOf(step) - 1 + alter * 7 - (minor ? 3 : 0) };
}
// 두 키 사이의 거리: 반음 수와 음이름 칸 수. 가까운 쪽(위 6, 아래 5)으로 옮긴다.
export function interval(from, to) {
  const a = parseKey(from), b = parseKey(to);
  if (!a || !b) return null;
  let semis = mod(b.semi - a.semi, 12), steps = mod(b.step - a.step, 7);
  if (semis > 6) semis -= 12;
  steps += 7 * Math.round((semis * 7 / 12 - steps) / 7);
  return { semis, steps, fifths: b.fifths - a.fifths, flat: b.fifths < 0 };
}
function moveNote(step, alter, by) { // 음이름을 칸 수만큼 옮기고 임시표로 반음을 맞춘다
  const pitch = 12 * Math.floor(step / 7) + NATURAL[mod(step, 7)] + alter + by.semis;
  let s = step + by.steps, a;
  for (let i = 0; i < 4; i++) {
    a = pitch - 12 * Math.floor(s / 7) - NATURAL[mod(s, 7)];
    if (a > 1) s++; else if (a < -1) s--; else break;
  }
  return [s, a];
}
export const moveChord = (chord, by) => chord.replace(/(^\(?|\/)([A-G])([#b]?)/g, (_, pre, l, acc) => {
  const [s, a] = moveNote(LETTERS.indexOf(l), acc === '#' ? 1 : acc === 'b' ? -1 : 0, by);
  let name = LETTERS[mod(s, 7)] + (a > 0 ? '#' : a < 0 ? 'b' : '');
  name = { 'E#': 'F', 'B#': 'C', Cb: 'B', Fb: 'E' }[name] || name; // 연주하기 쉬운 이름으로
  return pre + name;
});

// 원래 키를 적어 두지 않은 곡은 코드로 짐작한다
export function guessKey(chords, staffs = []) {
  const sign = staffs.map(s => /keySignature_(-?\d)/.exec(s.notes || '')?.[1]).find(v => v !== undefined);
  const names = chords.map(c => parseKey(c.replace(/maj/g, ''))).filter(Boolean);
  if (sign !== undefined) return MAJORS.find(k => parseKey(k).fifths === Number(sign)) || (Number(sign) < 0 ? 'Gb' : 'C#');
  if (!names.length) return null;
  const score = k => { const key = parseKey(k); return names.reduce((t, c) => { const d = mod(c.semi - key.semi, 12); return t + ((c.minor ? [2, 4, 9] : [0, 5, 7]).includes(d) ? 1 : 0); }, 0) + (names.at(-1).semi === key.semi ? 1.5 : 0) + (names[0].semi === key.semi ? 1 : 0); };
  return MAJORS.map(k => [score(k), k]).sort((a, b) => b[0] - a[0])[0][1];
}

// 음표를 옮길 때는 위로 갈지 아래로 갈지, 오선을 덜 벗어나는 쪽을 곡 전체로 고른다
export function fitOctave(pages, by) {
  const at = [];
  for (const p of pages) for (const s of p?.staffs || []) { let clef = 34; for (const t of openSymbols(s.notes)) { if (t.r.startsWith('clef')) clef = middleOf(t.r); else if (t.r.startsWith('note') && t.p) at.push(stepOf(t.p) - clef); } }
  const cost = o => at.reduce((sum, p) => { const q = p + by.steps + o * 7; return sum + Math.max(0, -6 - q) * 2 + Math.max(0, q - 6); }, Math.abs(by.semis + o * 12) * at.length * .02);
  const o = [0, 1, -1].filter(o => Math.abs(by.semis + o * 12) < 12).sort((a, b) => cost(a) - cost(b))[0];
  return { ...by, semis: by.semis + o * 12, steps: by.steps + o * 7 };
}

let font = null;
const loadFont = () => font ??= new FontFace('contibook-music', `url(${new URL('./lib/music.woff2', import.meta.url).href})`).load().then(f => { document.fonts.add(f); }).catch(e => { font = null; throw e; });

// 돌려주는 값: 음표를 바꾸지 못해 원래 음표로 남긴 줄의 수
// canvas: 원본이 그려진 쪽. page: { chords: [...], staffs: [...] } — 좌표는 쪽 너비 2000 기준
export async function drawTransposed(canvas, page, by, withNotes) {
  const ctx = canvas.getContext('2d'), k = canvas.width / 2000;
  let left = 0;
  ctx.save();
  try {
    const staffs = withNotes ? page.staffs.filter(s => s.notes) : [], chords = (page.chords || []).filter(c => c.text), tall = chords.map(c => c.h).sort((a, b) => a - b)[chords.length >> 1];
    for (const c of chords) cover(ctx, canvas, (c.x - c.w / 2 - c.h * .22) * k, (c.y - c.h * .62) * k, (c.w + c.h * .44) * k, c.h * 1.24 * k); // 원래 코드를 종이 색으로 덮는다
    if (staffs.length) {
      const font = await loadFont().then(() => true, e => { console.warn(e); return false; });
      for (let i = 0; i < staffs.length; i++) if (!font || !tryStaff(ctx, k, staffs, i, by)) left++;
    }
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = '#111';
    for (const c of chords) {
      const t = moveChord(c.text, by), x = c.x - c.w / 2 + 2, next = chords.filter(b => Math.abs(b.y - c.y) < tall * .7 && b.x > c.x).map(b => b.x - b.w / 2);
      ctx.font = `600 ${Math.max(tall * .8, Math.min(tall * 1.2, c.h)) * .84 * k}px "Helvetica Neue",Arial,sans-serif`;
      const room = (Math.min(1996, ...next) - x - c.h * .15) * k; // 다음 코드와 겹치지 않게 조금 좁힌다
      ctx.fillText(t, x * k, c.y * k, Math.max(room, ctx.measureText(t).width * .7));
    }
  } finally { ctx.restore(); }
  return left;
}
function tryStaff(ctx, k, staffs, i, by) { // 그리다가 잘못되면 그 줄을 원래대로 돌려놓는다
  const s = staffs[i], { width, height } = ctx.canvas;
  if (!wholeSymbols(s.notes)) return false;
  const top = Math.max(0, Math.floor((Math.min(...s.line) - 14 * s.u) * k)), bottom = Math.min(height, Math.ceil((Math.max(...s.line) + 14 * s.u) * k));
  if (bottom - top < 1) return false;
  const before = ctx.getImageData(0, top, width, bottom - top);
  ctx.save();
  try { return drawStaff(ctx, k, staffs, i, by); } catch (e) {
    console.warn(e);
    ctx.putImageData(before, 0, top);
    return false;
  } finally { ctx.restore(); }
}
function cover(ctx, canvas, x, y, w, h) {
  x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y)); w = Math.min(canvas.width - x, Math.ceil(w)); h = Math.min(canvas.height - y, Math.ceil(h));
  if (w < 1 || h < 1) return;
  const paper = paperOf(ctx.getImageData(x, y, w, h).data), line = lineThrough(ctx, canvas, x, y, w, h, paper);
  ctx.fillStyle = `rgb(${paper})`;
  ctx.fillRect(x, y, w, h);
  if (!line) return;
  ctx.fillStyle = `rgb(${line.ink})`;
  ctx.beginPath();
  ctx.moveTo(x - 1, line.l[0]); ctx.lineTo(x + w + 1, line.r[0]); ctx.lineTo(x + w + 1, line.r[1]); ctx.lineTo(x - 1, line.l[1]);
  ctx.fill();
}
// 코드를 덮는 자리를 가로지르는 볼타 줄. 양옆에서 같은 높이의 가는 줄을 찾아 덮은 뒤에 다시 잇는다.
function lineThrough(ctx, canvas, x, y, w, h, paper) {
  const far = Math.max(2, Math.round(h * .1)), dark = paper.reduce((a, b) => a + b, 0) * .75, thick = Math.max(3, h * .22), inks = [];
  const thin = at => { // 이 세로줄에서 만난 가는 줄의 위아래
    if (at < 0 || at >= canvas.width) return [];
    const { data } = ctx.getImageData(at, y, 1, h), runs = [];
    for (let q = 0, from = -1; q <= h; q++) {
      const on = q < h && data[q * 4] + data[q * 4 + 1] + data[q * 4 + 2] < dark;
      if (on && from < 0) from = q; else if (!on && from >= 0) { if (q - from <= thick) { runs.push([y + from, y + q]); inks.push([...data.slice((from + q >> 1) * 4, (from + q >> 1) * 4 + 3)]); } from = -1; }
    }
    return runs;
  };
  const near = (a, b, most) => Math.abs(a[0] - b[0]) <= most && Math.abs(a[1] - b[1]) <= most, slope = Math.max(2, w * .06);
  const side = (a, b) => { const out = thin(b); return thin(a).filter(p => out.some(q => near(p, q, 2))); }; // 옆으로 이어지는 것만
  const left = side(x - 1, x - 1 - far), right = side(x + w, x + w + far);
  for (const l of left) { const r = right.find(r => near(l, r, slope)); if (r) return { l, r, ink: inks.sort((a, b) => a[0] - b[0])[0] }; }
  return null;
}
function paperOf(d) { // 밝은 쪽 색의 가운데 값
  const px = [];
  for (let i = 0; i < d.length; i += 4 * Math.max(1, Math.floor(d.length / 4 / 1500))) px.push([d[i] + d[i + 1] + d[i + 2], d[i], d[i + 1], d[i + 2]]);
  px.sort((a, b) => b[0] - a[0]);
  return px[Math.floor(px.length * .25)].slice(1);
}

// 지운 자리를 둘레의 종이 색으로 자연스럽게 채운다
function repaint({ data }, flat, paint, w, h, cell) {
  const cw = Math.ceil(w / cell) + 1, ch = Math.ceil(h / cell) + 1, sum = new Float64Array(cw * ch * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (paint[i] || flat[i] < 232) continue;
    const c = (Math.floor(y / cell) * cw + Math.floor(x / cell)) * 4;
    for (let q = 0; q < 3; q++) sum[c + q] += data[i * 4 + q];
    sum[c + 3]++;
  }
  let map = Array.from({ length: cw * ch }, (_, c) => sum[c * 4 + 3] > cell ? [0, 1, 2].map(q => sum[c * 4 + q] / sum[c * 4 + 3]) : null);
  for (let round = 0; round < 40 && map.includes(null); round++) map = map.map((v, c) => {
    if (v) return v;
    const x = c % cw, near = [x && map[c - 1], x < cw - 1 && map[c + 1], map[c - cw], map[c + cw]].filter(Boolean);
    return near.length ? [0, 1, 2].map(q => near.reduce((a, b) => a + b[q], 0) / near.length) : null;
  });
  const at = (x, y) => map[Math.max(0, Math.min(ch - 1, y)) * cw + Math.max(0, Math.min(cw - 1, x))] || [255, 255, 255];
  for (let i = 0; i < paint.length; i++) if (paint[i]) {
    const x = i % w, y = (i - x) / w, fx = x / cell - .5, fy = y / cell - .5, x0 = Math.floor(fx), y0 = Math.floor(fy), a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    for (let q = 0; q < 3; q++) data[i * 4 + q] = (a[q] * (1 - tx) + b[q] * tx) * (1 - ty) + (c[q] * (1 - tx) + d[q] * tx) * ty;
  }
}

const line = s => { const at = x => { const f = Math.max(0, Math.min(12, (x - s.x0) / (s.x1 - s.x0) * 12)), i = Math.min(11, Math.floor(f)); return s.line[i] + (s.line[i + 1] - s.line[i]) * (f - i); }; return at; };
const levels = d => d >= 128 ? 5 : d >= 64 ? 4 : d >= 32 ? 3 : d >= 16 ? 2 : d >= 8 ? 1 : 0;

// 새로 그렸으면 true
function drawStaff(ctx, k, staffs, index, by) {
  const s = staffs[index], u = s.u, midline = line(s), list = openSymbols(s.notes), canvas = ctx.canvas;
  /* 1. 읽은 것을 새 키로 옮긴다 */
  let clef = 34, oldKey = 0, newKey = 0, shown = {}, sound = {}, group = null;
  const items = [], alterIn = (key, st) => { const i = SHARPS.indexOf(mod(st, 7)); return key > 0 ? (i < key ? 1 : 0) : key < 0 ? (i >= 7 + key ? -1 : 0) : 0; };
  const turnKey = f => { let v = f + by.fifths; while (v > 7) v -= 12; while (v < -7) v += 12; return v; };
  list.forEach((t, i) => {
    const chord = list[i - 1]?.r === 'chord';
    if (t.r.startsWith('clef')) { clef = middleOf(t.r); items.push({ kind: 'clef', name: t.r, x: t.x, clef }); }
    else if (t.r.startsWith('keySignature')) { oldKey = Number(t.r.slice(13)); newKey = turnKey(oldKey); items.push({ kind: 'key', old: oldKey, key: newKey, x: t.x, clef }); }
    else if (t.r.startsWith('timeSignature')) items.push({ kind: 'time', x: t.x });
    else if (/barline|repeat/.test(t.r)) {
      shown = {}; sound = {};
      const last = items.at(-1);
      if (last?.kind === 'bar' && t.x - last.x < 1.3 * u) { if (t.r !== 'barline' && !last.name.startsWith('repeat')) last.name = t.r; } else items.push({ kind: 'bar', name: t.r, x: t.x });
    } else if (t.r.startsWith('rest')) items.push({ kind: 'rest', d: parseInt(t.r.slice(5)) || 0, dots: t.r.split('.').length - 1, multi: /m$/.test(t.r), x: t.x });
    else if (t.r.startsWith('note')) {
      const st = stepOf(t.p), given = { '#': 1, '##': 2, b: -1, bb: -2, N: 0 }[t.l];
      if (given !== undefined) sound[st] = given;
      const [ns, na] = moveNote(st, sound[st] ?? alterIn(oldKey, st), by), known = shown[ns] ?? alterIn(newKey, ns);
      if (known !== na) shown[ns] = na;
      const head = { pos: ns - clef, was: st - clef, acc: known === na ? null : na };
      if (chord && items.at(-1)?.kind === 'note') return void items.at(-1).heads.push(head);
      let d = parseInt(t.r.slice(5)); const three = d > 0 && d % 3 === 0; d = d && d & (d - 1) ? 1 << Math.floor(Math.log2(d)) : d; // 셋잇단음표는 적힌 모양의 길이로
      items.push({ kind: 'note', three, d, grace: t.r.includes('G'), dots: t.r.split('.').length - 1, heads: [head], x: t.x, slur: t.s, beam: /beam(Start|Continue|Stop)/.exec(t.s)?.[1] });
    }
  });
  if (!items.some(i => i.kind === 'note')) return false;
  if (!items.some(i => i.kind === 'key')) { oldKey = 0; newKey = turnKey(0); items.splice(items.findIndex(i => i.kind !== 'clef'), 0, { kind: 'key', old: 0, key: newKey, x: s.x0 + 4 * u, clef: items.find(i => i.kind === 'clef')?.clef || 34 }); }
  const notes = items.filter(i => i.kind === 'note');
  /* 묶음과 기둥 방향 */
  const beams = [];
  for (const n of notes) {
    if (n.beam === 'Start') { group = [n]; beams.push(group); } else if (n.beam && group) { group.push(n); if (n.beam === 'Stop') group = null; } else group = null;
  }
  const real = beams.filter(g => g.length > 1);
  const upFor = (g, key) => { const all = g.flatMap(n => n.heads.map(h => h[key])); const hi = Math.max(...all), lo = Math.min(...all); return hi + lo < 0; };
  for (const n of notes) { n.up = upFor([n], 'pos'); n.wasUp = upFor([n], 'was'); }
  for (const g of real) { const up = upFor(g, 'pos'), was = upFor(g, 'was'); for (const n of g) { n.up = up; n.wasUp = was; n.group = g; } }

  /* 2. 원래 음표와 오선을 지운다. 이어진 덩어리 단위로 지워 가사와 코드는 남긴다. */
  const times = items.filter(i => i.kind === 'time');
  const other = d => staffs[index + d] ? Math.abs(line(staffs[index + d])((s.x0 + s.x1) / 2) - midline((s.x0 + s.x1) / 2)) / u - 2.6 : 99;
  const X0 = Math.max(0, Math.floor((s.x0 - 1.5 * u) * k)), X1 = Math.min(canvas.width, Math.ceil((s.x1 + 1.5 * u) * k));
  const top = Math.max(0, Math.floor((Math.min(...s.line) - Math.min(8.5, other(-1)) * u) * k)), bottom = Math.min(canvas.height, Math.ceil((Math.max(...s.line) + Math.min(8.5, other(1)) * u) * k));
  const w = X1 - X0, h = bottom - top;
  if (w < 10 || h < 10) return false;
  const patch = times.map(t => { const a = Math.max(0, Math.round((t.x - 1.35 * u) * k)), b = Math.round((midline(t.x) - 2.1 * u) * k); return { t, img: ctx.getImageData(a, b, Math.round(2.7 * u * k), Math.round(4.2 * u * k)), y: b }; });
  const area = ctx.getImageData(X0, top, w, h), flat = flatten(area).gray, on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = flat[i] < 205 ? 1 : 0;
  const px = p => { const x = p % w; return [(x + X0) / k, ((p - x) / w + top) / k]; }, wipe = new Uint8Array(w * h);
  const slurs = notes.filter(n => /slurStart/.test(n.slur)).map(n => { const e = notes.slice(notes.indexOf(n) + 1).find(m => /slurStop/.test(m.slur)); return [n, e]; });
  // 덩어리가 음표에 딸린 자리인지: 머리, 덧줄, 기둥, 꼬리
  const ofNote = (x, d) => notes.some(n => {
    if (x > n.x - 2.3 * u && x < n.x - .5 * u && n.heads.some(q => q.was > -6 && Math.abs(d + q.was / 2) < 1.6)) return true; // 임시표
    if (Math.abs(x - n.x) > (n.group ? 1.2 : 1.7) * u) return n.group && !n.wasUp === d > 0 && x > n.group[0].x - u && x < n.group.at(-1).x + u && Math.abs(d) < 3.7 + Math.max(...n.group.flatMap(m => m.heads.map(q => (n.wasUp ? q.was : -q.was) / 2)));
    const lo = Math.min(...n.heads.map(e => e.was)) / -2, hi = Math.max(...n.heads.map(e => e.was)) / -2; // 아래쪽이 +
    return d < lo + .75 + (n.wasUp ? 0 : 3.1) && d > hi - .75 - (n.wasUp ? 3.4 : 0);
  });
  const lead = items.find(i => i.kind === 'note' || i.kind === 'rest').x - 1.4 * u, threes = real.filter(g => g.some(n => n.three));
  const onSlur = (x, y) => slurs.some(([a, e]) => x > a.x && x < (e ? e.x : s.x1) && [a, e].filter(Boolean).some(n => n.heads.some(q => { const v = (y - midline(n.x) + q.was * u / 2) / u * (a.wasUp ? 1 : -1); return v > -.4 && v < 1.6; })));
  for (const b of blobs(on, w, h)) {
    let core = 0, x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
    for (const p of b) { const [x, y] = px(p), d = (y - midline(x)) / u; if (Math.abs(d) < 2.1 && x > s.x0 - u && x < s.x1 + u) core++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, d = (cy - midline(cx)) / u, small = x1 - x0 < 2.4 * u && y1 - y0 < 3.2 * u;
    const arc = slurs.some(([a, e]) => { const l = a.x, r = e ? e.x : s.x1; const near = [a, e].filter(Boolean).some(n => n.heads.some(q => Math.abs(cy - (midline(n.x) - q.was * u / 2)) < 2.6 * u)); return x0 > l - u && x1 < r + u && x1 - x0 > (r - l) * .35 && y1 - y0 < 1.8 * u && near; });
    const three = small && threes.some(g => cx > g[0].x && cx < g.at(-1).x && y1 - y0 < 2 * u && (g[0].wasUp ? d < -1.5 && d > -5.5 : d > 1.5 && d < 4.4));
    const own = three || small && notes.some(n => Math.abs(cx - n.x) < 2.2 * u && n.heads.some(q => Math.abs(d + q.was / 2) < .9));
    if (!(core > b.length * .5 || core > 8 * u * k * k || arc || own)) continue;
    for (const p of b) { const [x, y] = px(p), e = (y - midline(x)) / u; if (arc || own || Math.abs(e) < 2.4 || ofNote(x, e) || (x < lead && Math.abs(e) < 4.6) || onSlur(x, y)) if (x > s.x0 - .4 * u && x < s.x1 + .8 * u) wipe[p] = 1; }
  }
  const r = Math.max(1, Math.round(.14 * u * k)), paint = new Uint8Array(w * h); // 번진 가장자리까지
  for (let i = 0; i < wipe.length; i++) if (wipe[i]) { const x = i % w, y = (i - x) / w; for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) paint[yy * w + xx] = 1; }
  repaint(area, flat, paint, w, h, Math.max(6, Math.round(.9 * u * k)));
  ctx.putImageData(area, X0, top);

  /* 3. 새로 그린다 */
  const ink = '#111', Y = (x, pos) => (midline(x) - pos * u / 2) * k;
  ctx.fillStyle = ctx.strokeStyle = ink;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const glyph = (code, x, pos, size = 4) => { ctx.font = `${size * u * k}px contibook-music`; ctx.fillText(String.fromCodePoint(code), x * k, Y(x, pos)); };
  const stroke = (pts, width) => { ctx.lineWidth = width * u * k; ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x * k, y) : ctx.moveTo(x * k, y)); ctx.stroke(); };
  for (let l = -4; l <= 4; l += 2) stroke(s.line.map((_, i) => { const x = s.x0 + (s.x1 - s.x0) * i / 12; return [x, Y(x, l)]; }), .12);
  const signs = (key, x, mid) => { // 조표
    const sharp = key > 0, base = sharp ? [4, 1, 5, 2, -1, 3, 0] : [0, 3, -1, 2, -2, 1, -3], off = mod(mid - 34, 7), shift = off > 3 ? off - 7 : off;
    for (let i = 0; i < Math.abs(key); i++) { let p = base[i] - shift; if (sharp && p > 5) p -= 7; if (!sharp && p > 4) p -= 7; if (p < -4) p += 7; glyph(sharp ? 0xE262 : 0xE260, x + i * (sharp ? .98 : .88) * u, p); }
    return Math.abs(key) * (sharp ? .98 : .88) * u;
  };
  // 줄 머리: 음자리표, 조표, 박자표. 조표가 길어지면 첫 음들을 조금 밀고, 뒤로 갈수록 원래 자리로 돌아온다.
  const first = items.findIndex(i => ['note', 'rest'].includes(i.kind)), head = items.slice(0, first).filter(i => i.kind !== 'bar' || i.name.startsWith('repeat'));
  let pen = s.x0 + .5 * u;
  for (const i of head) {
    if (i.kind === 'clef') { const code = i.name.startsWith('clef_F') ? 0xE062 : i.name.startsWith('clef_C') ? 0xE05C : 0xE050, ref = { F: 24, C: 28, G: 32 }[i.name[5]] - i.clef; glyph(code, pen, ref); pen += 3.1 * u; }
    else if (i.kind === 'key') { pen += signs(i.key, pen, i.clef) + (i.key ? .5 * u : 0); }
    else if (i.kind === 'time') { const p = patch.find(q => q.t === i), x = Math.max(pen, i.x - 1.35 * u); ctx.putImageData(p.img, Math.round(x * k), p.y); pen = x + 2.7 * u; }
    else { const x = Math.max(pen + .4 * u, i.x); bar(i.name, x); pen = x + 1.5 * u; }
  }
  ctx.fillStyle = ctx.strokeStyle = ink;
  const start = items[first].x - (items[first].heads?.some(q => q.acc !== null) ? 1.9 : .8) * u, push = Math.max(0, pen - start), span = Math.max(push * 2.2, 14 * u);
  const place = x => push && x < items[first].x + span ? x + push * (1 - Math.max(0, x - items[first].x) / span) : x;
  for (const i of items.slice(first)) i.x = place(i.x);

  function bar(name, x) {
    const v = (x, width) => stroke([[x, Y(x, 4)], [x, Y(x, -4)]], width), dots = x => { for (const p of [1, -1]) { ctx.beginPath(); ctx.arc(x * k, Y(x, p), .2 * u * k, 0, 7); ctx.fill(); } };
    if (name === 'doublebarline') { v(x, .16); v(x - .45 * u, .16); }
    else if (name === 'bolddoublebarline') { v(x - .25 * u, .5); v(x - .95 * u, .16); }
    else if (name === 'repeatStart') { v(x, .5); v(x + .6 * u, .16); dots(x + 1.05 * u); }
    else if (name.startsWith('repeatEnd')) { v(x, .5); v(x - .6 * u, .16); dots(x - 1.05 * u); if (name === 'repeatEndStart') { v(x + .6 * u, .16); dots(x + 1.05 * u); } }
    else v(x, .16);
  }
  const lastBar = items.filter(i => i.kind === 'bar').at(-1);
  if (lastBar && s.x1 - lastBar.x < 2 * u) lastBar.x = s.x1 - .08 * u;
  const HEAD = .59; // 음표 머리 너비의 절반
  for (const i of items.slice(first)) {
    if (i.kind === 'bar') bar(i.name, i.x);
    else if (i.kind === 'clef') { glyph(i.name.startsWith('clef_F') ? 0xE062 : 0xE050, i.x - u, i.name.startsWith('clef_F') ? 2 : -2, 3); }
    else if (i.kind === 'key') signs(i.key, i.x - u, i.clef);
    else if (i.kind === 'rest') {
      const code = i.d >= 32 ? 0xE4E8 : i.d >= 16 ? 0xE4E7 : i.d >= 8 ? 0xE4E6 : i.d >= 4 ? 0xE4E5 : i.d === 2 ? 0xE4E4 : 0xE4E3;
      glyph(code, i.x - .55 * u, code === 0xE4E3 ? 2 : 0);
      for (let q = 0; q < i.dots; q++) { ctx.beginPath(); ctx.arc((i.x + (.95 + q * .5) * u) * k, Y(i.x, 1), .2 * u * k, 0, 7); ctx.fill(); }
    } else if (i.kind === 'note') {
      const size = i.grace ? 2.6 : 4, half = (i.d === 1 || i.d === 0 ? .84 : HEAD) * size / 4, code = i.d === 0 || i.d === 1 ? 0xE0A2 : i.d === 2 ? 0xE0A3 : 0xE0A4;
      i.heads.sort((a, b) => a.pos - b.pos);
      i.heads.forEach((q, n) => {
        const near = n && q.pos - i.heads[n - 1].pos === 1 && !i.heads[n - 1].side, x = i.x + (near ? 2 * half * u : 0);
        q.side = near;
        for (let l = 6; l <= q.pos; l += 2) stroke([[x - (half + .35) * u, Y(x, l)], [x + (half + .35) * u, Y(x, l)]], .16);
        for (let l = -6; l >= q.pos; l -= 2) stroke([[x - (half + .35) * u, Y(x, l)], [x + (half + .35) * u, Y(x, l)]], .16);
        glyph(code, x - half * u, q.pos, size);
        if (q.acc !== null) glyph({ '-2': 0xE264, '-1': 0xE260, 0: 0xE261, 1: 0xE262, 2: 0xE263 }[q.acc], i.x - (half + 1.2 * size / 4) * u, q.pos, size);
        for (let d = 0; d < i.dots; d++) { ctx.beginPath(); ctx.arc((x + (half + .5 + d * .5) * u) * k, Y(x, q.pos % 2 ? q.pos : q.pos + 1), .2 * u * k, 0, 7); ctx.fill(); }
      });
      i.half = half;
      if (i.d >= 2 && !i.group) {
        const side = i.up ? 1 : -1, x = i.x + side * (half - .06) * u, from = i.up ? i.heads[0].pos : i.heads.at(-1).pos, tip = i.up ? i.heads.at(-1).pos : i.heads[0].pos;
        const end = i.up ? Math.max(tip + 7 * size / 4, 0) : Math.min(tip - 7 * size / 4, 0);
        stroke([[x, Y(x, from)], [x, Y(x, end)]], .13);
        const n = levels(i.d);
        if (n) glyph((i.up ? 0xE240 : 0xE241) + (Math.min(3, n) - 1) * 2, x - .06 * u, end, size);
      }
    }
  }
  for (const g of real) { // 기둥을 묶는 줄
    const up = g[0].up, side = up ? 1 : -1, X = n => n.x + side * (n.half - .06) * u, tip = n => up ? n.heads.at(-1).pos : n.heads[0].pos;
    const a = g[0], b = g.at(-1), most = Math.max(...g.map(n => levels(n.d))), len = 6.2 + Math.max(0, most - 1) * 1.2, slope = Math.max(-2, Math.min(2, (tip(b) - tip(a)) * .5)) / Math.max(1, X(b) - X(a));
    let base = up ? -99 : 99;
    for (const n of g) { const v = tip(n) + side * len - slope * (X(n) - X(a)); base = up ? Math.max(base, v) : Math.min(base, v); }
    const at = x => base + slope * (x - X(a)), quad = (x0, x1, lv) => { const o = -side * lv * 1.5, t = -side * 1; ctx.beginPath(); ctx.moveTo(x0 * k, Y(x0, at(x0) + o)); ctx.lineTo(x1 * k, Y(x1, at(x1) + o)); ctx.lineTo(x1 * k, Y(x1, at(x1) + o + t)); ctx.lineTo(x0 * k, Y(x0, at(x0) + o + t)); ctx.fill(); };
    for (const n of g) stroke([[X(n), Y(X(n), up ? n.heads[0].pos : n.heads.at(-1).pos)], [X(n), Y(X(n), at(X(n)))]], .13);
    quad(X(a) - .06 * u, X(b) + .06 * u, 0);
    for (let lv = 1; lv < most; lv++) g.forEach((n, i) => {
      if (levels(n.d) <= lv) return;
      const r = g[i + 1], l = g[i - 1];
      if (r && levels(r.d) > lv) quad(X(n) - .06 * u, X(r) + .06 * u, lv);
      else if (!(l && levels(l.d) > lv)) { const q = l ? -1 : 1; quad(Math.min(X(n), X(n) + q * 1.1 * u), Math.max(X(n), X(n) + q * 1.1 * u), lv); }
    });
  }
  for (const g of threes) { // 셋잇단음표 숫자
    const up = g[0].up, x = (g[0].x + g.at(-1).x) / 2, tips = g.flatMap(n => n.heads.map(q => q.pos));
    ctx.font = `italic 700 ${1.7 * u * k}px Georgia,serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('3', x * k, Y(x, up ? Math.max(...tips) + 8.6 : Math.min(...tips) - 8.6));
  }
  for (const [a, b] of slurs) { // 붙임줄과 이음줄
    const down = a.up, q = n => down ? n.heads[0].pos : n.heads.at(-1).pos, sgn = down ? -1 : 1, x0 = a.x + .3 * u, x1 = b ? b.x - .3 * u : s.x1 + .5 * u;
    if (x1 - x0 < .5 * u) continue;
    const y0 = Y(x0, q(a) + sgn * 1.4), y1 = Y(x1, q(b || a) + sgn * 1.4), bow = -sgn * Math.min(1.6, .5 + (x1 - x0) / u * .1) * u * k, c = .28, xa = x0 + (x1 - x0) * c, xb = x1 - (x1 - x0) * c;
    ctx.beginPath(); ctx.moveTo(x0 * k, y0); ctx.bezierCurveTo(xa * k, y0 + bow, xb * k, y1 + bow, x1 * k, y1); ctx.bezierCurveTo(xb * k, y1 + bow * 1.28, xa * k, y0 + bow * 1.28, x0 * k, y0); ctx.fill();
  }
  return true;
}
