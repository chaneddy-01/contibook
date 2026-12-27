// 저장소. 화면 코드는 여기의 함수만 쓴다.
//  - serverStore: 이 저장소의 server.js
//  - claudeStore: claude.ai에 올린 체험판
// start(cb)는 {songs, sets, live}를 바뀔 때마다 알려 준다.
export const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

export class NeedLogin extends Error {}

function serverStore() {
  const state = { songs: [], sets: [], live: false };
  let cb = () => {}, es, calendar;
  async function call(path, opt = {}) {
    let r;
    try { r = await fetch(path, opt); } catch { throw new Error('서버에 연결할 수 없어요.'); }
    const body = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== 'api/login') throw new NeedLogin(body.error);
    if (!r.ok && r.status !== 409) throw new Error(body.error || '서버에 문제가 생겼어요.');
    return { status: r.status, body };
  }
  async function refresh() {
    const { body } = await call('api/state');
    ({ calendar } = body);
    Object.assign(state, { songs: body.songs, sets: body.sets, live: true });
    cb(state);
  }
  const put = (col, id, v, data) => call(`api/docs/${col}/${id}?v=${v}`, { method: 'PUT', body: JSON.stringify(data) });
  function keep(col, doc) {
    state[col] = [...state[col].filter(d => d.id !== doc.id), doc];
    cb(state);
  }
  return {
    canWrite: true, canUpload: true,
    calendarUrl: () => calendar && new URL(calendar, location.href).href,
    async start(fn) {
      cb = fn;
      await refresh();
      es?.close();
      es = new EventSource('api/events');
      const again = () => refresh().catch(() => {});
      es.onmessage = again;
      es.onopen = again;
      es.onerror = () => { state.live = false; cb(state); };
    },
    login: code => call('api/login', { method: 'POST', body: JSON.stringify({ code }) }),
    async logout() {
      es?.close();
      await call('api/logout', { method: 'POST' });
      if (self.caches) for (const k of await caches.keys()) await caches.delete(k);
    },
    fileUrl: id => 'api/files/' + id,
    putFile: async file => (await call('api/files', { method: 'POST', body: file })).body.id,
    delFile: id => call('api/files/' + id, { method: 'DELETE' }),
    async create(col, id, data) {
      const r = await put(col, id, 0, data);
      if (r.status === 409) throw new Error('저장하지 못했어요. 다시 해 주세요.');
      keep(col, r.body);
    },
    async change(col, id, fn) {
      let doc = state[col].find(d => d.id === id);
      for (let i = 0; i < 5 && doc; i++) {
        const { id: _, v, ...data } = structuredClone(doc);
        fn(data);
        const r = await put(col, id, v, data);
        if (r.status !== 409) return keep(col, r.body);
        doc = r.body.doc;
      }
      throw new Error('다른 사람이 지웠거나 고치는 중이에요.');
    },
    async remove(col, id) {
      await call(`api/docs/${col}/${id}`, { method: 'DELETE' });
      state[col] = state[col].filter(d => d.id !== id);
      cb(state);
    },
  };
}

async function claudeStore() {
  const [db, assets, user] = await Promise.all(['db', 'assets', 'user'].map(n => claude.use(n)));
  if (!db) throw new Error('claude.ai에 로그인하고 열어야 악보와 콘티를 볼 수 있어요.');
  const can = await user?.can('data.write');
  const state = { songs: [], sets: [], live: false };
  const fresh = {}, seen = {};
  const say = e => new Error(e?.code === 'quota_exceeded' ? '저장 공간이 가득 찼어요.' : e?.code === 'invalid_argument' ? '이 계정은 보기만 할 수 있어요.' : e?.message || '저장하지 못했어요.');
  let queue = Promise.resolve(); // 한 번에 하나씩만 쓴다
  const write = fn => {
    const p = queue.then(fn).catch(e => { throw say(e); });
    queue = p.catch(() => {});
    return p;
  };
  return {
    canWrite: can !== false, canUpload: can !== false && !!assets,
    calendarUrl: () => null,
    start: cb => new Promise((ok, no) => {
      const late = setTimeout(() => no(new Error('저장소가 아직 응답하지 않아요. 잠시 뒤 자동으로 이어집니다.')), 10_000);
      for (const col of ['songs', 'sets']) {
        db.collection(col).onSnapshot(s => {
          state[col] = s.docs.map(d => ({ ...d.data(), id: d.id }));
          seen[col] = true; fresh[col] = !s.metadata.fromCache;
          state.live = !!(fresh.songs && fresh.sets);
          if (state.live) clearTimeout(late);
          if (seen.songs && seen.sets) { cb(state); ok(); }
        }, e => { clearTimeout(late); state.live = false; cb(state); no(say(e)); });
      }
    }),
    fileUrl: id => '/_blob/' + id,
    putFile: async f => (await assets.upload(f.type === 'application/pdf' ? f : new Blob([f], { type: 'application/pdf' }))).id,
    delFile: id => assets.delete(id),
    create: (col, id, data) => write(() => db.doc(`${col}/${id}`).set(data)),
    change: (col, id, fn) => write(async () => {
      const s = await db.doc(`${col}/${id}`).get();
      if (!s.exists) throw new Error('다른 사람이 지웠어요.');
      const data = structuredClone(s.data());
      fn(data);
      await db.doc(`${col}/${id}`).set(data);
    }),
    remove: (col, id) => write(() => db.doc(`${col}/${id}`).delete()),
  };
}

export const openStore = () => self.claude?.use ? claudeStore() : serverStore();
