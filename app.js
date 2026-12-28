import { h, toast } from './dom.js';
import { merge, checkSize } from './marks.js';
import { openStore, newId, NeedLogin } from './store.js';
import { isImage, imagesToPdf } from './image.js';
import { DEPTS } from './depts.js';
import { openViewer, closeViewer } from './viewer.js';
import { VERSION, BETA_KEYS } from './config.js';
// 베타 파일에 문제가 있어도 앱은 열리게 따로 불러온다
const beta = BETA_KEYS ? await import('./beta/keys.js').catch(() => null) : null;

const $ = id => document.getElementById(id);
const view = $('view'), dialog = $('dialog');
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayName = s => new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'long' }).format(parse(s));
const norm = s => (s || '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
const by = f => (a, b) => f(a).localeCompare(f(b), 'ko', { numeric: true });

// all은 팀 전체, data는 지금 부서 것만. 부서가 생기기 전에 올린 것(dept 없음)은 정해 줄 때까지 모든 부서에 보인다.
const NONE = { songs: [], sets: [], live: false };
let store, all = NONE, data = NONE, dept = null;
try { dept = localStorage['conti-dept'] || null; } catch { /* 저장 불가 */ }
const deptName = id => DEPTS.find(d => d.id === id)?.name;
if (!deptName(dept)) dept = null;
function scope() {
  const mine = x => !x.dept || x.dept === dept;
  data = { songs: all.songs.filter(mine), sets: all.sets.filter(mine), live: all.live };
}
function setDept(id) {
  dept = id;
  try { if (id) localStorage['conti-dept'] = id; else localStorage.removeItem('conti-dept'); } catch { /* 저장 불가 */ }
  editing = null; find = ''; mood = '';
  scope();
}
let tab = 'cal', day = ymd(new Date()), month = day.slice(0, 7), editing = null, find = '', mood = '', jobs = [], startAt = 0, dragging = false, pressing = false, waiting = false;

const songOf = id => all.songs.find(s => s.id === id);
const MOODS = { up: '신남', calm: '조용' };
const about = s => [!s.dept && '부서 미정', s.fixed && '고정곡', MOODS[s.mood], s.artist].filter(Boolean).join(' · ');
// 콘티에서 실제로 볼 순서: 직접 담은 곡 다음에 고정곡이 항상 맨 뒤로 온다.
// 고정곡은 콘티에 저장하지 않고 볼 때 붙이므로, 고정을 켜고 끄면 모든 콘티에 바로 반영된다.
const isFixed = i => data.songs.some(s => s.id === i.song && s.fixed); // 다른 부서의 고정곡은 보통 곡이다
const fixedSongs = () => data.songs.filter(s => s.fixed).sort((a, b) => a.fixed - b.fixed);
const playlist = set => [...set.items.filter(i => !isFixed(i)), ...fixedSongs().map(s => ({ id: s.id, song: s.id, key: set.keys?.[s.id]?.key || set.items.find(i => i.song === s.id)?.key || '', notes: set.keys?.[s.id]?.notes, form: set.forms?.[s.id] || '', marks: set.marks?.[s.id], fixed: true }))]; // 고정곡의 송폼과 그림은 콘티의 forms, marks에 따로 둔다
const setsOn = d => data.sets.filter(s => s.date === d).sort((a, b) => a.created - b.created);

async function run(fn) { // 저장이 안 되면 반드시 알린다
  try { await fn(); return true; } catch (e) {
    if (e instanceof NeedLogin) login(); else toast(e.message || '저장하지 못했어요.');
    render();
    return false;
  }
}

/* ---------- 화면 ---------- */
function render() {
  // 누르는 중, 입력 중, 끄는 중이면 끝난 뒤에 다시 그린다(누르던 버튼이 사라지지 않게)
  if (pressing || dragging || (view.contains(document.activeElement) && document.activeElement.matches('input,select'))) { waiting = true; return; }
  waiting = false;
  for (const b of document.querySelectorAll('nav button')) b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  document.querySelector('nav').hidden = $('more').hidden = !dept;
  $('more').textContent = deptName(dept) || '';
  if (!dept) return view.replaceChildren(h('div', { class: 'login' }, h('h2', {}, '부서를 골라 주세요'), h('p', { class: 'dim' }, '부서마다 달력과 악보가 따로 있어요. 나중에 위쪽 부서 이름을 눌러 바꿀 수 있어요.'), deptButtons(), version()));
  const top = view.scrollTop;
  view.replaceChildren(tab === 'cal' ? calendar() : library());
  view.scrollTop = top;
}
view.addEventListener('pointerdown', () => { pressing = true; });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => { pressing = false; if (waiting) render(); }, 40));
view.addEventListener('focusout', () => setTimeout(() => { if (waiting) render(); }, 250));

