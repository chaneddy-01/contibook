// supabase.sql의 규칙: 팀 로그인만 보고 고칠 수 있다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, as, TEAM } from './fake-supabase.js';

const db = await openDb();
test.after(() => db.close());
const id = n => String(n).padStart(32, '0');
const OTHERS = { '로그인 안 한 사람': null, '다른 계정': { email: 'other@example.com' }, '이메일 없는 익명 계정': { is_anonymous: true } };
const add = "insert into docs(col, id, data) values('songs', $1, '{\"title\":\"은혜\"}')";

test('팀 로그인은 곡과 악보를 넣고 볼 수 있다', async () => {
  await as(db, TEAM, add, [id(1)]);
  await as(db, TEAM, "insert into storage.objects values('scores', $1)", [id(1)]);
  assert.equal((await as(db, TEAM, 'select * from docs')).rows.length, 1);
  assert.equal((await as(db, TEAM, 'select * from storage.objects')).rows.length, 1);
});
for (const [who, claims] of Object.entries(OTHERS)) {
  test(`${who}은 아무것도 보거나 바꿀 수 없다`, async () => {
    const rows = async q => { try { const r = await as(db, claims, q); return r.rows.length + (r.affectedRows || 0); } catch (e) { assert.equal(e.code, '42501'); return 0; } };
    for (const t of ['docs', 'storage.objects']) {
      assert.equal(await rows(`select * from ${t}`), 0);
      assert.equal(await rows(`delete from ${t}`), 0);
    }
    assert.equal(await rows("update docs set v = 9"), 0);
    await assert.rejects(as(db, claims, add, [id(2)]), { code: '42501' });
    await assert.rejects(as(db, claims, "insert into storage.objects values('scores', 'x')"), { code: '42501' });
  });
}
test('팀 로그인도 다른 보관함에는 쓸 수 없고, 악보 보관함은 비공개다', async () => {
  await assert.rejects(as(db, TEAM, "insert into storage.objects values('other', 'x')"), { code: '42501' });
  assert.equal((await db.query("select public from storage.buckets where id = 'scores'")).rows[0].public, false);
});
test('잘못된 모양은 받지 않는다', async () => {
  await assert.rejects(as(db, TEAM, "insert into docs(col, id, data) values('etc', $1, '{}')", [id(3)]), { code: '23514' });
  await assert.rejects(as(db, TEAM, "insert into docs(col, id, data) values('songs', '../x', '{}')"), { code: '23514' });
});
