import test from 'node:test';
import assert from 'node:assert/strict';
import { addMissing, setChords } from '../beta/keys.js';

const mark = (id, x, text, y = 100) => ({ id, t: 'c', x, y, w: 60, h: 30, text });
test('다시 읽어도 고친 코드는 그대로 두고, 지운 코드는 되살리지 않는다', () => {
  const song = { file: 'f', read: { file: 'f', chords: { 1: [mark('a', 100, 'Am9'), mark('b', 300, 'X')] } } };
  setChords(song, { 1: [mark('a', 100, 'Am9')] });
  const n = addMissing(song.read, { 1: [mark('c', 104, 'Am7'), mark('d', 298, 'E'), mark('e', 500, 'G')], 2: [mark('f', 100, 'C')] });
  assert.equal(n, 2);
  assert.deepEqual(song.read.chords[1].map(c => c.text), ['Am9', 'G']);
  assert.deepEqual(song.read.chords[2].map(c => c.text), ['C']);
});