const version = () => h('p', { class: 'dim version' }, `콘티북 ${VERSION}`);
const deptButtons = () => DEPTS.map(d => h('button', { class: d.id === dept ? 'main' : '', 'aria-pressed': String(d.id === dept), 'data-dept': d.id, onclick() { dialog.close(); setDept(d.id); view.scrollTop = 0; render(); } }, d.name));

function calendar() {
  const [y, m] = month.split('-').map(Number), first = new Date(y, m - 1, 1), today = ymd(new Date());
  const cells = Math.ceil((first.getDay() + new Date(y, m, 0).getDate()) / 7) * 7;
  const move = n => { month = ymd(new Date(y, m - 1 + n, 1)).slice(0, 7); render(); };
  const grid = h('div', { class: 'grid' }, [...'일월화수목금토'].map(d => h('span', {}, d)));
  for (let i = 0; i < cells; i++) {
    const d = new Date(y, m - 1, 1 - first.getDay() + i), s = ymd(d), sets = setsOn(s);
    grid.append(h('button', {
      class: ['day', d.getMonth() !== m - 1 && 'out', s === today && 'today', d.getDay() === 0 && 'sun'].filter(Boolean).join(' '),
      'data-day': s, 'aria-pressed': String(s === day), 'aria-label': `${dayName(s)}${sets.length ? `, 콘티 ${sets.length}개` : ''}`,
      onclick() { day = s; month = s.slice(0, 7); editing = null; render(); },
    }, h('i', {}, d.getDate()), sets.slice(0, 2).map(x => h('b', {}, x.title))));
  }
  const sets = setsOn(day);
  return h('div', { class: 'cal' },
    h('section', { class: 'month' },
      h('header', {}, h('h2', {}, `${y}년 ${m}월`),
        h('button', { class: 'plain', onclick() { day = today; month = today.slice(0, 7); render(); } }, '오늘'),
        h('button', { class: 'plain', 'aria-label': '이전 달', onclick: () => move(-1) }, '◀'),
        h('button', { class: 'plain', 'aria-label': '다음 달', onclick: () => move(1) }, '▶')),
      grid),
    h('section', { class: 'agenda' },
      h('div', { class: 'head' }, h('h2', {}, dayName(day)), store.canWrite && h('div', { class: 'day-acts' }, h('button', { id: 'new-set', class: sets.length ? '' : 'main', onclick: () => setForm() }, '콘티 만들기'),
        sets.length > 0 && h('button', { id: 'del-set', onclick: () => sets.length > 1 ? pickSetToDelete(sets) : deleteSet(sets[0]) }, '콘티 삭제'))),
      sets.length ? sets.map(setCard) : h('p', { class: 'dim' }, '이날은 아직 콘티가 없어요.')));
}

