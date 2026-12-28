import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conti-'));
const app = createApp({ dataDir: dir, teamCode: 'test-code', maxFileMB: 1 });
await new Promise(r => app.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.address().port}`;
test.after(() => { app.closeAllConnections(); app.close(); fs.rmSync(dir, { recursive: true }); });

let cookie = '';
const call = (p, method = 'GET', body, headers = {}) => fetch(base + p, { method, headers: { cookie, ...headers }, body: body && !(body instanceof Uint8Array) ? JSON.stringify(body) : body });
const id = n => String(n).padStart(32, '0');
const pdf = Buffer.from('%PDF-1.4\n가짜');
let file;

test('팀 코드 없이는 아무것도 볼 수 없다', async () => {
  for (const p of ['/api/state', '/api/files/' + id(1), '/api/events']) assert.equal((await call(p)).status, 401);
  assert.equal((await call('/api/login', 'POST', { code: 'wrong' })).status, 401);
  cookie = `conti=${Math.floor(Date.now() / 1000) + 999}.${'a'.repeat(64)}`;
  assert.equal((await call('/api/state')).status, 401);
  const r = await call('/api/login', 'POST', { code: 'test-code' });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/state')).status, 200);
});

test('PDF만, 정해진 크기까지만 받는다', async () => {
  assert.equal((await call('/api/files', 'POST', Buffer.from('hello'))).status, 415);
  assert.equal((await call('/api/files', 'POST', Buffer.alloc(1024 * 1024 + 1))).status, 413);
  const r = await call('/api/files', 'POST', pdf);
  assert.equal(r.status, 201);
  file = (await r.json()).id;
  assert.deepEqual(Buffer.from(await (await call('/api/files/' + file)).arrayBuffer()), pdf);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'files')), [file]);
});

test('곡과 콘티를 저장하고, 동시에 고치면 409를 준다', async () => {
  const song = { title: '은혜', key: 'G', file, pages: 2 };
  assert.equal((await call('/api/docs/songs/' + id(1) + '?v=0', 'PUT', song)).status, 200);
  assert.equal((await call('/api/docs/songs/' + id(2) + '?v=0', 'PUT', { ...song, file: id(9) })).status, 400);
  assert.equal((await call('/api/files/' + file, 'DELETE')).status, 409);
  const set = { date: '2026-12-27', title: '주일, 1부', items: [{ id: id(5), song: id(1), key: 'A' }] };
  assert.equal((await call('/api/docs/sets/' + id(3) + '?v=0', 'PUT', set)).status, 200);
  assert.equal((await call('/api/docs/sets/' + id(3) + '?v=1', 'PUT', { ...set, title: '주일 2부' })).status, 200);
  const late = await call('/api/docs/sets/' + id(3) + '?v=1', 'PUT', set);
  assert.equal(late.status, 409);
  assert.equal((await late.json()).doc.title, '주일 2부');
  assert.equal((await call('/api/docs/sets/' + id(4) + '?v=0', 'PUT', { ...set, date: '2026-02-30' })).status, 400);
});

test('달력 주소는 비밀 주소로만 열리고 곡 순서를 담는다', async () => {
  const { calendar } = await (await call('/api/state')).json();
  assert.equal((await fetch(base + '/cal/x.ics')).status, 404);
  const ics = await (await fetch(base + calendar)).text();
  assert.match(ics, /DTSTART;VALUE=DATE:20261227\r\nDTEND;VALUE=DATE:20261228/);
  assert.match(ics.replaceAll('\r\n ', ''), /1\. 은혜 \(A\)/);
  assert.ok(ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
});

test('고정곡은 콘티에 담지 않아도 달력에서 맨 뒤에 온다', async () => {
  const song = { title: '축복송', key: 'D', mood: 'calm', fixed: 5, file, pages: 1 };
  const saved = await (await call('/api/docs/songs/' + id(7) + '?v=0', 'PUT', { ...song, mood: 'calm' })).json();
  assert.deepEqual([saved.mood, saved.fixed], ['calm', 5]);
  const odd = await (await call('/api/docs/songs/' + id(8) + '?v=0', 'PUT', { ...song, mood: 'x', fixed: 0 })).json();
  assert.deepEqual([odd.mood, odd.fixed], ['', 0]);
  const { calendar } = await (await call('/api/state')).json();
  assert.match((await (await fetch(base + calendar)).text()).replaceAll('\r\n ', ''), /1\. 은혜 \(A\)\\n2\. 축복송 \(D\)/);
});

test('public 밖의 파일은 내주지 않는다', async () => {
  assert.equal((await fetch(base + '/..%2fserver.js')).status, 404);
  assert.equal((await fetch(base + '/%')).status, 400);
  assert.equal((await fetch(base + '/')).status, 200);
});

test('틀린 코드를 10번 넣으면 잠시 막는다', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await call('/api/login', 'POST', { code: 'no' }, { 'x-forwarded-for': '9.9.9.9' });
  assert.equal(last.status, 429);
});
