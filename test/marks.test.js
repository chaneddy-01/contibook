import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, touches, diff, merge, checkSize } from '../marks.js';

test('선을 줄여 적었다가 그대로 되살린다', () => {
  const pts = [[10, 20], [13, 24], [5, 0], [1999, 2800]];
  assert.deepEqual(decode(encode(pts)), pts);
  assert.equal(encode([[5, 6]]), 'M5 6l0 0');
});
test('지우개는 점 사이의 선에도 닿는다', () => {
  const m = { t: 'p', d: encode([[0, 0], [1000, 0]]) };
  assert.ok(touches(m, [500, 10], 24));
  assert.ok(!touches(m, [500, 60], 24));
});
test('두 사람이 함께 고쳐도 서로의 그림을 지우지 않는다', () => {
  const a = { id: 'a', t: 'p', d: 'M0 0l1 1' }, b = { id: 'b', t: 's', x: 1, y: 1, c: 'r', text: '' }, c = { id: 'c', t: 'h', d: 'M5 5l1 1' };
  const before = { 1: [a, b] };
  const ops = diff(before, { 1: [{ ...b, text: '키 올림' }], 2: [{ ...a, id: 'd' }] });
  assert.deepEqual(merge({ 1: [a, b, c] }, ops), { 1: [c, { ...b, text: '키 올림' }], 2: [{ ...a, id: 'd' }] });
  assert.equal(diff(before, structuredClone(before)), null);
  assert.deepEqual(merge({ 1: [a] }, diff({ 1: [a] }, { 1: [] })), {});
});
test('너무 큰 그림은 막는다', () => { assert.throws(() => checkSize({ x: 'a'.repeat(46_000) }), /너무 많/); });