function setCard(set) {
  const edit = editing === set.id, list = h('ol'), items = playlist(set), own = items.filter(i => !i.fixed).length;
  const change = fn => run(() => store.change('sets', set.id, fn));
  const shift = (id, to) => change(d => {
    d.items = [...d.items.filter(i => !isFixed(i)), ...d.items.filter(isFixed)];
    const from = d.items.findIndex(i => i.id === id);
    if (from >= 0) d.items.splice(Math.max(0, to), 0, d.items.splice(from, 1)[0]);
  });
  const formInput = (it, name) => h('input', { class: 'f', id: 'form-' + it.id, 'aria-label': `${name} 송폼`, placeholder: '송폼 (예: Intro - V1 - C - V2 - C)', maxlength: '300', autocomplete: 'off', value: it.form || '',
    onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); },
    onchange: e => { const v = e.target.value.trim(); change(d => {
      if (it.fixed) d.forms = { ...d.forms, [it.song]: v };
      else { const x = d.items.find(i => i.id === it.id); if (x) x.form = v; }
    }); } });
  const drawButton = (it, name) => songOf(it.song) && h('button', { class: 'draw', 'aria-label': `${name} 그리기`, onclick: () => { location.hash = `draw-${set.id}-${it.id}`; } }, '그리기');
  const keyInput = (it, song, name) => {
    const save = fn => change(d => { if (it.fixed) { const x = { key: it.key, notes: it.notes, ...d.keys?.[it.song] }; fn(x); d.keys = { ...d.keys, [it.song]: x }; } else { const x = d.items.find(i => i.id === it.id); if (x) fn(x); } });
    if (beta) return beta.keyControls({ store, songOf, render, run }, { song, item: it, name, save, check: () => { location.hash = `chords-${set.id}-${it.id}`; } });
    return it.fixed ? [] : [h('input', { class: 'k', id: 'key-' + it.id, 'aria-label': `${name} 키`, placeholder: song?.key || '키', maxlength: '12', value: it.key || '', onchange: e => save(x => { x.key = e.target.value.trim(); }) })];
  };
  items.forEach((it, n) => {
    const [keyBox, keyState] = edit ? keyInput(it, songOf(it.song), songOf(it.song)?.title || '지워진 악보') : [];
    const song = songOf(it.song), name = song?.title || '지워진 악보', key = it.key || song?.key;
    if (edit && it.fixed) return list.append(h('li', { class: 'row' }, h('span', { class: 'ic' }), h('span', { class: 't' }, name, h('span', { class: 'dim' }, beta ? ' 고정곡' : '')), beta ? keyBox : h('span', { class: 'dim' }, '고정곡 · 항상 맨 뒤'), drawButton(it, name), keyState, formInput(it, name)));
    list.append(edit
      ? h('li', { class: 'row', 'data-id': it.id },
        h('button', { class: 'ic grip', 'aria-label': `${name} 끌어서 옮기기`, onpointerdown: e => drag(e, list, shift) }, '≡'),
        h('span', { class: 't' }, name),
        keyBox || h('span'),
        drawButton(it, name),
        h('button', { class: 'ic', 'aria-label': `${name} 위로`, disabled: n === 0, onclick: () => shift(it.id, n - 1) }, '▲'),
        h('button', { class: 'ic', 'aria-label': `${name} 아래로`, disabled: n === own - 1, onclick: () => shift(it.id, n + 1) }, '▼'),
        h('button', { class: 'ic', 'aria-label': `${name} 빼기`, onclick: () => change(d => { d.items = d.items.filter(i => i.id !== it.id); }) }, '✕'), keyState, formInput(it, name))
      : h('li', { class: 'row' }, h('button', { class: 'go', onclick: () => play(set.id, n) },
        h('span', { class: 'n' }, n + 1), h('span', { class: 't' }, h('b', {}, name), song && about(song) && h('span', { class: 'dim' }, about(song)), it.form && h('span', { class: 'song-form' }, it.form)), key && h('span', { class: 'key' }, key))));
  });
  return h('article', { class: 'set' },
    h('div', { class: 'head' }, h('h3', {}, set.title), !set.dept && h('span', { class: 'dim' }, '부서 미정'),
      edit && h('button', { class: 'plain', onclick: () => setForm(set) }, '제목·날짜'),
      store.canWrite && h('button', { class: edit ? 'main' : 'mark', onclick() { editing = edit ? null : set.id; render(); } }, edit ? '완료' : '편집(송폼포함)')),
    set.note && h('p', { class: 'note' }, set.note),
    items.length > 0 && list,
    !own && h('p', { class: 'dim' }, '곡을 골라 순서대로 담아 보세요.'),
    h('div', { class: 'foot' },
      items.length > 0 && !edit && h('button', { class: 'main', onclick: () => play(set.id, 0) }, '순서대로 악보 보기'),
      store.canWrite && (edit || !own) && h('button', { class: 'main', onclick: () => picker(set) }, '곡 고르기')));
}

