import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  Paragraph,
  TextRun
} from 'docx';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const QUALITY_PRESETS = {
  standard: { label: 'Standard (150 DPI)', dpi: 150, pdfScale: 2.0, imgQuality: 0.92, docScale: 1.25 },
  high: { label: 'High Print (220 DPI)', dpi: 220, pdfScale: 3.0, imgQuality: 0.96, docScale: 1.65 },
  ultra: { label: 'Ultra Studio (300 DPI)', dpi: 300, pdfScale: 4.0, imgQuality: 0.99, docScale: 2.1 }
};

// 1. PDF -> WORD (.docx) with heading, bold/italic detection, and scanned-page image fallback
export async function convertPdfToWord(pdfBytes, fileName = 'document.pdf', useServer = false, presetKey = 'high') {
  const preset = QUALITY_PRESETS[presetKey] || QUALITY_PRESETS.high;
  const doc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
  const cleanTitle = fileName.replace(/\.pdf$/i, '');

  const structuredPages = [];
  const allFontSizes = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const styles = content.styles || {};

    const linesMap = [];
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const y = Math.round(item.transform[5] / 3) * 3;
      const x = item.transform[4];
      const fontSize = Math.max(8, Math.round(Math.hypot(item.transform[0], item.transform[1])));
      allFontSizes.push(fontSize);

      const fontInfo = styles[item.fontName] || {};
      const fontFamily = (fontInfo.fontFamily || item.fontName || '').toLowerCase();
      const isBold = fontFamily.includes('bold') || fontFamily.includes('black') || fontFamily.includes('heavy');
      const isItalic = fontFamily.includes('italic') || fontFamily.includes('oblique');

      let line = linesMap.find((l) => Math.abs(l.y - y) <= 5);
      if (!line) {
        line = { y, maxFontSize: fontSize, spans: [] };
        linesMap.push(line);
      }
      line.maxFontSize = Math.max(line.maxFontSize, fontSize);
      line.spans.push({ x, text: item.str, fontSize, isBold, isItalic });
    }

    linesMap.sort((a, b) => b.y - a.y);
    linesMap.forEach((l) => l.spans.sort((a, b) => a.x - b.x));

    const totalChars = linesMap.reduce((acc, l) => acc + l.spans.map((s) => s.text).join(' ').trim().length, 0);
    let fallbackImage = null;

    if (totalChars < 15) {
      // Scanned / image-only PDF page -> embed high-DPI page render so nothing is lost
      const viewport = page.getViewport({ scale: Math.min(3.0, preset.pdfScale) });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      fallbackImage = {
        dataUrl: canvas.toDataURL('image/png'),
        width: canvas.width,
        height: canvas.height
      };
    }

    structuredPages.push({ pageNum: i, lines: linesMap, fallbackImage });
  }

  // Compute median body font size for accurate Heading 1 / Heading 2 classification
  allFontSizes.sort((a, b) => a - b);
  const medianSize = allFontSizes.length ? allFontSizes[Math.floor(allFontSizes.length / 2)] : 12;

  const children = [];
  const htmlParts = [];
  children.push(new Paragraph({ text: cleanTitle, heading: HeadingLevel.HEADING_1 }));
  htmlParts.push(`<h1>${escapeHtml(cleanTitle)}</h1>`);

  for (let pIdx = 0; pIdx < structuredPages.length; pIdx++) {
    const p = structuredPages[pIdx];
    if (pIdx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    if (p.fallbackImage) {
      const ratio = Math.min(1, 560 / p.fallbackImage.width);
      const targetW = Math.round(p.fallbackImage.width * ratio);
      const targetH = Math.round(p.fallbackImage.height * ratio);
      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              data: dataUrlToBytes(p.fallbackImage.dataUrl),
              transformation: { width: targetW, height: targetH },
              type: 'png'
            })
          ]
        })
      );
      htmlParts.push(`<p><img src="${p.fallbackImage.dataUrl}" alt="Page ${p.pageNum}" /></p>`);
      continue;
    }

    for (const line of p.lines) {
      const joined = line.spans.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
      if (!joined) continue;

      if (line.maxFontSize >= medianSize * 1.45) {
        children.push(new Paragraph({ text: joined, heading: HeadingLevel.HEADING_1, spacing: { before: 200, after: 100 } }));
        htmlParts.push(`<h1>${escapeHtml(joined)}</h1>`);
      } else if (line.maxFontSize >= medianSize * 1.18) {
        children.push(new Paragraph({ text: joined, heading: HeadingLevel.HEADING_2, spacing: { before: 160, after: 80 } }));
        htmlParts.push(`<h2>${escapeHtml(joined)}</h2>`);
      } else {
        const runs = line.spans.map(
          (s, idx) =>
            new TextRun({
              text: idx === 0 ? s.text : ` ${s.text}`,
              bold: s.isBold,
              italics: s.isItalic,
              size: Math.max(18, Math.min(32, s.fontSize * 2))
            })
        );
        children.push(new Paragraph({ children: runs, spacing: { after: 100 } }));
        const htmlLine = line.spans
          .map((s) => {
            let txt = escapeHtml(s.text);
            if (s.isBold) txt = `<strong>${txt}</strong>`;
            if (s.isItalic) txt = `<em>${txt}</em>`;
            return txt;
          })
          .join(' ');
        htmlParts.push(`<p>${htmlLine}</p>`);
      }
    }
  }

  const docxDoc = new Document({ sections: [{ children }] });
  const blob = await Packer.toBlob(docxDoc);

  return {
    blob,
    docxName: `${cleanTitle}.docx`,
    htmlPreview: htmlParts.join(''),
    pageCount: doc.numPages
  };
}

// 2. PDF -> IMAGES (High-DPI via Spring Boot PDFBox or PDF.js)
export async function convertPdfToImages(pdfBytes, format = 'image/png', presetKey = 'high', useServer = false) {
  const preset = typeof presetKey === 'number'
    ? { dpi: Math.round(presetKey * 75), pdfScale: presetKey, imgQuality: 0.96 }
    : (QUALITY_PRESETS[presetKey] || QUALITY_PRESETS.high);

  if (useServer && (format === 'image/png' || format === 'image/jpeg')) {
    try {
      const fd = new FormData();
      fd.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'document.pdf');
      fd.append('format', format === 'image/jpeg' ? 'jpeg' : 'png');
      fd.append('dpi', String(preset.dpi));
      const res = await fetch('/api/convert/pdf-to-images', { method: 'POST', body: fd });
      if (res.ok) {
        const data = await res.json();
        if (data.pages?.length) {
          return data.pages.map((p) => ({
            page: p.page,
            width: p.width,
            height: p.height,
            dpi: data.dpi || preset.dpi,
            mimeType: format,
            dataUrl: p.dataUrl
          }));
        }
      }
    } catch {
      // Fallback seamlessly to local PDF.js high-DPI canvas rendering
    }
  }

  const doc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
  const results = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: preset.pdfScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const dataUrl = canvas.toDataURL(format, preset.imgQuality);
    results.push({
      page: i,
      width: canvas.width,
      height: canvas.height,
      dpi: preset.dpi,
      mimeType: format,
      dataUrl
    });
  }

  return results;
}

// 3. IMAGES -> PDF (Lossless original PNG/JPEG embedding + Page size, Margin, Orientation)
export async function convertImagesToPdf(imageItems, pageSize = 'A4', options = {}) {
  const marginMode = options.marginMode || 'NORMAL';
  const orientation = options.orientation || 'AUTO';
  const pdfDoc = await PDFDocument.create();

  for (const item of imageItems) {
    const img = await loadHtmlImage(item.dataUrl);
    let embedded;

    if (item.dataUrl.startsWith('data:image/jpeg') || item.dataUrl.startsWith('data:image/jpg')) {
      embedded = await pdfDoc.embedJpg(dataUrlToBytes(item.dataUrl));
    } else if (item.dataUrl.startsWith('data:image/png')) {
      embedded = await pdfDoc.embedPng(dataUrlToBytes(item.dataUrl));
    } else {
      const normCanvas = document.createElement('canvas');
      normCanvas.width = img.width;
      normCanvas.height = img.height;
      const nctx = normCanvas.getContext('2d');
      nctx.imageSmoothingEnabled = true;
      nctx.imageSmoothingQuality = 'high';
      nctx.drawImage(img, 0, 0);
      embedded = await pdfDoc.embedPng(dataUrlToBytes(normCanvas.toDataURL('image/png')));
    }

    let pageWidth = 595.28;
    let pageHeight = 841.89;
    if (pageSize === 'LETTER') {
      pageWidth = 612;
      pageHeight = 792;
    } else if (pageSize === 'FIT') {
      pageWidth = img.width;
      pageHeight = img.height;
    }

    if (pageSize !== 'FIT') {
      const makeLandscape =
        orientation === 'LANDSCAPE' || (orientation === 'AUTO' && img.width > img.height);
      if (makeLandscape) {
        [pageWidth, pageHeight] = [Math.max(pageWidth, pageHeight), Math.min(pageWidth, pageHeight)];
      } else {
        [pageWidth, pageHeight] = [Math.min(pageWidth, pageHeight), Math.max(pageWidth, pageHeight)];
      }
    }

    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const margin = pageSize === 'FIT' || marginMode === 'NONE' ? 0 : marginMode === 'WIDE' ? 44 : 24;
    const availW = pageWidth - margin * 2;
    const availH = pageHeight - margin * 2;
    const ratio = Math.min(availW / img.width, availH / img.height);
    const drawW = img.width * ratio;
    const drawH = img.height * ratio;

    page.drawImage(embedded, {
      x: (pageWidth - drawW) / 2,
      y: (pageHeight - drawH) / 2,
      width: drawW,
      height: drawH
    });
  }

  return pdfDoc.save();
}

// 4. WORD (.docx / HTML / MD) -> HIGH-RES IMAGES & PDF (tables, formatting, textboxes, VML & page breaks)
const RENDERABLE_MEDIA_MIMES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml'
};

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function lnOf(el) {
  const raw = el?.localName || el?.tagName || '';
  const idx = raw.indexOf(':');
  return (idx >= 0 ? raw.slice(idx + 1) : raw).toLowerCase();
}

function getAttrLocal(el, localName) {
  if (!el || !el.attributes) return '';
  const target = localName.toLowerCase();
  for (const attr of el.attributes) {
    const ln = (attr.localName || attr.name).split(':').pop().toLowerCase();
    if (ln === target) return attr.value || '';
  }
  return '';
}

function countHtmlContentStats(html) {
  if (!html) return { textLen: 0, imgCount: 0, pageBreaks: 0 };
  const div = document.createElement('div');
  div.innerHTML = html;
  const textLen = (div.textContent || '').replace(/\s+/g, ' ').trim().length;
  const imgs = Array.from(div.querySelectorAll('img')).filter((im) => {
    const src = im.getAttribute('src') || '';
    return src && !/^data:image\/(x-emf|x-wmf|tiff)/i.test(src);
  });
  const pageBreaks = div.querySelectorAll('hr[data-page-break="true"]').length;
  return { textLen, imgCount: imgs.length, pageBreaks };
}

