import test from 'node:test';
import assert from 'node:assert/strict';
import { interval, moveChord, guessKey, parseKey } from '../beta/transpose.js';
import { toChord, splitChords, wholeSymbols } from '../beta/image.js';

const move = (from, to, ...c) => c.map(x => moveChord(x, interval(from, to)));
test('코드를 새 키에 맞는 이름으로 옮긴다', () => {
  assert.deepEqual(move('C', 'D', 'C', 'G/B', 'Am7', 'Fmaj7', 'D7/F#', 'C#dim7', 'Bb', 'Gsus4', 'Cadd9'), ['D', 'A/C#', 'Bm7', 'Gmaj7', 'E7/G#', 'D#dim7', 'C', 'Asus4', 'Dadd9']);
  assert.deepEqual(move('G', 'Ab', 'G', 'D/F#', 'Em7', 'C'), ['Ab', 'Eb/G', 'Fm7', 'Db']);
  assert.deepEqual(move('A', 'G', 'A', 'E/G#', 'F#m7', 'D'), ['G', 'D/F#', 'Em7', 'C']);
  assert.deepEqual(move('Am', 'Bm', 'Am', 'E7', 'F'), ['Bm', 'F#7', 'G']);
});
test('모든 키로 옮겼다가 돌아오면 같은 음이다', () => {
  const keys = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  for (const a of keys) for (const b of keys) for (const c of ['C', 'F#m', 'Bb', 'Eb/G']) {
    const back = move(b, a, ...move(a, b, c))[0];
    assert.equal(parseKey(back).semi, parseKey(c).semi, `${a} ${b} ${c} ${back}`);
  }
});
test('원래 키를 코드로 짐작한다', () => {
  assert.equal(guessKey(['G', 'D/F#', 'Em7', 'C', 'G', 'D', 'G']), 'G');
  assert.equal(guessKey(['Bb', 'F/A', 'Gm7', 'Eb', 'F', 'Bb']), 'Bb');
});
test('글자가 코드인지 가려낸다', () => {
  for (const c of ['C', 'F#m7', 'Bb', 'Gsus4', 'A7sus4', 'Dm7(b5)', 'E/G#', 'Cmaj7', 'Bdim', 'Gm7/C']) assert.equal(toChord(c), c);
  for (const c of ['Amen', 'God', 'Capo', 'H', '4', 'Verse', '']) assert.equal(toChord(c), null, c);
  assert.deepEqual(splitChords('Dm7D7/F#').map(x => x[0]), ['Dm7', 'D7/F#']);
});
test('음높이나 자리를 모르는 음표가 있는 줄을 가려낸다', () => {
  assert.equal(wholeSymbols('clef_G2||||10;note_4|C5|||50;rest_4||||90'), true);
  assert.equal(wholeSymbols('clef_G2||||10;note_4||||50'), false);
  assert.equal(wholeSymbols('note_4|C5|||NaN'), false);
  assert.equal(wholeSymbols(undefined), true);
});
test('볼타 괄호와 번호가 붙어 읽힌 코드를 알아본다', () => {
  const read = w => splitChords(w).map(([t, i, j]) => [t, w.slice(i, j)]);
  assert.deepEqual(read('2.Gmaj7'), [['Gmaj7', 'Gmaj7']]);
  assert.deepEqual(read('1Em7'), [['Em7', 'Em7']]);
  assert.deepEqual(read('[1.-3.G/A'), [['G/A', 'G/A']]);
  assert.deepEqual(read('D7IF#'), [['D7/F#', 'D7IF#']]);
  assert.deepEqual(read('A72.Gmaj7'), [['A7', 'A7'], ['Gmaj7', 'Gmaj7']]);
  assert.deepEqual(read('1.Dm7D7/F#'), [['Dm7', 'Dm7'], ['D7/F#', 'D7/F#']]);
  for (const w of ['1.', '2', 'LA']) assert.deepEqual(read(w), []);
});