function drag(e, list, shift) {
  const row = e.currentTarget.closest('li'), grip = e.currentTarget, from = [...list.children].indexOf(row);
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  dragging = true;
  row.classList.add('drag');
  const move = ev => {
    for (const other of list.children) {
      if (other === row || !other.dataset.id) continue; // 고정곡 뒤로는 못 옮긴다
      const r = other.getBoundingClientRect(), after = row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (after ? ev.clientY > r.top + r.height / 2 : ev.clientY < r.top + r.height / 2) {
        after ? other.after(row) : other.before(row);
        grip.setPointerCapture(ev.pointerId); // DOM을 옮기면 풀리므로 다시 잡는다
        break;
      }
    }
  };
  const end = ev => {
    // DOM을 옮길 때 생기는 lostpointercapture는 쓰지 않고, 창 전체에서 손을 뗀 것만 본다
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    dragging = false;
    row.classList.remove('drag');
    const to = [...list.children].indexOf(row);
    if (ev.type === 'pointerup' && to !== from) shift(row.dataset.id, to); else render();
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
}

const matches = (q, m) => data.songs.filter(s => (!m || s.mood === m) && (norm(s.title + s.artist).includes(norm(q)) || norm(s.key) === norm(q))).sort(by(s => s.title));
function moodBar(get, set) {
  const bar = h('div', { class: 'moods', role: 'group', 'aria-label': '분위기로 고르기' }, [['', '전체'], ...Object.entries(MOODS)].map(([v, t]) =>
    h('button', { type: 'button', 'data-mood': v, 'aria-pressed': String(get() === v), onclick() { set(v); for (const b of bar.children) b.setAttribute('aria-pressed', String(b.dataset.mood === v)); } }, t)));
  return bar;
}

function library() {
  const list = h('ul');
  const fill = () => {
    const found = matches(find, mood);
    list.replaceChildren(...found.map(s => h('li', { class: 'row' },
      h('button', { class: 'go', onclick: () => { location.hash = 'song-' + s.id; } },
        h('span', { class: 't' }, h('b', {}, s.title), h('span', { class: 'dim' }, [about(s), `${s.pages}쪽`].filter(Boolean).join(' · '))), s.key && h('span', { class: 'key' }, s.key)),
      store.canWrite && h('button', { class: 'plain', 'aria-label': s.title + ' 고치기', onclick: () => songForm(s) }, '고치기'))));
    if (!found.length) list.append(h('li', { class: 'empty' }, data.songs.length ? '찾는 악보가 없어요.' : 'PDF나 사진으로 된 악보를 올리면 여기에 모여요. 여러 개를 한 번에 골라도 돼요.'));
  };
  fill();
  return h('div', { class: 'songs' },
    h('div', { class: 'head' }, h('h2', {}, `악보 ${data.songs.length}곡`), store.canUpload && h('button', { id: 'upload', class: 'main', onclick: () => choose(files => askSongs(files, upload)) }, '악보 올리기')),
    h('ul', { id: 'jobs' }, jobs.map(j => h('li', { class: j.bad ? 'bad' : '' }, `${j.name}: ${j.text}`))),
    data.songs.length > 0 && h('input', { id: 'find', type: 'search', placeholder: '제목, 아티스트, 키로 찾기', 'aria-label': '악보 찾기', value: find, oninput: e => { find = e.target.value; fill(); } }),
    data.songs.length > 0 && moodBar(() => mood, v => { mood = v; fill(); }),
    list);
}

/* ---------- 창 ---------- */
function show(...kids) {
  dialog.replaceChildren(...kids);
  if (!dialog.open) dialog.showModal();
}
const cancelBtn = (label = '취소') => h('button', { type: 'button', onclick: () => dialog.close() }, label);
function form(title, fields, save, extra) {
  const ok = h('button', { class: 'main' }, '저장');
  show(h('form', { async onsubmit(e) {
    e.preventDefault();
    ok.disabled = true;
    if (await run(() => save(Object.fromEntries(new FormData(e.target))))) dialog.close(); else ok.disabled = false;
  } }, h('h3', {}, title), fields, h('div', { class: 'acts' }, extra, cancelBtn(), ok)));
}
// 내가 바꾼 칸만 저장해, 그사이 다른 사람이 고친 칸을 되돌리지 않는다
const edited = (old, now) => Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (old[k] || '')));
const field = (label, name, value, props = {}) => h('label', {}, label, h(props.tag || 'input', { id: 'f-' + name, name, value: value || '', autocomplete: 'off', ...props, tag: undefined }));
function confirmBox(msg, action, fn) {
  show(h('h3', {}, msg), h('div', { class: 'acts', style: 'margin-top:18px' }, cancelBtn(), h('button', { class: 'main', async onclick(e) { e.target.disabled = true; await run(fn); dialog.close(); } }, action)));
}

