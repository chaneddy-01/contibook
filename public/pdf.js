// pdf.js 준비. 한글 PDF에 필요한 문자표와 글꼴은 처음 필요할 때 한 번만 받는다.
import * as pdfjs from './vendor/pdf.js';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.js', import.meta.url).href;
let extra;
const load = () => extra ??= fetch(new URL('./vendor/pdf-data.json', import.meta.url)).then(r => r.json()).catch(e => { extra = null; throw e; });
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
class CMaps {
  async fetch({ name }) {
    const d = (await load()).cmaps[name];
    if (!d) throw new Error('CMap 없음: ' + name);
    return { cMapData: bytes(d), isCompressed: true };
  }
}
class Fonts {
  async fetch({ filename }) {
    const d = (await load()).fonts[filename];
    if (!d) throw new Error('글꼴 없음: ' + filename);
    return bytes(d);
  }
}
export const openPdf = data => pdfjs.getDocument({ data, CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts, useWorkerFetch: false, isEvalSupported: false }).promise;