function sanitizeXmlString(xml) {
  return String(xml || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function expandSelfClosingXmlTags(xml) {
  return String(xml || '').replace(/<([A-Za-z0-9_:-]+)(\s[^>]*?)?\s*\/>/g, '<$1$2></$1>');
}

function findBytesPattern(haystack, needle, start = 0) {
  outer: for (let i = start; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function wrapDibAsBmp(dibBytes) {
  if (!dibBytes || dibBytes.length < 40) return null;
  const dv = new DataView(dibBytes.buffer, dibBytes.byteOffset, dibBytes.byteLength);
  const hdrSize = dv.getUint32(0, true);
  if (hdrSize < 12 || hdrSize > 124) return null;
  const totalSize = 14 + dibBytes.length;
  const bmp = new Uint8Array(totalSize);
  const bdv = new DataView(bmp.buffer);
  bmp[0] = 0x42; // 'B'
  bmp[1] = 0x4d; // 'M'
  bdv.setUint32(2, totalSize, true);
  bdv.setUint32(10, 14 + hdrSize, true);
  bmp.set(dibBytes, 14);
  return bmp;
}

function extractBitmapFromMetafile(bytes) {
  if (!bytes || bytes.length < 32) return null;

  // 1. Embedded PNG inside EMF/WMF/EMF+
  const pngHdr = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const pngEnd = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  const pStart = findBytesPattern(bytes, pngHdr);
  if (pStart >= 0) {
    const pEnd = findBytesPattern(bytes, pngEnd, pStart + 8);
    const slice = pEnd >= 0 ? bytes.subarray(pStart, pEnd + 8) : bytes.subarray(pStart);
    return { mime: 'image/png', bytes: slice };
  }

  // 2. Embedded JPEG inside EMF/WMF/EMF+
  for (let i = 0; i < bytes.length - 4; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff && bytes[i + 3] >= 0xc0) {
      for (let j = bytes.length - 2; j > i + 4; j--) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          return { mime: 'image/jpeg', bytes: bytes.subarray(i, j + 2) };
        }
      }
    }
  }

  // 3. EMF DIB records: EMR_BITBLT (76), EMR_STRETCHBLT (77), EMR_STRETCHDIBITS (81)
  if (bytes.length > 88 && bytes[0] === 0x01 && bytes[1] === 0x00 && bytes[2] === 0x00 && bytes[3] === 0x00) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    let bestBmp = null;
    while (pos + 8 <= bytes.length) {
      const recType = dv.getUint32(pos, true);
      const recSize = dv.getUint32(pos + 4, true);
      if (recSize < 8 || pos + recSize > bytes.length) break;

      let dibOffsets = null;
      if (recType === 81 && recSize >= 80) {
        dibOffsets = [dv.getUint32(pos + 48, true), dv.getUint32(pos + 52, true), dv.getUint32(pos + 56, true), dv.getUint32(pos + 60, true)];
      } else if ((recType === 76 || recType === 77) && recSize >= 100) {
        dibOffsets = [dv.getUint32(pos + 84, true), dv.getUint32(pos + 88, true), dv.getUint32(pos + 92, true), dv.getUint32(pos + 96, true)];
      }

      if (dibOffsets) {
        const [offBmi, cbBmi, offBits, cbBits] = dibOffsets;
        if (cbBmi >= 40 && cbBits > 0 && offBmi + cbBmi <= recSize && offBits + cbBits <= recSize) {
          const totalSize = 14 + cbBmi + cbBits;
          const bmp = new Uint8Array(totalSize);
          const bdv = new DataView(bmp.buffer);
          bmp[0] = 0x42;
          bmp[1] = 0x4d;
          bdv.setUint32(2, totalSize, true);
          bdv.setUint32(10, 14 + cbBmi, true);
          bmp.set(bytes.subarray(pos + offBmi, pos + offBmi + cbBmi), 14);
          bmp.set(bytes.subarray(pos + offBits, pos + offBits + cbBits), 14 + cbBmi);
          if (!bestBmp || bmp.length > bestBmp.length) bestBmp = bmp;
        }
      }
      if (recType === 14) break;
      pos += recSize;
    }
    if (bestBmp) return { mime: 'image/bmp', bytes: bestBmp };
  }

  // 4. WMF DIB records: META_STRETCHDIB (0x0F43) / META_DIBSTRETCHBLT (0x0B41)
  const wmfStart =
    bytes.length > 22 && bytes[0] === 0xd7 && bytes[1] === 0xcd && bytes[2] === 0xc6 && bytes[3] === 0x9a ? 22 : 0;
  if (bytes.length > wmfStart + 18) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = wmfStart + 18;
    let bestBmp = null;
    while (pos + 6 <= bytes.length) {
      const words = dv.getUint32(pos, true);
      const fn = dv.getUint16(pos + 4, true);
      const recBytes = words * 2;
      if (recBytes < 6 || pos + recBytes > bytes.length) break;
      if (fn === 0x0f43 && recBytes >= 28) {
        const bmp = wrapDibAsBmp(bytes.subarray(pos + 28, pos + recBytes));
        if (bmp && (!bestBmp || bmp.length > bestBmp.length)) bestBmp = bmp;
      } else if (fn === 0x0b41 && recBytes >= 26) {
        const bmp = wrapDibAsBmp(bytes.subarray(pos + 26, pos + recBytes));
        if (bmp && (!bestBmp || bmp.length > bestBmp.length)) bestBmp = bmp;
      }
      if (fn === 0x0000) break;
      pos += recBytes;
    }
    if (bestBmp) return { mime: 'image/bmp', bytes: bestBmp };
  }

  return null;
}

function extractOleStreams(oleBytes) {
  const streams = [];
  if (!oleBytes || oleBytes.length < 512) return streams;
  if (oleBytes[0] !== 0xd0 || oleBytes[1] !== 0xcf || oleBytes[2] !== 0x11 || oleBytes[3] !== 0xe0) return streams;

  const dv = new DataView(oleBytes.buffer, oleBytes.byteOffset, oleBytes.byteLength);
  const sectorShift = dv.getUint16(30, true);
  const sectorSize = 1 << (sectorShift || 9);
  const miniSectorSize = 1 << (dv.getUint16(32, true) || 6);
  const firstDirSec = dv.getInt32(48, true);
  const miniCutoff = dv.getUint32(56, true) || 4096;
  const firstMiniFatSec = dv.getInt32(60, true);

  const sectorOffset = (sec) => 512 + sec * sectorSize;
  const fat = [];
  for (let i = 0; i < 109; i++) {
    const fSec = dv.getInt32(76 + i * 4, true);
    if (fSec < 0) break;
    const off = sectorOffset(fSec);
    if (off + sectorSize > oleBytes.length) break;
    for (let j = 0; j < sectorSize / 4; j++) {
      fat.push(dv.getInt32(off + j * 4, true));
    }
  }

  const readChain = (startSec, maxLen = 64 * 1024 * 1024) => {
    const parts = [];
    let cur = startSec;
    let total = 0;
    const seen = new Set();
    while (cur >= 0 && cur < fat.length && !seen.has(cur) && total < maxLen) {
      seen.add(cur);
      const off = sectorOffset(cur);
      if (off + sectorSize > oleBytes.length) break;
      const chunk = oleBytes.subarray(off, off + sectorSize);
      parts.push(chunk);
      total += chunk.length;
      cur = fat[cur];
    }
    const out = new Uint8Array(Math.min(total, maxLen));
    let pos = 0;
    for (const p of parts) {
      const take = Math.min(p.length, out.length - pos);
      out.set(p.subarray(0, take), pos);
      pos += take;
    }
    return out;
  };

  const dirBytes = readChain(firstDirSec);
  const miniFatBytes = firstMiniFatSec >= 0 ? readChain(firstMiniFatSec) : new Uint8Array(0);
  const miniFat = [];
  const mdv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(mdv.getInt32(i, true));

  let rootMiniStream = new Uint8Array(0);
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const ddv = new DataView(dirBytes.buffer, dirBytes.byteOffset + off, 128);
    const type = dirBytes[off + 66];
    const startSec = ddv.getInt32(116, true);
    const size = ddv.getUint32(120, true);
    if (type === 5 && startSec >= 0) {
      rootMiniStream = readChain(startSec, size || 16 * 1024 * 1024).subarray(0, size);
      break;
    }
  }

  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const ddv = new DataView(dirBytes.buffer, dirBytes.byteOffset + off, 128);
    const nameLen = Math.min(64, ddv.getUint16(64, true));
    const type = dirBytes[off + 66];
    if (type !== 2 || nameLen < 2) continue;
    let name = '';
    for (let i = 0; i < nameLen - 2; i += 2) {
      name += String.fromCharCode(ddv.getUint16(i, true));
    }
    const startSec = ddv.getInt32(116, true);
    const size = ddv.getUint32(120, true);
    if (startSec < 0 || size <= 0) continue;

    let data;
    if (size < miniCutoff && rootMiniStream.length > 0) {
      const out = new Uint8Array(size);
      let cur = startSec;
      let pos = 0;
      const seen = new Set();
      while (cur >= 0 && cur < miniFat.length && !seen.has(cur) && pos < size) {
        seen.add(cur);
        const mOff = cur * miniSectorSize;
        if (mOff >= rootMiniStream.length) break;
        const take = Math.min(miniSectorSize, size - pos, rootMiniStream.length - mOff);
        out.set(rootMiniStream.subarray(mOff, mOff + take), pos);
        pos += take;
        cur = miniFat[cur];
      }
      data = out;
    } else {
      data = readChain(startSec, size).subarray(0, size);
    }
    streams.push({ name, bytes: data });
  }
  return streams;
}

