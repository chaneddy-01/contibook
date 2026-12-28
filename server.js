// 콘티북 서버. 외부 패키지 없이 Node 22 기본 기능만 쓴다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const PUBLIC = path.join(import.meta.dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'";
const ID = /^[a-f0-9]{16,40}$/;
const DAY = 24 * 3600;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const text = (v, max) => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new HttpError(400, '잘못된 형식이에요.');
  return v.normalize('NFC').slice(0, max);
};
const realDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

// 받아들이는 모양을 정해 두고, 그 밖의 값은 버린다.
const CLEAN = {
  songs(d) {
    if (!ID.test(d.file) || !Number.isInteger(d.pages) || d.pages < 1 || d.pages > 2000) throw new HttpError(400, '악보 파일 정보가 잘못됐어요.');
    const title = text(d.title, 200).trim();
    if (!title) throw new HttpError(400, '제목이 필요해요.');
    return { title, key: text(d.key, 12), artist: text(d.artist, 100), file: d.file, pages: d.pages,
      mood: ['up', 'calm'].includes(d.mood) ? d.mood : '', fixed: Number(d.fixed) || 0, created: Number(d.created) || Date.now() };
  },
  sets(d) {
    if (!realDate(d.date)) throw new HttpError(400, '날짜가 잘못됐어요.');
    if (!Array.isArray(d.items) || d.items.length > 200) throw new HttpError(400, '콘티 곡 목록이 잘못됐어요.');
    const items = d.items.map(i => {
      if (!ID.test(i?.id) || !ID.test(i?.song)) throw new HttpError(400, '콘티 곡 목록이 잘못됐어요.');
      return { id: i.id, song: i.song, key: text(i.key, 12) };
    });
    return { date: d.date, title: text(d.title, 100).trim() || '콘티', note: text(d.note, 2000), items, created: Number(d.created) || Date.now() };
  },
};

