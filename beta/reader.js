// 이 기기 안에서 악보를 읽는 일꾼(Web Worker). 그림은 밖으로 나가지 않는다.
import * as ort from './lib/ort.wasm.min.mjs';
import { flatten, findStaffs, blobs, splitChords, placeSymbols, packSymbols } from './image.js';

const lib = f => new URL(`./lib/${f}`, import.meta.url).href;
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { mjs: lib('ort-wasm-simd-threaded.mjs'), wasm: lib('ort-wasm-simd-threaded.wasm') };
const SIZES = { 'text-find.onnx': 9.9, 'text-read.onnx': 21.2, 'notes-1.onnx': 52.8, 'notes-2.onnx': 47.4 };
let tell = () => {};

async function bytes(name) { // 받는 동안 얼마나 받았는지 알린다
  const r = await fetch(lib(name));
  if (!r.ok) throw new Error('도구를 내려받지 못했어요.');
  const parts = [], reader = r.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    tell({ step: 'load', part: Math.min(1, got / 1e6 / SIZES[name]) });
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
const open = async name => ort.InferenceSession.create(await bytes(name), { executionProviders: ['wasm'] });
const json = async name => (await fetch(lib(name))).json();
const float = (data, dims) => new ort.Tensor('float32', data, dims);

/* ---------- 코드 읽기 ---------- */
let text = null;
const loadText = () => text ??= (async () => ({ find: await open('text-find.onnx'), read: await open('text-read.onnx'), chars: (await json('text-chars.json')).chars }))().catch(e => { text = null; throw e; });

async function findText(img, find) {
  const k = Math.min(1, 1600 / Math.max(img.w, img.h)), w = Math.max(32, Math.round(img.w * k / 32) * 32), h = Math.max(32, Math.round(img.h * k / 32) * 32);
  const sx = img.w / w, sy = img.h / h, one = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) one[y * w + x] = area(img, x * sx, y * sy, sx, sy) / 127.5 - 1;
  const input = new Float32Array(w * h * 3);
  input.set(one); input.set(one, w * h); input.set(one, 2 * w * h);
  const map = Object.values(await find.run({ x: float(input, [1, 3, h, w]) }))[0].data, on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = map[i] > .3 ? 1 : 0;
  return blobs(on, w, h).map(px => {
    let x0 = w, x1 = 0, y0 = h, y1 = 0, s = 0, mx = 0, my = 0;
    for (const p of px) { const x = p % w, y = (p - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; s += map[p]; mx += x; my += y; }
    mx /= px.length; my /= px.length;
    let sxx = 0, sxy = 0;
    for (const p of px) { const x = p % w - mx, y = (p - p % w) / w - my; sxx += x * x; sxy += x * y; }
    const bw = x1 - x0 + 1, tilt = bw > 3 * (y1 - y0 + 1) ? sxy / sxx : 0, bh = Math.max(3, px.length / bw), grow = 1.7 * bw * bh / (2 * (bw + bh)); // 모델은 글자보다 작게 칠하도록 배웠다
    return { score: s / px.length, cx: mx * sx, cy: my * sy, w: (bw + 2 * grow) * sx, h: (bh + 2 * grow) * sy, tilt: tilt * sy / sx, x: ((x0 + x1 + 1) / 2) * sx };
  }).filter(b => b.score > .5 && b.h > 6 && b.w > 5);
}
function area({ gray, w, h }, x, y, sx, sy) {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), x1 = Math.max(x0 + 1, Math.min(w, Math.round(x + sx))), y1 = Math.max(y0 + 1, Math.min(h, Math.round(y + sy)));
  let s = 0, n = 0;
  for (let yy = y0; yy < y1 && yy < h; yy++) for (let xx = x0; xx < x1 && xx < w; xx++) { s += gray[yy * w + xx]; n++; }
  return n ? s / n : 255;
}
function smooth({ gray, w, h }, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, g = (a, b) => a < 0 || b < 0 || a >= w || b >= h ? 255 : gray[b * w + a];
  return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
}
const sample = (img, x, y, s) => s > 1.5 ? area(img, x - s / 2, y - s / 2, s, s) : smooth(img, x, y);

