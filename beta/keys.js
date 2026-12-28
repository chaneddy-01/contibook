// v1.2 베타: 콘티에서 곡마다 다른 키로 보기. 떼어 내려면 config.js의 BETA_KEYS를 false로 바꾼다.
// 읽은 결과는 곡에 한 번만 저장해 팀이 함께 쓴다: song.read = { file, notes, skill, staffs: { 쪽: [...] }, chords: { 쪽: [코드 표시] }, gone: { 쪽: [지운 코드] } }
// 콘티의 곡에는 key(보고 싶은 키)와 notes(음표까지 바꿀지)만 적는다.
import { h, toast } from '../dom.js';
import { openPdf } from '../pdf.js';
import { wholeSymbols } from './image.js';
import { checkSize } from '../marks.js';
import { parseKey, interval, guessKey, fitOctave, drawTransposed, MAJORS, MINORS } from './transpose.js';

const SKILL = 2; // 코드 읽는 솜씨. 더 잘 읽게 고치면 올린다. 2: 볼타 아래 코드
const readOf = song => song?.read?.file === song?.file ? song.read : null; // 악보 파일을 바꾸면 다시 읽는다
const allChords = read => Object.values(read?.chords || {}).flat().map(c => c.text).filter(Boolean);
const pagesOf = (song, read) => Array.from({ length: song.pages || 1 }, (_, i) => ({ staffs: read.staffs?.[i + 1] || [], chords: read.chords?.[i + 1] || [] }));
export function originalKey(song) {
  if (parseKey(song?.key)) return song.key;
  const read = readOf(song);
  return read ? guessKey(allChords(read), Object.values(read.staffs || {}).flat()) : null;
}
const wanted = (song, item) => { const by = item.key && interval(originalKey(song) || '', item.key); return by && by.semis ? by : null; };
const notesOf = read => !!read?.notes && Object.values(read.staffs || {}).flat().every(s => wholeSymbols(s.notes)); // 잘못 읽힌 음표가 있으면 다시 읽는다
const ready = (song, item) => { const r = readOf(song); return !!r?.chords && (!item.notes || notesOf(r)); };

// 악보 보기에서 쓸 것: 화면에 적을 키와, 그려진 쪽을 새 키로 고치는 함수
export function changeFor(song, item) {
  const by = song && wanted(song, item), read = readOf(song);
  if (!by) return {};
  if (!read?.chords) return { label: `${originalKey(song)} (${item.key}로 바꾸기 전)` };
  const pages = pagesOf(song, read), notes = !!(item.notes && read.notes), move = notes ? fitOctave(pages, by) : by;
  return { label: `${originalKey(song)} → ${item.key}${notes ? '' : ' (코드만)'}`, change: async (canvas, p) => {
    const left = await drawTransposed(canvas, pages[p - 1], move, notes);
    return left ? `음표를 바꾸지 못한 줄이 ${left}줄 있어요. 그 줄은 원래 음표예요.` : '';
  } };
}

/* ---------- 읽기 ---------- */
let worker = null, line = Promise.resolve(), count = 0;
const doing = new Map(); // 곡 id → 진행 글
const say = (id, text) => { doing.set(id, text); for (const e of document.querySelectorAll(`[data-reading="${id}"]`)) e.textContent = text; };
function ask(image, want, onStep) {
  worker ??= new Worker(new URL('./reader.js', import.meta.url), { type: 'module' });
  const id = ++count, w = worker;
  return new Promise((ok, no) => {
    const fail = msg => { w.terminate(); if (worker === w) worker = null; no(new Error(msg)); };
    w.onerror = e => { e.preventDefault?.(); fail('악보를 읽는 도구를 열지 못했어요. 인터넷을 확인하고 다시 해 주세요.'); };
    w.onmessage = ({ data: d }) => {
      if (d.id !== id) return;
      if (d.result) ok(d.result);
      else if (d.error) fail(/memory|alloc|Aborted/i.test(d.error) ? '이 기기에서는 메모리가 모자라 읽지 못했어요. 컴퓨터에서 해 주세요.' : /fetch|내려받/.test(d.error) ? '도구를 내려받지 못했어요. 인터넷을 확인하고 다시 해 주세요.' : '악보를 읽지 못했어요. 다시 해 주세요.');
      else onStep(d);
    };
    w.postMessage({ id, image, want }, [image.data.buffer]);
  });
}
const WIDTH = 2000;
async function picture(doc, p) {
  const page = await doc.getPage(p), box = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: WIDTH / box.width });
  const c = h('canvas', { width: WIDTH, height: Math.round(viewport.height) }), ctx = c.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;
  const image = ctx.getImageData(0, 0, c.width, c.height);
  c.width = c.height = 0;
  return image;
}
let seq = 0;
const newMark = c => ({ id: `c${Date.now().toString(36)}${(seq++).toString(36)}`, t: 'c', x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h), text: c.t });