const KEYS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const select = (label, name, value, options) => h('label', {}, label, h('select', { id: 'f-' + name, name }, options.map(([v, t]) => h('option', { value: v, selected: v === (value || '') }, t))));
const deptField = x => select('부서', 'dept', x.dept, [...(x.dept ? [] : [['', '미정 (모든 부서에 보임)']]), ...DEPTS.map(d => [d.id, d.name])]);
// 키, 분위기, 고정곡. 올릴 때와 고칠 때 같은 칸을 쓴다.
function songFields(s, n = '') {
  const keys = [...KEYS, ...KEYS.map(k => k + 'm')];
  if (s.key && !keys.includes(s.key)) keys.unshift(s.key);
  return [
    h('div', { class: 'two-col' },
      select('키', 'key' + n, s.key, [['', '선택 안 함'], ...keys.map(k => [k, k])]),
      select('분위기', 'mood' + n, s.mood, [['', '선택 안 함'], ...Object.entries(MOODS)])),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'f-fixed' + n, name: 'fixed' + n, checked: !!s.fixed }), '고정곡 (이 부서의 모든 콘티 맨 뒤에 넣기)'),
  ];
}
// 자주 쓰는 제목은 체크만 하면 되고, 아래 칸에 적으면 체크가 풀리고 적은 것이 제목이 된다
const TITLES = ['주일예배', '금요예배'];
function titleField(value) {
  const own = field('직접 입력', 'title', TITLES.includes(value) ? '' : value, { maxlength: '100', placeholder: '예: 수요예배, 수련회' }), text = own.querySelector('input');
  const sync = () => { text.required = !boxes.some(b => b.checked); };
  const boxes = TITLES.map((t, n) => h('input', { type: 'checkbox', id: 'f-preset' + n, name: 'preset', value: t, checked: t === value, onchange(e) {
    if (e.target.checked) { for (const b of boxes) if (b !== e.target) b.checked = false; text.value = ''; } // 하나만
    sync();
  } }));
  text.addEventListener('input', () => { if (text.value.trim()) for (const b of boxes) b.checked = false; sync(); });
  sync();
  return h('div', { class: 'titles', role: 'group', 'aria-label': '제목' }, h('div', { class: 'two-col' }, boxes.map((b, n) => h('label', { class: 'check' }, b, TITLES[n]))), own);
}
function setForm(set) {
  form(set ? '콘티 고치기' : '새 콘티', [
    titleField(set ? set.title : { 0: '주일예배', 5: '금요예배' }[parse(day).getDay()] || ''),
    field('날짜', 'date', set?.date || day, { type: 'date', required: true }),
    field('메모', 'note', set?.note, { tag: 'textarea', rows: '3', maxlength: '2000' }),
    deptField(set || { dept }),
  ], async f => {
    const v = { title: f.title.trim() || f.preset || '콘티', date: f.date, note: f.note.trim(), dept: f.dept };
    if (set) await store.change('sets', set.id, d => Object.assign(d, edited(set, v)));
    else {
      const id = newId();
      await store.create('sets', id, { ...v, items: [], created: Date.now() });
      editing = id;
    }
    day = v.date; month = day.slice(0, 7);
    render();
  }, set && h('button', { type: 'button', class: 'plain left', onclick: () => deleteSet(set) }, '콘티 삭제'));
}
const deleteSet = set => confirmBox(`${dayName(set.date)} '${set.title}' 콘티를 삭제할까요? 팀 모두에게서 지워지고 되돌릴 수 없어요. 악보는 그대로 남아요.`, '콘티 삭제', () => store.remove('sets', set.id));
function pickSetToDelete(sets) { // 하루에 콘티가 여럿이면 어느 것인지 먼저 고른다. 제목이 같을 수 있어 곡도 보여 준다.
  const songs = set => set.items.filter(i => !isFixed(i)).map(i => songOf(i.song)?.title || '지워진 악보').join(', ') || '담은 곡 없음';
  show(h('h3', {}, '어느 콘티를 삭제할까요?'),
    h('ul', { class: 'pick-set' }, sets.map(set => h('li', { class: 'row' }, h('button', { class: 'go', onclick: () => deleteSet(set) }, h('span', { class: 't' }, h('b', {}, set.title), h('span', { class: 'dim' }, songs(set))))))),
    h('div', { class: 'acts' }, cancelBtn()));
}

function songForm(s) {
  const used = all.sets.filter(x => x.items.some(i => i.song === s.id));
  form('악보 고치기', [
    field('제목', 'title', s.title, { required: true, maxlength: '200' }),
    ...songFields(s),
    deptField(s),
    field('아티스트', 'artist', s.artist, { maxlength: '100' }),
    store.canUpload && h('button', { type: 'button', onclick: () => choose(files => run(async () => {
      toast('새 악보를 올리는 중이에요.');
      const f = await toPdf(files), pages = await countPages(f), file = await store.putFile(f), old = s.file;
      await store.change('songs', s.id, d => { d.file = file; d.pages = pages; });
      store.delFile(old).catch(() => {});
      toast('악보 파일을 바꿨어요.');
    })) }, '악보 파일 바꾸기'),
  ].filter(Boolean), f => store.change('songs', s.id, d => {
    Object.assign(d, edited(s, { title: f.title.trim() || s.title, key: f.key, mood: f.mood, artist: f.artist.trim(), dept: f.dept }));
    if (!!f.fixed !== !!s.fixed) d.fixed = f.fixed ? Date.now() : 0;
  }),
  h('button', { type: 'button', class: 'plain left', onclick: () => confirmBox(
    `'${s.title}' 악보를 지울까요?${s.fixed ? ' 모든 콘티에서 빠져요.' : used.length ? ` 콘티 ${used.length}개에서도 빠져요.` : ''} 되돌릴 수 없어요.`, '악보 지우기', async () => {
      for (const x of used) await store.change('sets', x.id, d => { d.items = d.items.filter(i => i.song !== s.id); });
      await store.remove('songs', s.id);
      store.delFile(s.file).catch(() => {});
    }) }, '지우기'));
}

