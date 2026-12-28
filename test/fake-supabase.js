// 시험용 가짜 Supabase. 규칙(supabase.sql)은 진짜 Postgres(PGlite)에서 그대로 실행한다.
// 앱이 쓰는 요청만 흉내 내며, 실시간 알림은 흉내 내지 않는다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const ROOT = path.join(import.meta.dirname, '..');
export const TEAM = { email: 'team@contibook.invalid' };

export async function openDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    grant usage on schema auth, storage, public to anon, authenticated;
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(bucket_id text, name text, primary key(bucket_id, name));
    alter table storage.objects enable row level security;
    grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    create publication supabase_realtime;`);
  const sql = fs.readFileSync(path.join(ROOT, 'supabase.sql'), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // 여러 번 실행해도 괜찮아야 한다
  return db;
}
// claims가 null이면 로그인하지 않은 사람
export const as = (db, claims, q, args = []) => db.transaction(async tx => {
  await tx.exec(`set local role ${claims ? 'authenticated' : 'anon'}`);
  await tx.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : '']);
  return tx.query(q, args);
});

export async function serve({ code, port = 0 }) {
  const db = await openDb(), files = new Map();
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname, q = url.searchParams;
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    const parts = []; for await (const c of req) parts.push(c);
    const raw = Buffer.concat(parts), body = () => JSON.parse(raw);
    try {
      const jwt = /^Bearer [^.]+\.([^.]+)\./.exec(req.headers.authorization || '')?.[1];
      const claims = jwt ? JSON.parse(Buffer.from(jwt, 'base64url')) : null;
      if (p === '/config.js') return send(200, fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8').replace(/CLOUD = \{.*\}/, "CLOUD = { url: location.origin, key: 'sb_publishable_test' }"), 'text/javascript');
      if (p === '/auth/v1/token') {
        const b = body();
        if (b.email !== TEAM.email || b.password !== code) return send(400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        const exp = Math.floor(Date.now() / 1000) + 3600;
        return send(200, { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ email: b.email, role: 'authenticated', exp, sub: '1' })}.x`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r', user: { id: '1', email: b.email } });
      }
      if (p === '/rest/v1/docs') {
        const eq = ['col', 'id', 'v'].filter(k => q.has(k)), vals = eq.map(k => q.get(k).replace(/^eq\./, ''));
        const where = n => eq.length ? ' where ' + eq.map((k, i) => `${k} = $${i + 1 + n}`).join(' and ') : '';
        let r;
        if (req.method === 'GET') r = await as(db, claims, `select col, id, v, data from docs${where(0)} order by col, id limit ${Number(q.get('limit') || 1000)} offset ${Number(q.get('offset') || 0)}`, vals);
        if (req.method === 'POST') { const b = body(); r = await as(db, claims, 'insert into docs(col, id, data) values($1, $2, $3) returning id, v, data', [b.col, b.id, JSON.stringify(b.data)]); }
        if (req.method === 'PATCH') { const b = body(); r = await as(db, claims, `update docs set data = $1, v = $2${where(2)} returning id, v, data`, [JSON.stringify(b.data), b.v, ...vals]); }
        if (req.method === 'DELETE') r = await as(db, claims, `delete from docs${where(0)}`, vals);
        return send(req.method === 'POST' ? 201 : 200, r.rows);
      }
      if (p.startsWith('/storage/v1/object/')) {
        const name = p.split('/').pop();
        if (req.method === 'POST') {
          await as(db, claims, "insert into storage.objects values('scores', $1)", [name]);
          const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
          files.set(name, Buffer.from(await [...form.values()].find(v => v instanceof Blob).arrayBuffer()));
          return send(200, { Key: 'scores/' + name });
        }
        if (req.method === 'DELETE') {
          for (const n of body().prefixes) { await as(db, claims, "delete from storage.objects where bucket_id = 'scores' and name = $1", [n]); files.delete(n); }
          return send(200, []);
        }
        const ok = (await as(db, claims, "select 1 from storage.objects where bucket_id = 'scores' and name = $1", [name])).rows.length;
        return ok ? send(200, files.get(name), 'application/pdf') : send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      }
      const f = path.join(ROOT, p === '/' ? 'index.html' : path.normalize(p));
      const type = { '.mjs': 'text/javascript', '.onnx': 'application/octet-stream', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm' }[path.extname(f)] || 'text/plain';
      if (f.startsWith(ROOT) && fs.existsSync(f)) { res.writeHead(200, { 'content-type': type }); return res.end(fs.readFileSync(f)); }
      send(404, { message: 'not found' });
    } catch (e) { send(e.code === '42501' ? 403 : 400, { code: e.code, message: e.message }); }
  });
  await new Promise(r => server.listen(port, r));
  return { url: `http://localhost:${server.address().port}`, db, files, close: async () => { server.closeAllConnections(); server.close(); await db.close(); } };
}