function unwrapOle10NativePayload(bytes) {
  if (!bytes || bytes.length < 24) return bytes;
  // Scan for embedded PDF, ZIP, PNG, JPEG signature inside Ole10Native wrapper
  const pdfIdx = findBytesPattern(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  if (pdfIdx >= 0) return bytes.subarray(pdfIdx);
  const zipIdx = findBytesPattern(bytes, [0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04
  if (zipIdx >= 0) return bytes.subarray(zipIdx);
  return bytes;
}

async function renderEmbeddedPdfToHtml(pdfBytes) {
  const pages = await convertPdfToImages(pdfBytes, 'image/jpeg', 'high', false);
  return pages.map((p) => `<p><img src="${p.dataUrl}" /></p>`).join('<hr data-page-break="true" />');
}

async function extractDocxXmlToHtml(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const relMap = {};
  const fallbackMediaList = [];
  const skippedExts = new Set();

  // Map every renderable media file in the docx package (excluding docProps thumbnails)
  const mediaFiles = zip
    .file(/(?:^|\/)media[\\/].+/i)
    .filter((f) => !/^docProps\//i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const pathToDataUrl = {};
  for (const mf of mediaFiles) {
    const cleanName = mf.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const extMatch = cleanName.match(/\.([^.]+)$/i);
    const ext = (extMatch?.[1] || '').toLowerCase();
    let mime = RENDERABLE_MEDIA_MIMES[ext];
    let bytes = await mf.async('uint8array');

    if (!mime && (ext === 'emf' || ext === 'wmf')) {
      const extracted = extractBitmapFromMetafile(bytes);
      if (extracted) {
        mime = extracted.mime;
        bytes = extracted.bytes;
      }
    }
    if (!mime) {
      if (ext) skippedExts.add(`.${ext}`);
      continue;
    }

    const dataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
    pathToDataUrl[cleanName] = dataUrl;
    pathToDataUrl[cleanName.replace(/^word\//i, '')] = dataUrl;
    fallbackMediaList.push(dataUrl);
  }

  // Extract any embedded PDFs, nested .docx files, or OLE2 objects under word/embeddings/
  const embeddedHtmlParts = [];
  const embeddingFiles = zip
    .file(/word[\\/]embeddings[\\/].+/i)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  for (const ef of embeddingFiles) {
    try {
      const raw = await ef.async('uint8array');
      const inspectPayload = async (payload) => {
        if (!payload || payload.length < 16) return false;
        if (payload[0] === 0x25 && payload[1] === 0x50 && payload[2] === 0x44 && payload[3] === 0x46) {
          embeddedHtmlParts.push(await renderEmbeddedPdfToHtml(payload));
          return true;
        }
        if (payload[0] === 0x50 && payload[1] === 0x4b && payload[2] === 0x03 && payload[3] === 0x04) {
          const nested = await extractDocxXmlToHtml(payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength));
          if (nested.html) {
            embeddedHtmlParts.push(nested.html);
            return true;
          }
        }
        const metaImg = extractBitmapFromMetafile(payload);
        if (metaImg) {
          embeddedHtmlParts.push(`<p><img src="data:${metaImg.mime};base64,${uint8ToBase64(metaImg.bytes)}" /></p>`);
          return true;
        }
        return false;
      };

      let handled = await inspectPayload(raw);
      if (!handled && raw[0] === 0xd0 && raw[1] === 0xcf && raw[2] === 0x11 && raw[3] === 0xe0) {
        const streams = extractOleStreams(raw);
        for (const st of streams) {
          const unwrapped = unwrapOle10NativePayload(st.bytes);
          if (await inspectPayload(unwrapped)) {
            handled = true;
            break;
          }
        }
      }
      if (!handled) {
        const extMatch = ef.name.match(/\.([^.]+)$/i);
        if (extMatch) skippedExts.add(`.${extMatch[1].toLowerCase()}`);
      }
    } catch {
      // Skip unreadable embedding
    }
  }

  const docFile = zip.file(/^word[\\/]document\.xml$/i)[0] || zip.file(/^word[\\/]document[^/\\]*\.xml$/i)[0];
  if (!docFile) {
    const mediaHtml = fallbackMediaList.map((src) => `<p><img src="${src}" /></p>`).join('');
    return {
      html: `${mediaHtml}${embeddedHtmlParts.join('<hr data-page-break="true" />')}`,
      fallbackMediaList,
      embeddedHtmlParts,
      skippedExts: Array.from(skippedExts)
    };
  }

  // Parse document part's own .rels first, then secondary .rels only for unresolved rIds
  const docFileName = docFile.name.replace(/\\/g, '/').split('/').pop();
  const primaryRelFiles = zip.file(new RegExp(`^word[\\\\/]_rels[\\\\/]${docFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.rels$`, 'i'));
  const secondaryRelFiles = zip.file(/^word[\\/]_rels[\\/].*\.rels$/i).filter((rf) => !primaryRelFiles.includes(rf));
  const domParser = new DOMParser();

  const loadRels = async (files, overwrite) => {
    for (const rf of files) {
      const relXml = sanitizeXmlString(await rf.async('string'));
      const relDoc = domParser.parseFromString(relXml, 'application/xml');
      const relNodes = relDoc.getElementsByTagName('*');
      for (const rn of relNodes) {
        if (rn.localName !== 'Relationship') continue;
        const id = rn.getAttribute('Id');
        let rawTarget = rn.getAttribute('Target') || '';
        try {
          rawTarget = decodeURIComponent(rawTarget);
        } catch {
          // Keep raw target if not valid URI encoding
        }
        const target = rawTarget.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '').replace(/^\/+/, '');
        const fullTarget = target.startsWith('word/') ? target : `word/${target}`;
        const dataUrl = pathToDataUrl[fullTarget] || pathToDataUrl[target];
        if (id && dataUrl && (overwrite || !relMap[id])) {
          relMap[id] = dataUrl;
        }
      }
    }
  };
  await loadRels(primaryRelFiles, true);
  await loadRels(secondaryRelFiles, false);

  // Support embedded altChunk HTML if the docx wraps HTML
  const afChunks = zip.file(/^word[\\/]afchunk.*\.(html?|xhtml)$/i);
  if (afChunks.length > 0) {
    const htmlChunks = [];
    for (const chunk of afChunks) {
      htmlChunks.push(await chunk.async('string'));
    }
    const combined = htmlChunks.join('<hr data-page-break="true" />');
    if (combined.trim()) return { html: combined, fallbackMediaList };
  }

  const docXml = sanitizeXmlString(await docFile.async('string'));
  let xmlDoc = domParser.parseFromString(docXml, 'application/xml');
  if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
    xmlDoc = domParser.parseFromString(expandSelfClosingXmlTags(docXml), 'text/html');
  }
  const body = Array.from(xmlDoc.getElementsByTagName('*')).find((el) => lnOf(el) === 'body') || xmlDoc.body || xmlDoc.documentElement;
  const parts = [];

  const collectParagraphParts = (pNode) => {
    const pPr = Array.from(pNode.children).find((c) => lnOf(c) === 'ppr');
    let styleVal = '';
    let hasPageBreakBefore = false;
    let hasSectionBreakAfter = false;
    let isList = false;

    if (pPr) {
      for (const child of pPr.children) {
        const cln = lnOf(child);
        if (cln === 'pstyle') styleVal = (getAttrLocal(child, 'val') || '').toLowerCase();
        if (cln === 'pagebreakbefore' && getAttrLocal(child, 'val') !== '0' && getAttrLocal(child, 'val') !== 'false') {
          hasPageBreakBefore = true;
        }
        if (cln === 'numpr') isList = true;
        if (cln === 'sectpr') {
          const st = Array.from(child.children).find((s) => lnOf(s) === 'type');
          const stVal = (getAttrLocal(st, 'val') || '').toLowerCase();
          if (stVal !== 'continuous') hasSectionBreakAfter = true;
        }
      }
    }

    if (hasPageBreakBefore) parts.push('<hr data-page-break="true" />');

    let textBuf = '';
    let hasBold = false;
    const inlineImages = [];
    const nestedBoxes = [];

    const flushParagraphSegment = () => {
      const trimmed = textBuf.trim();
      if (trimmed) {
        const tag =
          styleVal === 'title' || styleVal === 'heading1' || styleVal === 'heading 1'
            ? 'h1'
            : styleVal === 'subtitle' || styleVal === 'heading2' || styleVal === 'heading 2'
              ? 'h2'
              : styleVal === 'heading3' || styleVal === 'heading 3'
                ? 'h3'
                : 'p';
        const prefix = isList && tag === 'p' ? '• ' : '';
        const inner = hasBold && tag === 'p' ? `<strong>${escapeHtml(prefix + trimmed)}</strong>` : escapeHtml(prefix + trimmed);
        parts.push(`<${tag}>${inner}</${tag}>`);
      }
      textBuf = '';
      while (inlineImages.length) {
        parts.push(`<p><img src="${inlineImages.shift()}" /></p>`);
      }
    };

    const walkInline = (node, runBold = false) => {
      if (!node || node.nodeType !== 1) return;
      const ln = lnOf(node);

      if (ln === 'txbxcontent') {
        nestedBoxes.push(node);
        return;
      }

      if (ln === 'alternatecontent') {
        const choice = Array.from(node.children).find((c) => lnOf(c) === 'choice');
        const fallback = Array.from(node.children).find((c) => lnOf(c) === 'fallback');
        const beforeTrim = textBuf.trim().length;
        const beforeImgs = inlineImages.length;
        const beforeBoxes = nestedBoxes.length;
        if (choice) walkInline(choice, runBold);
        const nonEmptyNewBoxes = nestedBoxes
          .slice(beforeBoxes)
          .some((b) => (b.textContent || '').trim().length > 0 || Array.from(b.getElementsByTagName('*')).some((el) => lnOf(el) === 'blip' || lnOf(el) === 'imagedata' || lnOf(el) === 'fill'));
        const added =
          textBuf.trim().length > beforeTrim || inlineImages.length > beforeImgs || nonEmptyNewBoxes;
        if (!added && fallback) walkInline(fallback, runBold);
        return;
      }

      if (ln === 'r') {
        const rPr = Array.from(node.children).find((c) => lnOf(c) === 'rpr');
        const isB = rPr ? Array.from(rPr.children).some((c) => lnOf(c) === 'b' && getAttrLocal(c, 'val') !== '0' && getAttrLocal(c, 'val') !== 'false') : runBold;
        if (isB && textBuf.length === 0) hasBold = true;
        for (const ch of node.children) walkInline(ch, isB);
        return;
      }

      if (ln === 't' || ln === 'deltext') {
        if (ln === 't') textBuf += node.textContent || '';
        return;
      }

      if (ln === 'tab') {
        textBuf += '  ';
        return;
      }

      if (ln === 'br') {
        const brType = getAttrLocal(node, 'type');
        if (brType === 'page') {
          flushParagraphSegment();
          parts.push('<hr data-page-break="true" />');
        } else {
          textBuf += '\n';
        }
        return;
      }

      if (ln === 'blip') {
        const rId = getAttrLocal(node, 'embed') || getAttrLocal(node, 'link');
        if (rId && relMap[rId]) inlineImages.push(relMap[rId]);
        return;
      }

      if (ln === 'imagedata' || ln === 'fill') {
        const rId = getAttrLocal(node, 'id') || getAttrLocal(node, 'relid');
        if (rId && relMap[rId]) inlineImages.push(relMap[rId]);
        return;
      }

      for (const ch of node.children) walkInline(ch, runBold);
    };

    for (const ch of pNode.children) {
      if (lnOf(ch) !== 'ppr') walkInline(ch, false);
    }
    flushParagraphSegment();

    for (const box of nestedBoxes) {
      walkBlockContainer(box);
    }
    if (hasSectionBreakAfter) parts.push('<hr data-page-break="true" />');
  };

  const collectTable = (tblNode) => {
    const trNodes = Array.from(tblNode.children).filter((c) => lnOf(c) === 'tr');
    if (trNodes.length === 0) return;

    // Unwrap 1x1 full-document/page-border wrapper tables cleanly into normal flowing blocks
    if (trNodes.length === 1) {
      const onlyCells = Array.from(trNodes[0].children).filter((c) => lnOf(c) === 'tc');
      if (onlyCells.length === 1) {
        walkBlockContainer(onlyCells[0]);
        return;
      }
    }

    const rowsHtml = [];
    for (let rIdx = 0; rIdx < trNodes.length; rIdx++) {
      const tcNodes = Array.from(trNodes[rIdx].children).filter((c) => lnOf(c) === 'tc');
      const cellsHtml = [];
      for (const tc of tcNodes) {
        const cellInner = [];
        const imgs = Array.from(tc.getElementsByTagName('*')).filter((el) => {
          const l = lnOf(el);
          return l === 'blip' || l === 'imagedata' || l === 'fill';
        });
        const seenRids = new Set();
        for (const im of imgs) {
          const rId = getAttrLocal(im, 'embed') || getAttrLocal(im, 'link') || getAttrLocal(im, 'id') || getAttrLocal(im, 'relid');
          if (rId && relMap[rId] && !seenRids.has(rId)) {
            seenRids.add(rId);
            cellInner.push(`<img src="${relMap[rId]}" />`);
          }
        }
        const pNodes = Array.from(tc.getElementsByTagName('*')).filter((el) => lnOf(el) === 'p');
        const pTexts = pNodes
          .map((pn) =>
            Array.from(pn.getElementsByTagName('*'))
              .filter((el) => lnOf(el) === 't')
              .map((t) => t.textContent || '')
              .join('')
              .trim()
          )
          .filter(Boolean);
        if (pTexts.length) cellInner.push(escapeHtml(pTexts.join('\n')));
        const tag = rIdx === 0 && pTexts.length > 0 && seenRids.size === 0 ? 'th' : 'td';
        cellsHtml.push(`<${tag}>${cellInner.join('<br>')}</${tag}>`);
      }
      rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
    }
    parts.push(`<table><tbody>${rowsHtml.join('')}</tbody></table>`);
  };

  const walkBlockContainer = (container) => {
    for (const ch of container.children) {
      const ln = lnOf(ch);
      if (ln === 'p') {
        collectParagraphParts(ch);
      } else if (ln === 'tbl') {
        collectTable(ch);
      } else if (ln === 'sdt' || ln === 'sdtcontent' || ln === 'smarttag' || ln === 'customxml') {
        walkBlockContainer(ch);
      } else if (ln === 'alternatecontent') {
        const choice = Array.from(ch.children).find((c) => lnOf(c) === 'choice');
        const fallback = Array.from(ch.children).find((c) => lnOf(c) === 'fallback');
        const before = parts.length;
        if (choice) walkBlockContainer(choice);
        if (parts.length === before && fallback) walkBlockContainer(fallback);
      } else if (ln === 'sectpr') {
        // Section properties appear at the end; ignore trailing divider
      } else if (ch.children && ch.children.length > 0) {
        walkBlockContainer(ch);
      }
    }
  };

  walkBlockContainer(body);
  return {
    html: parts.join(''),
    fallbackMediaList,
    embeddedHtmlParts,
    skippedExts: Array.from(skippedExts)
  };
}

export async function parseDocxToHtmlWithMeta(arrayBuffer) {
  const headBytes = new Uint8Array(arrayBuffer.slice(0, 512));
  const isZip = headBytes[0] === 0x50 && headBytes[1] === 0x4b; // 'PK'
  if (!isZip) {
    if (
      headBytes[0] === 0xd0 &&
      headBytes[1] === 0xcf &&
      headBytes[2] === 0x11 &&
      headBytes[3] === 0xe0
    ) {
      throw new Error('This file is legacy binary Word (.doc) format. Save/Export it as modern .docx first, then convert.');
    }
    const textAll = new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
    if (/<html[\s>]|<body[\s>]|<p[\s>]/i.test(textAll)) {
      return { html: textAll, skippedExts: [] };
    }
    if (/^\s*\{\\rtf/i.test(textAll)) {
      const plain = textAll
        .replace(/\{\\[^{}]*\}/g, '')
        .replace(/\\par\b/g, '\n')
        .replace(/\\[a-z]+-?\d*\s?/gi, '')
        .replace(/[{}]/g, '')
        .trim();
      const rtfHtml =
        plain
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => `<p>${escapeHtml(line)}</p>`)
          .join('') || '<p></p>';
      return { html: rtfHtml, skippedExts: [] };
    }
  }

  let mammothHtml = '';
  try {
    const res = await mammoth.convertToHtml({ arrayBuffer });
    mammothHtml = res.value || '';
  } catch {
    mammothHtml = '';
  }

  let xmlExtract = { html: '', fallbackMediaList: [], embeddedHtmlParts: [], skippedExts: [] };
  try {
    xmlExtract = await extractDocxXmlToHtml(arrayBuffer);
  } catch {
    xmlExtract = { html: '', fallbackMediaList: [], embeddedHtmlParts: [], skippedExts: [] };
  }

  const mStats = countHtmlContentStats(mammothHtml);
  const xStats = countHtmlContentStats(xmlExtract.html);

  let chosen = mammothHtml;
  if (
    !mammothHtml ||
    xStats.imgCount > mStats.imgCount ||
    xStats.textLen > mStats.textLen * 1.12 ||
    xStats.pageBreaks > 0
  ) {
    chosen = xmlExtract.html || mammothHtml;
  }

  const finalStats = countHtmlContentStats(chosen);
  if (xmlExtract.fallbackMediaList.length > 0) {
    const tmpDiv = document.createElement('div');
    tmpDiv.innerHTML = chosen;
    const usedSrcs = new Set(Array.from(tmpDiv.querySelectorAll('img')).map((im) => im.getAttribute('src') || ''));
    const missingMedia = xmlExtract.fallbackMediaList.filter((src) => !usedSrcs.has(src));
    if (missingMedia.length > 0 && (finalStats.imgCount === 0 || missingMedia.length >= 2)) {
      const mediaHtml = missingMedia.map((src) => `<p><img src="${src}" /></p>`).join('');
      chosen = finalStats.textLen < 40 && finalStats.imgCount === 0 ? mediaHtml : `${chosen}${mediaHtml}`;
    }
  }

  if (xmlExtract.embeddedHtmlParts?.length > 0) {
    const embHtml = xmlExtract.embeddedHtmlParts.join('<hr data-page-break="true" />');
    chosen = chosen ? `${chosen}<hr data-page-break="true" />${embHtml}` : embHtml;
  }

  return {
    html: chosen || '<p></p>',
    skippedExts: xmlExtract.skippedExts || []
  };
}

export async function parseDocxToHtml(arrayBuffer) {
  const { html } = await parseDocxToHtmlWithMeta(arrayBuffer);
  return html;
}

export async function renderHtmlToPageImages(html, format = 'image/png', presetKey = 'high') {
  const preset = QUALITY_PRESETS[presetKey] || QUALITY_PRESETS.high;
  const scale = preset.docScale || 1.25;
  const pageWidth = Math.round(1120 * scale);
  const pageHeight = Math.round(1584 * scale);
  const marginX = Math.round(92 * scale);
  const marginY = Math.round(96 * scale);
  const maxContentWidth = pageWidth - marginX * 2;
  const maxContentHeight = pageHeight - marginY * 2;

  const container = document.createElement('div');
  container.innerHTML = html;

  const blocks = extractRenderBlocks(container);
  const rawCanvases = [];

  let canvas = createPaperCanvas(pageWidth, pageHeight);
  let ctx = canvas.getContext('2d');
  let cursorY = marginY;

  const pushPage = () => {
    rawCanvases.push(canvas);
    canvas = createPaperCanvas(pageWidth, pageHeight);
    ctx = canvas.getContext('2d');
    cursorY = marginY;
  };

  for (const block of blocks) {
    if (block.type === 'pageBreak') {
      if (cursorY > marginY + 4) pushPage();
      continue;
    }

    if (block.type === 'image') {
      try {
        const img = await loadHtmlImage(block.src);
        const fit = Math.min(1, maxContentWidth / Math.max(1, img.width), maxContentHeight / Math.max(1, img.height));
        const w = img.width * fit;
        const h = img.height * fit;
        if (cursorY > marginY + 4 && cursorY + h > pageHeight - marginY) pushPage();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, marginX, cursorY, w, h);
        cursorY += h + Math.round(18 * scale);
      } catch {
        // Ignore un-renderable image (e.g. legacy EMF/WMF)
      }
      continue;
    }

    if (block.type === 'table') {
      const colCount = Math.max(1, ...block.rows.map((r) => r.cells.length));
      const colW = maxContentWidth / colCount;
      const cellPadX = Math.round(10 * scale);
      const cellPadY = Math.round(10 * scale);
      const cellPx = Math.round(16 * scale);
      const cellLineH = Math.round(cellPx * 1.35);

      for (const row of block.rows) {
        const rowFont = row.isHeader
          ? `700 ${cellPx}px "Plus Jakarta Sans", sans-serif`
          : `500 ${cellPx}px "Plus Jakarta Sans", sans-serif`;
        ctx.font = rowFont;

        const wrappedCells = row.cells.map((cellText) =>
          cellText ? wrapText(ctx, cellText, Math.max(40, colW - cellPadX * 2)) : []
        );
        const totalRowLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));

        let lineOffset = 0;
        while (lineOffset < totalRowLines) {
          const remainingH = pageHeight - marginY - cursorY;
          const maxFitLines = Math.floor((remainingH - cellPadY * 2) / cellLineH);
          if (maxFitLines < 1) {
            if (cursorY > marginY + 4) {
              pushPage();
              ctx.font = rowFont;
              continue;
            }
          }
          const linesForSlice = Math.max(1, Math.min(totalRowLines - lineOffset, maxFitLines || 1));
          const sliceH = Math.max(Math.round(38 * scale), linesForSlice * cellLineH + cellPadY * 2);

          const topY = cursorY - Math.round(22 * scale);
          row.cells.forEach((_, cIdx) => {
            const x = marginX + cIdx * colW;
            if (row.isHeader && lineOffset === 0) {
              ctx.fillStyle = '#f1f5f9';
              ctx.fillRect(x, topY, colW, sliceH);
            }
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = Math.max(1, scale);
            ctx.strokeRect(x, topY, colW, sliceH);
            ctx.font = rowFont;
            ctx.fillStyle = '#111827';
            const sliceLines = (wrappedCells[cIdx] || []).slice(lineOffset, lineOffset + linesForSlice);
            sliceLines.forEach((ln, lIdx) => {
              ctx.fillText(ln, x + cellPadX, topY + cellPadY + cellPx + lIdx * cellLineH);
            });
          });
          cursorY += sliceH;
          lineOffset += linesForSlice;
          if (lineOffset < totalRowLines) {
            pushPage();
            ctx.font = rowFont;
          }
        }
      }
      cursorY += Math.round(16 * scale);
      continue;
    }

    const basePx =
      block.type === 'h1' ? 34 : block.type === 'h2' ? 25 : block.type === 'h3' ? 20 : block.type === 'code' ? 16 : 19;
    const px = Math.round(basePx * scale);
    const weight = block.type.startsWith('h') ? '700' : block.bold ? '700' : '400';
    const fontFamily = block.type === 'code' ? '"JetBrains Mono", monospace' : '"Plus Jakarta Sans", sans-serif';
    const fontSpec = `${weight} ${px}px ${fontFamily}`;
    const lineHeight = Math.round(px * 1.45);
    const indent = Math.round((block.indent || 0) * scale);

    ctx.font = fontSpec;
    const wrappedLines = wrapText(ctx, block.text, maxContentWidth - indent);

    for (const line of wrappedLines) {
      if (cursorY > marginY + 4 && cursorY + lineHeight > pageHeight - marginY) {
        pushPage();
        ctx.font = fontSpec;
      }

      if (block.type === 'quote') {
        ctx.fillStyle = '#3b638f';
        ctx.fillRect(marginX, cursorY - Math.round(18 * scale), Math.round(4 * scale), lineHeight - Math.round(4 * scale));
        ctx.fillStyle = '#475569';
      } else if (block.type === 'code') {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(marginX - Math.round(8 * scale), cursorY - Math.round(20 * scale), maxContentWidth + Math.round(16 * scale), lineHeight);
        ctx.fillStyle = '#0f172a';
      } else {
        ctx.fillStyle = block.type.startsWith('h') ? '#0f172a' : '#1f2937';
      }

      ctx.fillText(line, marginX + indent, cursorY);
      cursorY += lineHeight;
    }
    cursorY += Math.round((block.type.startsWith('h') ? 14 : 9) * scale);
  }

  rawCanvases.push(canvas);

  // Add subtle page footer numbers and serialize at requested quality
  const total = rawCanvases.length;
  const pagesOut = rawCanvases.map((c, idx) => {
    const cctx = c.getContext('2d');
    cctx.font = `500 ${Math.round(14 * scale)}px "Plus Jakarta Sans", sans-serif`;
    cctx.fillStyle = '#94a3b8';
    const label = `Page ${idx + 1} of ${total}`;
    const w = cctx.measureText(label).width;
    cctx.fillText(label, pageWidth - marginX - w, pageHeight - Math.round(42 * scale));

    const out = {
      page: idx + 1,
      width: pageWidth,
      height: pageHeight,
      dpi: preset.dpi,
      mimeType: format,
      dataUrl: c.toDataURL(format, preset.imgQuality)
    };
    // Release backing canvas buffers on large multi-page docs
    c.width = 0;
    c.height = 0;
    return out;
  });
  return pagesOut;
}