function picker(set) { // 누른 순서대로 콘티 뒤에 붙는다
  let chosen = [], feel = '';
  const list = h('ul', { class: 'pick' }), add = h('button', { class: 'main', async onclick() {
    add.disabled = true;
    const ids = chosen;
    if (await run(() => store.change('sets', set.id, d => { d.items.push(...ids.map(song => ({ id: newId(), song, key: '' }))); }))) dialog.close(); else fill();
  } });
  const q = h('input', { id: 'pick-find', type: 'search', placeholder: '제목, 아티스트, 키로 찾기', 'aria-label': '곡 찾기', oninput: () => fill() });
  function fill() {
    const top = list.scrollTop;
    list.replaceChildren(...matches(q.value, feel).filter(s => !s.fixed).map(s => {
      const n = chosen.indexOf(s.id);
      return h('li', { class: 'row' }, h('button', { class: 'go' + (n >= 0 ? ' on' : ''), 'aria-pressed': String(n >= 0), onclick() { chosen = n >= 0 ? chosen.filter(x => x !== s.id) : [...chosen, s.id]; fill(); } },
        h('span', { class: 'n' }, n >= 0 ? n + 1 : ''), h('span', { class: 't' }, h('b', {}, s.title), about(s) && h('span', { class: 'dim' }, about(s))), s.key && h('span', { class: 'key' }, s.key)));
    }));
    if (!list.children.length) list.append(h('li', { class: 'empty' }, data.songs.length ? '찾는 악보가 없어요.' : '아직 올린 악보가 없어요.'));
    list.scrollTop = top;
    add.textContent = chosen.length ? `${chosen.length}곡 담기` : '곡 담기';
    add.disabled = !chosen.length;
  }
  fill();
  show(h('div', { style: 'display:grid;gap:12px' }, h('h3', {}, '부를 순서대로 눌러 주세요'), fixedSongs().length > 0 && h('p', { class: 'dim' }, `고정곡 ${fixedSongs().length}곡은 맨 뒤에 자동으로 들어가요.`), q, moodBar(() => feel, v => { feel = v; fill(); }), list,
    h('div', { class: 'acts' }, store.canUpload && h('button', { class: 'left', onclick: () => choose(files => askSongs(files, async songs => { toast('악보를 올리는 중이에요.'); chosen.push(...(await upload(songs)).filter(id => !songOf(id)?.fixed)); fill(); })) }, '악보 올리기'), cancelBtn(), add)));
}

/* ---------- 올리기 ---------- */
let chosenFiles;
function choose(fn) { chosenFiles = fn; $('file').value = ''; $('file').click(); }
$('file').addEventListener('change', e => { const f = [...e.target.files]; if (f.length) chosenFiles(f); });

