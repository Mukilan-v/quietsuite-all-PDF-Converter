import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  FilePlus2,
  Upload,
  Download,
  Save,
  CloudUpload,
  Type,
  PenTool,
  Highlighter,
  Square,
  MousePointer,
  TextSelect,
  Copy,
  Check,
  RotateCw,
  Trash2,
  ArrowUp,
  ArrowDown,
  ZoomIn,
  ZoomOut,
  Layers,
  Info,
  Eraser,
  FileEdit,
  Image as ImageIcon
} from 'lucide-react';
import {
  convertPdfToImages,
  convertPdfToWord
} from '../services/converter.js';
import OfflineTrustCard from './OfflineTrustCard.jsx';
import {
  arrayBufferToDataUrl,
  dataUrlToUint8Array,
  inspectPdfOnServer,
  mergePdfsOnServer,
  saveLocalFile,
  triggerDownload,
  uploadBlobToServer
} from '../services/storage.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function hexToRgbTuple(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  return rgb(isNaN(r) ? 0 : r, isNaN(g) ? 0 : g, isNaN(b) ? 0 : b);
}

function getHdScale(cssW = 680) {
  return Math.min(4, Math.max(2.5, (window.devicePixelRatio || 1) * 2), Math.max(1, 3840 / Math.max(1, cssW)));
}

async function copyStringToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to textarea copy
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function extractPageText(doc, origIndex) {
  if (!doc || origIndex == null) return '';
  const page = await doc.getPage(origIndex + 1);
  const content = await page.getTextContent();
  const lines = [];
  let currentLine = [];
  let lastY = null;
  for (const item of content.items || []) {
    if (!item || typeof item.str !== 'string') continue;
    const y = Array.isArray(item.transform) ? item.transform[5] : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
      const joined = currentLine.join('').trim();
      if (joined) lines.push(joined);
      currentLine = [];
    }
    if (item.str) currentLine.push(item.str);
    if (item.hasEOL) {
      const joined = currentLine.join('').trim();
      if (joined) lines.push(joined);
      currentLine = [];
      lastY = null;
    } else if (y !== null) {
      lastY = y;
    }
  }
  const tail = currentLine.join('').trim();
  if (tail) lines.push(tail);
  return lines.join('\n');
}

function getVisualLineGroups(container) {
  const spans = Array.from(container.querySelectorAll('span')).filter(
    (s) =>
      !s.classList.contains('markedContent') &&
      s.getAttribute('role') !== 'img' &&
      s.firstChild?.nodeType === Node.TEXT_NODE &&
      s.textContent.length > 0
  );
  const measured = [];
  for (const span of spans) {
    const rect = span.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    measured.push({
      span,
      textNode: span.firstChild,
      rect,
      midY: (rect.top + rect.bottom) / 2
    });
  }
  measured.sort((a, b) => a.midY - b.midY || a.rect.left - b.rect.left);

  const lines = [];
  for (const item of measured) {
    const lastLine = lines[lines.length - 1];
    if (
      lastLine &&
      Math.abs(item.midY - lastLine.midY) <= Math.max(4, Math.min(item.rect.height, lastLine.avgH) * 0.55)
    ) {
      lastLine.items.push(item);
      lastLine.top = Math.min(lastLine.top, item.rect.top);
      lastLine.bottom = Math.max(lastLine.bottom, item.rect.bottom);
      lastLine.midY = (lastLine.top + lastLine.bottom) / 2;
      lastLine.avgH = (lastLine.avgH + item.rect.height) / 2;
    } else {
      lines.push({
        top: item.rect.top,
        bottom: item.rect.bottom,
        midY: item.midY,
        avgH: item.rect.height,
        items: [item]
      });
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.rect.left - b.rect.left);
  }
  return lines;
}

function normalizeTextLayerOrder(container) {
  if (!container) return;
  const cRect = container.getBoundingClientRect();
  const lines = getVisualLineGroups(container);

  if (lines.length === 0) {
    const endDiv = document.createElement('div');
    endDiv.className = 'endOfContent';
    container.append(endDiv);
    return;
  }

  const frag = document.createDocumentFragment();
  lines.forEach((line, lineIdx) => {
    let prevItem = null;
    for (const item of line.items) {
      if (
        prevItem !== null &&
        item.rect.left - prevItem.rect.right > Math.max(1.5, item.rect.height * 0.16) &&
        !/\s$/.test(prevItem.span.textContent) &&
        !/^\s/.test(item.span.textContent)
      ) {
        const spaceSpan = document.createElement('span');
        spaceSpan.setAttribute('role', 'presentation');
        spaceSpan.textContent = ' ';
        spaceSpan.style.fontSize = prevItem.span.style.fontSize;
        spaceSpan.style.fontFamily = prevItem.span.style.fontFamily;
        if (cRect.width > 0 && cRect.height > 0) {
          spaceSpan.style.left = `${(((prevItem.rect.right - cRect.left) / cRect.width) * 100).toFixed(3)}%`;
          spaceSpan.style.top = `${(((prevItem.rect.top - cRect.top) / cRect.height) * 100).toFixed(3)}%`;
        }
        frag.append(spaceSpan);
      }
      if (item.span.parentElement !== container && cRect.width > 0 && cRect.height > 0) {
        item.span.style.left = `${(((item.rect.left - cRect.left) / cRect.width) * 100).toFixed(3)}%`;
        item.span.style.top = `${(((item.rect.top - cRect.top) / cRect.height) * 100).toFixed(3)}%`;
      }
      frag.append(item.span);
      prevItem = item;
    }
    if (lineIdx < lines.length - 1) {
      const br = document.createElement('br');
      br.setAttribute('role', 'presentation');
      frag.append(br);
    }
  });
  const endDiv = document.createElement('div');
  endDiv.className = 'endOfContent';
  frag.append(endDiv);
  container.replaceChildren(frag);
}

function getCaretOffsetInTextNode(textNode, clientX) {
  const len = textNode.length;
  if (len <= 0) return 0;
  const range = document.createRange();
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    range.setStart(textNode, mid);
    range.setEnd(textNode, mid + 1);
    const charRect = range.getBoundingClientRect();
    const charMid = (charRect.left + charRect.right) / 2;
    if (clientX < charMid) hi = mid;
    else lo = mid + 1;
  }
  range.detach?.();
  return lo;
}