async function pass(store, song, want, name) {
  const doc = await openPdf(await store.getFile(song.file)), n = doc.numPages, out = {};
  try {
    for (let p = 1; p <= n; p++) {
      const where = n > 1 ? ` (${p}/${n}쪽)` : '';
      say(song.id, `${name} 읽는 중이에요${where}.`);
      out[p] = await ask(await picture(doc, p), want, d => say(song.id, d.step === 'load' ? `읽는 도구를 받는 중이에요 ${Math.round(d.part * 100)}%. 처음 한 번만 받아요.`
        : d.step === 'notes' ? `음표를 읽는 중이에요${where} ${Math.round(d.part * 100)}%` : `${name} 읽는 중이에요${where}.`));
    }
  } finally { doc.destroy(); }
  return out;
}
// 전에 읽은 것과 손으로 고치거나 지운 것은 두고, 그 자리에 없던 코드만 더한다
export function addMissing(read, got) {
  const over = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) * .35 && Math.abs(a.y - b.y) < (a.h + b.h) * .35;
  let n = 0;
  for (const [p, list] of Object.entries(got)) {
    const more = list.filter(c => ![...(read.chords?.[p] || []), ...(read.gone?.[p] || [])].some(o => over(c, o)));
    if (more.length) { (read.chords ??= {})[p] = [...(read.chords[p] || []), ...more]; n += more.length; }
  }
  return n;
}
async function readSong(store, songOf, id, notes, again) {
  let song = songOf(id);
  if (!song) return;
  const save = fn => store.change('songs', id, d => {
    if (d.file !== song.file) throw new Error('읽는 사이에 악보 파일이 바뀌었어요. 다시 해 주세요.');
    if (d.read?.file !== d.file) d.read = { file: d.file };
    fn(d.read);
    checkSize(d);
  });
  let more = 0;
  if (again || !readOf(song)?.chords) {
    const got = await pass(store, song, { chords: true }, '코드를');
    await save(r => {
      r.staffs ??= Object.fromEntries(Object.entries(got).map(([p, v]) => [p, v.staffs]));
      r.chords ??= {};
      more = addMissing(r, Object.fromEntries(Object.entries(got).map(([p, v]) => [p, v.chords.map(newMark)])));
      r.skill = SKILL;
    });
  }
  song = songOf(id);
  if (notes && song && !notesOf(readOf(song))) {
    const got = await pass(store, song, { notes: true }, '음표를');
    await save(r => { r.staffs = Object.fromEntries(Object.entries(got).map(([p, v]) => [p, v.staffs])); r.notes = true; });
  }
  return more;
}
function start({ store, songOf, render, run }, item, again) { // 여러 곡을 눌러도 하나씩 차례로 읽는다
  const id = item.song, notes = !!item.notes;
  if (doing.has(id)) return;
  say(id, '차례를 기다리는 중이에요.');
  render();
  line = line.then(async () => {
    let more = 0;
    const ok = await run(async () => { more = await readSong(store, songOf, id, notes, again); });
    doing.delete(id);
    const song = songOf(id);
    if (ok && song) {
      if (again) toast(more ? `빠졌던 코드 ${more}개를 찾아 넣었어요. "코드 확인"에서 확인해 주세요.` : '더 찾은 코드가 없어요. 빠진 것은 "코드 확인"에서 넣을 수 있어요.');
      else if (!allChords(readOf(song)).length) toast('코드를 찾지 못했어요. "코드 확인"에서 직접 넣을 수 있어요.');
      else if (!originalKey(song)) toast('원래 키를 알 수 없어요. 악보 탭에서 이 곡의 키를 적어 주세요.');
      else toast(`"${song.title}"의 ${notes ? '코드와 음표' : '코드'}를 바꿨어요. 틀린 곳이 없는지 확인해 주세요.`);
    }
    if (!doing.size) { worker?.terminate(); worker = null; } // 메모리를 돌려준다
    render();
  });
}