async function renderSymbolPng(pdfDoc, glyphCache, text, ptSize, bold, mono, colorCss) {
  const key = `${text}|${ptSize}|${bold ? 1 : 0}|${mono ? 1 : 0}|${colorCss}`;
  if (glyphCache.has(key)) return glyphCache.get(key);

  const scale = 4; // 4x crisp Retina PNG sprite for emojis/non-WinAnsi symbols
  const family = mono ? '"JetBrains Mono", monospace' : '"Plus Jakarta Sans", "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  const weight = bold ? '700' : '400';
  const px = ptSize * scale;

  const probe = document.createElement('canvas').getContext('2d');
  probe.font = `${weight} ${px}px ${family}`;
  const metrics = probe.measureText(text);
  const wPx = Math.max(6, Math.ceil(metrics.width + 8));
  const hPx = Math.max(8, Math.ceil(px * 1.35));

  const c = document.createElement('canvas');
  c.width = wPx;
  c.height = hPx;
  const ctx = c.getContext('2d');
  ctx.font = `${weight} ${px}px ${family}`;
  ctx.fillStyle = colorCss;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 2, Math.round(px * 1.02));

  const pngBytes = dataUrlToBytes(c.toDataURL('image/png'));
  const embedded = await pdfDoc.embedPng(pngBytes);
  const entry = { embedded, widthPt: wPx / scale, heightPt: hPx / scale, baselineOffsetPt: (hPx - Math.round(px * 1.02)) / scale };
  glyphCache.set(key, entry);
  return entry;
}