function findTextCaretAtPoint(stageRoot, clientX, clientY) {
  if (!stageRoot) return null;

  // 1. Native caret when directly inside a rendered PDF text span
  let nativeNode = null;
  let nativeOffset = 0;
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(clientX, clientY);
    nativeNode = pos?.offsetNode || null;
    nativeOffset = pos?.offset ?? 0;
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(clientX, clientY);
    nativeNode = r?.startContainer || null;
    nativeOffset = r?.startOffset ?? 0;
  }
  if (nativeNode && nativeNode.nodeType === Node.TEXT_NODE) {
    const parentSpan = nativeNode.parentElement?.closest('.pdf-text-layer:not(.is-disabled) span');
    if (parentSpan && stageRoot.contains(parentSpan)) {
      const sr = parentSpan.getBoundingClientRect();
      if (clientX >= sr.left - 2 && clientX <= sr.right + 2 && clientY >= sr.top - 2 && clientY <= sr.bottom + 2) {
        return { node: nativeNode, offset: nativeOffset };
      }
    }
  }

  // 2. Snap smoothly across line gaps, word gaps, margins, and page breaks
  const layers = Array.from(stageRoot.querySelectorAll('.pdf-text-layer:not(.is-disabled)'));
  if (!layers.length) return null;

  let bestLayer = null;
  let bestLayerDist = Infinity;
  for (const layer of layers) {
    if (!layer.querySelector('span')) continue;
    const lr = layer.getBoundingClientRect();
    if (lr.width <= 0 || lr.height <= 0) continue;
    const distY = clientY < lr.top ? lr.top - clientY : clientY > lr.bottom ? clientY - lr.bottom : 0;
    if (distY < bestLayerDist) {
      bestLayerDist = distY;
      bestLayer = layer;
    }
  }
  if (!bestLayer) return null;

  const lines = getVisualLineGroups(bestLayer);
  if (!lines.length) return null;

  let bestLine = lines[0];
  let bestLineDist = Infinity;
  for (const line of lines) {
    const dist = clientY < line.top ? line.top - clientY : clientY > line.bottom ? clientY - line.bottom : 0;
    if (dist < bestLineDist) {
      bestLineDist = dist;
      bestLine = line;
    }
  }

  const items = bestLine.items;
  const first = items[0];
  const last = items[items.length - 1];
  if (clientX <= first.rect.left) {
    return { node: first.textNode, offset: 0 };
  }
  if (clientX >= last.rect.right) {
    return { node: last.textNode, offset: last.textNode.length };
  }

  let bestItem = items[0];
  let bestItemDistX = Infinity;
  for (const item of items) {
    const dx = clientX < item.rect.left ? item.rect.left - clientX : clientX > item.rect.right ? clientX - item.rect.right : 0;
    if (dx < bestItemDistX) {
      bestItemDistX = dx;
      bestItem = item;
    }
  }
  return {
    node: bestItem.textNode,
    offset: getCaretOffsetInTextNode(bestItem.textNode, clientX)
  };
}