async function readText(img, b, { read, chars }) {
  const H = 48, k = b.h / H, inner = Math.max(8, Math.min(1600, Math.ceil(b.w / k))), w = Math.max(160, Math.ceil(inner / 32) * 32), input = new Float32Array(3 * H * w);
  for (let y = 0; y < H; y++) for (let x = 0; x < inner; x++) {
    const px = b.x - b.w / 2 + (x + .5) * k, v = sample(img, px, b.cy + (px - b.cx) * b.tilt + (y + .5 - H / 2) * k, k) / 127.5 - 1;
    for (let c = 0; c < 3; c++) input[(c * H + y) * w + x] = v;
  }
  const out = Object.values(await read.run({ x: float(input, [1, 3, H, w]) }))[0], [, T, N] = out.dims, letters = [];
  let last = 0;
  for (let t = 0; t < T; t++) {
    let best = 0, v = -Infinity;
    for (let c = 0; c < N; c++) if (out.data[t * N + c] > v) { v = out.data[t * N + c]; best = c; }
    if (best && best !== last) letters.push({ ch: best === N - 1 ? ' ' : chars[best] || '\ufffd', x: b.x - b.w / 2 + (t + .5) / T * w * k, p: v });
    last = best;
  }
  return letters;
}

// 코드 이름과 자리: { x, y, w, h, t } — x, y는 상자의 가운데
async function readChords(img, staffs) {
  const tools = await loadText();
  tell({ step: 'chords' });
  let boxes = await findText(img, tools.find);
  if (staffs.length) boxes = boxes.filter(b => { // 오선 위쪽 글자만: 가사와 제목은 읽지 않는다
    const under = staffs.map(s => ({ s, ...s.at(b.x) })).filter(({ s, y }) => b.x > s.x0 - 3 * s.u && b.x < s.x1 + 3 * s.u && y > b.cy).sort((m, n) => m.y - n.y)[0];
    if (!under) return false;
    const up = (under.y - 2 * under.u - b.cy) / under.u;
    return up > -.8 && up < 9 && b.h < 4.5 * under.u;
  });
  const words = [];
  for (const b of boxes) {
    const letters = await readText(img, b, tools);
    let run = [];
    for (const l of [...letters, { ch: ' ' }]) {
      if (l.ch !== ' ') { run.push(l); continue; }
      const word = run.map(r => r.ch).join('');
      for (const [t, i, j] of splitChords(word)) {
        const cw = b.h * .42, x0 = Math.max(b.x - b.w / 2, run[i].x - cw * .7), x1 = Math.min(b.x + b.w / 2, run[Math.min(j, run.length) - 1].x + cw * .7);
        words.push({ t, x: (x0 + x1) / 2, y: b.cy + ((x0 + x1) / 2 - b.cx) * b.tilt, w: x1 - x0, h: b.h * .82, sure: Math.min(...run.slice(i, j).map(r => r.p)), alone: letters.length });
      }
      run = [];
    }
    if (words.length) words.at(-1).box = b;
  }
  return words;
}