function canEncodeWithFont(font, str) {
  try {
    font.encodeText(str);
    return true;
  } catch {
    return false;
  }
}

function splitWinAnsiSegments(font, line) {
  const chars = Array.from(String(line));
  const segs = [];
  let buf = '';
  let bufOk = null;
  for (const ch of chars) {
    const ok = canEncodeWithFont(font, ch);
    if (bufOk === null || ok === bufOk) {
      buf += ch;
      bufOk = ok;
    } else {
      segs.push({ ok: bufOk, text: buf });
      buf = ch;
      bufOk = ok;
    }
  }
  if (buf) segs.push({ ok: bufOk, text: buf });
  return segs;
}

function measureMixedWidth(font, text, ptSize) {
  if (!text) return 0;
  let total = 0;
  for (const seg of splitWinAnsiSegments(font, text)) {
    if (seg.ok) {
      total += font.widthOfTextAtSize(seg.text, ptSize);
    } else {
      total += Array.from(seg.text).length * ptSize * 0.95;
    }
  }
  return total;
}

function wrapPdfText(text, font, ptSize, maxWidth) {
  const paragraphs = String(text).split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (measureMixedWidth(font, test, ptSize) > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length ? lines : [' '];
}

async function drawMixedPdfLine({ pdfDoc, page, glyphCache, line, x, y, ptSize, font, bold, mono, pdfColor, colorCss }) {
  const chars = Array.from(String(line));
  const nonWinAnsiCount = chars.filter((c) => !canEncodeWithFont(font, c)).length;

  // If mostly non-Latin script (e.g. Tamil/Devanagari/CJK), render line as crisp 4x sprite to preserve shaping
  if (chars.length > 0 && nonWinAnsiCount / chars.length > 0.35) {
    const sprite = await renderSymbolPng(pdfDoc, glyphCache, line, ptSize, bold, mono, colorCss);
    page.drawImage(sprite.embedded, {
      x,
      y: y - sprite.baselineOffsetPt,
      width: sprite.widthPt,
      height: sprite.heightPt
    });
    return;
  }

  let cursorX = x;
  for (const seg of splitWinAnsiSegments(font, line)) {
    if (seg.ok) {
      page.drawText(seg.text, { x: cursorX, y, size: ptSize, font, color: pdfColor });
      cursorX += font.widthOfTextAtSize(seg.text, ptSize);
    } else {
      const sprite = await renderSymbolPng(pdfDoc, glyphCache, seg.text, ptSize, bold, mono, colorCss);
      page.drawImage(sprite.embedded, {
        x: cursorX,
        y: y - sprite.baselineOffsetPt,
        width: sprite.widthPt,
        height: sprite.heightPt
      });
      cursorX += sprite.widthPt;
    }
  }
}

export async function convertHtmlToPdfWithMeta(html, presetKey = 'high') {
  const container = document.createElement('div');
  container.innerHTML = html;
  const blocks = extractRenderBlocks(container);

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const glyphCache = new Map();

  const pageWidth = 595.28; // A4 pt
  const pageHeight = 841.89;
  const marginX = 48;
  const marginY = 52;
  const maxContentWidth = pageWidth - marginX * 2;
  const maxContentHeight = pageHeight - marginY * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginY;

  const pushNewPage = () => {
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    cursorY = pageHeight - marginY;
  };

  for (const block of blocks) {
    if (block.type === 'pageBreak') {
      if (cursorY < pageHeight - marginY - 4) pushNewPage();
      continue;
    }

    if (block.type === 'image') {
      try {
        const img = await loadHtmlImage(block.src);
        let embedded;
        if (block.src.startsWith('data:image/jpeg') || block.src.startsWith('data:image/jpg')) {
          embedded = await pdfDoc.embedJpg(dataUrlToBytes(block.src));
        } else if (block.src.startsWith('data:image/png')) {
          embedded = await pdfDoc.embedPng(dataUrlToBytes(block.src));
        } else {
          const c = document.createElement('canvas');
          c.width = Math.max(1, img.width);
          c.height = Math.max(1, img.height);
          const cctx = c.getContext('2d');
          cctx.imageSmoothingEnabled = true;
          cctx.imageSmoothingQuality = 'high';
          cctx.drawImage(img, 0, 0);
          embedded = await pdfDoc.embedPng(dataUrlToBytes(c.toDataURL('image/png')));
        }
        const natW = Math.max(1, embedded.width * 0.75);
        const natH = Math.max(1, embedded.height * 0.75);
        const fit = Math.min(1, maxContentWidth / natW, maxContentHeight / natH);
        const drawW = natW * fit;
        const drawH = natH * fit;
        if (cursorY < pageHeight - marginY - 4 && cursorY - drawH < marginY) {
          pushNewPage();
        }
        page.drawImage(embedded, {
          x: marginX,
          y: cursorY - drawH,
          width: drawW,
          height: drawH
        });
        cursorY -= drawH + 10;
      } catch {
        // Ignore un-renderable image
      }
      continue;
    }

    if (block.type === 'table') {
      const colCount = Math.max(1, ...block.rows.map((r) => r.cells.length));
      const colW = maxContentWidth / colCount;
      const cellPadX = 6;
      const cellPadY = 5;
      const cellPt = 9.5;
      const cellLineH = 13.2;

      for (const row of block.rows) {
        const useBold = Boolean(row.isHeader);
        const cellFont = useBold ? fontBold : fontRegular;
        const wrappedCells = row.cells.map((cellText) =>
          cellText ? wrapPdfText(cellText, cellFont, cellPt, Math.max(24, colW - cellPadX * 2)) : []
        );
        const totalRowLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));

        let lineOffset = 0;
        while (lineOffset < totalRowLines) {
          const remainingH = cursorY - marginY;
          const maxFitLines = Math.floor((remainingH - cellPadY * 2) / cellLineH);
          if (maxFitLines < 1 && cursorY < pageHeight - marginY - 4) {
            pushNewPage();
            continue;
          }
          const linesForSlice = Math.max(1, Math.min(totalRowLines - lineOffset, maxFitLines || 1));
          const sliceH = Math.max(22, linesForSlice * cellLineH + cellPadY * 2);

          const cellBottomY = cursorY - sliceH;
          for (let cIdx = 0; cIdx < row.cells.length; cIdx++) {
            const x = marginX + cIdx * colW;
            page.drawRectangle({
              x,
              y: cellBottomY,
              width: colW,
              height: sliceH,
              color: useBold && lineOffset === 0 ? rgb(0.945, 0.96, 0.976) : undefined,
              borderColor: rgb(0.796, 0.835, 0.882),
              borderWidth: 0.6
            });
            const sliceLines = (wrappedCells[cIdx] || []).slice(lineOffset, lineOffset + linesForSlice);
            for (let lIdx = 0; lIdx < sliceLines.length; lIdx++) {
              const lineY = cursorY - cellPadY - cellPt - lIdx * cellLineH;
              await drawMixedPdfLine({
                pdfDoc,
                page,
                glyphCache,
                line: sliceLines[lIdx],
                x: x + cellPadX,
                y: lineY,
                ptSize: cellPt,
                font: cellFont,
                bold: useBold,
                mono: false,
                pdfColor: rgb(0.067, 0.094, 0.153),
                colorCss: '#111827'
              });
            }
          }
          cursorY -= sliceH;
          lineOffset += linesForSlice;
          if (lineOffset < totalRowLines) pushNewPage();
        }
      }
      cursorY -= 8;
      continue;
    }

    const isHeading = block.type.startsWith('h');
    const isMono = block.type === 'code';
    const isBold = isHeading || Boolean(block.bold);
    const ptSize =
      block.type === 'h1' ? 18 : block.type === 'h2' ? 14 : block.type === 'h3' ? 11.5 : isMono ? 9.5 : 10.5;
    const lineHeight = ptSize * 1.42;
    const indentPt = (block.indent || 0) * 0.65;
    const font = isMono ? fontMono : isBold ? fontBold : fontRegular;
    const pdfColor = isHeading
      ? rgb(0.059, 0.09, 0.165)
      : block.type === 'quote'
        ? rgb(0.278, 0.333, 0.412)
        : isMono
          ? rgb(0.059, 0.09, 0.165)
          : rgb(0.122, 0.161, 0.216);
    const colorCss = isHeading ? '#0f172a' : block.type === 'quote' ? '#475569' : isMono ? '#0f172a' : '#1f2937';

    const wrappedLines = wrapPdfText(block.text, font, ptSize, maxContentWidth - indentPt);
    for (const line of wrappedLines) {
      if (cursorY - lineHeight < marginY && cursorY < pageHeight - marginY - 4) {
        pushNewPage();
      }

      const baselineY = cursorY - ptSize;
      if (block.type === 'quote') {
        page.drawRectangle({
          x: marginX,
          y: baselineY - 2,
          width: 2.5,
          height: lineHeight - 2,
          color: rgb(0.231, 0.388, 0.561)
        });
      } else if (isMono) {
        page.drawRectangle({
          x: marginX - 4,
          y: baselineY - 3,
          width: maxContentWidth + 8,
          height: lineHeight,
          color: rgb(0.945, 0.961, 0.976)
        });
      }

      await drawMixedPdfLine({
        pdfDoc,
        page,
        glyphCache,
        line,
        x: marginX + indentPt,
        y: baselineY,
        ptSize,
        font,
        bold: isBold,
        mono: isMono,
        pdfColor,
        colorCss
      });
      cursorY -= lineHeight;
    }
    cursorY -= isHeading ? 7 : 4.5;
  }

  const allPages = pdfDoc.getPages();
  const total = allPages.length;
  allPages.forEach((p, idx) => {
    const label = `Page ${idx + 1} of ${total}`;
    const lw = fontRegular.widthOfTextAtSize(label, 8.5);
    p.drawText(label, {
      x: pageWidth - marginX - lw,
      y: 24,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.58, 0.639, 0.722)
    });
  });

  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return { bytes, pageCount: total };
}