function drawPageAnnotations(overlay, list, zoom, hdFactor, selectedAnnId) {
  if (!overlay || overlay.width === 0 || overlay.height === 0) return;
  const cssW = overlay.width / hdFactor;
  const cssH = overlay.height / hdFactor;
  const ctx = overlay.getContext('2d');
  ctx.save();
  ctx.setTransform(hdFactor, 0, 0, hdFactor, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  for (const ann of list) {
    ctx.save();
    if (ann.type === 'text') {
      const pxSize = ann.fontSize * zoom;
      ctx.font = `600 ${pxSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = ann.color;
      ctx.fillText(ann.text, ann.nx * cssW, ann.ny * cssH);
      if (ann.id === selectedAnnId) {
        const w = ctx.measureText(ann.text).width;
        ctx.strokeStyle = '#3b638f';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(ann.nx * cssW - 4, ann.ny * cssH - pxSize, w + 8, pxSize + 8);
      }
    } else if (ann.type === 'path' || ann.type === 'highlight') {
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = (ann.type === 'highlight' ? ann.width * 4 : ann.width) * zoom;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (ann.type === 'highlight') ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ann.points.forEach((pt, i) => {
        const x = pt.x * cssW;
        const y = pt.y * cssH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (ann.id === selectedAnnId && ann.points.length) {
        ctx.globalAlpha = 1;
        const xs = ann.points.map((p) => p.x * cssW);
        const ys = ann.points.map((p) => p.y * cssH);
        const minX = Math.min(...xs) - 6;
        const minY = Math.min(...ys) - 6;
        ctx.strokeStyle = '#3b638f';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(minX, minY, Math.max(...xs) - minX + 6, Math.max(...ys) - minY + 6);
      }
    } else if (ann.type === 'rect') {
      ctx.fillStyle = ann.fill ? ann.color : 'transparent';
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = 2 * zoom;
      const x = ann.nx * cssW;
      const y = ann.ny * cssH;
      const w = ann.nw * cssW;
      const h = ann.nh * cssH;
      if (ann.fill) ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      if (ann.id === selectedAnnId) {
        ctx.strokeStyle = '#3b638f';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(Math.min(x, x + w) - 4, Math.min(y, y + h) - 4, Math.abs(w) + 8, Math.abs(h) + 8);
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

function PdfPageCard({
  doc,
  meta,
  pageNum,
  totalPages,
  zoom,
  pdfBytes,
  shouldRender,
  list,
  selectedAnnId,
  tool,
  registerEl,
  onPointerDown,
  onPointerMove,
  onPointerUp
}) {
  const [boxSize, setBoxSize] = useState({ width: Math.round(595 * zoom), height: Math.round(842 * zoom) });
  const [pageHasText, setPageHasText] = useState(null);
  const baseCanvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const renderTaskRef = useRef(null);
  const textLayerTaskRef = useRef(null);

  useEffect(() => {
    const clearSelecting = () => {
      textLayerRef.current?.classList.remove('selecting');
    };
    window.addEventListener('pointerup', clearSelecting);
    window.addEventListener('pointercancel', clearSelecting);
    window.addEventListener('blur', clearSelecting);
    return () => {
      window.removeEventListener('pointerup', clearSelecting);
      window.removeEventListener('pointercancel', clearSelecting);
      window.removeEventListener('blur', clearSelecting);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cancelTextLayer = () => {
      if (textLayerTaskRef.current) {
        try {
          textLayerTaskRef.current.cancel();
        } catch {
          // Ignore cancel
        }
        textLayerTaskRef.current = null;
      }
    };

    const measureAndRender = async () => {
      if (!doc || !meta) return;
      const page = await doc.getPage(meta.origIndex + 1);
      if (cancelled) return;

      const cssViewport = page.getViewport({ scale: zoom, rotation: (page.rotate + meta.rotation) % 360 });
      const cssW = Math.max(1, Math.floor(cssViewport.width));
      const cssH = Math.max(1, Math.floor(cssViewport.height));
      setBoxSize({ width: cssW, height: cssH });

      const canvas = baseCanvasRef.current;
      const overlay = overlayCanvasRef.current;
      const textLayerEl = textLayerRef.current;
      if (!canvas || !overlay) return;

      if (!shouldRender) {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // Ignore cancel
          }
        }
        cancelTextLayer();
        textLayerEl?.replaceChildren();
        canvas.width = 0;
        canvas.height = 0;
        overlay.width = 0;
        overlay.height = 0;
        return;
      }

      const outputScale = getHdScale(cssW);

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancel
        }
      }
      cancelTextLayer();

      canvas.width = Math.max(1, Math.floor(cssViewport.width * outputScale));
      canvas.height = Math.max(1, Math.floor(cssViewport.height * outputScale));
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;

      overlay.width = canvas.width;
      overlay.height = canvas.height;
      overlay.style.width = `${cssW}px`;
      overlay.style.height = `${cssH}px`;

      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const task = page.render({
        canvasContext: ctx,
        viewport: cssViewport,
        transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null
      });
      renderTaskRef.current = task;

      let tl = null;
      let textPromise = Promise.resolve();
      if (textLayerEl) {
        textLayerEl.replaceChildren();
        textLayerEl.style.setProperty('--scale-factor', String(cssViewport.scale));
        textLayerEl.style.setProperty('--total-scale-factor', String(cssViewport.scale));
        tl = new pdfjsLib.TextLayer({
          textContentSource: page.streamTextContent(),
          container: textLayerEl,
          viewport: cssViewport
        });
        textLayerTaskRef.current = tl;
        textPromise = tl.render().then(() => {
          if (cancelled || !textLayerRef.current) return;
          normalizeTextLayerOrder(textLayerRef.current);
          const hasText = (tl.textContentItemsStr || []).some((s) => s && s.trim().length > 0);
          setPageHasText(hasText);
        });
      }

      try {
        await Promise.all([task.promise, textPromise]);
        if (!cancelled) {
          drawPageAnnotations(overlay, list, zoom, outputScale, selectedAnnId);
        }
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && err?.name !== 'AbortException') {
          // Ignore fast-scroll cancellation
        }
      }
    };

    measureAndRender();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancel
        }
      }
      cancelTextLayer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, meta.origIndex, meta.rotation, zoom, pdfBytes, shouldRender]);

  useEffect(() => {
    if (!shouldRender) return;
    drawPageAnnotations(overlayCanvasRef.current, list, zoom, getHdScale(boxSize.width), selectedAnnId);
  }, [list, selectedAnnId, zoom, shouldRender, boxSize]);

  return (
    <div
      className="pdf-page-slot"
      data-page-num={pageNum}
      ref={(el) => registerEl(pageNum, el)}
    >
      <div className="pdf-page-badge">
        Page {pageNum} of {totalPages}
        {pageHasText === false ? ' • Image-only page (no selectable text)' : ''}
      </div>
      <div
        className="pdf-stage-wrap"
        style={{ width: boxSize.width, height: boxSize.height, '--scale-factor': zoom }}
      >
        <canvas ref={baseCanvasRef} style={{ display: 'block' }} />
        <canvas
          ref={overlayCanvasRef}
          onPointerDown={(e) => onPointerDown(pageNum, e, overlayCanvasRef.current)}
          onPointerMove={(e) => onPointerMove(e)}
          onPointerUp={onPointerUp}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: tool === 'copy' ? 2 : 3,
            pointerEvents: tool === 'copy' ? 'none' : 'auto',
            cursor: tool === 'select' ? 'default' : 'crosshair',
            touchAction: tool === 'copy' || tool === 'select' ? 'pan-y pinch-zoom' : 'none'
          }}
        />
        <div
          ref={textLayerRef}
          className={`pdf-text-layer textLayer ${tool === 'copy' ? '' : 'is-disabled'}`}
          style={{ zIndex: tool === 'copy' ? 3 : 1 }}
          onMouseDown={(e) => {
            if (tool !== 'copy' || e.button !== 0 || e.detail > 1) return;
            e.preventDefault();
          }}
          onPointerDown={(e) => {
            if (tool !== 'copy') return;
            if (e.target !== e.currentTarget && !e.target.classList.contains('endOfContent')) {
              e.currentTarget.classList.add('selecting');
            }
          }}
        />
      </div>
    </div>
  );
}

export default function PdfStudio({
  incomingFile,
  onClearIncoming,
  backendOnline,
  onNotify,
  onRefreshVault,
  onOpenInDocs
}) {
  const [pdfBytes, setPdfBytes] = useState(null);
  const [fileName, setFileName] = useState('QuietSuite-Document.pdf');
  const [localId, setLocalId] = useState(null);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1.15);
  const [tool, setTool] = useState('copy'); // copy | select | text | pen | highlight | rect
  const [color, setColor] = useState('#ef4444');
  const [fontSize, setFontSize] = useState(18);
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [annotations, setAnnotations] = useState({}); // { [pageNum]: [ { id, type, ... } ] }
  const [selectedAnnId, setSelectedAnnId] = useState(null);
  const [pendingText, setPendingText] = useState('Approved by QuietSuite.all');
  const [pageOrder, setPageOrder] = useState([]); // [{ origIndex, rotation }]
  const [serverInspect, setServerInspect] = useState(null);
  const [busy, setBusy] = useState(false);
  const [visiblePages, setVisiblePages] = useState(() => new Set([1, 2, 3, 4]));
  const [selectedPdfText, setSelectedPdfText] = useState('');
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [autoCopy, setAutoCopy] = useState(true);

  const stageViewportRef = useRef(null);
  const pageElsRef = useRef({});
  const suppressScrollSyncUntilRef = useRef(0);
  const pdfDocRef = useRef(null);
  const drawingRef = useRef(null);
  const pointerDraggingSelRef = useRef(false);
  const dragSelRef = useRef(null);
  const lastSelectionRef = useRef('');
  const toolRef = useRef(tool);
  const autoCopyRef = useRef(autoCopy);

  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);

  useEffect(() => {
    autoCopyRef.current = autoCopy;
  }, [autoCopy]);

  useEffect(() => {
    const syncSelection = () => {
      if (pointerDraggingSelRef.current) return;
      const sel = window.getSelection();
      const root = stageViewportRef.current;
      if (!sel || sel.rangeCount === 0 || !root) {
        lastSelectionRef.current = '';
        setSelectedPdfText('');
        return;
      }
      const anchorInStage = sel.anchorNode && root.contains(sel.anchorNode);
      const focusInStage = sel.focusNode && root.contains(sel.focusNode);
      const text = anchorInStage || focusInStage ? sel.toString() : '';
      if (text.trim()) {
        lastSelectionRef.current = text;
        setSelectedPdfText(text);
      } else {
        lastSelectionRef.current = '';
        setSelectedPdfText('');
      }
    };

    const onPointerDownDoc = (e) => {
      const root = stageViewportRef.current;
      if (!root?.contains(e.target)) return;
      pointerDraggingSelRef.current = true;
      if (
        toolRef.current === 'copy' &&
        e.button === 0 &&
        e.detail <= 1 &&
        e.pointerType !== 'touch' &&
        e.target?.closest?.('.pdf-text-layer:not(.is-disabled)')
      ) {
        const anchor = findTextCaretAtPoint(root, e.clientX, e.clientY);
        if (anchor) {
          dragSelRef.current = { anchor, startX: e.clientX, startY: e.clientY, moved: false };
          const sel = window.getSelection();
          if (sel && typeof sel.setBaseAndExtent === 'function') {
            try {
              sel.setBaseAndExtent(anchor.node, anchor.offset, anchor.node, anchor.offset);
            } catch {
              // Ignore
            }
          }
        }
      }
    };

    const onPointerMoveDoc = (e) => {
      const drag = dragSelRef.current;
      const root = stageViewportRef.current;
      if (!drag || !root) return;
      if ((e.buttons & 1) === 0) return;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
        drag.moved = true;
      }
      const focus = findTextCaretAtPoint(root, e.clientX, e.clientY);
      if (!focus) return;
      const sel = window.getSelection();
      if (sel && typeof sel.setBaseAndExtent === 'function') {
        try {
          sel.setBaseAndExtent(drag.anchor.node, drag.anchor.offset, focus.node, focus.offset);
        } catch {
          // Ignore detached node edge case during zoom
        }
      }
    };

    const onPointerEndDoc = () => {
      const hadCustomDrag = Boolean(dragSelRef.current?.moved);
      dragSelRef.current = null;
      if (pointerDraggingSelRef.current) {
        pointerDraggingSelRef.current = false;
        requestAnimationFrame(async () => {
          syncSelection();
          if (hadCustomDrag && autoCopyRef.current && toolRef.current === 'copy') {
            const text = window.getSelection()?.toString() || '';
            if (text.trim()) {
              const ok = await copyStringToClipboard(text);
              if (ok) {
                setCopiedFeedback(true);
                setTimeout(() => setCopiedFeedback(false), 1600);
                onNotify(`Auto-copied ${text.trim().length} characters`);
              }
            }
          }
        });
      } else {
        requestAnimationFrame(syncSelection);
      }
    };
    const onNativeCopy = () => {
      const text = window.getSelection()?.toString() || '';
      if (text.trim() && stageViewportRef.current?.contains(window.getSelection()?.anchorNode)) {
        setCopiedFeedback(true);
        setTimeout(() => setCopiedFeedback(false), 1600);
        onNotify(`Copied ${text.trim().length} characters`);
      }
    };

    document.addEventListener('pointerdown', onPointerDownDoc);
    window.addEventListener('pointermove', onPointerMoveDoc);
    window.addEventListener('pointerup', onPointerEndDoc);
    window.addEventListener('keyup', onPointerEndDoc);
    window.addEventListener('touchend', onPointerEndDoc);
    document.addEventListener('selectionchange', syncSelection);
    document.addEventListener('copy', onNativeCopy);
    return () => {
      document.removeEventListener('pointerdown', onPointerDownDoc);
      window.removeEventListener('pointermove', onPointerMoveDoc);
      window.removeEventListener('pointerup', onPointerEndDoc);
      window.removeEventListener('keyup', onPointerEndDoc);
      window.removeEventListener('touchend', onPointerEndDoc);
      document.removeEventListener('selectionchange', syncSelection);
      document.removeEventListener('copy', onNativeCopy);
    };
  }, [onNotify]);

  const handleCopyPdfText = async () => {
    const liveSel = window.getSelection()?.toString() || '';
    const candidate = liveSel.trim() ? liveSel : lastSelectionRef.current;
    if (candidate.trim()) {
      const ok = await copyStringToClipboard(candidate);
      if (ok) {
        setCopiedFeedback(true);
        setTimeout(() => setCopiedFeedback(false), 1600);
        onNotify(`Copied ${candidate.trim().length} characters`);
      } else {
        onNotify('Clipboard blocked — press Ctrl+C to copy');
      }
      return;
    }

    const meta = pageOrder[currentPage - 1];
    const pageText = await extractPageText(pdfDocRef.current, meta?.origIndex);
    if (!pageText.trim()) {
      onNotify('This PDF page is image-only (no selectable text). Re-convert .docx in Convert -> Word / Doc -> PDF.');
      return;
    }
    const ok = await copyStringToClipboard(pageText);
    if (ok) {
      setCopiedFeedback(true);
      setTimeout(() => setCopiedFeedback(false), 1600);
      onNotify(`Copied all text from Page ${currentPage} (${pageText.length} chars)`);
    } else {
      onNotify('Clipboard blocked — select text and press Ctrl+C');
    }
  };

  const loadPdfFromBytes = async (bytes, name, existingId = null) => {
    try {
      const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
      const loadingTask = pdfjsLib.getDocument({ data: copy.slice() });
      const doc = await loadingTask.promise;
      pdfDocRef.current = doc;
      setPdfBytes(copy);
      setFileName(name || 'document.pdf');
      setLocalId(existingId);
      setPageCount(doc.numPages);
      setPageOrder(
        Array.from({ length: doc.numPages }, (_, idx) => ({
          origIndex: idx,
          rotation: 0
        }))
      );
      setCurrentPage(1);
      setVisiblePages(new Set([1, 2, 3, 4]));
      setTool('copy');
      setSelectedPdfText('');
      lastSelectionRef.current = '';
      setAnnotations({});
      setSelectedAnnId(null);
      setServerInspect(null);
      if (stageViewportRef.current) stageViewportRef.current.scrollTop = 0;
    } catch (err) {
      onNotify(`Failed to open PDF: ${err.message}`);
    }
  };

  const createBlankPdf = async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595.28, 841.89]);
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawText('QuietSuite.all PDF Canvas', {
      x: 54,
      y: 760,
      size: 22,
      font,
      color: rgb(0.12, 0.16, 0.25)
    });
    const subFont = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Click anywhere with the Text, Pen, Highlight, or Box tools to edit this page.', {
      x: 54,
      y: 730,
      size: 11,
      font: subFont,
      color: rgb(0.38, 0.44, 0.54)
    });
    const saved = await doc.save();
    await loadPdfFromBytes(saved, `Untitled-${Date.now().toString().slice(-4)}.pdf`);
    onNotify('Created blank A4 PDF');
  };

  useEffect(() => {
    if (incomingFile && incomingFile.kind === 'pdf') {
      if (incomingFile.bytes) {
        loadPdfFromBytes(incomingFile.bytes, incomingFile.name, incomingFile.localId || null);
      } else if (incomingFile.dataUrl) {
        loadPdfFromBytes(
          dataUrlToUint8Array(incomingFile.dataUrl),
          incomingFile.name,
          incomingFile.localId || null
        );
      } else if (incomingFile.blank) {
        createBlankPdf();
      }
      onClearIncoming?.();
    } else if (!pdfBytes) {
      createBlankPdf();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFile]);

  // Observe visible pages inside the continuous vertical scroll viewport
  useEffect(() => {
    const root = stageViewportRef.current;
    if (!root || pageOrder.length === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const pNum = Number(entry.target.getAttribute('data-page-num'));
            if (!pNum) continue;
            if (entry.isIntersecting) {
              if (!next.has(pNum)) {
                next.add(pNum);
                changed = true;
              }
            } else if (next.has(pNum)) {
              next.delete(pNum);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root, rootMargin: '900px 0px', threshold: 0.01 }
    );

    Object.values(pageElsRef.current).forEach((el) => {
      if (el) io.observe(el);
    });

    return () => io.disconnect();
  }, [pageOrder, zoom, pdfBytes]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (!selectedAnnId) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelectedAnnotation();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAnnId, currentPage]);

  const registerPageEl = (pageNum, el) => {
    if (el) pageElsRef.current[pageNum] = el;
    else delete pageElsRef.current[pageNum];
  };

  const scrollToPage = (pageNum) => {
    suppressScrollSyncUntilRef.current = Date.now() + 500;
    setCurrentPage(pageNum);
    setVisiblePages((prev) => {
      const next = new Set(prev);
      next.add(pageNum);
      if (pageNum > 1) next.add(pageNum - 1);
      if (pageNum < pageOrder.length) next.add(pageNum + 1);
      return next;
    });
    pageElsRef.current[pageNum]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleStageScroll = () => {
    if (Date.now() < suppressScrollSyncUntilRef.current) return;
    const root = stageViewportRef.current;
    if (!root) return;
    const midY = root.scrollTop + root.clientHeight * 0.42;
    let bestPage = currentPage;
    let bestDist = Infinity;
    for (let i = 1; i <= pageOrder.length; i++) {
      const el = pageElsRef.current[i];
      if (!el) continue;
      const center = el.offsetTop + el.offsetHeight * 0.5;
      const dist = Math.abs(center - midY);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = i;
      }
    }
    if (bestPage !== currentPage) setCurrentPage(bestPage);
  };

  const getNormCoords = (e, canvasEl) => {
    const rect = canvasEl.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
    };
  };

  const handlePointerDown = (pageNum, e, canvasEl) => {
    if (!canvasEl) return;
    if (pageNum !== currentPage) setCurrentPage(pageNum);
    const pt = getNormCoords(e, canvasEl);

    if (tool === 'text') {
      const id = `ann-${Date.now()}`;
      const nextAnn = {
        id,
        type: 'text',
        nx: pt.x,
        ny: pt.y,
        text: pendingText || 'Text',
        fontSize,
        color
      };
      setAnnotations((prev) => ({
        ...prev,
        [pageNum]: [...(prev[pageNum] || []), nextAnn]
      }));
      setSelectedAnnId(id);
      return;
    }

    if (tool === 'pen' || tool === 'highlight') {
      const id = `ann-${Date.now()}`;
      drawingRef.current = {
        id,
        pageNum,
        canvasEl,
        type: tool === 'highlight' ? 'highlight' : 'path',
        color: tool === 'highlight' ? '#facc15' : color,
        width: strokeWidth,
        points: [pt]
      };
      setAnnotations((prev) => ({
        ...prev,
        [pageNum]: [...(prev[pageNum] || []), drawingRef.current]
      }));
      return;
    }

    if (tool === 'rect') {
      const id = `ann-${Date.now()}`;
      drawingRef.current = {
        id,
        pageNum,
        canvasEl,
        type: 'rect',
        nx: pt.x,
        ny: pt.y,
        nw: 0,
        nh: 0,
        color,
        fill: true
      };
      setAnnotations((prev) => ({
        ...prev,
        [pageNum]: [...(prev[pageNum] || []), drawingRef.current]
      }));
      return;
    }

    if (tool === 'select') {
      const list = annotations[pageNum] || [];
      const hit = [...list].reverse().find((ann) => {
        if (ann.type === 'text') {
          return pt.x >= ann.nx - 0.02 && pt.x <= ann.nx + 0.3 && pt.y >= ann.ny - 0.06 && pt.y <= ann.ny + 0.02;
        }
        if (ann.type === 'rect') {
          const minX = Math.min(ann.nx, ann.nx + ann.nw);
          const maxX = Math.max(ann.nx, ann.nx + ann.nw);
          const minY = Math.min(ann.ny, ann.ny + ann.nh);
          const maxY = Math.max(ann.ny, ann.ny + ann.nh);
          return pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
        }
        if ((ann.type === 'path' || ann.type === 'highlight') && ann.points?.length) {
          const xs = ann.points.map((p) => p.x);
          const ys = ann.points.map((p) => p.y);
          return (
            pt.x >= Math.min(...xs) - 0.02 &&
            pt.x <= Math.max(...xs) + 0.02 &&
            pt.y >= Math.min(...ys) - 0.02 &&
            pt.y <= Math.max(...ys) + 0.02
          );
        }
        return false;
      });
      setSelectedAnnId(hit ? hit.id : null);
      if (hit) {
        drawingRef.current = {
          pageNum,
          canvasEl,
          draggingId: hit.id,
          startPt: pt,
          origX: hit.nx,
          origY: hit.ny,
          origPoints: hit.points ? hit.points.map((p) => ({ ...p })) : null
        };
      }
    }
  };

  const handlePointerMove = (e) => {
    const active = drawingRef.current;
    if (!active || !active.canvasEl) return;
    const targetPage = active.pageNum || currentPage;
    const pt = getNormCoords(e, active.canvasEl);

    if (active.draggingId) {
      const dx = pt.x - active.startPt.x;
      const dy = pt.y - active.startPt.y;
      setAnnotations((prev) => ({
        ...prev,
        [targetPage]: (prev[targetPage] || []).map((a) => {
          if (a.id !== active.draggingId) return a;
          if (active.origPoints) {
            return { ...a, points: active.origPoints.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
          }
          return { ...a, nx: active.origX + dx, ny: active.origY + dy };
        })
      }));
      return;
    }

    if (active.type === 'path' || active.type === 'highlight') {
      active.points = [...active.points, pt];
      setAnnotations((prev) => ({
        ...prev,
        [targetPage]: (prev[targetPage] || []).map((a) => (a.id === active.id ? { ...active } : a))
      }));
    } else if (active.type === 'rect') {
      active.nw = pt.x - active.nx;
      active.nh = pt.y - active.ny;
      setAnnotations((prev) => ({
        ...prev,
        [targetPage]: (prev[targetPage] || []).map((a) => (a.id === active.id ? { ...active } : a))
      }));
    }
  };

  const handlePointerUp = () => {
    drawingRef.current = null;
  };

  const buildFlattenedPdfBytes = async () => {
    if (!pdfBytes) return null;
    const srcDoc = await PDFDocument.load(pdfBytes);
    const outDoc = await PDFDocument.create();
    const font = await outDoc.embedFont(StandardFonts.HelveticaBold);

    const indices = pageOrder.map((p) => p.origIndex);
    const copiedPages = await outDoc.copyPages(srcDoc, indices);

    copiedPages.forEach((page, i) => {
      const meta = pageOrder[i];
      if (meta.rotation) {
        const existingRot = page.getRotation().angle;
        page.setRotation(degrees((existingRot + meta.rotation) % 360));
      }
      outDoc.addPage(page);

      const pageNum = i + 1;
      const list = annotations[pageNum] || [];
      const { width, height } = page.getSize();

      for (const ann of list) {
        const c = hexToRgbTuple(ann.color || '#ef4444');
        if (ann.type === 'text') {
          page.drawText(ann.text, {
            x: ann.nx * width,
            y: height - ann.ny * height,
            size: ann.fontSize || 16,
            font,
            color: c
          });
        } else if (ann.type === 'rect') {
          const leftNorm = Math.min(ann.nx, ann.nx + ann.nw);
          const rightNorm = Math.max(ann.nx, ann.nx + ann.nw);
          const topNorm = Math.min(ann.ny, ann.ny + ann.nh);
          const bottomNorm = Math.max(ann.ny, ann.ny + ann.nh);
          page.drawRectangle({
            x: leftNorm * width,
            y: height - bottomNorm * height,
            width: (rightNorm - leftNorm) * width,
            height: (bottomNorm - topNorm) * height,
            color: ann.fill ? c : undefined,
            borderColor: c,
            borderWidth: 1.5
          });
        } else if ((ann.type === 'path' || ann.type === 'highlight') && ann.points.length > 1) {
          for (let k = 1; k < ann.points.length; k++) {
            const p1 = ann.points[k - 1];
            const p2 = ann.points[k];
            page.drawLine({
              start: { x: p1.x * width, y: height - p1.y * height },
              end: { x: p2.x * width, y: height - p2.y * height },
              thickness: ann.type === 'highlight' ? (ann.width || 3) * 3.5 : ann.width || 2,
              color: c,
              opacity: ann.type === 'highlight' ? 0.35 : 1
            });
          }
        }
      }
    });

    return outDoc.save();
  };

  const handleUploadPdf = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    await loadPdfFromBytes(new Uint8Array(buf), file.name);
    onNotify(`Loaded ${file.name}`);
    e.target.value = '';
  };

  const handleMergeAnother = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !pdfBytes) return;
    setBusy(true);
    try {
      const currentFlattened = await buildFlattenedPdfBytes();
      const extraBytes = new Uint8Array(await file.arrayBuffer());

      if (backendOnline) {
        const mergedBuf = await mergePdfsOnServer([
          new Blob([currentFlattened], { type: 'application/pdf' }),
          new Blob([extraBytes], { type: 'application/pdf' })
        ]);
        await loadPdfFromBytes(new Uint8Array(mergedBuf), fileName);
        onNotify(`Merged with ${file.name} via Spring Boot PDFBox API`);
      } else {
        const docA = await PDFDocument.load(currentFlattened);
        const docB = await PDFDocument.load(extraBytes);
        const copied = await docA.copyPages(docB, docB.getPageIndices());
        copied.forEach((p) => docA.addPage(p));
        const merged = await docA.save();
        await loadPdfFromBytes(merged, fileName);
        onNotify(`Merged with ${file.name} offline via pdf-lib`);
      }
    } catch (err) {
      onNotify(`Merge failed: ${err.message}`);
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleExportPdf = async () => {
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      triggerDownload(new Blob([bytes], { type: 'application/pdf' }), fileName);
      const saved = await saveLocalFile({
        id: localId,
        name: fileName,
        category: 'PDF',
        mimeType: 'application/pdf',
        dataUrl: arrayBufferToDataUrl(bytes.buffer, 'application/pdf'),
        sizeBytes: bytes.length
      });
      setLocalId(saved.id);
      await onRefreshVault?.();
      onNotify(`Exported & auto-saved ${fileName}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportToWord = async () => {
    if (!pdfBytes) return;
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      const out = await convertPdfToWord(bytes, fileName, backendOnline);
      triggerDownload(out.blob, out.docxName);
      onNotify(`Converted & exported ${out.docxName}`);
    } catch (err) {
      onNotify(`PDF → Word failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleEditTextInDocWriter = async () => {
    if (!pdfBytes || !onOpenInDocs) return;
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      const out = await convertPdfToWord(bytes, fileName, backendOnline);
      onOpenInDocs({ name: out.docxName, html: out.htmlPreview });
      onNotify(`Opened ${fileName} as editable text document`);
    } catch (err) {
      onNotify(`Could not open PDF text in Doc Writer: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportToImages = async () => {
    if (!pdfBytes) return;
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      const pages = await convertPdfToImages(bytes, 'image/png', 'high', backendOnline);
      const base = fileName.replace(/\.pdf$/i, '');
      pages.forEach((p) => triggerDownload(p.dataUrl, `${base}-page-${p.page}.png`));
      onNotify(`Exported ${pages.length} high-DPI PNG image(s)`);
    } catch (err) {
      onNotify(`PDF → Image failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLocal = async () => {
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      const dataUrl = arrayBufferToDataUrl(bytes.buffer, 'application/pdf');
      const saved = await saveLocalFile({
        id: localId,
        name: fileName,
        category: 'PDF',
        mimeType: 'application/pdf',
        dataUrl,
        sizeBytes: bytes.length
      });
      setLocalId(saved.id);
      await loadPdfFromBytes(bytes, fileName, saved.id);
      await onRefreshVault?.();
      onNotify('Saved PDF to Offline IndexedDB Vault');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncServer = async () => {
    if (!backendOnline) {
      onNotify('Spring Boot backend is offline. Saved locally instead.');
      return handleSaveLocal();
    }
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const serverMeta = await uploadBlobToServer(blob, fileName, 'PDF', ['pdf-studio']);
      const dataUrl = arrayBufferToDataUrl(bytes.buffer, 'application/pdf');
      const savedLocal = await saveLocalFile({
        id: localId,
        name: fileName,
        category: 'PDF',
        mimeType: 'application/pdf',
        dataUrl,
        sizeBytes: bytes.length,
        syncedServerId: serverMeta.id
      });
      setLocalId(savedLocal.id);
      await loadPdfFromBytes(bytes, fileName, savedLocal.id);
      await onRefreshVault?.();
      onNotify(`Synced "${fileName}" to Spring Boot REST API`);
    } catch (err) {
      onNotify(`Sync error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleInspectServer = async () => {
    if (!backendOnline || !pdfBytes) {
      onNotify('Connect Spring Boot backend to use server PDFBox inspector');
      return;
    }
    setBusy(true);
    try {
      const bytes = await buildFlattenedPdfBytes();
      const info = await inspectPdfOnServer(new Blob([bytes], { type: 'application/pdf' }), fileName);
      setServerInspect(info);
      onNotify('Inspected PDF via Apache PDFBox REST API');
    } catch (err) {
      onNotify(`Inspect failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const rotateCurrentPage = () => {
    setPageOrder((prev) =>
      prev.map((p, idx) => (idx === currentPage - 1 ? { ...p, rotation: (p.rotation + 90) % 360 } : p))
    );
  };

  const handleDeleteSelectedAnnotation = () => {
    if (!selectedAnnId) {
      onNotify('Select an annotation first with the Select tool');
      return;
    }
    setAnnotations((prev) => ({
      ...prev,
      [currentPage]: (prev[currentPage] || []).filter((a) => a.id !== selectedAnnId)
    }));
    setSelectedAnnId(null);
    onNotify('Deleted selected annotation');
  };

  const movePage = (dir) => {
    const idx = currentPage - 1;
    const target = idx + dir;
    if (target < 0 || target >= pageOrder.length) return;
    const next = [...pageOrder];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setPageOrder(next);
    setAnnotations((prev) => {
      const copy = { ...prev };
      const a = copy[idx + 1] || [];
      const b = copy[target + 1] || [];
      copy[idx + 1] = b;
      copy[target + 1] = a;
      return copy;
    });
    setCurrentPage(target + 1);
  };

  const deleteCurrentPage = () => {
    if (pageOrder.length <= 1) {
      onNotify('Cannot delete the only page');
      return;
    }
    const deletedPageNum = currentPage;
    const next = pageOrder.filter((_, idx) => idx !== deletedPageNum - 1);
    setPageOrder(next);
    setAnnotations((prev) => {
      const rebuilt = {};
      Object.entries(prev).forEach(([k, val]) => {
        const num = Number(k);
        if (num < deletedPageNum) rebuilt[num] = val;
        else if (num > deletedPageNum) rebuilt[num - 1] = val;
      });
      return rebuilt;
    });
    setSelectedAnnId(null);
    setCurrentPage(Math.max(1, Math.min(deletedPageNum, next.length)));
    onNotify(`Deleted page ${deletedPageNum}`);
  };

  const addBlankPage = async () => {
    const currentFlattened = await buildFlattenedPdfBytes();
    const doc = await PDFDocument.load(currentFlattened);
    doc.addPage([595.28, 841.89]);
    const saved = await doc.save();
    await loadPdfFromBytes(saved, fileName, localId);
    setCurrentPage(doc.getPageCount());
    onNotify('Added new blank page');
  };

  return (
    <div className="workbench">
      {/* Top Toolbar */}
      <div className="workbench-toolbar">
        <div className="toolbar-group">
          <input
            className="studio-input"
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            style={{ width: 190, fontWeight: 600 }}
          />
          <button className="btn" onClick={createBlankPdf} title="New Blank PDF">
            <FilePlus2 size={14} /> New
          </button>
          <label className="btn">
            <Upload size={14} /> Open PDF
            <input type="file" accept=".pdf" style={{ display: 'none' }} onChange={handleUploadPdf} />
          </label>
          <label className="btn">
            <Layers size={14} /> Merge PDF
            <input type="file" accept=".pdf" style={{ display: 'none' }} onChange={handleMergeAnother} />
          </label>
        </div>

        <div className="toolbar-group">
          <button
            className={`btn btn-icon ${tool === 'copy' ? 'active-tool' : ''}`}
            onClick={() => setTool('copy')}
            title="Select & Copy Text"
          >
            <TextSelect size={15} />
          </button>
          <button
            className="btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCopyPdfText}
            title="Copy selected text (or copy current page text)"
            style={{ padding: '6px 10px', fontSize: 12 }}
          >
            {copiedFeedback ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedFeedback ? 'Copied' : selectedPdfText.trim() ? 'Copy Selected' : 'Copy Page'}</span>
          </button>
          <button
            className={`btn ${autoCopy ? 'active-tool' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setAutoCopy((v) => !v)}
            title="Automatically copy text when finishing a drag selection"
            style={{ padding: '6px 9px', fontSize: 11.5 }}
          >
            <span>Auto-Copy</span>
          </button>
          {onOpenInDocs && (
            <button
              className="btn"
              disabled={busy || !pdfBytes}
              onClick={handleEditTextInDocWriter}
              title="Convert & edit all PDF text freely in Doc Writer"
              style={{ padding: '6px 10px', fontSize: 12 }}
            >
              <FileEdit size={14} />
              <span>Edit Text</span>
            </button>
          )}
          <button
            className={`btn btn-icon ${tool === 'select' ? 'active-tool' : ''}`}
            onClick={() => setTool('select')}
            title="Select & Move"
          >
            <MousePointer size={15} />
          </button>
          <button
            className={`btn btn-icon ${tool === 'text' ? 'active-tool' : ''}`}
            onClick={() => setTool('text')}
            title="Add Text"
          >
            <Type size={15} />
          </button>
          <button
            className={`btn btn-icon ${tool === 'pen' ? 'active-tool' : ''}`}
            onClick={() => setTool('pen')}
            title="Freehand Pen / Signature"
          >
            <PenTool size={15} />
          </button>
          <button
            className={`btn btn-icon ${tool === 'highlight' ? 'active-tool' : ''}`}
            onClick={() => setTool('highlight')}
            title="Highlighter"
          >
            <Highlighter size={15} />
          </button>
          <button
            className={`btn btn-icon ${tool === 'rect' ? 'active-tool' : ''}`}
            onClick={() => setTool('rect')}
            title="Box / Redact"
          >
            <Square size={15} />
          </button>
          <button
            className="btn btn-icon btn-danger"
            disabled={!selectedAnnId}
            onClick={handleDeleteSelectedAnnotation}
            title="Delete Selected Annotation (Del)"
          >
            <Trash2 size={15} />
          </button>
          <button
            className="btn btn-icon"
            onClick={() => {
              setAnnotations((prev) => ({
                ...prev,
                [currentPage]: []
              }));
              setSelectedAnnId(null);
              onNotify(`Cleared annotations on page ${currentPage}`);
            }}
            title="Clear All Annotations on Page"
          >
            <Eraser size={15} />
          </button>
        </div>

        <div className="toolbar-group">
          <button className="btn btn-icon" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}>
            <ZoomOut size={15} />
          </button>
          <span style={{ fontSize: 12, fontWeight: 600, minWidth: 44, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button className="btn btn-icon" onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.15).toFixed(2)))}>
            <ZoomIn size={15} />
          </button>
          <div className="toolbar-divider" />
          <button className="btn" disabled={busy} onClick={handleSaveLocal}>
            <Save size={14} /> Save
          </button>
          <button className="btn btn-prism" disabled={busy} onClick={handleExportPdf}>
            <Download size={14} /> Export PDF
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="workbench-body">
        {/* Pages Rail */}
        <aside className="side-pane">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 className="pane-title">Pages ({pageOrder.length})</h4>
            <button className="btn" style={{ padding: '4px 8px', fontSize: 11 }} onClick={addBlankPage}>
              + Page
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {pageOrder.map((p, idx) => (
              <div
                key={`${p.origIndex}-${idx}`}
                className={`pdf-thumb-item ${currentPage === idx + 1 ? 'active' : ''}`}
                onClick={() => scrollToPage(idx + 1)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700 }}>
                  <span>Page {idx + 1}</span>
                  <span style={{ color: 'var(--text-muted)' }}>{p.rotation}°</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  {(annotations[idx + 1] || []).length} annotations
                </div>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <button className="btn" onClick={rotateCurrentPage}>
              <RotateCw size={13} /> Rotate
            </button>
            <button className="btn btn-danger" onClick={deleteCurrentPage}>
              <Trash2 size={13} /> Delete
            </button>
            <button className="btn" onClick={() => movePage(-1)}>
              <ArrowUp size={13} /> Up
            </button>
            <button className="btn" onClick={() => movePage(1)}>
              <ArrowDown size={13} /> Down
            </button>
          </div>
        </aside>

        {/* PDF Stage (HD Continuous Vertical Scroll) */}
        <main
          ref={stageViewportRef}
          onScroll={handleStageScroll}
          className="stage-viewport pdf-continuous"
        >
          {selectedPdfText.trim() ? (
            <div className="pdf-copy-floating">
              <button
                type="button"
                className="pdf-copy-floating-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleCopyPdfText}
              >
                {copiedFeedback ? <Check size={13} /> : <Copy size={13} />}
                <span>
                  {copiedFeedback
                    ? 'Copied!'
                    : `Copy Selected (${selectedPdfText.trim().length} chars)`}
                </span>
              </button>
            </div>
          ) : null}
          <div className="pdf-continuous-stack">
            {pageOrder.map((meta, idx) => {
              const pNum = idx + 1;
              return (
                <PdfPageCard
                  key={`${meta.origIndex}-${idx}`}
                  doc={pdfDocRef.current}
                  meta={meta}
                  pageNum={pNum}
                  totalPages={pageOrder.length}
                  zoom={zoom}
                  pdfBytes={pdfBytes}
                  shouldRender={visiblePages.has(pNum) || pNum === currentPage}
                  list={annotations[pNum] || []}
                  selectedAnnId={selectedAnnId}
                  tool={tool}
                  registerEl={registerPageEl}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                />
              );
            })}
          </div>
        </main>

        {/* Right Properties & PDFBox API Panel */}
        <aside className="side-pane">
          <h4 className="pane-title">Tool Properties</h4>

          <div className="slider-row">
            <span className="slider-label">
              <span>Ink / Text Color</span>
              <code>{color}</code>
            </span>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              style={{ width: '100%', height: 34, border: 'none', background: 'transparent', cursor: 'pointer' }}
            />
          </div>

          <div className="slider-row">
            <span className="slider-label">
              <span>Text Label (Click page to place)</span>
            </span>
            <input
              className="studio-input"
              value={pendingText}
              onChange={(e) => setPendingText(e.target.value)}
              placeholder="Enter text to stamp..."
            />
          </div>

          <div className="slider-row">
            <span className="slider-label">
              <span>Font Size</span>
              <span>{fontSize}px</span>
            </span>
            <input
              type="range"
              min="10"
              max="48"
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
            />
          </div>

          <div className="slider-row">
            <span className="slider-label">
              <span>Stroke Width</span>
              <span>{strokeWidth}px</span>
            </span>
            <input
              type="range"
              min="1"
              max="14"
              value={strokeWidth}
              onChange={(e) => setStrokeWidth(Number(e.target.value))}
            />
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h4 className="pane-title">Convert Formats</h4>
            {onOpenInDocs && (
              <button className="btn" style={{ width: '100%' }} onClick={handleEditTextInDocWriter} disabled={busy}>
                <FileEdit size={14} /> Edit Text in Doc Writer
              </button>
            )}
            <button className="btn" style={{ width: '100%' }} onClick={handleExportToWord} disabled={busy}>
              <FileEdit size={14} /> Export as Word (.docx)
            </button>
            <button className="btn" style={{ width: '100%' }} onClick={handleExportToImages} disabled={busy}>
              <ImageIcon size={14} /> Export Pages as Images (.png)
            </button>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            <h4 className="pane-title" style={{ marginBottom: 8 }}>
              Spring Boot PDFBox API
            </h4>
            <button className="btn" style={{ width: '100%' }} onClick={handleInspectServer} disabled={busy}>
              <Info size={14} /> Inspect PDF on Server
            </button>
            {serverInspect && (
              <div
                style={{
                  marginTop: 10,
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-surface)',
                  fontSize: 11.5,
                  lineHeight: 1.5
                }}
              >
                <div>
                  <strong>Pages:</strong> {serverInspect.pageCount}
                </div>
                {serverInspect.title && (
                  <div>
                    <strong>Title:</strong> {serverInspect.title}
                  </div>
                )}
                <div>
                  <strong>Size:</strong>{' '}
                  {serverInspect.pages?.[0]
                    ? `${Math.round(serverInspect.pages[0].width)}×${Math.round(serverInspect.pages[0].height)} pt`
                    : '—'}
                </div>
              </div>
            )}
          </div>

          <div style={{ marginTop: 'auto', paddingTop: 8 }}>
            <OfflineTrustCard compact />
          </div>
        </aside>
      </div>
    </div>
  );
}
