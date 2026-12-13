// SI Class Player – what kind of audio file a song is, for the screen: "FLAC · 24-bit · 96 kHz", "MP3 · 320 kbps".
// Reads only the file's header (and, for MP4/M4A, its start and end), never the whole file.
'use strict';
const FileInfo = (() => {
  const khz = r => (r % 1000 ? (r / 1000).toFixed(1) : String(r / 1000)) + ' kHz';
  const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));
  const find = (b, str) => {
    const c = [...str].map(x => x.charCodeAt(0));
    outer: for (let i = 0; i <= b.length - c.length; i++) { for (let j = 0; j < c.length; j++) if (b[i + j] !== c[j]) continue outer; return i; }
    return -1;
  };
  async function probe(blob, duration) {
    const head = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer()), dv = new DataView(head.buffer);
    const kbps = duration > 0 ? Math.round(blob.size * 8 / duration / 1000) : 0;
    const r = { codec: '', lossless: false, rate: 0, bits: 0, kbps: 0 };
    if (head.length < 12) return r;
    if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') {
      for (let i = 12; i + 8 <= head.length;) {
        const id = ascii(head, i, 4), size = dv.getUint32(i + 4, true);
        if (id === 'fmt ') {
          let fmt = dv.getUint16(i + 8, true);
          r.rate = dv.getUint32(i + 12, true); r.bits = dv.getUint16(i + 22, true);
          if (fmt === 0xfffe && size >= 26) fmt = dv.getUint16(i + 32, true);
          Object.assign(r, { codec: fmt === 3 ? 'WAV float' : 'WAV', lossless: fmt === 1 || fmt === 3 });
          break;
        }
        i += 8 + size + (size & 1);
      }
      return r;
    }
    if (ascii(head, 0, 4) === 'fLaC' && head.length >= 22) {
      const b = head;
      r.rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
      r.bits = (((b[20] & 1) << 4) | (b[21] >> 4)) + 1;
      return Object.assign(r, { codec: 'FLAC', lossless: true });
    }
    if (ascii(head, 0, 4) === 'FORM' && /AIF[FC]/.test(ascii(head, 8, 4))) return Object.assign(r, { codec: 'AIFF', lossless: true });
    if (ascii(head, 0, 4) === 'OggS') {
      const codec = find(head, 'OpusHead') >= 0 ? 'Opus' : find(head, 'FLAC') >= 0 ? 'FLAC' : 'Ogg Vorbis';
      return Object.assign(r, { codec, lossless: codec === 'FLAC', kbps: codec === 'FLAC' ? 0 : kbps });
    }
    if (ascii(head, 4, 4) === 'ftyp') {
      // the sample description ('alac' or 'mp4a') is in the moov box, at the start or the end of the file
      let tail = head;
      if (find(head, 'stsd') < 0 && blob.size > head.length) tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 1024 * 1024)).arrayBuffer());
      const alac = find(head, 'alac') >= 0 || find(tail, 'alac') >= 0;
      return Object.assign(r, alac ? { codec: 'ALAC', lossless: true } : { codec: 'AAC', kbps });
    }
    // MP3, with or without an ID3 tag in front
    let i = 0;
    if (ascii(head, 0, 3) === 'ID3') i = 10 + ((head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | (head[9] & 127));
    for (const end = Math.min(head.length - 4, i + 4096); i < end; i++) {
      if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0 && (head[i + 1] & 0x06)) {
        const ver = (head[i + 1] >> 3) & 3, ri = (head[i + 2] >> 2) & 3;
        const base = [44100, 48000, 32000][ri];
        if (base) r.rate = ver === 3 ? base : ver === 2 ? base / 2 : base / 4;
        // a constant bit rate file: the frame says it; a variable one ('Xing'/'VBRI' frame): the average
        const bi = head[i + 2] >> 4, layer3 = ((head[i + 1] >> 1) & 3) === 1;
        const T1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], T2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
        const vbr = find(head.subarray(i, i + 200), 'Xing') >= 0 || find(head.subarray(i, i + 200), 'VBRI') >= 0;
        const cbr = layer3 && bi > 0 && bi < 15 ? (ver === 3 ? T1 : T2)[bi] : 0;
        return Object.assign(r, { codec: 'MP3', kbps: !vbr && cbr ? cbr : kbps });
      }
    }
    if (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return Object.assign(r, { codec: 'AAC', kbps });
    return r;
  }
  function label(r) {
    if (!r || !r.codec) return '';
    const parts = [r.codec];
    if (r.lossless) { if (r.bits) parts.push(`${r.bits}-bit`); if (r.rate) parts.push(khz(r.rate)); }
    else if (r.kbps) parts.push(`${r.kbps} kbps`);
    return parts.join(' · ');
  }
  return { probe, label };
})();
if (typeof module !== 'undefined') module.exports = FileInfo;
