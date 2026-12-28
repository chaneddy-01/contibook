// 저장소. 화면 코드는 여기의 함수만 쓴다.
//  - cloudStore: GitHub Pages에 올린 앱. Supabase에 저장한다(config.js, supabase.sql)
//  - claudeStore: claude.ai에 올린 체험판
// start(cb)는 {songs, sets, live}를 바뀔 때마다 알려 준다.
export const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

export class NeedLogin extends Error {}

const SCORES = 'conti-scores', STATE = 'conti-state';
const loadScript = src => new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => no(new Error('앱을 다 받지 못했어요. 새로고침해 주세요.'));
  document.head.append(s);
});

async function cloudStore() {
  const { CLOUD, TEAM_EMAIL } = await import('./config.js');
  if (!CLOUD.url) throw new Error('아직 서버가 연결되지 않았어요.');
  await loadScript('vendor/supabase.js');
  const sb = supabase.createClient(CLOUD.url, CLOUD.key, { auth: { storageKey: 'contibook', detectSessionInUrl: false } });
  const state = { songs: [], sets: [], live: false };
  let cb = () => {}, channel, joined = false, timer, running = null, again = false;

  const offline = e => e?.name === 'AuthRetryableFetchError' || /fetch|network|load failed/i.test(e?.message || '');
  function fail(e) {
    if (offline(e)) return new Error('서버에 연결할 수 없어요. 인터넷을 확인해 주세요.');
    if (e?.code === 'PGRST301' || e?.code === 'PGRST303' || e?.status === 401) return new NeedLogin('팀 코드를 입력해 주세요.');
    console.error(e);
    return new Error('서버에 문제가 생겼어요. 잠시 뒤 다시 해 주세요.');
  }
  const box = async () => { try { return await caches.open(SCORES); } catch { return null; } }; // 저장소를 못 쓰는 브라우저도 있다
  const scoreKey = id => new URL('score/' + id, location.href).href;

  async function readAll() {
    const rows = [];
    for (let from = 0; ; from += 1000) { // 한 번에 1000줄까지만 준다
      const { data, error } = await sb.from('docs').select('col,id,v,data').order('col').order('id').range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) return rows;
    }
  }
  const unpack = r => ({ ...r.data, id: r.id, v: r.v });
  // 겹쳐 부르면 끝난 뒤 한 번만 더 읽는다. 늦게 온 옛 내용이 새 내용을 덮지 않는다.
  function refresh() {
    if (running) { again = true; return running; }
    return running = (async () => {
      do {
        again = false;
        const rows = await readAll();
        if (again) continue;
        for (const col of ['songs', 'sets']) state[col] = rows.filter(r => r.col === col).map(unpack);
        state.live = true;
        try { localStorage[STATE] = JSON.stringify({ songs: state.songs, sets: state.sets }); } catch { /* 저장 불가 */ }
        cb(state);
      } while (again);
    })().finally(() => { running = null; });
  }
  const poke = () => refresh().catch(() => { state.live = false; cb(state); });
  const seen = () => { if (document.visibilityState === 'visible') poke(); };
  function stop() {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', seen);
    if (channel) sb.removeChannel(channel);
    channel = null; joined = false;
  }
  function saved(col, doc) {
    if (running) again = true; // 읽는 중이던 목록에는 방금 저장한 내용이 없을 수 있다
    state[col] = [...state[col].filter(d => d.id !== doc.id), doc];
    cb(state);
  }
  return {
    canWrite: true, canUpload: true, canLogout: true,
    async start(fn) {
      cb = fn;
      stop();
      const { data: { session }, error } = await sb.auth.getSession();
      let old;
      try { old = JSON.parse(localStorage[STATE] || 'null'); } catch { /* 저장 불가 */ }
      try {
        if (!session) throw error && offline(error) ? error : new NeedLogin('팀 코드를 입력해 주세요.');
        await refresh();
      } catch (e) {
        if (!offline(e) || !old) throw e instanceof NeedLogin ? e : fail(e);
        Object.assign(state, old, { live: false }); // 인터넷이 없으면 마지막으로 받은 내용을 보여 준다
        cb(state);
      }
      stop(); // 기다리는 사이 다른 start가 먼저 끝났을 수 있다
      // 채널 이름을 매번 새로 짓는다. 같은 이름이면 아직 정리 중인 예전 채널을 돌려줘 오류가 난다.
      channel = sb.channel('docs-' + newId()).on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, poke)
        .subscribe(s => { joined = s === 'SUBSCRIBED'; if (joined) poke(); });
      timer = setInterval(() => { if (!joined || !state.live) seen(); }, 30_000); // 실시간 연결이 막힌 곳에서는 30초마다 읽는다
      document.addEventListener('visibilitychange', seen);
    },
    async login(code) {
      const { error } = await sb.auth.signInWithPassword({ email: TEAM_EMAIL, password: code.trim() });
      if (!error) return;
      if (error.code === 'invalid_credentials') throw new Error('팀 코드가 맞지 않아요.');
      if (error.status === 429) throw new Error('여러 번 틀렸어요. 잠시 뒤 다시 해 주세요.');
      throw fail(error);
    },
    async logout() {
      stop();
      await sb.auth.signOut({ scope: 'local' });
      try { localStorage.removeItem(STATE); await caches.delete(SCORES); } catch { /* 저장 불가 */ }
    },
    // 한 번 받은 악보는 기기에 두어, 다음에는 인터넷 없이도 바로 연다
    async getFile(id) {
      const cache = await box(), hit = await cache?.match(scoreKey(id));
      if (hit) return hit.arrayBuffer();
      const { data, error } = await sb.storage.from('scores').download(id);
      if (error) throw fail(error);
      await cache?.put(scoreKey(id), new Response(data)).catch(() => {});
      return data.arrayBuffer();
    },
    async putFile(file) {
      if (file.size > 50 * 1024 * 1024) throw new Error('PDF는 50MB까지 올릴 수 있어요.');
      const id = newId();
      const { error } = await sb.storage.from('scores').upload(id, file, { contentType: 'application/pdf' });
      if (error) throw fail(error);
      return id;
    },
    async delFile(id) {
      const { error } = await sb.storage.from('scores').remove([id]);
      if (error) throw fail(error);
      await (await box())?.delete(scoreKey(id));
    },
    async create(col, id, data) {
      const { data: rows, error } = await sb.from('docs').insert({ col, id, data }).select('id,v,data');
      if (error) throw fail(error);
      saved(col, unpack(rows[0]));
    },
    async change(col, id, fn) {
      let doc = state[col].find(d => d.id === id);
      for (let i = 0; i < 5 && doc; i++) {
        const { id: _, v, ...data } = structuredClone(doc);
        fn(data);
        // 내가 본 버전일 때만 고친다. 그사이 바뀌었으면 최신 내용을 읽어 다시 적용한다.
        const r = await sb.from('docs').update({ data, v: v + 1, updated_at: new Date().toISOString() }).eq('col', col).eq('id', id).eq('v', v).select('id,v,data');
        if (r.error) throw fail(r.error);
        if (r.data.length) return saved(col, unpack(r.data[0]));
        const now = await sb.from('docs').select('id,v,data').eq('col', col).eq('id', id);
        if (now.error) throw fail(now.error);
        doc = now.data[0] && unpack(now.data[0]);
      }
      poke();
      throw new Error('다른 사람이 지웠거나 고치는 중이에요.');
    },
    async remove(col, id) {
      const { error } = await sb.from('docs').delete().eq('col', col).eq('id', id);
      if (error) throw fail(error);
      if (running) again = true;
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
    async getFile(id) {
      const r = await fetch('/_blob/' + id);
      if (!r.ok) throw new Error('악보 파일을 받지 못했어요.');
      return r.arrayBuffer();
    },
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

export const openStore = () => self.claude?.use ? claudeStore() : cloudStore();
