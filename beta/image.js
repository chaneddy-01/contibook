// 악보 그림에서 오선과 글자 자리를 찾는 계산. 화면이나 모델 없이 숫자만 다룬다.

// RGBA → 흰 종이 위의 검은 잉크로 고른 회색 그림(0 검정 ~ 255 종이). 사진의 그림자와 종이 색을 지운다.
export function flatten({ data, width: w, height: h }) {
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = data[j] * .3 + data[j + 1] * .59 + data[j + 2] * .11;
  const b = Math.max(16, Math.round(w / 60)), bw = Math.ceil(w / b), bh = Math.ceil(h / b), paper = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { // 칸마다 밝은 쪽 값이 종이 색
    const n = new Uint32Array(256);
    let c = 0;
    for (let yy = y * b; yy < Math.min(h, y * b + b); yy += 2) for (let xx = x * b; xx < Math.min(w, x * b + b); xx += 2) { n[gray[yy * w + xx]]++; c++; }
    let v = 255;
    for (let s = 0; v > 0 && (s += n[v]) < c * .2; v--);
    paper[y * bw + x] = v;
  }
  const wide = paper.map((_, i) => { // 음표가 빽빽한 칸은 이웃 칸을 본다
    const x = i % bw, y = (i - x) / bw;
    let m = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(bh - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(bw - 1, x + 1); xx++) m = Math.max(m, paper[yy * bw + xx]);
    return m;
  });
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(bh - 1, y / b - .5)), y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(bw - 1, x / b - .5)), x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
      const p = (wide[y0 * bw + x0] * (1 - tx) + wide[y0 * bw + x1] * tx) * (1 - ty) + (wide[y1 * bw + x0] * (1 - tx) + wide[y1 * bw + x1] * tx) * ty;
      out[y * w + x] = p < 60 ? 255 : gray[y * w + x] / p * 255; // 아주 어두운 곳은 책상 바닥
    }
  }
  return { gray: out, w, h };
}

