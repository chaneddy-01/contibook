// 악보 위의 스티커와 그림. 원본 파일은 바꾸지 않고, 곡이나 콘티에 { 쪽번호: [표시, ...] }로 저장한다.
// 좌표는 쪽의 너비를 2000으로 본 값이라 화면 크기가 달라도 같은 자리에 놓인다.
//  펜 { id, t: 'p', d }, 형광펜 { id, t: 'h', d } — d는 "M10 20l3 4 5 6" 모양(첫 점과 그다음부터의 차이)
//  코드 { id, t: 'c', x, y, w, h, text } — 베타에서 읽은 코드 이름과 자리
//  스티커 { id, t: 's', x, y, c, text, k } — k는 크기(없으면 1)
export const W = 2000;
export const COLORS = { r: ['빨강', '#e02f3a', '#fff'], y: ['노랑', '#ffd84a', '#1d1216'], b: ['파랑', '#2272dd', '#fff'], g: ['초록', '#1f8a4c', '#fff'] };
const MAX = 45_000; // 서버는 문서 하나에 60KB까지 받는다

export function encode(points) {
  const [[x, y], ...rest] = points;
  let [px, py] = [x, y];
  const steps = rest.map(([a, b]) => { const s = `${a - px} ${b - py}`; [px, py] = [a, b]; return s; });
  return `M${x} ${y}l${steps.length ? steps.join(' ') : '0 0'}`; // 점 하나도 둥근 점으로 보인다
}
export function decode(d) {
  const n = (String(d).match(/-?\d+/g) || []).map(Number), out = [[n[0], n[1]]];
  for (let i = 2; i + 1 < n.length; i += 2) { const [x, y] = out.at(-1); out.push([x + n[i], y + n[i + 1]]); }
  return out;
}
export function touches(mark, [x, y], reach) {
  const pts = decode(mark.d), r = reach + (mark.t === 'h' ? 20 : 3);
  return pts.some(([ax, ay], i) => {
    const [bx, by] = pts[i + 1] || [ax, ay], dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const k = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    return Math.hypot(ax + k * dx - x, ay + k * dy - y) <= r;
  });
}

// 고치기 전과 후를 비교해 바뀐 것만 뽑고, 저장할 때 최신 내용에 합친다. 여럿이 함께 그려도 서로 지우지 않는다.
export function diff(before = {}, after = {}) {
  const old = new Map(Object.values(before).flat().map(m => [m.id, JSON.stringify(m)])), put = {}, gone = new Set(old.keys());
  for (const [p, list] of Object.entries(after)) for (const m of list) {
    gone.delete(m.id);
    if (old.get(m.id) !== JSON.stringify(m)) (put[p] ??= []).push(m);
  }
  return Object.keys(put).length || gone.size ? { put, gone: [...gone] } : null;
}
export function merge(now = {}, { put, gone }) {
  const out = {}, skip = new Set([...gone, ...Object.values(put).flat().map(m => m.id)]);
  for (const p of new Set([...Object.keys(now), ...Object.keys(put)])) {
    const list = [...(now[p] || []).filter(m => !skip.has(m.id)), ...(put[p] || [])];
    if (list.length) out[p] = list;
  }
  return out;
}
export function checkSize(doc) {
  if (new TextEncoder().encode(JSON.stringify(doc)).length > MAX) throw new Error('그린 내용이 너무 많아서 저장할 수 없어요. 조금 지우고 다시 해 주세요.');
}

const el = (tag, props, ...kids) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
function draw(m, selected) {
  if (m.t === 'c') { // 읽은 코드: 원래 글자 위에 상자를 치고 읽은 이름을 위에 적는다
    const t = el('text', { class: 'in', fill: '#c8102e', x: -m.w / 2, y: -m.h / 2 - 7 });
    t.textContent = m.text || '?';
    return el('g', { class: 'sticker chord' + (selected ? ' sel' : ''), 'data-id': m.id, transform: `translate(${Number(m.x)} ${Number(m.y)})` }, el('rect', { class: 'dot', x: -m.w / 2 - 6, y: -m.h / 2 - 4, width: Number(m.w) + 12, height: Number(m.h) + 8, rx: 6 }), t);
  }
  if (m.t !== 's') return el('path', { class: m.t === 'h' ? 'hi' : 'pen', d: m.d });
  const [, fill, ink] = COLORS[m.c] || COLORS.r, label = m.text || '', inside = [...label].length <= 2, left = m.x > W * .7;
  const g = el('g', { class: 'sticker' + (selected ? ' sel' : ''), 'data-id': m.id, transform: `translate(${Number(m.x)} ${Number(m.y)}) scale(${Number(m.k) || 1})` },
    el('circle', { r: 80, fill: 'transparent' }), el('circle', { class: 'dot', r: inside && label ? 46 : 34, fill }));
  if (label) {
    const t = inside ? el('text', { class: 'in', 'text-anchor': 'middle', y: 18, fill: ink }) : el('text', { fill: '#1d1216', x: left ? -50 : 50, y: 21, 'text-anchor': left ? 'end' : 'start' });
    t.textContent = label;
    g.append(t);
  }
  return g;
}
// 형광펜은 아래 악보와 곱해져 음표가 비쳐 보이도록 층을 나눈다
export function layers(height) {
  const box = { viewBox: `0 0 ${W} ${height}`, 'aria-hidden': 'true' };
  const hi = el('svg', { ...box, class: 'marks under' }), top = el('svg', { ...box, class: 'marks' });
  return { hi, top, fill(lists, sel) {
    const all = lists.flatMap(l => l || []);
    hi.replaceChildren(...all.filter(m => m.t === 'h').map(m => draw(m)));
    top.replaceChildren(...all.filter(m => m.t === 'p').map(m => draw(m)), ...all.filter(m => m.t === 's' || m.t === 'c').map(m => draw(m, m.id === sel)));
  } };
}