/* ---------- 콘티 편집 화면 ---------- */
// save(고치는 함수)는 콘티 안의 이 곡 { key, notes }를 고친다
export function keyControls(ctx, { song, item, name, save, check }) {
  if (!song) return [];
  const original = originalKey(song), minor = parseKey(original || '')?.minor, list = minor ? MINORS : MAJORS, now = item.key || '', same = k => { const a = parseKey(k), b = parseKey(original || ''); return !!a && !!b && a.semi === b.semi && a.minor === b.minor; };
  const picked = !now || same(now) ? '' : now, by = wanted(song, item);
  const select = h('select', { class: 'k', id: 'key-' + item.id, 'aria-label': `${name} 키`, async onchange() {
    const key = select.value;
    select.blur();
    if (!await save(x => { x.key = key; x.notes = false; })) return;
    if (!key) return;
    askNotes(async notes => {
      if (notes) await save(x => { x.notes = true; });
      const next = { ...item, key, notes };
      if (ready(ctx.songOf(song.id), next)) toast(`${key}키로 바꿨어요.`); else start(ctx, next);
    });
  } }, h('option', { value: '' }, original ? `${original} 원래` : '원래 키'),
  [...(picked && !list.includes(picked) ? [picked] : []), ...list.filter(k => !same(k))].map(k => h('option', { value: k }, k)));
  select.value = picked;
  if (!picked) return [select];
  const busy = doing.get(song.id), done = ready(song, item);
  return [select, h('div', { class: 'read' },
    h('span', { class: 'dim', 'data-reading': song.id, role: 'status' }, busy || (done ? (by ? `${original} → ${now}, ${item.notes ? '음표까지' : '코드만'}` : '이 곡의 원래 키를 적어 주세요.') : '아직 악보를 읽지 않았어요.')),
    !busy && !done && h('button', { type: 'button', 'aria-label': `${name} 읽기`, onclick: () => start(ctx, item) }, item.notes ? '음표 읽기' : '코드 읽기'),
    !busy && readOf(song)?.chords && h('button', { type: 'button', 'aria-label': `${name} 코드 확인`, onclick: check }, '코드 확인'),
    !busy && done && (readOf(song).skill || 1) < SKILL && h('button', { type: 'button', 'aria-label': `${name} 빠진 코드 찾기`, onclick: () => start(ctx, item, true) }, '빠진 코드 찾기'))];
}
function askNotes(then) {
  const box = document.getElementById('dialog'), answer = v => () => { box.close(); then(v); };
  box.replaceChildren(h('h3', {}, '음표까지 바꾸시겠습니까?'), h('p', {}, '(단, 음표 정확도는 떨어짐)'),
    h('div', { class: 'acts', style: 'margin-top:18px' }, h('button', { type: 'button', id: 'notes-no', onclick: answer(false) }, '아니오'), h('button', { type: 'button', id: 'notes-yes', class: 'main', onclick: answer(true) }, '예')));
  box.addEventListener('cancel', e => { e.preventDefault(); answer(false)(); }, { once: true });
  if (!box.open) box.showModal();
}
export const chordsOf = song => readOf(song)?.chords || {};
export function setChords(d, chords) {
  if (d.read?.file !== d.file) d.read = { file: d.file };
  for (const [p, list] of Object.entries(d.read.chords || {})) { // 지운 자리는 다시 읽어도 되살리지 않는다
    const gone = list.filter(c => !chords[p]?.some(k => k.id === c.id)).map(({ x, y, w, h }) => ({ x, y, w, h }));
    if (gone.length) (d.read.gone ??= {})[p] = [...(d.read.gone[p] || []), ...gone];
  }
  d.read.chords = chords;
}
