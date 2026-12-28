// 이미지를 PDF 한 개로 묶는다. 저장과 보기는 PDF 한 가지로만 한다.
// JPEG는 다시 압축하지 않고 그대로 담고, PNG는 손실 없이 담아 화질이 떨어지지 않는다.
const MAX_PIXELS = 16_000_000; // A4 300dpi의 두 배쯤. 이보다 크면 아이폰에서 열리지 않을 수 있어 줄인다.
export const isImage = f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name);

// JPEG의 크기·색·회전을 읽는다. 촬영 위치 같은 사진 정보(APP1)는 뺀다.
export function readJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const keep = [b.subarray(0, 2)], view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let turn = 1, size = null, i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    const end = i + 2 + view.getUint16(i + 2);
    if (end > b.length) return null;
    if (m === 0xda) return size && { ...size, turn, data: new Blob([...keep, b.subarray(i)]) };
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) size = { bits: b[i + 4], h: view.getUint16(i + 5), w: view.getUint16(i + 7), n: b[i + 9] };
    if (m === 0xe1) turn = exifTurn(view, i + 4, end) || turn; else keep.push(b.subarray(i, end));
    i = end;
  }
  return null;
}
function exifTurn(v, at, end) {
  if (at + 14 > end || v.getUint32(at) !== 0x45786966) return 0; // "Exif"
  const t = at + 6, le = v.getUint16(t) === 0x4949, dir = t + v.getUint32(t + 4, le);
  if (dir + 2 > end) return 0;
  for (let k = 0, n = v.getUint16(dir, le); k < n; k++) {
    const e = dir + 2 + k * 12;
    if (e + 12 > end) return 0;
    if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
  }
  return 0;
}

async function draw(file) {
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    throw new Error('이 기기에서 열 수 없는 이미지예요. JPG나 PNG로 바꿔서 올려 주세요.');
  }
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / (img.width * img.height)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.floor(img.width * k)); c.height = Math.max(1, Math.floor(img.height * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // 투명한 곳은 흰 종이로
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return [c, g];
}
async function lossless(c, g) {
  const { width: w, height: h } = c, px = g.getImageData(0, 0, w, h).data;
  let gray = true;
  for (let i = 0; i < px.length && gray; i += 4) gray = px[i] === px[i + 1] && px[i] === px[i + 2];
  const n = gray ? 1 : 3, row = w * n + 1, out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) { // PNG처럼 윗줄과의 차이만 적어 작게 만든다
    out[y * row] = 2;
    for (let x = 0; x < w; x++) for (let k = 0; k < n; k++) {
      const p = (y * w + x) * 4 + k;
      out[y * row + 1 + x * n + k] = px[p] - (y ? px[p - w * 4] : 0);
    }
  }
  const data = await new Response(new Blob([out]).stream().pipeThrough(new CompressionStream('deflate'))).blob();
  return { w, h, n, data, filter: `/FlateDecode /DecodeParms << /Predictor 15 /Colors ${n} /Columns ${w} >>` };
}

async function page(file) {
  const jpg = readJpeg(new Uint8Array(await file.arrayBuffer()));
  const rotate = { 1: 0, 3: 180, 6: 90, 8: 270 }[jpg?.turn];
  if (jpg && rotate !== undefined && jpg.bits === 8 && (jpg.n === 1 || jpg.n === 3) && jpg.w * jpg.h <= MAX_PIXELS && jpg.h) return { ...jpg, rotate, filter: '/DCTDecode' };
  const [c, g] = await draw(file);
  const png = file.type === 'image/png' || /\.png$/i.test(file.name);
  if (png && 'CompressionStream' in self) return { ...await lossless(c, g), rotate: 0 };
  const data = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .95));
  return { w: c.width, h: c.height, n: 3, data, rotate: 0, filter: '/DCTDecode' };
}

export async function imagesToPdf(files) {
  const parts = [], at = [];
  let size = 0;
  const put = x => { const p = typeof x === 'string' ? new TextEncoder().encode(x) : x; parts.push(p); size += p.size ?? p.length; };
  const obj = (n, head, body) => { at[n] = size; put(`${n} 0 obj\n${head}\n`); if (body) { put('stream\n'); put(body); put('\nendstream\n'); } put('endobj\n'); };
  put('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  for (const [i, f] of files.entries()) {
    const p = await page(f), n = 3 + i * 3, k = 595 / (p.rotate % 180 ? p.h : p.w), w = (p.w * k).toFixed(2), h = (p.h * k).toFixed(2);
    const show = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Rotate ${p.rotate} /Resources << /XObject << /I ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /Device${p.n === 1 ? 'Gray' : 'RGB'} /BitsPerComponent 8 /Filter ${p.filter} /Length ${p.data.size} >>`, p.data);
    obj(n + 2, `<< /Length ${show.length} >>`, show);
  }
  obj(2, `<< /Type /Pages /Count ${files.length} /Kids [${files.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  const xref = size;
  put(`xref\n0 ${at.length}\n0000000000 65535 f \n${at.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${at.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new File(parts, 'score.pdf', { type: 'application/pdf' });
}