// 이미지는 여러 장을 PDF 하나로 묶고, PDF는 그대로 쓴다
async function toPdf(files) {
  if (files.every(isImage)) return imagesToPdf(files);
  if (files.length > 1) throw new Error('PDF는 한 개만 골라 주세요. 사진은 여러 장을 골라도 돼요.');
  return files[0];
}
async function countPages(file) {
  const { openPdf } = await import('./pdf.js');
  let doc;
  try { doc = await openPdf(await file.arrayBuffer()); } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? '비밀번호가 걸린 PDF예요. 비밀번호를 풀고 올려 주세요.' : 'PDF로 열 수 없는 파일이에요.');
  }
  const n = doc.numPages;
  doc.destroy();
  return n;
}
// "주 은혜임을 (G).pdf", "은혜 - Bb.pdf"처럼 끝에 키가 있으면 따로 뗀다. 아이폰·맥은 한글을 풀어 쓴 이름을 주므로 NFC로 모은다.
export function readName(file) {
  const name = file.normalize('NFC').replace(/\.(pdf|jpe?g|png|webp|heic|heif|gif|bmp)$/i, '').replace(/_/g, ' ').trim();
  const m = /^(.*\S)(?:\s*[([]\s*|\s*-\s*|\s+)([A-G](?:#|b|♯|♭)?m?)\s*(?:key|키|코드)?\s*[)\]]?$/.exec(name);
  return m ? { title: m[1].replace(/\s*-$/, ''), key: m[2].replace('♯', '#').replace('♭', 'b') } : { title: name || '제목 없음', key: '' };
}
// 고른 파일마다 제목·키·분위기·고정곡을 정한 뒤 올린다. 콘티의 곡 고르기 창 위에도 뜨므로 창을 따로 쓴다.
const CAMERA = /^(img|image|photo|dsc|pxl|kakaotalk( photo)?|screenshot|스크린샷|화면 캡처|사진)?[\s\d.,:()-]*(am|pm|오전|오후)?[\s\d.,:()-]*$/i; // 사진 앱이 붙인 이름은 제목으로 쓰지 않는다
function askSongs(files, go) {
  files = [...files].sort((a, b) => isImage(a) && isImage(b) ? by(f => f.name.normalize('NFC'))(a, b) : 0);
  const box = $('upload-dialog'), urls = [];
  const part = (file, n) => {
    const s = readName(file.name), pic = isImage(file), first = { ...s, title: pic && CAMERA.test(s.title) ? '' : s.title };
    const info = h('div', { class: 'info' }, field('제목', 'title' + n, first.title, { required: true, maxlength: '200' }), songFields(first, n));
    if (pic) urls.push(URL.createObjectURL(file));
    return h('fieldset', {}, pic && h('img', { class: 'thumb', src: urls.at(-1), alt: file.name }),
      pic && n > 0 && isImage(files[n - 1]) && h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'f-join' + n, name: 'join' + n, onchange(e) {
        info.hidden = e.target.checked;
        info.querySelector('input').disabled = e.target.checked;
      } }), '바로 앞 사진과 같은 곡이에요 (다음 쪽)'), info);
  };
  box.replaceChildren(h('form', { onsubmit(e) {
    e.preventDefault();
    const f = new FormData(e.target), songs = [];
    files.forEach((file, n) => {
      if (f.has('join' + n)) return songs.at(-1).files.push(file);
      songs.push({ files: [file], title: f.get('title' + n).trim() || '제목 없음', key: f.get('key' + n), mood: f.get('mood' + n), fixed: f.has('fixed' + n) ? Date.now() + n : 0 });
    });
    box.close();
    go(songs);
  } }, h('h3', {}, files.length > 1 ? `악보 파일 ${files.length}개 올리기` : '악보 올리기'), files.map(part),
  h('div', { class: 'acts' }, h('button', { type: 'button', onclick: () => box.close() }, '취소'), h('button', { class: 'main' }, '올리기'))));
  box.onclose = () => { urls.forEach(u => URL.revokeObjectURL(u)); box.replaceChildren(); };
  box.showModal();
}
async function upload(songs) {
  const ids = [], mine = songs.map(s => ({ name: s.title, text: '기다리는 중' }));
  jobs = [...jobs.filter(j => !j.bad), ...mine];
  render();
  for (const [n, { files, ...info }] of songs.entries()) {
    const j = mine[n];
    try {
      j.text = '올리는 중'; render();
      const f = await toPdf(files), pages = await countPages(f), file = await store.putFile(f), id = newId();
      await store.create('songs', id, { ...info, dept, artist: '', file, pages, created: Date.now() });
      ids.push(id);
      jobs = jobs.filter(x => x !== j);
    } catch (e) {
      if (e instanceof NeedLogin) login();
      j.text = e.message; j.bad = true;
    }
    render();
  }
  const bad = songs.length - ids.length;
  toast(bad ? `${ids.length}개를 올렸고 ${bad}개는 못 올렸어요. ${mine.find(j => j.bad).text}` : `악보 ${ids.length}개를 올렸어요.`);
  return ids;
}

/* ---------- 주소와 악보 보기 ---------- */
function play(id, n) { startAt = n; location.hash = 'view-' + id; }
function route() {
  const [, kind, id, part] = /^#(view|song|day|draw|chords)-([^-]+(?:-\d\d-\d\d)?)(?:-(.+))?$/.exec(location.hash) || [];
  const set = ['view', 'draw', 'chords'].includes(kind) && all.sets.find(s => s.id === id), song = kind === 'song' && songOf(id);
  const exit = to => () => { closeViewer(); location.replace('#' + to); };
  const linked = (set || song)?.dept; // 다른 부서의 콘티 주소를 받았으면 그 부서로 옮겨 연다
  if (linked && linked !== dept && deptName(linked)) setDept(linked);
  const items = set ? playlist(set) : [];
  const drawOn = (kind === 'draw' || kind === 'chords' && beta) && items.find(i => i.id === part && songOf(i.song));
  // 바뀐 표시만 최신 내용에 합쳐 저장한다
  const saveMarks = (col, docId, pick) => ops => run(() => store.change(col, docId, d => { pick(d, now => merge(now, ops)); checkSize(d); }));
  const shown = (i, s) => ({ key: i.key || s?.key, ...(({ label, change }) => ({ ...(label && { key: label }), change }))(beta?.changeFor(s, i) || {}) }); // 다른 키로 바꿔 보는 곡
  if (drawOn && kind === 'chords') { // 읽은 코드 확인하고 고치기
    const s = songOf(drawOn.song);
    day = set.date; month = day.slice(0, 7); tab = 'cal'; editing = set.id; render();
    openViewer({ getFile: store.getFile, onExit: exit('day-' + set.date), items: [{ title: s.title, key: s.key, song: s, marks: [beta.chordsOf(s)] }],
      edit: { tools: ['chord'], begin: 'chord', save: saveMarks('songs', s.id, (d, add) => beta.setChords(d, add(beta.chordsOf(d)))) } });
  } else if (drawOn) { // 이 콘티에만 보이는 그림
    const s = songOf(drawOn.song);
    day = set.date; month = day.slice(0, 7); tab = 'cal'; editing = set.id; render();
    openViewer({ getFile: store.getFile, onExit: exit('day-' + set.date), items: [{ title: s.title, ...shown(drawOn, s), song: s, marks: [s.marks, drawOn.marks] }],
      edit: { tools: ['draw'], begin: 'draw', note: '이 콘티에만', save: saveMarks('sets', set.id, (d, add) => {
        if (drawOn.fixed) return void (d.marks = { ...d.marks, [s.id]: add(d.marks?.[s.id]) });
        const it = d.items.find(i => i.id === drawOn.id);
        if (!it) throw new Error('이 곡이 콘티에서 빠져서 저장할 수 없어요.');
        it.marks = add(it.marks);
      }) } });
  } else if (items.length) {
    day = set.date; month = day.slice(0, 7); tab = 'cal'; render();
    openViewer({ getFile: store.getFile, start: startAt, onExit: exit('day-' + set.date), items: items.map(i => { const s = songOf(i.song); return { title: s?.title || '지워진 악보', ...shown(i, s), form: i.form, song: s, marks: [s?.marks, i.marks] }; }) });
  } else if (song) {
    tab = 'songs'; render();
    openViewer({ getFile: store.getFile, onExit: exit('songs'), items: [{ title: song.title, key: song.key, song, marks: [song.marks] }],
      edit: store.canWrite && { tools: ['sticker', 'draw'], save: saveMarks('songs', song.id, (d, add) => { d.marks = add(d.marks); }) } });
  } else {
    closeViewer();
    if (kind === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(id) && !isNaN(parse(id))) { day = id; month = id.slice(0, 7); tab = 'cal'; }
    else if (location.hash === '#songs') tab = 'songs';
    render();
  }
  startAt = 0;
}
for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => { tab = b.dataset.tab; view.scrollTop = 0; history.replaceState(null, '', '#' + (tab === 'songs' ? 'songs' : 'day-' + day)); render(); });