export async function convertHtmlToPdf(html, presetKey = 'high') {
  const { bytes } = await convertHtmlToPdfWithMeta(html, presetKey);
  return bytes;
}

// 5. IMAGE -> HIGH-QUALITY FORMAT / UPSCALE & WORD (.docx)
export async function convertImageFormat(dataUrl, targetMime = 'image/png', quality = 0.96, scaleMultiplier = 1) {
  const img = await loadHtmlImage(dataUrl);
  const canvas = drawScaledCanvas(img, Math.max(1, Math.round(img.width * scaleMultiplier)), Math.max(1, Math.round(img.height * scaleMultiplier)), targetMime);
  return {
    dataUrl: canvas.toDataURL(targetMime, quality),
    width: canvas.width,
    height: canvas.height,
    mimeType: targetMime
  };
}

// 5B. IMAGE RESIZE + REDUCE KB + INCREASE KB + EXTRA FORMATS (PNG / JPG / WebP / BMP / ICO)
export async function resizeAndAdjustImageKb(dataUrl, options = {}) {
  const img = await loadHtmlImage(dataUrl);
  let targetW = Math.max(1, Math.round(Number(options.width) || img.width));
  let targetH = Math.max(1, Math.round(Number(options.height) || img.height));
  const targetMime = options.targetMime || 'image/jpeg';
  const kbMode = options.kbMode || 'auto'; // 'auto' | 'reduce' | 'increase'
  const targetKb = Math.max(5, Number(options.targetKb) || 100);
  const targetBytes = Math.round(targetKb * 1024);
  const baseQuality = options.quality ?? 0.95;

  const encodeCanvas = async (w, h, q) => {
    const c = drawScaledCanvas(img, w, h, targetMime);
    if (targetMime === 'image/bmp') {
      const bmpBlob = canvasToBmpBlob(c);
      return { blob: bmpBlob, width: w, height: h };
    }
    if (targetMime === 'image/x-icon') {
      const icoW = Math.min(256, w);
      const icoH = Math.min(256, h);
      const ic = drawScaledCanvas(img, icoW, icoH, 'image/png');
      const pngBlob = await canvasToBlobAsync(ic, 'image/png', 1);
      const icoBlob = await pngBlobToIcoBlob(pngBlob, icoW, icoH);
      return { blob: icoBlob, width: icoW, height: icoH };
    }
    const blob = await canvasToBlobAsync(c, targetMime, q);
    return { blob, width: w, height: h };
  };

  let result = await encodeCanvas(targetW, targetH, baseQuality);

  if (kbMode === 'reduce') {
    if (result.blob.size > targetBytes && (targetMime === 'image/jpeg' || targetMime === 'image/webp')) {
      let lo = 0.04;
      let hi = 0.98;
      let best = null;
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        const attempt = await encodeCanvas(targetW, targetH, mid);
        if (attempt.blob.size <= targetBytes) {
          best = attempt;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      result = best || (await encodeCanvas(targetW, targetH, 0.04));
    }

    // If still above targetBytes (e.g. PNG/BMP or very tight KB target), step dimensions down cleanly
    let stepW = targetW;
    let stepH = targetH;
    let guard = 0;
    while (result.blob.size > targetBytes && guard < 10 && stepW > 32 && stepH > 32) {
      stepW = Math.max(24, Math.round(stepW * 0.84));
      stepH = Math.max(24, Math.round(stepH * 0.84));
      result = await encodeCanvas(stepW, stepH, targetMime === 'image/jpeg' || targetMime === 'image/webp' ? 0.55 : 1);
      guard++;
    }
  } else if (kbMode === 'increase') {
    result = await encodeCanvas(targetW, targetH, 1.0);
    if (result.blob.size < targetBytes) {
      const paddedBlob = await padImageToTargetBytes(result.blob, targetMime, targetBytes);
      result = { ...result, blob: paddedBlob };
    }
  }

  const finalDataUrl =
    targetMime === 'image/bmp' || targetMime === 'image/x-icon'
      ? await blobToDataUrl(result.blob)
      : await blobToDataUrl(result.blob);

  const ext =
    targetMime === 'image/jpeg'
      ? 'jpg'
      : targetMime === 'image/webp'
        ? 'webp'
        : targetMime === 'image/bmp'
          ? 'bmp'
          : targetMime === 'image/x-icon'
            ? 'ico'
            : 'png';

  return {
    blob: result.blob,
    dataUrl: finalDataUrl,
    width: result.width,
    height: result.height,
    mimeType: targetMime,
    bytesLength: result.blob.size,
    ext
  };
}

export async function convertImageToWord(dataUrl, fileName = 'image.png') {
  const img = await loadHtmlImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0);
  const pngBytes = dataUrlToBytes(canvas.toDataURL('image/png'));

  const maxDocWidth = 580;
  const ratio = Math.min(1, maxDocWidth / img.width);
  const targetW = Math.round(img.width * ratio);
  const targetH = Math.round(img.height * ratio);
  const cleanName = fileName.replace(/\.[^.]+$/, '');

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: cleanName,
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.LEFT
          }),
          new Paragraph({
            children: [
              new ImageRun({
                data: pngBytes,
                transformation: { width: targetW, height: targetH },
                type: 'png'
              })
            ]
          })
        ]
      }
    ]
  });

  return Packer.toBlob(doc);
}

