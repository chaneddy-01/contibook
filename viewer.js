// 악보 보기: 콘티의 모든 곡을 한 줄로 이어 붙여 옆으로 넘긴다.
import { openPdf } from './pdf.js';
import { h, toast } from './dom.js';
import { W, layers } from './marks.js';
import { createEditor } from './editor.js';
import { watchWinks } from './wink.js';

// 아래 곡 단추에 쓸 짧은 제목: 괄호와 부제를 뺀다. 그래도 길면 CSS가 …로 줄인다. 전체 제목은 위쪽에 나온다.
const short = t => t.replace(/\s*[([{（【].*?[)\]}）】]\s*/g, ' ').split(/\s+[-–—|/:]\s+|\s*[|/]\s*/)[0].trim() || t;

let close = null;
export const closeViewer = () => close?.();

// items: [{title, key, form, song, marks}] — song이 없으면 지워진 악보. marks는 곡에 붙은 표시와 이 콘티에만 있는 표시의 목록
// edit: 첫 곡의 마지막 표시 층을 고칠 수 있게 한다. { tools: ['sticker', 'draw'], save(바뀐 것) → 성공 여부, begin: 바로 시작할 도구, note }
export function openViewer({ items, start = 0, getFile, onExit, edit }) {
  closeViewer();
  const root = document.getElementById('viewer'), docs = new Map(), cancel = new AbortController();
  const wideKey = 'conti-wide';
  let wide = false, zoom = 1, cur = 0, resizing = false, lock;
  try { wide = localStorage[wideKey] === '1'; } catch { /* 저장 불가 */ }

  const slides = items.flatMap((it, i) => Array.from({ length: it.song?.pages || 1 }, (_, p) => ({ i, p: p + 1, el: h('div', { class: 'sheet' }) })));
  const title = h('b'), sub = h('span');
  const fit = h('button', { onclick() { wide = !wide; try { localStorage[wideKey] = wide ? '1' : ''; } catch { /* 저장 불가 */ } layout(); } });
  const mine = structuredClone(edit && items[0].marks.at(-1) || {});
  const listsOf = s => edit ? [...items[s.i].marks.slice(0, -1).map(m => m?.[s.p]), mine[s.p]] : (items[s.i].marks || []).map(m => m?.[s.p]);
  const NAMES = { sticker: '스티커추가', draw: '그리기', chord: '코드 확인' };
  const winkButton = slides.length > 1 && !edit?.begin && h('button', { id: 'wink', 'aria-pressed': 'false', onclick: () => winkOff ? winkOff() : winkOn() }, '윙크넘기기');
  const swapKey = 'conti-wink-swap';
  let winkOff = null, swapped = false;
  try { swapped = localStorage[swapKey] === '1'; } catch { /* 저장 불가 */ }
  const swap = h('button', { id: 'wink-swap', hidden: true, onclick() { // 한쪽 윙크만 되는 사람을 위해 방향을 바꾼다
    swapped = !swapped;
    try { localStorage[swapKey] = swapped ? '1' : ''; } catch { /* 저장 불가 */ }
    toast(`이제 ${swapped ? '왼쪽' : '오른쪽'} 눈 윙크가 다음이에요.`);
  } }, '눈 바꾸기');
  const tools = h('div', { class: 'tools' }, (edit?.tools || []).map(t => h('button', { id: 'tool-' + t, onclick: () => begin(t) }, NAMES[t])), winkButton, fit);
  const editBar = h('div', { class: 'bar t edit' });
  const chips = items.map((it, i) => h('button', { title: it.title, 'aria-label': `${i + 1}번 ${it.title}`, onclick: () => jump(slides.findIndex(s => s.i === i)) }, `${i + 1}. ${short(it.title)}`));
  const pages = h('div', { class: 'pages', tabindex: '0', 'aria-label': '악보' }, slides.map(s => h('section', { class: 'pg' }, s.el, items[s.i].form && h('p', { class: 'form' }, items[s.i].form))));
  root.replaceChildren(...[
    h('div', { class: 'bar t' }, h('button', { id: 'viewer-close', onclick: onExit }, '닫기'), h('div', { class: 'name' }, title, sub), swap, tools),
    edit && editBar,
    pages,
    items.length > 1 && h('div', { class: 'bar b' }, chips)].filter(Boolean));
  root.className = '';
  root.hidden = false;

  const getDoc = song => {
    if (!docs.has(song.file)) {
      const p = getFile(song.file).then(openPdf);
      p.catch(() => docs.delete(song.file));
      docs.set(song.file, p);
    }
    return docs.get(song.file);
  };
  const per = () => root.classList.contains('two') ? 2 : 1;
  const step = () => pages.clientWidth / per();

  async function paint(s) {
    const size = `${pages.clientWidth}x${pages.clientHeight}${wide}${per()}${zoom}`;
    if (s.size === size) return;
    s.size = size;
    s.task?.cancel();
    const song = items[s.i].song;
    if (!song) return s.el.replaceChildren(h('p', {}, '지워진 악보예요.'));
    if (!s.el.firstChild) s.el.append(h('p', {}, '악보를 불러오는 중이에요.'));
    const stale = () => s.size !== size || cancel.signal.aborted;
    try {
      const page = await (await getDoc(song)).getPage(s.p);
      if (stale()) return;
      const box = page.getViewport({ scale: 1 }), w = step(), hh = pages.clientHeight;
      const css = zoom * (wide ? w / box.width : Math.min(w / box.width, hh / box.height));
      const draw = async (most, change) => {
        const k = Math.min(css * Math.min(self.devicePixelRatio || 1, 3), Math.sqrt(most / (box.width * box.height))), viewport = page.getViewport({ scale: k });
        const canvas = h('canvas', { width: Math.floor(viewport.width), height: Math.floor(viewport.height), role: 'img', 'aria-label': `${items[s.i].title} ${s.p}쪽` });
        try {
          s.task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
          await s.task.promise;
          return [canvas, change && !stale() ? await change(canvas, s.p) : ''];
        } catch (e) { canvas.width = canvas.height = 0; throw e; }
      };
      const { change } = items[s.i]; // 다른 키로 바꿔 보기
      const [c, note] = await draw(12e6, change).catch(async e => { // 12e6: 아이폰 캔버스 한도
        if (!change || stale() || e?.name === 'RenderingCancelledException') throw e;
        console.warn(e);
        return [(await draw(6e6))[0], '새 키로 바꾸지 못해 원래 악보를 보여 드려요.']; // 예배 중에도 악보는 꼭 보이게
      });
      const over = layers(Math.round(W * box.height / box.width));
      const leaf = h('div', { class: 'leaf', style: `width:${Math.floor(box.width * css)}px;height:${Math.floor(box.height * css)}px` }, c, over.hi, over.top);
      if (!stale()) { drop(s); s.leaf = leaf; s.base = [box.width * css / zoom, box.height * css / zoom]; s.over = over; over.fill(listsOf(s)); s.el.replaceChildren(...[leaf, note && h('p', { class: 'warn', role: 'status' }, note)].filter(Boolean)); }
    } catch (e) {
      if (stale() || e?.name === 'RenderingCancelledException') return;
      s.size = '';
      s.el.replaceChildren(h('p', {}, '악보를 열지 못했어요. ', h('button', { onclick: ev => { ev.stopPropagation(); s.el.replaceChildren(); paint(s); } }, '다시 열기')));
    }
  }
  function drop(s) { const c = s.el.querySelector('canvas'); if (c) c.width = c.height = 0; }

  function show() { // 지금 쪽과 앞뒤만 그려 두고 나머지는 메모리에서 비운다
    const n = per();
    slides.forEach((s, x) => {
      if (x >= cur - n && x < cur + 2 * n) paint(s);
      else if (s.size) { s.size = ''; s.task?.cancel(); drop(s); s.el.replaceChildren(); }
    });
    const s = slides[cur], it = items[s.i];
    title.textContent = it.title;
    sub.textContent = [it.key, items.length > 1 && `${s.i + 1}/${items.length}곡`, `${s.p}/${it.song?.pages || 1}쪽`, edit?.note].filter(Boolean).join(' · ');
    // 지금 곡 단추를 왼쪽에 붙여 다음 곡들이 보이게 한다
    chips.forEach((c, i) => {
      if (i !== s.i) return c.removeAttribute('aria-current');
      if (!c.hasAttribute('aria-current')) { c.setAttribute('aria-current', 'true'); const b = c.parentNode; if (b) b.scrollLeft = c.offsetLeft - 48; }
    });
  }
  function jump(x) {
    cur = Math.max(0, Math.min(slides.length - 1, x));
    pages.scrollLeft = cur * step();
    show();
  }
  // 터치, 페달, 윙크 모두 손으로 밀 때처럼 한 쪽씩 넘긴다. 두 쪽을 나란히 볼 때도 같다.
  // 두 쪽 보기의 마지막 화면에서는 왼쪽 쪽을 기준으로 되돌아가야 화면이 바로 움직인다.
  const go = d => jump(Math.min(cur, slides.length - per()) + d);
  /* 윙크로 넘기기: 단추를 눌러 켠 동안에만 카메라를 쓴다 */
  // 영상은 화면에 보이지 않지만, 아이폰에서는 화면 안에 있어야 멈추지 않는다
  const video = h('video', { class: 'eye', muted: true, playsinline: true, 'aria-hidden': 'true' });
  video.muted = true;
  function winkOn() {
    winkButton.setAttribute('aria-pressed', 'true');
    swap.hidden = false;
    root.append(video);
    winkOff = watchWinks({ video,
      onState(s) { winkButton.dataset.state = s; winkButton.textContent = s === 'loading' ? '준비 중…' : '윙크넘기기'; },
      onWink(eye) { if (!editor?.mode) go((eye === 'right') !== swapped ? 1 : -1); },
      onStop(why) {
        winkOff = null;
        winkButton.setAttribute('aria-pressed', 'false');
        winkButton.textContent = '윙크넘기기';
        swap.hidden = true;
        video.remove();
        if (why && !cancel.signal.aborted) toast(why);
      } });
  }
  const editor = edit && createEditor({
    pages, bar: editBar, marks: mine, save: edit.save,
    note: edit.note,
    redraw: (p, sel, live) => { if (!p) return slides.forEach(x => x.over?.fill(listsOf(x))); const s = slides[p - 1]; if (s?.over && s.leaf.isConnected) s.over.fill([...listsOf(s), live && [live]], sel); },
    pageAt: e => { const s = slides.find(x => x.leaf?.isConnected && x.leaf.contains(e.target)); return s && { p: s.p, leaf: s.leaf, sheet: s.el }; },
    turn: Object.assign(d => go(d), { many: slides.length > 1 }),
    zoom: {
      now: () => zoom,
      set(z) { zoom = z < 1.05 ? 1 : z; layout(); },
      pinch(at, z, from, to) { // 손가락 사이에 있던 자리가 손가락을 따라오게 한다. 선명하게 다시 그리는 것은 손을 뗀 뒤에
        const s = slides[at.p - 1], r = s.leaf.getBoundingClientRect(), fx = (from.x - r.left) / r.width, fy = (from.y - r.top) / r.height;
        zoom = Math.max(1, Math.min(5, z));
        root.classList.toggle('zoomed', zoom > 1);
        s.leaf.style.width = `${Math.floor(s.base[0] * zoom)}px`;
        s.leaf.style.height = `${Math.floor(s.base[1] * zoom)}px`;
        const n = s.leaf.getBoundingClientRect();
        s.el.scrollLeft += n.left + fx * n.width - to.x;
        s.el.scrollTop += n.top + fy * n.height - to.y;
      },
    },
    onDone: () => { root.classList.remove('editing'); layout(); if (edit.begin) onExit(); },
  });
  function begin(tool) { root.classList.add('editing'); root.classList.remove('full'); editor.start(tool); layout(); }
  function layout() {
    resizing = true;
    root.classList.toggle('two', !wide && pages.clientWidth > 900 && pages.clientWidth > pages.clientHeight * 1.2 && slides.length > 1);
    root.classList.toggle('wide', wide);
    root.classList.toggle('zoomed', zoom > 1);
    fit.textContent = wide ? '한눈에 보기' : '크게 보기';
    jump(cur);
    requestAnimationFrame(() => { resizing = false; });
  }
  pages.addEventListener('scroll', () => {
    if (resizing) return;
    const x = Math.max(0, Math.min(slides.length - 1, Math.round(pages.scrollLeft / step())));
    if (x !== cur) { cur = x; show(); }
  }, { passive: true });
  pages.addEventListener('click', e => {
    if (editor?.mode) return;
    // 왼쪽·오른쪽을 누르면 넘기고, 가운데는 메뉴를 숨긴다
    const x = (e.clientX - pages.getBoundingClientRect().left) / pages.clientWidth;
    if (x < .3) go(-1);
    else if (x > .7) go(1);
    else root.classList.toggle('full');
  });
  const key = e => {
    if (editor?.mode) return;
    // 블루투스 페달은 보통 이 키들을 보낸다
    if (e.target.closest?.('button') && (e.key === ' ' || e.key === 'Enter')) return;
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) go(1);
    else if (['ArrowLeft', 'PageUp'].includes(e.key)) go(-1);
    else if (e.key === 'Escape') onExit();
    else return;
    e.preventDefault();
  };
  const hide = () => { if (document.visibilityState === 'hidden' && editor?.mode) editor.flush(); }; // 앱을 닫기 전에 저장
  document.addEventListener('visibilitychange', hide);
  const awake = async () => { if (document.visibilityState === 'visible') try { lock = await navigator.wakeLock?.request('screen'); if (cancel.signal.aborted) lock?.release(); } catch { /* 지원 안 함 */ } };
  addEventListener('keydown', key);
  document.addEventListener('visibilitychange', awake);
  const ro = new ResizeObserver(layout);

  close = () => {
    close = null;
    if (editor?.mode) editor.flush(); // 뒤로 가기로 나가도 그린 것은 저장한다
    document.removeEventListener('visibilitychange', hide);
    cancel.abort();
    winkOff?.();
    ro.disconnect();
    removeEventListener('keydown', key);
    document.removeEventListener('visibilitychange', awake);
    lock?.release().catch(() => {});
    for (const s of slides) { s.task?.cancel(); drop(s); }
    for (const d of docs.values()) d.then(x => x.destroy(), () => {});
    root.hidden = true;
    root.replaceChildren();
  };
  awake();
  cur = Math.max(0, slides.findIndex(s => s.i === start));
  if (edit?.begin) begin(edit.begin);
  ro.observe(pages);
  pages.focus();
  (async () => { // 다음 곡에서 기다리지 않도록 콘티 전체를 미리 받는다
    for (const it of items) { if (cancel.signal.aborted) return; if (it.song) await getDoc(it.song).catch(() => {}); }
  })();
}