/* ---------- 시작 ---------- */
for (const id of ['more', 'home']) $(id).addEventListener('click', () => {
  if (!ready || !dept) return; // 로그인 전이거나 이미 고르는 화면
  show(h('div', { style: 'display:grid;gap:12px' }, h('h3', {}, '부서 바꾸기'), deptButtons(), version(),
    h('div', { class: 'acts' }, store.canLogout && h('button', { id: 'logout', class: 'plain left', onclick: askLogout }, '로그아웃'), cancelBtn('닫기'))));
});
const askLogout = () => confirmBox('로그아웃할까요? 이 기기에 받아 둔 악보도 지워지고, 다시 들어오려면 팀 코드가 필요해요.', '로그아웃', async () => {
  await store.logout();
  all = NONE;
  setDept(null);
  login();
});

function login() {
  closeViewer();
  if (dialog.open) dialog.close();
  document.querySelector('nav').hidden = $('more').hidden = true;
  const enter = h('button', { class: 'main' }, '들어가기');
  view.replaceChildren(h('form', { class: 'login', async onsubmit(e) {
    e.preventDefault();
    if (enter.disabled) return; // 두 번 눌러도 한 번만
    enter.disabled = true;
    try { await store.login($('team-code').value); await begin(); } catch (err) { toast(err.message); }
    enter.disabled = false;
  } }, h('h2', {}, '팀 코드로 들어가기'), h('p', { class: 'dim' }, '팀에서 받은 코드를 한 번만 입력하면 돼요.'),
  h('input', { id: 'team-code', type: 'password', 'aria-label': '팀 코드', required: true, autocomplete: 'current-password' }), enter));
}
let ready = false;
async function begin() {
  document.activeElement?.blur();
  ready = false;
  await store.start(d => {
    all = d;
    scope();
    $('notice').hidden = d.live;
    $('notice').textContent = '연결이 끊겨 마지막으로 받은 내용을 보여 드려요.';
    if (!ready) { ready = true; route(); } else render();
  });
}
addEventListener('hashchange', () => { if (ready) route(); });
try {
  store = await openStore();
  await begin();
} catch (e) {
  if (e instanceof NeedLogin) login();
  else if (!ready) view.replaceChildren(h('p', { class: 'empty' }, e.message));
}
if (!self.claude?.use && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
