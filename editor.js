// 악보에 스티커를 붙이고 그리는 도구. viewer.js가 쪽을 보여 주고, 여기서는 손가락과 펜의 움직임을 표시로 바꾼다.
import { h } from './dom.js';
import { W, COLORS, encode, touches, diff } from './marks.js';

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// marks: 고칠 수 있는 표시 { 쪽: [...] }, redraw(쪽, 고른 스티커 id), pageAt(이벤트) → { p, leaf, sheet }
export function createEditor({ pages, bar, marks, redraw, pageAt, turn, zoom, save, onDone, note }) {
  let mode = null, tool = 'p', color = 'r', sel = null, before = null, undo = [], live = null, pan = null, pinch = null, pen = false;
  const down = new Map();

  const set = (p, list) => { marks[p] = list; redraw(p, sel?.id); };
  const keep = p => { undo.push([p, marks[p] || []]); sync(); };
  const find = () => sel && (marks[sel.p] || []).find(m => m.id === sel.id);
  const change = props => set(sel.p, marks[sel.p].map(m => m.id === sel.id ? { ...m, ...props } : m));
  function select(next) {
    const old = sel;
    sel = next;
    if (old) redraw(old.p, sel?.id);
    if (sel) redraw(sel.p, sel.id);
    text.value = find()?.text || '';
    sync();
  }

  /* ---------- 도구 막대 ---------- */
  const btn = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);
  const tools = [['p', '검은 펜'], ['h', '형광펜'], ['e', '지우개']].map(([t, label]) => btn(label, () => { tool = t; sync(); }, { 'data-tool': t }));
  const colors = Object.entries(COLORS).map(([c, [name, fill]]) => btn('', () => {
    color = c;
    if (find()) { keep(sel.p); change({ c }); }
    sync();
  }, { class: 'color', 'data-color': c, 'aria-label': name, style: `--c:${fill}` }));
  let typed = null; // 한 스티커에 글씨를 적는 동안은 되돌리기 한 번으로 묶는다
  const text = h('input', { id: 'sticker-text', maxlength: '40', autocomplete: 'off', 'aria-label': '스티커 글씨', oninput() {
    if (!find()) return;
    if (typed !== sel.id) { keep(sel.p); typed = sel.id; }
    change({ text: text.value });
  }, onkeydown(e) { if (e.key === 'Enter' && !e.isComposing) text.blur(); } });
  const erase = btn('지우기', () => { if (!find()) return; keep(sel.p); const { p, id } = sel; sel = null; set(p, marks[p].filter(m => m.id !== id)); select(null); });
  const back = btn('되돌리기', () => { const [p, list] = undo.pop(); typed = null; sel = null; set(p, list); select(null); });
  const size = btn('확대', () => { zoom.set(zoom.now() > 1 ? 1 : 2.2); sync(); });
  const prev = btn('◀', () => { select(null); turn(-1); }, { 'aria-label': '이전 쪽' }), next = btn('▶', () => { select(null); turn(1); }, { 'aria-label': '다음 쪽' });
  const done = btn('완료', () => finish(), { class: 'done', id: 'edit-done' });
  // 인터넷이 끊겨 저장이 안 될 때만 나온다
  const quit = btn('저장 안 하고 나가기', () => { for (const p of Object.keys(marks)) delete marks[p]; Object.assign(marks, before); stop(); redraw(); onDone(); });
  const hint = h('p', { class: 'hint' });
  function sync() {
    for (const b of tools) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    for (const b of colors) b.setAttribute('aria-pressed', String(b.dataset.color === (find()?.c || color)));
    back.disabled = !undo.length;
    erase.disabled = text.disabled = !find();
    text.placeholder = mode === 'chord' ? (find() ? '코드 (예: G/B)' : '고칠 코드를 누르세요') : find() ? '글씨 (안 적어도 돼요)' : '먼저 악보를 누르세요';
    text.setAttribute('aria-label', mode === 'chord' ? '코드 이름' : '스티커 글씨');
    const zoomed = zoom.now() > 1;
    size.textContent = zoomed ? '축소' : '확대';
    hint.textContent = (note ? `${note} 보여요. ` : '') + (mode === 'chord' ? '빨간 글씨가 읽은 코드예요. 틀린 것은 눌러서 고치고, 빠진 곳은 눌러서 넣으세요.' : mode === 'sticker' ? '두 손가락을 벌리면 스티커나 악보가 커져요.' : zoomed ? '두 손가락으로 밀면 악보가 움직여요.' : tool === 'e' ? '지울 선을 문지르세요.' : '악보에 바로 그리세요. 두 손가락을 벌리면 악보가 커져요.');
  }
  function start(m) {
    before ??= structuredClone(marks);
    mode = m;
    undo = [];
    bar.replaceChildren(...(m === 'draw' ? tools : [...(m === 'chord' ? [] : colors), text, erase]), back, size, ...(turn.many ? [prev, next] : []), quit, done, hint);
    quit.hidden = true;
    select(null);
  }
  function stop() {
    mode = null; before = null; undo = [];
    if (zoom.now() > 1) zoom.set(1);
    select(null);
  }
  // 저장에 성공해야 편집을 끝낸다. 실패하면 그린 것을 화면에 그대로 둔다.
  let saving = null;
  const flush = () => saving ??= (async () => {
    const ops = before && diff(before, marks), sent = structuredClone(marks);
    if (ops && !await save(ops)) return false;
    if (before) before = sent;
    return true;
  })().finally(() => { saving = null; });
  async function finish() {
    done.disabled = true;
    const ok = await flush() && await flush(); // 저장하는 사이 더 그린 것까지
    done.disabled = false;
    quit.hidden = ok;
    if (ok) { stop(); onDone(); }
    return ok;
  }

  /* ---------- 손가락과 펜 ---------- */
  const at = (e, leaf) => { const r = leaf.getBoundingClientRect(), k = W / r.width; return [Math.round((e.clientX - r.left) * k), Math.round((e.clientY - r.top) * k)]; };
  const inside = ([x, y], leaf) => { const r = leaf.getBoundingClientRect(); return [Math.max(0, Math.min(W, x)), Math.max(0, Math.min(Math.round(W * r.height / r.width), y))]; };
  const wipe = pt => { const list = marks[live.p] || [], left = list.filter(m => m.t === 's' || m.t === 'c' || !touches(m, pt, 24)); if (left.length < list.length) { if (!live.kept) { keep(live.p); live.kept = true; } set(live.p, left); } };
  function cancel() { // 두 번째 손가락이 닿으면 그리던 것은 없던 일로 하고 악보를 움직인다
    if (live?.kept) { const [p, list] = undo.pop(); if (live.t === 's') sel = null; set(p, list); select(null); } else if (live?.id) redraw(live.p, sel?.id);
    live = null;
  }
  // 두 손가락을 스티커 위에서 벌리면 스티커가, 다른 곳에서 벌리면 악보가 커진다. 골라 둔 스티커는 조금 벗어나도 알아본다.
  const two = () => { const [a, b] = [...down.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, gap: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) }; };
  function startPinch(s, chosen) {
    const t = two();
    if (mode === 'sticker') {
      const [x, y] = at({ clientX: t.x, clientY: t.y }, s.leaf), px = W / s.leaf.getBoundingClientRect().width;
      const over = m => Math.hypot(m.x - x, m.y - y) - 50 * (m.k || 1) - (m.id === chosen?.id ? 70 : 30) * px;
      const near = (marks[s.p] || []).filter(m => m.t === 's' && over(m) < 0).sort((m, n) => over(m) - over(n))[0];
      if (near) {
        select({ p: s.p, id: near.id });
        pinch = { gap: t.gap, k: near.k || 1, kept: false };
        return;
      }
    }
    pinch = { sheet: s, last: t, gap: t.gap, z: zoom.now(), zooming: false };
  }
  function onDown(e) {
    if (!mode || (e.pointerType === 'mouse' && e.button)) return;
    const s = pageAt(e);
    if (!s) return;
    e.preventDefault();
    text.blur();
    if (e.pointerType === 'pen') pen = true;
    down.set(e.pointerId, [e.clientX, e.clientY]);
    try { pages.setPointerCapture(e.pointerId); } catch { /* 이미 뗀 손가락 */ }
    if (pinch) { // 한 손가락을 뗐다가 다시 댄 경우
      if (down.size === 2) startPinch(s, sel);
      return;
    }
    const chosen = live?.fresh ? live.before : sel;
    if (down.size > 1 || (pen && e.pointerType === 'touch')) {
      cancel();
      pan = s.sheet; // 펜을 쓰면 손바닥은 그리지 않는다
      if (down.size === 2) startPinch(s, chosen);
      return;
    }
    const pt = at(e, s.leaf);
    if (mode !== 'draw') {
      const id = e.target.closest?.('[data-id]')?.dataset.id, old = id && (marks[s.p] || []).find(m => m.id === id);
      typed = null;
      if (old) live = { t: 's', p: s.p, leaf: s.leaf, id, off: [old.x - pt[0], old.y - pt[1]], from: pt };
      else {
        keep(s.p);
        const like = (marks[s.p] || []).find(c => c.t === 'c'), m = mode === 'chord' ? { id: newId(), t: 'c', x: pt[0], y: pt[1], w: 64, h: like?.h || 34, text: '' } : { id: newId(), t: 's', x: pt[0], y: pt[1], c: color, text: '' };
        marks[s.p] = [...(marks[s.p] || []), m];
        live = { t: 's', p: s.p, leaf: s.leaf, id: m.id, off: [0, 0], from: pt, kept: true, fresh: true, before: sel };
      }
      return select({ p: s.p, id: live.id });
    }
    live = { t: tool, p: s.p, leaf: s.leaf };
    if (tool === 'e') return wipe(pt);
    Object.assign(live, { id: newId(), pts: [pt], base: marks[s.p] || [] });
    redraw(s.p, null, { id: live.id, t: tool, d: encode(live.pts) });
  }
  function onMove(e) {
    const last = down.get(e.pointerId);
    if (!last) return;
    if (pinch) {
      down.set(e.pointerId, [e.clientX, e.clientY]);
      if (down.size !== 2) return;
      const t = two();
      if (pinch.sheet) { // 악보: 두 손가락을 따라 움직이고, 충분히 벌리거나 오므리면 크기도 바뀐다
        if (!pinch.zooming && Math.abs(t.gap - pinch.gap) > 14) Object.assign(pinch, { zooming: true, gap: t.gap });
        zoom.pinch(pinch.sheet, pinch.zooming ? pinch.z * t.gap / pinch.gap : pinch.z, pinch.last, t);
        pinch.last = t;
        return;
      }
      if (!find()) return;
      const k = Math.round(Math.max(.5, Math.min(5, pinch.k * t.gap / pinch.gap)) * 100) / 100;
      if (!pinch.kept) { if (Math.abs(k - pinch.k) < .04) return; keep(sel.p); pinch.kept = true; }
      return change({ k });
    }
    if (pan) {
      pan.scrollLeft -= (e.clientX - last[0]) / down.size; pan.scrollTop -= (e.clientY - last[1]) / down.size;
      return down.set(e.pointerId, [e.clientX, e.clientY]);
    }
    if (!live) return;
    if (live.t === 's') {
      const [x, y] = at(e, live.leaf);
      if (!live.kept) { if (Math.hypot(x - live.from[0], y - live.from[1]) < 15) return; keep(live.p); live.kept = true; }
      const [nx, ny] = inside([x + live.off[0], y + live.off[1]], live.leaf);
      return change({ x: nx, y: ny });
    }
    const steps = e.getCoalescedEvents?.() || [];
    for (const c of steps.length ? steps : [e]) {
      const pt = inside(at(c, live.leaf), live.leaf);
      if (live.t === 'e') { wipe(pt); continue; }
      const [x, y] = live.pts.at(-1);
      if (Math.hypot(pt[0] - x, pt[1] - y) >= 5) live.pts.push(pt);
    }
    if (live.pts) redraw(live.p, null, { id: live.id, t: live.t, d: encode(live.pts) });
  }
  function onUp(e) {
    if (!down.delete(e.pointerId)) return;
    if (pinch?.zooming && down.size < 2) { zoom.set(zoom.now()); sync(); }
    if (!down.size) pan = pinch = null;
    if (!live) return;
    if (e.type === 'pointercancel') return cancel();
    const l = live;
    live = null;
    if (l.pts) { keep(l.p); set(l.p, [...(marks[l.p] || []), { id: l.id, t: l.t, d: encode(l.pts) }]); }
    if (l.fresh) text.focus({ preventScroll: true });
  }
  const events = { pointerdown: onDown, pointermove: onMove, pointerup: onUp, pointercancel: onUp };
  for (const [k, f] of Object.entries(events)) pages.addEventListener(k, f);

  return { start, flush, get mode() { return mode; } };
}