/* ---------- 오선 찾기 ---------- */
// 돌려주는 오선: { x0, x1, u: 줄 사이, at(x) → { y: 가운데 줄, u } }
export function findStaffs({ gray, w, h }) {
  const runs = new Float64Array(200); // 세로로 (검정 + 흰색) 한 번의 길이가 가장 흔한 값 = 줄 사이
  for (let x = 2; x < w; x += 5) {
    let black = 0, white = 0;
    for (let y = 1; y < h; y++) {
      const dark = gray[y * w + x] < 185;
      if (dark) { if (white) { if (black && black + white < 200 && black < white) runs[black + white]++; black = 0; white = 0; } black++; } else if (black) white++;
    }
  }
  let unit = 0, best = 0;
  for (let k = 6; k < 80; k++) { const s = runs[k - 1] + 2 * runs[k] + runs[k + 1]; if (s > best) { best = s; unit = k; } }
  if (!unit) return [];
  const step = Math.max(8, Math.round(unit * 1.6)), cols = Math.floor(w / step), scales = [.8, .87, .94, 1, 1.07, 1.15, 1.23], hits = [];
  const line = new Float32Array(h);
  for (let c = 0; c < cols; c++) {
    for (let y = 0; y < h; y++) { let s = 0; for (let x = c * step; x < c * step + step; x++) s += Math.min(1, (255 - gray[y * w + x]) / 110); line[y] = s / step; }
    const at = y => { const i = Math.round(y); return i < 1 || i > h - 2 ? 0 : Math.max(line[i - 1], line[i], line[i + 1]); };
    const row = new Float32Array(h), size = new Float32Array(h);
    for (let y = 0; y < h; y++) for (const k of scales) {
      const u = unit * k, on = [at(y - 2 * u), at(y - u), at(y), at(y + u), at(y + 2 * u)], low = Math.min(...on);
      if (low < .22) continue;
      const off = Math.min(1, (line[Math.round(y - 1.5 * u)] + line[Math.round(y - .5 * u)] + line[Math.round(y + .5 * u)] + line[Math.round(y + 1.5 * u)]) / 4);
      const s = (on[0] + on[1] + on[2] + on[3] + on[4]) / 5 - off;
      if (s > row[y]) { row[y] = s; size[y] = u; }
    }
    const found = [];
    for (let y = 1; y < h - 1; y++) if (row[y] > .2 && row[y] >= row[y - 1] && row[y] > row[y + 1]) {
      const last = found.at(-1);
      if (last && y - last.y < unit * 2.5) { if (row[y] > last.s) Object.assign(last, { y, s: row[y], u: size[y] }); } else found.push({ y, s: row[y], u: size[y] });
    }
    // 같은 높이가 이어질 때 가운데를 쓴다
    for (const f of found) { let a = f.y, b = f.y; while (a > 0 && row[a - 1] > f.s - .02) a--; while (b < h - 1 && row[b + 1] > f.s - .02) b++; f.y = (a + b) / 2; }
    hits.push(found);
  }
  const chains = [];
  hits.forEach((found, c) => { for (const f of found) {
    const fit = chains.filter(t => c - t.at(-1).c <= 6).map(t => { // 기울기를 따라 이어지는 것을 찾는다
      const l = t.at(-1), p = t[Math.max(0, t.length - 6)], slope = l.c > p.c ? (l.y - p.y) / (l.c - p.c) : 0;
      return { t, d: Math.min(Math.abs(l.y + slope * (c - l.c) - f.y), Math.abs(l.y - f.y)) };
    }).filter(o => o.d < unit * .5).sort((a, b) => a.d - b.d)[0];
    if (fit && fit.t.at(-1).c < c) fit.t.push({ ...f, c }); else chains.push([{ ...f, c }]);
  } });
  const staffs = chains.filter(t => t.length >= 5 && (t.at(-1).c - t[0].c + 1) * step > w * .12).map(t => {
    const xs = t.map(p => (p.c + .5) * step), smooth = key => t.map((_, i) => { const a = t.slice(Math.max(0, i - 2), i + 3).map(p => p[key]).sort((m, n) => m - n); return a[a.length >> 1]; });
    const ys = smooth('y'), us = smooth('u'), mean = us.reduce((a, b) => a + b) / us.length, slope = (ys.at(-1) - ys[0]) / Math.max(1, xs.at(-1) - xs[0]);
    // 스캔처럼 거의 곧은 오선은 매끈한 곡선 하나로 본다
    const curve = fitCurve(xs, ys), off = Math.max(...xs.map((x, i) => Math.abs(curve(x) - ys[i])));
    const near = (x, list, k) => {
      if (x <= xs[0]) return list[0] + k * (x - xs[0]);
      if (x >= xs.at(-1)) return list.at(-1) + k * (x - xs.at(-1));
      let i = 1; while (xs[i] < x) i++;
      const f = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return list[i - 1] * (1 - f) + list[i] * f;
    };
    return { x0: t[0].c * step, x1: Math.min(w, (t.at(-1).c + 1) * step), u: mean, s: t.reduce((a, p) => a + p.s, 0), at: x => ({ y: off < unit * .3 ? curve(x) : near(x, ys, slope), u: near(x, us, 0) * .5 + mean * .5 }) };
  }).sort((a, b) => b.s - a.s);
  const out = [];
  for (const s of staffs) { // 한 줄 밀려 겹친 것은 버린다
    const clash = out.some(o => { const x = (Math.max(o.x0, s.x0) + Math.min(o.x1, s.x1)) / 2; return Math.min(o.x1, s.x1) > Math.max(o.x0, s.x0) && Math.abs(o.at(x).y - s.at(x).y) < 4.2 * unit; });
    if (!clash) out.push(s);
  }
  for (const s of out) { // 양 끝을 줄이 실제로 끝나는 곳에 맞춘다
    const there = x => { const { y, u } = s.at(x); let n = 0; for (let k = -2; k <= 2; k++) { let v = 255; for (let d = -2; d <= 2; d++) { const q = Math.round(y + k * u + d); if (q >= 0 && q < h) v = Math.min(v, gray[q * w + Math.round(x)]); } if (v < 200) n++; } let light = 0; for (let k = -1.5; k <= 1.5; k++) if ((gray[Math.round(y + k * u) * w + Math.round(x)] ?? 0) > 215) light++; return n >= 4 && light > 0; };
    const solid = (x, d) => [0, 1, 2, 3, 4, 5].filter(i => { const q = x + d * i * 2; return q >= 0 && q < w && there(q); }).length >= 5;
    let a = Math.max(0, s.x0 - 2 * step), b = Math.min(w - 1, s.x1 + 2 * step);
    while (a < s.x0 + 2 * step && !solid(a, 1)) a++;
    while (b > s.x1 - 2 * step && !solid(b, -1)) b--;
    const thick = x => { const { y, u } = s.at(x); for (let k = -1.75; k <= 1.8; k += .25) if ((gray[Math.round(y + k * u) * w + Math.round(x)] ?? 255) > 170) return false; return true; };
    for (let q = b + 1; q < Math.min(w, b + 1.6 * unit); q++) if (thick(q)) b = q; // 맨 끝의 굵은 줄까지
    s.x0 = a; s.x1 = b;
  }
  const middle = s => s.at((s.x0 + s.x1) / 2).y;
  return out.sort((a, b) => middle(a) - middle(b));
}