/* ---------- 음표 읽기 ---------- */
const TW = 1280, TH = 256;
function staffImage(img, s, above, below) { // 오선 한 줄을 곧게 펴서 모델 크기에 맞춘다
  const x0 = s.x0 - 2 * s.u, x1 = s.x1 + 2 * s.u, up = Math.min(6, above), down = Math.min(6, below), k = Math.min(TW / (x1 - x0), TH / ((up + down) * s.u));
  const w = Math.round((x1 - x0) * k), h = Math.round((up + down) * s.u * k), top = Math.floor((TH - h) / 2), data = new Float32Array(TW * TH).fill((1 - .7931) / .1738);
  const toPage = (x, y) => { const px = x0 + x / k, m = s.at(px); return [px, m.y + ((y - top) / k / s.u - up) * m.u]; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [px, py] = toPage(x + .5, y + top + .5); data[(y + top) * TW + x] = (sample(img, px, py, 1 / k) / 255 - .7931) / .1738; }
  return { data, toPage };
}
async function readNotes(img, staffs) {
  const words = await json('notes-words.json'), pics = staffs.map((s, i) => {
    const mid = (s.x0 + s.x1) / 2, y = s.at(mid).y;
    const gap = o => o ? (Math.abs(o.at(mid).y - y) - 2 * o.u) / s.u : 99;
    return staffImage(img, s, Math.max(3.5, gap(staffs[i - 1])), Math.max(3.5, gap(staffs[i + 1])));
  });
  let model = await open('notes-1.onnx');
  const seen = [];
  for (const [i, p] of pics.entries()) { tell({ step: 'notes', part: i / pics.length / 2 }); seen.push(Object.values(await model.run({ input: float(p.data, [1, 1, TH, TW]) }))[0].data.slice()); }
  await model.release(); // 휴대폰 메모리를 아끼려고 한 번에 하나만 올려 둔다
  model = await open('notes-2.onnx');
  const caches = model.inputNames.filter(n => n.startsWith('cache_in')), out = [], id = v => new ort.Tensor('int64', BigInt64Array.of(BigInt(v)), [1, 1]);
  const top = (t, from = 0) => { let b = from; const n = t.dims.at(-1), o = t.data.length - n; for (let i = from + 1; i < n; i++) if (t.data[o + i] > t.data[o + b]) b = i; return b; };
  for (const [i, context] of seen.entries()) {
    tell({ step: 'notes', part: .5 + i / pics.length / 2 });
    let now = { rhythms: 1, pitchs: 0, lifts: 0, articulations: 0, slurs: 0 }, cache = caches.map(() => float(new Float32Array(0), [1, 8, 0, 64]));
    const list = [], first = float(context, [1, 1280, 512]), rest = float(context.slice(0, 512), [1, 1, 512]);
    for (let n = 0; n < 600; n++) {
      const feeds = { context: n ? rest : first, cache_len: new ort.Tensor('int64', BigInt64Array.of(BigInt(n)), [1]) };
      for (const [k, v] of Object.entries(now)) feeds[k] = id(v);
      caches.forEach((c, j) => { feeds[c] = cache[j]; });
      const r = await model.run(feeds);
      now = Object.fromEntries(Object.keys(now).map(k => [k, top(r['out_' + k])]));
      if (now.rhythms === 2) break;
      if (words.rhythm[now.rhythms].startsWith('note')) now.pitchs = top(r.out_pitchs, 2); // 음높이 없는 음표는 그릴 수 없다. 0과 1은 '없음'
      cache = caches.map(c => r[c.replace('in', 'out')]);
      const [x, y] = r.attention.data, [px, py] = pics[i].toPage(x, y);
      list.push({ r: words.rhythm[now.rhythms], p: words.pitch[now.pitchs], l: words.lift[now.lifts], s: words.slur[now.slurs], v: words.position[top(r.out_positions)], x: px, y: py });
    }
    out.push(list);
  }
  await model.release();
  return out;
}

onmessage = async ({ data: { id, image, want } }) => {
  tell = m => postMessage({ id, ...m });
  try {
    tell({ step: 'look' });
    const img = flatten(image), staffs = findStaffs(img);
    const result = { staffs: staffs.map(s => ({ x0: Math.round(s.x0), x1: Math.round(s.x1), u: Math.round(s.u * 100) / 100, line: Array.from({ length: 13 }, (_, i) => s.at(s.x0 + (s.x1 - s.x0) * i / 12).y).map(v => Math.round(v * 10) / 10) })) };
    if (want.chords) result.chords = await readChords(img, staffs);
    if (want.notes) (await readNotes(img, staffs)).forEach((list, i) => { result.staffs[i].notes = packSymbols(placeSymbols(img, staffs[i], list)); });
    postMessage({ id, result });
  } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