// 5C. PDF SIZE REDUCER / TARGET KB ADJUSTMENT
export async function resizeAndAdjustPdfKb(pdfBytes, options = {}) {
  const kbMode = options.kbMode || 'auto'; // 'auto' | 'reduce' | 'increase'
  const targetKb = Math.max(5, Number(options.targetKb) || 100);
  const targetBytes = Math.round(targetKb * 1024);

  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pageCount = srcDoc.getPageCount();
  const optBytes = await srcDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false
  });
  const bestLossless = optBytes.length <= pdfBytes.length ? optBytes : pdfBytes;

  if (kbMode === 'auto') {
    return {
      bytes: bestLossless,
      blob: new Blob([bestLossless], { type: 'application/pdf' }),
      bytesLength: bestLossless.length,
      pageCount,
      method: 'Lossless optimization'
    };
  }

  if (kbMode === 'increase') {
    if (pdfBytes.length >= targetBytes) {
      return {
        bytes: pdfBytes,
        blob: new Blob([pdfBytes], { type: 'application/pdf' }),
        bytesLength: pdfBytes.length,
        pageCount,
        method: 'Already at or above target KB'
      };
    }
    const baseDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const uncompressed = await baseDoc.save({
      useObjectStreams: false,
      addDefaultPage: false,
      updateFieldAppearances: false
    });
    const deficit = targetBytes - uncompressed.length;
    if (deficit > 24) {
      const padBytes = new Uint8Array(deficit).fill(0x20);
      baseDoc.context.register(baseDoc.context.stream(padBytes));
    }
    const paddedBytes = await baseDoc.save({
      useObjectStreams: false,
      addDefaultPage: false,
      updateFieldAppearances: false
    });
    return {
      bytes: paddedBytes,
      blob: new Blob([paddedBytes], { type: 'application/pdf' }),
      bytesLength: paddedBytes.length,
      pageCount,
      method: 'Target KB padded'
    };
  }

  // kbMode === 'reduce'
  if (bestLossless.length <= targetBytes) {
    return {
      bytes: bestLossless,
      blob: new Blob([bestLossless], { type: 'application/pdf' }),
      bytesLength: bestLossless.length,
      pageCount,
      method: 'Lossless optimization'
    };
  }

  const pdfJsDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
  const basePages = [];
  for (let i = 1; i <= pdfJsDoc.numPages; i++) {
    const page = await pdfJsDoc.getPage(i);
    const ptViewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent().catch(() => null);
    basePages.push({ page, ptWidth: ptViewport.width, ptHeight: ptViewport.height, textContent });
  }

  const renderCompressedPdf = async (renderScale, jpegQuality) => {
    const outDoc = await PDFDocument.create();
    const hiddenFont = await outDoc.embedFont(StandardFonts.Helvetica);
    for (const item of basePages) {
      const viewport = item.page.getViewport({ scale: renderScale });
      const canvas = createPaperCanvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)));
      const ctx = canvas.getContext('2d');
      await item.page.render({ canvasContext: ctx, viewport }).promise;
      const jpgBlob = await canvasToBlobAsync(canvas, 'image/jpeg', jpegQuality);
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      const embedded = await outDoc.embedJpg(jpgBytes);
      const outPage = outDoc.addPage([item.ptWidth, item.ptHeight]);
      outPage.drawImage(embedded, { x: 0, y: 0, width: item.ptWidth, height: item.ptHeight });

      if (item.textContent?.items?.length) {
        for (const tItem of item.textContent.items) {
          if (!tItem?.str || !tItem.str.trim() || !Array.isArray(tItem.transform)) continue;
          const clean = Array.from(tItem.str)
            .filter((ch) => canEncodeWithFont(hiddenFont, ch))
            .join('');
          if (!clean.trim()) continue;
          const tx = Number(tItem.transform[4]) || 0;
          const ty = Number(tItem.transform[5]) || 0;
          const fontSize = Math.max(6, Math.min(72, Math.hypot(tItem.transform[0] || 0, tItem.transform[1] || 0) || 10));
          if (tx >= -20 && tx <= item.ptWidth + 20 && ty >= -20 && ty <= item.ptHeight + 20) {
            outPage.drawText(clean, {
              x: tx,
              y: ty,
              size: fontSize,
              font: hiddenFont,
              opacity: 0
            });
          }
        }
      }
    }
    return outDoc.save({ useObjectStreams: true, addDefaultPage: false });
  };

  let smallest = bestLossless;
  let matched = null;
  const scales = [1.4, 1.12, 0.9, 0.72, 0.56, 0.44];

  for (const sc of scales) {
    const hiBytes = await renderCompressedPdf(sc, 0.84);
    if (hiBytes.length < smallest.length) smallest = hiBytes;
    if (hiBytes.length <= targetBytes) {
      matched = hiBytes;
      break;
    }

    const loBytes = await renderCompressedPdf(sc, 0.14);
    if (loBytes.length < smallest.length) smallest = loBytes;
    if (loBytes.length <= targetBytes) {
      // Binary search JPEG quality at this scale for crispest readable output under targetBytes
      let lo = 0.14;
      let hi = 0.84;
      let bestAtScale = loBytes;
      for (let step = 0; step < 4; step++) {
        const mid = (lo + hi) / 2;
        const midBytes = await renderCompressedPdf(sc, mid);
        if (midBytes.length <= targetBytes) {
          bestAtScale = midBytes;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      matched = bestAtScale;
      break;
    }
  }

  const finalBytes = matched || smallest;
  return {
    bytes: finalBytes,
    blob: new Blob([finalBytes], { type: 'application/pdf' }),
    bytesLength: finalBytes.length,
    pageCount,
    method: finalBytes === bestLossless ? 'Lossless optimization' : 'Page-compressed PDF'
  };
}

// 5D. WORD (.docx) SIZE REDUCER / TARGET KB ADJUSTMENT
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export async function resizeAndAdjustWordKb(docxBuffer, options = {}) {
  const kbMode = options.kbMode || 'auto'; // 'auto' | 'reduce' | 'increase'
  const targetKb = Math.max(5, Number(options.targetKb) || 100);
  const targetBytes = Math.round(targetKb * 1024);
  const origBlob = new Blob([docxBuffer], { type: DOCX_MIME });

  if (kbMode === 'increase') {
    if (origBlob.size >= targetBytes) {
      return { blob: origBlob, bytesLength: origBlob.size, method: 'Already at or above target KB' };
    }
    const zip = await JSZip.loadAsync(docxBuffer);
    const storedBlob = await zip.generateAsync({ type: 'blob', mimeType: DOCX_MIME, compression: 'STORE' });
    const deficit = targetBytes - storedBlob.size;
    if (deficit > 160) {
      const padLen = Math.max(16, deficit - 180);
      const padXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><qsMeta><!--${' '.repeat(padLen)}--></qsMeta>`;
      zip.file('customXml/quietsuite-padding.xml', padXml, { compression: 'STORE' });
      const ctFile = zip.file('[Content_Types].xml');
      if (ctFile) {
        const ctXml = await ctFile.async('string');
        if (!/Extension=["']xml["']/i.test(ctXml) && !/quietsuite-padding\.xml/i.test(ctXml)) {
          zip.file(
            '[Content_Types].xml',
            ctXml.replace('</Types>', '<Override PartName="/customXml/quietsuite-padding.xml" ContentType="application/xml"/></Types>')
          );
        }
      }
    }
    const finalBlob = await zip.generateAsync({ type: 'blob', mimeType: DOCX_MIME, compression: 'STORE' });
    return { blob: finalBlob, bytesLength: finalBlob.size, method: 'Target KB padded' };
  }

  const baseZip = await JSZip.loadAsync(docxBuffer);
  const losslessBlob = await baseZip.generateAsync({
    type: 'blob',
    mimeType: DOCX_MIME,
    compression: 'DEFLATE',
    compressionOptions: { level: 9 }
  });
  const bestLossless = losslessBlob.size <= origBlob.size ? losslessBlob : origBlob;

  if (kbMode === 'auto' || bestLossless.size <= targetBytes) {
    return { blob: bestLossless, bytesLength: bestLossless.size, method: 'Lossless ZIP compression' };
  }

  // Decode embedded word/media images once so multi-pass compression is fast
  const mediaEntries = [];
  const candidates = baseZip.file(/^word\/media\/.+\.(png|jpe?g|webp|bmp|gif)$/i);
  for (const entry of candidates) {
    try {
      const extMatch = entry.name.match(/\.([^.]+)$/i);
      const ext = (extMatch?.[1] || '').toLowerCase();
      const rawBytes = await entry.async('uint8array');
      const mime =
        ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'bmp'
              ? 'image/bmp'
              : ext === 'gif'
                ? 'image/gif'
                : 'image/png';
      const dataUrl = await blobToDataUrl(new Blob([rawBytes], { type: mime }));
      const img = await loadHtmlImage(dataUrl);
      mediaEntries.push({ name: entry.name, ext, mime, origSize: rawBytes.length, img });
    } catch {
      // Skip non-decodable embedded media cleanly
    }
  }

  if (mediaEntries.length === 0) {
    return { blob: bestLossless, bytesLength: bestLossless.size, method: 'Lossless ZIP compression' };
  }

  const passes = [
    { scale: 0.9, q: 0.85, convertToJpg: false },
    { scale: 0.82, q: 0.75, convertToJpg: true },
    { scale: 0.65, q: 0.58, convertToJpg: true },
    { scale: 0.48, q: 0.4, convertToJpg: true },
    { scale: 0.34, q: 0.26, convertToJpg: true },
    { scale: 0.22, q: 0.16, convertToJpg: true }
  ];

  let smallest = bestLossless;
  for (const pass of passes) {
    const passZip = await JSZip.loadAsync(docxBuffer);
    const renamedTargets = [];

    for (const m of mediaEntries) {
      const nextW = Math.max(24, Math.round(m.img.width * pass.scale));
      const nextH = Math.max(24, Math.round(m.img.height * pass.scale));
      const useJpg = m.ext === 'jpg' || m.ext === 'jpeg' || pass.convertToJpg;
      const outMime = useJpg ? 'image/jpeg' : 'image/png';
      const canvas = drawScaledCanvas(m.img, nextW, nextH, outMime);
      const encodedBlob = await canvasToBlobAsync(canvas, outMime, pass.q);
      if (!encodedBlob || encodedBlob.size >= m.origSize) continue;

      const encodedBytes = new Uint8Array(await encodedBlob.arrayBuffer());
      if (useJpg && m.ext !== 'jpg' && m.ext !== 'jpeg') {
        const nextName = m.name.replace(/\.[^.]+$/, '.jpg');
        passZip.remove(m.name);
        passZip.file(nextName, encodedBytes);
        renamedTargets.push({
          oldRel: m.name.replace(/^word\//i, ''),
          newRel: nextName.replace(/^word\//i, '')
        });
      } else {
        passZip.file(m.name, encodedBytes);
      }
    }

    if (renamedTargets.length > 0) {
      const relFiles = passZip.file(/\.rels$/i);
      for (const rf of relFiles) {
        let relXml = await rf.async('string');
        let changed = false;
        for (const rep of renamedTargets) {
          if (relXml.includes(rep.oldRel)) {
            relXml = relXml.split(rep.oldRel).join(rep.newRel);
            changed = true;
          }
        }
        if (changed) passZip.file(rf.name, relXml);
      }

      const ctFile = passZip.file('[Content_Types].xml');
      if (ctFile) {
        const ctXml = await ctFile.async('string');
        if (!/Extension=["']jpg["']/i.test(ctXml)) {
          passZip.file(
            '[Content_Types].xml',
            ctXml.replace('</Types>', '<Default Extension="jpg" ContentType="image/jpeg"/></Types>')
          );
        }
      }
    }

    const attemptBlob = await passZip.generateAsync({
      type: 'blob',
      mimeType: DOCX_MIME,
      compression: 'DEFLATE',
      compressionOptions: { level: 9 }
    });
    if (attemptBlob.size < smallest.size) smallest = attemptBlob;
    if (attemptBlob.size <= targetBytes) {
      return { blob: attemptBlob, bytesLength: attemptBlob.size, method: 'Media & ZIP compressed' };
    }
  }

  return {
    blob: smallest,
    bytesLength: smallest.size,
    method: smallest === bestLossless ? 'Lossless ZIP compression' : 'Media & ZIP compressed'
  };
}

// 6. Lightweight dependency-free ZIP archive builder for multi-page batch downloads
export async function buildZipFromBlobs(entries) {
  const fileRecords = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const data = new Uint8Array(await entry.blob.arrayBuffer());
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // Store (uncompressed, lossless)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    fileRecords.push({ nameBytes, data, crc, offset, localHeader });
    offset += localHeader.length + data.length;
  }

  const centralParts = [];
  let centralSize = 0;
  for (const rec of fileRecords) {
    const cd = new Uint8Array(46 + rec.nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, rec.crc, true);
    cv.setUint32(20, rec.data.length, true);
    cv.setUint32(24, rec.data.length, true);
    cv.setUint16(28, rec.nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, rec.offset, true);
    cd.set(rec.nameBytes, 46);
    centralParts.push(cd);
    centralSize += cd.length;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, fileRecords.length, true);
  ev.setUint16(10, fileRecords.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const chunks = [];
  fileRecords.forEach((rec) => {
    chunks.push(rec.localHeader, rec.data);
  });
  centralParts.forEach((cd) => chunks.push(cd));
  chunks.push(eocd);

  return new Blob(chunks, { type: 'application/zip' });
}

// --- Helpers ---

function createPaperCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  return c;
}

function extractRenderBlocks(root) {
  const blocks = [];
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent?.trim();
      if (txt) blocks.push({ type: 'p', text: txt });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const tag = node.tagName.toUpperCase();
    const style = (node.getAttribute('style') || '').toLowerCase();
    if (
      (tag === 'HR' && node.getAttribute('data-page-break') === 'true') ||
      style.includes('page-break-before: always') ||
      style.includes('break-before: page')
    ) {
      blocks.push({ type: 'pageBreak' });
      return;
    }
    if (tag === 'IMG' && node.getAttribute('src')) {
      blocks.push({ type: 'image', src: node.getAttribute('src') });
      return;
    }
    if (tag === 'SVG') {
      try {
        const xml = new XMLSerializer().serializeToString(node);
        const svgUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}`;
        blocks.push({ type: 'image', src: svgUrl });
      } catch {
        // Skip invalid inline SVG
      }
      return;
    }
    if (tag === 'TABLE') {
      const trs = [];
      for (const ch of node.children) {
        if (ch.tagName === 'TR') trs.push(ch);
        else if (ch.tagName === 'TBODY' || ch.tagName === 'THEAD' || ch.tagName === 'TFOOT') {
          for (const row of ch.children) if (row.tagName === 'TR') trs.push(row);
        }
      }
      if (trs.length === 1) {
        const onlyCells = Array.from(trs[0].children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
        if (onlyCells.length === 1) {
          Array.from(onlyCells[0].childNodes).forEach(walk);
          return;
        }
      }
      const rows = [];
      for (const tr of trs) {
        const cellNodes = Array.from(tr.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD');
        const rowImgs = [];
        const cellTexts = cellNodes.map((c) => {
          c.querySelectorAll('img').forEach((im) => {
            const s = im.getAttribute('src');
            if (s) rowImgs.push(s);
          });
          return (c.textContent || '').trim();
        });
        if (cellTexts.some(Boolean)) {
          rows.push({
            isHeader: cellNodes.some((c) => c.tagName === 'TH'),
            cells: cellTexts
          });
        }
        if (rowImgs.length > 0) {
          if (rows.length) {
            blocks.push({ type: 'table', rows: rows.splice(0) });
          }
          rowImgs.forEach((src) => blocks.push({ type: 'image', src }));
        }
      }
      if (rows.length) blocks.push({ type: 'table', rows });
      return;
    }
    if (tag === 'H1' || tag === 'H2' || tag === 'H3') {
      node.querySelectorAll('img').forEach((im) => {
        const s = im.getAttribute('src');
        if (s) blocks.push({ type: 'image', src: s });
      });
      const txt = node.textContent?.trim();
      if (txt) blocks.push({ type: tag.toLowerCase(), text: txt });
      return;
    }
    if (tag === 'BLOCKQUOTE') {
      const txt = node.textContent?.trim();
      if (txt) blocks.push({ type: 'quote', text: txt, indent: 18 });
      return;
    }
    if (tag === 'PRE') {
      const txt = node.textContent?.trim();
      if (txt) blocks.push({ type: 'code', text: txt, indent: 8 });
      return;
    }
    if (tag === 'LI') {
      const isTask = node.getAttribute('data-type') === 'taskItem';
      const checked = node.getAttribute('data-checked') === 'true';
      const prefix = isTask ? (checked ? '[✓] ' : '[ ] ') : '• ';
      const directImgs = Array.from(node.querySelectorAll(':scope > img, :scope > p > img, :scope > a > img'));
      directImgs.forEach((im) => {
        const s = im.getAttribute('src');
        if (s) blocks.push({ type: 'image', src: s });
      });
      const clone = node.cloneNode(true);
      clone.querySelectorAll('ul, ol').forEach((nested) => nested.remove());
      const txt = clone.textContent?.trim();
      if (txt) blocks.push({ type: 'p', text: `${prefix}${txt}`, indent: 18 });
      Array.from(node.children)
        .filter((c) => c.tagName === 'UL' || c.tagName === 'OL')
        .forEach(walk);
      return;
    }
    if (tag === 'P') {
      const imgs = node.querySelectorAll('img');
      imgs.forEach((im) => {
        const s = im.getAttribute('src');
        if (s) blocks.push({ type: 'image', src: s });
      });
      const txt = node.textContent?.trim();
      const bold = node.children.length === 1 && node.children[0].tagName === 'STRONG';
      if (txt) blocks.push({ type: 'p', text: txt, bold });
      return;
    }
    Array.from(node.childNodes).forEach(walk);
  };
  Array.from(root.childNodes).forEach(walk);
  if (blocks.length === 0 && root.textContent?.trim()) {
    blocks.push({ type: 'p', text: root.textContent.trim() });
  }
  return blocks;
}

function wrapText(ctx, text, maxWidth) {
  const paragraphs = String(text).split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length ? lines : [' '];
}

function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function dataUrlToBytes(dataUrl) {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function drawScaledCanvas(img, w, h, targetMime) {
  // Multi-step downsampling yields noticeably sharper edges when reducing > 2x
  let curW = img.width;
  let curH = img.height;
  let src = img;
  while (curW * 0.5 > w && curH * 0.5 > h) {
    const stepC = document.createElement('canvas');
    curW = Math.max(w, Math.round(curW * 0.5));
    curH = Math.max(h, Math.round(curH * 0.5));
    stepC.width = curW;
    stepC.height = curH;
    const sctx = stepC.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(src, 0, 0, curW, curH);
    src = stepC;
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (targetMime === 'image/jpeg' || targetMime === 'image/bmp') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(src, 0, 0, w, h);
  return canvas;
}

function canvasToBlobAsync(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function canvasToBmpBlob(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const rowSize = Math.floor((24 * w + 31) / 32) * 4;
  const pixelBytes = rowSize * h;
  const fileSize = 54 + pixelBytes;
  const buf = new ArrayBuffer(fileSize);
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);

  // BITMAPFILEHEADER
  view.setUint8(0, 0x42);
  view.setUint8(1, 0x4d);
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelBytes, true);

  for (let y = 0; y < h; y++) {
    const srcRow = h - 1 - y;
    const dstOffset = 54 + y * rowSize;
    for (let x = 0; x < w; x++) {
      const si = (srcRow * w + x) * 4;
      const di = dstOffset + x * 3;
      u8[di] = rgba[si + 2];     // B
      u8[di + 1] = rgba[si + 1]; // G
      u8[di + 2] = rgba[si];     // R
    }
  }
  return new Blob([buf], { type: 'image/bmp' });
}

async function pngBlobToIcoBlob(pngBlob, w, h) {
  const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
  const header = new Uint8Array(22);
  const dv = new DataView(header.buffer);
  dv.setUint16(0, 0, true);
  dv.setUint16(2, 1, true); // ICO type
  dv.setUint16(4, 1, true); // 1 image
  header[6] = w >= 256 ? 0 : w;
  header[7] = h >= 256 ? 0 : h;
  header[8] = 0;
  header[9] = 0;
  dv.setUint16(10, 1, true);
  dv.setUint16(12, 32, true);
  dv.setUint32(14, pngBytes.length, true);
  dv.setUint32(18, 22, true);
  return new Blob([header, pngBytes], { type: 'image/x-icon' });
}

async function padImageToTargetBytes(blob, mimeType, targetBytes) {
  const raw = new Uint8Array(await blob.arrayBuffer());
  const deficit = targetBytes - raw.length;
  if (deficit <= 0) return blob;

  // 1. JPEG: insert spec-compliant COM (0xFF 0xFE) segments right after SOI (0xFF 0xD8)
  if (mimeType === 'image/jpeg' && raw[0] === 0xff && raw[1] === 0xd8) {
    const segments = [];
    let remaining = deficit;
    while (remaining > 0) {
      const payloadLen = Math.min(65500, Math.max(1, remaining - 4));
      const seg = new Uint8Array(4 + payloadLen);
      seg[0] = 0xff;
      seg[1] = 0xfe;
      const segLenField = payloadLen + 2;
      seg[2] = (segLenField >> 8) & 0xff;
      seg[3] = segLenField & 0xff;
      seg.fill(0x20, 4); // spaces
      segments.push(seg);
      remaining -= seg.length;
    }
    return new Blob([raw.slice(0, 2), ...segments, raw.slice(2)], { type: 'image/jpeg' });
  }

  // 2. PNG: insert spec-compliant tEXt chunk right before IEND (last 12 bytes)
  if (mimeType === 'image/png' && raw.length > 20) {
    const iendStart = raw.length - 12;
    const key = new TextEncoder().encode('Comment\0');
    const dataLen = key.length + Math.max(0, deficit - 12 - key.length);
    const chunk = new Uint8Array(12 + dataLen);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, dataLen, false);
    chunk.set([0x74, 0x45, 0x58, 0x74], 4); // 'tEXt'
    chunk.set(key, 8);
    chunk.fill(0x20, 8 + key.length, 8 + dataLen);
    const crc = crc32(chunk.subarray(4, 8 + dataLen));
    dv.setUint32(8 + dataLen, crc, false);
    return new Blob([raw.slice(0, iendStart), chunk, raw.slice(iendStart)], { type: 'image/png' });
  }

  // 3. WebP (RIFF): append valid RIFF JUNK chunk and update RIFF header size
  if (mimeType === 'image/webp' && raw.length > 12 && raw[0] === 0x52 && raw[1] === 0x49) {
    const payloadLen = Math.max(0, deficit - 8 + ((deficit - 8) % 2));
    const junk = new Uint8Array(8 + payloadLen);
    junk.set([0x4a, 0x55, 0x4e, 0x4b], 0); // 'JUNK'
    new DataView(junk.buffer).setUint32(4, payloadLen, true);
    const combined = new Uint8Array(raw.length + junk.length);
    combined.set(raw, 0);
    combined.set(junk, raw.length);
    new DataView(combined.buffer).setUint32(4, combined.length - 8, true);
    return new Blob([combined], { type: 'image/webp' });
  }

  // Fallback for BMP/ICO
  const pad = new Uint8Array(deficit);
  return new Blob([raw, pad], { type: mimeType });
}