export function createApp({ dataDir, teamCode, maxFileMB = 50, ipHeader = '' }) {
  if (!teamCode || teamCode.length < 6) throw new Error('TEAM_CODE를 6자 이상으로 정해 주세요.');
  const filesDir = path.join(dataDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  const secretFile = path.join(dataDir, 'secret');
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const secret = fs.readFileSync(secretFile, 'utf8');
  const db = new DatabaseSync(path.join(dataDir, 'contibook.db'));
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS docs(col TEXT, id TEXT, v INTEGER, data TEXT, PRIMARY KEY(col,id))');
  const q = {
    all: db.prepare('SELECT id, v, data FROM docs WHERE col=?'),
    get: db.prepare('SELECT v, data FROM docs WHERE col=? AND id=?'),
    put: db.prepare('INSERT INTO docs VALUES(?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET v=excluded.v, data=excluded.data'),
    del: db.prepare('DELETE FROM docs WHERE col=? AND id=?'),
  };
  const list = col => q.all.all(col).map(r => ({ ...JSON.parse(r.data), id: r.id, v: r.v }));

  // 팀 코드를 바꾸면 예전 로그인과 달력 주소가 모두 끊긴다.
  const sign = s => crypto.createHmac('sha256', secret + '\0' + teamCode).update(s).digest('hex');
  const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
  const calToken = sign('calendar').slice(0, 40);
  const authed = req => {
    const m = /(?:^|;\s*)conti=(\d+)\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
    return !!m && Number(m[1]) > Date.now() / 1000 && same(m[2], sign('login' + m[1]));
  };
  const secure = req => req.headers['x-forwarded-proto'] === 'https';
  const origin = req => `${secure(req) ? 'https' : 'http'}://${req.headers.host}`;

  const fails = new Map();
  function login(req, code) {
    const now = Date.now(), ip = req.headers[ipHeader] || (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress;
    for (const [k, f] of fails) if (f.until < now) fails.delete(k);
    const f = fails.get(ip) || { n: 0, until: now + 600_000 };
    if (f.n >= 10) throw new HttpError(429, '여러 번 틀렸어요. 10분 뒤에 다시 해 주세요.');
    if (typeof code !== 'string' || !same(code.trim(), teamCode)) {
      f.n++; fails.set(ip, f);
      throw new HttpError(401, '팀 코드가 맞지 않아요.');
    }
    fails.delete(ip);
  }

  const streams = new Set();
  const changed = () => { for (const s of streams) s.write('data: changed\n\n'); };
  const ping = setInterval(() => { for (const s of streams) s.write(': ping\n\n'); }, 25_000);
  ping.unref();

  async function readJson(req) {
    let size = 0; const parts = [];
    for await (const c of req) {
      if ((size += c.length) > 256 * 1024) throw new HttpError(413, '내용이 너무 길어요.');
      parts.push(c);
    }
    let v;
    try { v = JSON.parse(Buffer.concat(parts).toString()); } catch { /* 아래에서 거절 */ }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, '잘못된 형식이에요.');
    return v;
  }

  async function saveFile(req) {
    const max = maxFileMB * 1024 * 1024, tooBig = () => new HttpError(413, `PDF는 ${maxFileMB}MB까지 올릴 수 있어요.`);
    if (Number(req.headers['content-length']) > max) throw tooBig();
    const id = crypto.randomBytes(16).toString('hex'), tmp = path.join(filesDir, id + '.part');
    const out = await fs.promises.open(tmp, 'w');
    let size = 0, head = Buffer.alloc(0);
    try {
      for await (const c of req) {
        if ((size += c.length) > max) throw tooBig();
        if (head.length < 1024) head = Buffer.concat([head, c]).subarray(0, 1024);
        await out.write(c);
      }
      if (!head.includes('%PDF-')) throw new HttpError(415, 'PDF 파일이 아니에요.');
      await out.close();
      await fs.promises.rename(tmp, path.join(filesDir, id));
      return id;
    } catch (e) {
      await out.close().catch(() => {});
      await fs.promises.rm(tmp, { force: true });
      throw e;
    }
  }

  function ics(req) {
    const all = list('songs'), songs = new Map(all.map(s => [s.id, s]));
    const fixed = all.filter(s => s.fixed).sort((a, b) => a.fixed - b.fixed);
    const esc = s => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
    const fold = line => { // 한 줄은 75바이트까지
      let out = '', n = 0;
      for (const ch of line) {
        const b = Buffer.byteLength(ch);
        if (n + b > 74) { out += '\r\n '; n = 1; }
        out += ch; n += b;
      }
      return out;
    };
    const day = (s, add = 0) => new Date(Date.parse(s) + add * DAY * 1000).toISOString().slice(0, 10).replaceAll('-', '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//contibook//KO', 'X-WR-CALNAME:콘티북', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H'];
    for (const s of list('sets')) {
      // 고정곡은 언제나 맨 뒤 (app.js의 playlist와 같은 규칙)
      const order = [...s.items.filter(i => !songs.get(i.song)?.fixed), ...fixed.map(g => ({ song: g.id, key: s.items.find(i => i.song === g.id)?.key }))];
      const names = order.map((i, n) => { const g = songs.get(i.song); return g && `${n + 1}. ${g.title}${i.key || g.key ? ` (${i.key || g.key})` : ''}`; }).filter(Boolean);
      const link = `${origin(req)}/#view-${s.id}`;
      lines.push('BEGIN:VEVENT', `UID:${s.id}@contibook`, `DTSTAMP:${new Date(s.created).toISOString().replace(/[-:]|\.\d+/g, '')}`, `SEQUENCE:${s.v}`,
        `DTSTART;VALUE=DATE:${day(s.date)}`, `DTEND;VALUE=DATE:${day(s.date, 1)}`, `SUMMARY:${esc(s.title)}`,
        `DESCRIPTION:${esc([...names, s.note, link].filter(Boolean).join('\n'))}`, `URL:${link}`, 'END:VEVENT');
    }
    return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'), p = url.pathname, m = req.method;
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');

    if (p === '/healthz') return json(200, { ok: true });
    if (m === 'GET' && p.startsWith('/cal/')) {
      if (!same(p.slice(5), calToken + '.ics')) throw new HttpError(404, '없는 달력이에요.');
      res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(ics(req));
    }
    if (p.startsWith('/api/')) {
      if (p === '/api/login' && m === 'POST') {
        login(req, (await readJson(req)).code);
        const exp = Math.floor(Date.now() / 1000) + 180 * DAY;
        res.setHeader('set-cookie', `conti=${exp}.${sign('login' + exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * DAY}${secure(req) ? '; Secure' : ''}`);
        return json(200, { ok: true });
      }
      if (!authed(req)) throw new HttpError(401, '팀 코드를 입력해 주세요.');
      if (p === '/api/logout' && m === 'POST') {
        res.setHeader('set-cookie', 'conti=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
        return json(200, { ok: true });
      }
      if (p === '/api/state' && m === 'GET') return json(200, { songs: list('songs'), sets: list('sets'), calendar: `/cal/${calToken}.ics` });
      if (p === '/api/events' && m === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        res.write('retry: 3000\n\n');
        streams.add(res);
        return res.on('close', () => streams.delete(res));
      }
      if (p === '/api/files' && m === 'POST') return json(201, { id: await saveFile(req) });
      const file = /^\/api\/files\/([^/]+)$/.exec(p);
      if (file && ID.test(file[1])) {
        const f = path.join(filesDir, file[1]);
        if (m === 'DELETE') {
          if (list('songs').some(s => s.file === file[1])) throw new HttpError(409, '아직 쓰는 악보예요.');
          await fs.promises.rm(f, { force: true });
          return json(200, { ok: true });
        }
        if (m === 'GET') {
          const st = await fs.promises.stat(f).catch(() => null);
          if (!st) throw new HttpError(404, '악보 파일이 없어요.');
          res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': st.size, 'cache-control': 'private, max-age=31536000, immutable', 'content-security-policy': "sandbox; default-src 'none'" });
          return fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
        }
      }
      const doc = /^\/api\/docs\/(songs|sets)\/([^/]+)$/.exec(p);
      if (doc && ID.test(doc[2])) {
        const [, col, id] = doc;
        if (m === 'PUT') {
          const data = CLEAN[col](await readJson(req));
          if (col === 'songs' && !fs.existsSync(path.join(filesDir, data.file))) throw new HttpError(400, '악보 파일이 없어요.');
          // 두 사람이 동시에 고치면 나중 사람이 최신 내용 위에 다시 적용하도록 409를 준다.
          const cur = q.get.get(col, id), v = cur?.v ?? 0;
          if (Number(url.searchParams.get('v')) !== v) return json(409, { error: '다른 사람이 먼저 고쳤어요.', doc: cur ? { ...JSON.parse(cur.data), id, v } : null });
          q.put.run(col, id, v + 1, JSON.stringify(data));
          changed();
          return json(200, { ...data, id, v: v + 1 });
        }
        if (m === 'DELETE') { q.del.run(col, id); changed(); return json(200, { ok: true }); }
      }
      throw new HttpError(404, '없는 주소예요.');
    }

    if (m !== 'GET' && m !== 'HEAD') throw new HttpError(405, '쓸 수 없는 요청이에요.');
    const f = path.join(PUBLIC, path.normalize(decodeURIComponent(p === '/' ? '/index.html' : p)));
    const body = f.startsWith(PUBLIC + path.sep) && await fs.promises.readFile(f).catch(() => null);
    if (!body) throw new HttpError(404, '없는 페이지예요.');
    const etag = '"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 20) + '"';
    const head = { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache', etag, 'content-security-policy': CSP };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
    res.writeHead(200, head);
    res.end(m === 'HEAD' ? undefined : body);
  }

  const server = http.createServer((req, res) => handle(req, res).catch(e => {
    const status = e instanceof HttpError ? e.status : e instanceof URIError ? 400 : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) return res.destroy();
    const h = { 'content-type': 'application/json' };
    if (!req.complete) h.connection = 'close';
    res.writeHead(status, h);
    res.end(JSON.stringify({ error: status === 500 ? '서버에 문제가 생겼어요.' : e.message }));
    if (!req.complete) req.resume();
  }));
  server.on('close', () => { clearInterval(ping); db.close(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 8080;
  try {
    createApp({ dataDir: process.env.DATA_DIR || path.join(import.meta.dirname, 'data'), teamCode: process.env.TEAM_CODE, maxFileMB: Number(process.env.MAX_FILE_MB) || 50, ipHeader: process.env.CLIENT_IP_HEADER?.toLowerCase() })
      .listen(port, () => console.log(`콘티북: http://localhost:${port}`));
  } catch (e) { console.error(e.message); process.exit(1); }
}
