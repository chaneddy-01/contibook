// 윙크로 악보 넘기기. 카메라 영상은 이 기기 안에서만 읽고, 저장하거나 보내지 않는다.
// 얼굴 인식 도구(vendor/face, 약 13MB)는 켤 때 처음 받는다.
const HOLD = 200, MAX_GAP = 400, REST = 600; // ms

// 두 눈이 감긴 정도의 차이. 양수면 그 사람의 왼쪽 눈이 더 감겼다. 고개를 옆으로 돌려 눈이 다르게 보이면 null
const LEFT = [362, 385, 387, 263, 373, 380], RIGHT = [33, 160, 158, 133, 153, 144]; // 눈의 양 끝과 위아래 점
export function eyeGap(points, width, height, blinkLeft, blinkRight) {
  const far = (a, b) => Math.hypot((points[a].x - points[b].x) * width, (points[a].y - points[b].y) * height);
  const open = ([a, b, c, d, e, f]) => (far(b, f) + far(c, e)) / 2 / far(a, d);
  const nose = far(1, 33) / (far(1, 33) + far(1, 263));
  if (nose < .33 || nose > .67) return null;
  const l = open(LEFT), r = open(RIGHT);
  return (blinkLeft - blinkRight + (r - l) / Math.max(l, r, .01)) / 2;
}

// 한쪽 눈만 감은 채 잠깐 있으면 윙크로 본다. 보통의 깜빡임은 두 눈이 함께 감겨 차이가 거의 없다.
// 평소에도 두 눈이 조금 다른 사람이 있어, 평소 차이를 천천히 익혀 빼고 잰다.
export function createJudge() {
  let usual = null, side = null, since = 0, last = 0, armed = true, quiet = 0;
  return (t, raw) => {
    if (raw === null || t - last > MAX_GAP) side = null;
    if (raw === null) return null;
    last = t;
    usual ??= Math.max(-.1, Math.min(.1, raw));
    const gap = raw - usual, now = Math.abs(gap) > .2 ? (gap > 0 ? 'left' : 'right') : null;
    if (!now) usual += (raw - usual) * .03;
    if (Math.abs(gap) < .1 && t >= quiet) armed = true; // 눈을 다시 떠야 다음 윙크를 받는다
    if (now !== side) { side = now; since = t; }
    if (!now || !armed || t - since < HOLD) return null;
    armed = false;
    quiet = t + REST;
    return now;
  };
}

let engine = null; // 한 번 받으면 앱을 닫을 때까지 다시 쓴다
const loadEngine = () => engine ??= (async () => {
  const { FaceLandmarker } = await import('./vendor/face/vision.js');
  const at = f => new URL(`./vendor/face/${f}`, import.meta.url).href;
  return FaceLandmarker.createFromOptions({ wasmLoaderPath: at('vision_wasm_internal.js'), wasmBinaryPath: at('vision_wasm_internal.wasm') },
    { baseOptions: { modelAssetPath: at('face.task'), delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true });
})().catch(e => { engine = null; throw e; });

const REASONS = {
  NotAllowedError: '카메라 사용이 허용되지 않았어요. 기기 설정에서 카메라를 허용해 주세요.',
  NotFoundError: '이 기기에서 카메라를 찾지 못했어요.',
  NotReadableError: '다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 켜 주세요.',
};

// onWink('left' | 'right'), onState('loading' | 'face' | 'noface'), onStop(이유). 돌려주는 함수를 부르면 카메라를 끈다.
export function watchWinks({ video, onWink, onState, onStop }) {
  let stream, timer, off = false;
  const stop = why => {
    if (off) return;
    off = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', wake);
    stream?.getTracks().forEach(t => t.stop());
    video.srcObject = null;
    onStop(why);
  };
  const wake = () => { if (document.visibilityState === 'visible' && stream) video.play().catch(() => {}); };
  (async () => {
    onState('loading');
    if (!navigator.mediaDevices?.getUserMedia) return stop('이 브라우저에서는 카메라를 쓸 수 없어요.');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
      if (off) return stream.getTracks().forEach(t => t.stop());
      stream.getVideoTracks()[0].addEventListener('ended', () => stop('카메라가 꺼졌어요. 윙크를 다시 켜 주세요.'));
      document.addEventListener('visibilitychange', wake);
      video.srcObject = stream;
      await video.play();
    } catch (e) { return stop(REASONS[e?.name] || '카메라를 켜지 못했어요. 다시 켜 주세요.'); }
    let face;
    try { face = await loadEngine(); } catch { return stop('얼굴 인식을 준비하지 못했어요. 인터넷을 확인하고 다시 켜 주세요.'); }
    if (off) return;

    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true }), judge = createJudge();
    let turn = 0, missed = 0, seen = -1, state = '', fails = 0;
    const look = () => {
      if (off) return;
      const began = performance.now();
      if (document.visibilityState === 'visible' && video.videoWidth && video.currentTime !== seen) {
        seen = video.currentTime;
        // 아이폰 홈 화면 앱에서는 카메라가 옆으로 누워 들어올 때가 있어, 얼굴이 안 보이면 돌려 가며 찾는다
        const k = 384 / Math.max(video.videoWidth, video.videoHeight), w = Math.round(video.videoWidth * k), hh = Math.round(video.videoHeight * k), lying = turn % 2;
        canvas.width = lying ? hh : w; canvas.height = lying ? w : hh;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(turn * Math.PI / 2);
        ctx.drawImage(video, -w / 2, -hh / 2, w, hh);
        try {
          const found = face.detectForVideo(canvas, began), shapes = found.faceBlendshapes[0]?.categories;
          fails = 0;
          if (shapes) {
            const of = name => shapes.find(c => c.categoryName === name)?.score ?? 0;
            missed = 0;
            if (state !== 'face') onState(state = 'face');
            const wink = judge(began, eyeGap(found.faceLandmarks[0], canvas.width, canvas.height, of('eyeBlinkLeft'), of('eyeBlinkRight')));
            if (wink) onWink(wink);
          } else if (++missed > 12) {
            if (state !== 'noface') onState(state = 'noface');
            if (missed % 12 === 0) turn = (turn + 1) % 4;
          }
        } catch { if (++fails > 20) return stop('얼굴 인식이 멈췄어요. 윙크를 다시 켜 주세요.'); }
      }
      timer = setTimeout(look, Math.max(15, 60 - (performance.now() - began)));
    };
    look();
  })();
  return () => stop('');
}