function fitCurve(xs, ys) { // 가장 가까운 이차 곡선
  const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, k = Math.max(1, xs[n - 1] - xs[0]), t = xs.map(x => (x - mx) / k), S = p => t.reduce((a, v) => a + v ** p, 0), T = p => t.reduce((a, v, i) => a + v ** p * ys[i], 0);
  const m = [[n, S(1), S(2), T(0)], [S(1), S(2), S(3), T(1)], [S(2), S(3), S(4), T(2)]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) { const f = m[j][i] / (m[i][i] || 1e-9); for (let c = i; c < 4; c++) m[j][c] -= f * m[i][c]; }
  const [a, b, c] = m.map((r, i) => r[3] / (r[i] || 1e-9));
  return x => { const v = (x - mx) / k; return a + b * v + c * v * v; };
}

/* ---------- 이어진 점 덩어리 ---------- */
export function blobs(on, w, h) {
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), out = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || seen[i]) continue;
    let n = 0;
    const px = [];
    stack[n++] = i; seen[i] = 1;
    while (n) {
      const p = stack[--n], x = p % w;
      px.push(p);
      for (const q of [x && p - 1, x < w - 1 && p + 1, p - w, p + w]) if (q !== false && q !== 0 && q > 0 && q < on.length && on[q] && !seen[q]) { seen[q] = 1; stack[n++] = q; }
    }
    out.push(px);
  }
  return out;
}

