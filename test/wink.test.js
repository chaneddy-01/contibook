import test from 'node:test';
import assert from 'node:assert/strict';
import { createJudge } from '../wink.js';

// 60ms마다 두 눈의 차이를 넣는다. [차이, 몇 ms 동안]
const run = steps => {
  const judge = createJudge(), out = [];
  let t = 0;
  for (const [gap, ms] of steps) for (const end = t + ms; t < end; t += 60) { const w = judge(t, gap); if (w) out.push(w); }
  return out;
};
test('윙크 한 번에 한 번만 넘긴다', () => assert.deepEqual(run([[0, 1000], [-.35, 1500], [0, 1000], [.35, 500], [0, 500]]), ['right', 'left']));
test('두 눈 깜빡임과 아주 짧은 어긋남에는 넘기지 않는다', () => assert.deepEqual(run([[0, 1000], [.06, 200], [0, 500], [.3, 120], [0, 500]]), []));
test('평소 두 눈이 조금 달라도 넘기지 않고, 윙크는 알아본다', () => assert.deepEqual(run([[.09, 5000], [-.25, 500], [.09, 500]]), ['right']));
test('고개를 돌리거나 얼굴이 안 보이면 다시 센다', () => assert.deepEqual(run([[0, 500], [.3, 120], [null, 300], [.3, 120], [0, 300]]), []));