/* ---------- 코드 이름 ---------- */
const CHORD = /^\(?([A-G])([#b]?)((?:maj|min|dim|aug|sus|add|omit|no|alt|M|m|[0-9]|[+°ø()#b,-])*)(?:\/([A-G])([#b]?))?\)?$/;
export function toChord(raw) {
  let t = raw.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/[△Δ]/g, 'maj').replace(/[|\\]/g, '/').replace(/[.'"`,:;_~^]+$|^[.'"`,:;_~^]+/g, '').replace(/^\((.*)\)$/, '$1');
  if (!CHORD.test(t)) t = t.replace(/(.)[Il](?=[A-G])/g, '$1/').replace(/5us|SUS|Sus|sua|su5/g, 'sus').replace(/rn/g, 'm').replace(/MAJ|Maj|rnaj/g, 'maj').replace(/dirn/g, 'dim').replace(/(\d)O$/, '$10').replace(/H/g, '#');
  const m = CHORD.exec(t);
  if (!m || t.length > 14 || /\d{3}/.test(m[3])) return null;
  return t.replace(/^\(|\)$/g, x => (t.match(/\(/g) || []).length === (t.match(/\)/g) || []).length ? x : '');
}
// 붙어 있는 "Dm7D7/F#"를 나눈다
export function splitChords(word) {
  const whole = toChord(word);
  if (whole) return [[whole, 0, word.length]];
  const volta = /^[[\]|「『I]*(?:[1-9][.,)~-]*)*[[\]|I]*(?=[A-G])/.exec(word)?.[0].length; // 코드에 붙어 읽힌 볼타 괄호와 번호: "2.Gmaj7"
  const after = n => splitChords(word.slice(n)).map(([t, i, j]) => [t, i + n, j + n]);
  if (volta) return after(volta);
  const middle = /[[\]|I]*[1-9]\.(?=[A-G])/.exec(word); // 앞 마디 코드와 한 덩어리로 읽힌 것: "A72.Gmaj7"
  if (middle) return [...splitChords(word.slice(0, middle.index)), ...after(middle.index + middle[0].length)];
  for (let i = word.length - 1; i > 0; i--) {
    if (!/[A-G]/.test(word[i]) || word[i - 1] === '/') continue;
    const a = toChord(word.slice(0, i)), b = a && splitChords(word.slice(i));
    if (b?.length) return [[a, 0, i], ...b.map(([t, p, q]) => [t, p + i, q + i])];
  }
  return [];
}

/* ---------- 읽은 음표의 가로 자리 맞추기 ---------- */
// 모델이 알려 주는 자리는 조금씩 어긋난다. 높이는 음 이름으로 정확히 아니까, 그 높이에서 음표 머리를 닮은 곳을 순서대로 찾는다.
const STEPS = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
export const stepOf = p => STEPS[p[0]] + 7 * Number(p[1]);
export function middleOf(clef) { // 가운데 줄의 음
  const m = /^clef_([FCG])(\d)/.exec(clef);
  return m ? { F: 24, C: 28, G: 32 }[m[1]] + (3 - m[2]) * 2 : 34;
}
export function placeSymbols({ gray, w, h }, s, list) {
  const u = s.u, cell = u / 5, n = Math.ceil((s.x1 - s.x0) / cell), dark = (x, y) => { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= w || y >= h ? 0 : Math.min(1, (255 - gray[y * w + x]) / 150); };
  const oval = (cx, cy, a, b, k) => { let t = 0; for (let i = 0; i < k; i++) { const r = i / k * Math.PI * 2; t += dark(cx + Math.cos(r) * a * u, cy + Math.sin(r) * b * u - Math.cos(r) * .12 * u); } return t / k; };
  let clef = 34;
  const events = [];
  for (const [i, t] of list.entries()) {
    if (t.r.startsWith('clef')) clef = middleOf(t.r);
    if (list[i - 1]?.r === 'chord' && events.length) { if (t.r.startsWith('note')) events.at(-1).pos.push(stepOf(t.p) - clef); continue; }
    if (t.r === 'chord') continue;
    if (t.r.startsWith('note')) events.push({ i, kind: 'note', open: /^note_[0123](?!\d)/.test(t.r), pos: [stepOf(t.p) - clef], gap: 1 });
    else if (t.r.startsWith('rest')) events.push({ i, kind: 'rest', gap: 1 });
    else if (/barline|repeat/.test(t.r)) events.push({ i, kind: 'bar', gap: .5 });
  }
  let best = new Float64Array(n), from = [];
  for (const [j, e] of events.entries()) {
    const ax = list[e.i].x, next = new Float64Array(n).fill(-1e9), back = new Int32Array(n), gap = j ? Math.max(1, Math.round((e.gap + events[j - 1].gap) / 2 * 5)) : 0;
    let top = -1e9, where = 0;
    for (let c = 0; c < n; c++) {
      if (c - gap >= 0 && best[c - gap] > top) { top = best[c - gap]; where = c - gap; }
      if (!j) top = 0;
      if (top < -1e8) continue;
      const x = s.x0 + (c + .5) * cell, { y, u: uu } = s.at(x), far = Math.abs(x - ax) / u;
      let v = 0;
      if (far < 18) {
        if (e.kind === 'note') for (const p of e.pos) {
          const cy = y - p * uu / 2, rim = oval(x, cy, .5, .36, 14), out = oval(x, cy, 1.05, .95, 16);
          v += (e.open ? rim - .2 * dark(x, cy) : Math.min(rim, (oval(x, cy, .25, .18, 8) + dark(x, cy)) / 2)) - .55 * out;
        } else if (e.kind === 'bar') { let lo = 1; for (let k = -1.75; k <= 1.8; k += .5) lo = Math.min(lo, Math.max(dark(x, y + k * uu), dark(x - 1, y + k * uu), dark(x + 1, y + k * uu))); v = lo * .8; }
        else { let t = 0; for (let k = -1.25; k <= 1.3; k += .5) t += (dark(x - .2 * u, y + k * uu) + dark(x, y + k * uu) + dark(x + .2 * u, y + k * uu)) / 3; v = t / 6 * .4; }
      }
      next[c] = top + v / (e.pos?.length || 1) * 3 - Math.min(far, 3) * .1 - far * .04;
      back[c] = where;
    }
    best = next; from.push(back);
  }
  let c = Math.max(0, best.indexOf(Math.max(...best)));
  for (let j = events.length - 1; j >= 0; j--) { list[events[j].i].x = s.x0 + (c + .5) * cell; c = from[j][c]; }
  return list;
}
// 저장할 수 있게 짧은 글자로 줄인다
export const packSymbols = list => list.map(t => [t.r, t.p, t.l, t.s, Math.round(t.x)].map(v => v === '.' || v === '_' ? '' : v).join('|')).join(';');
// 음높이나 자리를 모르는 음표가 섞이면 그 줄은 새로 그릴 수 없다
export const wholeSymbols = text => openSymbols(text).every(t => Number.isFinite(t.x) && (!t.r.startsWith('note') || /^[A-G]\d$/.test(t.p)));
export const openSymbols = text => text ? text.split(';').map(t => { const [r, p, l, s, x] = t.split('|'); return { r, p, l, s, x: Number(x) }; }) : [];
