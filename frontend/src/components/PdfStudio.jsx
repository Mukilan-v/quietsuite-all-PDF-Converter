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

export default function PdfStudio({
  incomingFile,
  onClearIncoming,
  backendOnline,
  onNotify,
  onRefreshVault
}) {
  const [pdfBytes, setPdfBytes] = useState(null);
  const [fileName, setFileName] = useState('QuietSuite-Document.pdf');
  const [localId, setLocalId] = useState(null);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1.15);
  const [tool, setTool] = useState('select'); // select | text | pen | highlight | rect
  const [color, setColor] = useState('#ef4444');
  const [fontSize, setFontSize] = useState(18);
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [annotations, setAnnotations] = useState({}); // { [pageNum]: [ { id, type, ... } ] }
  const [selectedAnnId, setSelectedAnnId] = useState(null);
  const [pendingText, setPendingText] = useState('Approved by QuietSuite.all');
  const [pageOrder, setPageOrder] = useState([]); // [{ origIndex, rotation }]
  const [serverInspect, setServerInspect] = useState(null);
  const [busy, setBusy] = useState(false);

  const baseCanvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const pdfDocRef = useRef(null);
  const drawingRef = useRef(null);
  const renderTaskRef = useRef(null);

  const loadPdfFromBytes = async (bytes, name, existingId = null) => {
    try {
      const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
      const loadingTask = pdfjsLib.getDocument({ data: copy });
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
      setAnnotations({});
      setSelectedAnnId(null);
      setServerInspect(null);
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

  // Render active page whenever page, zoom, or pageOrder changes
  useEffect(() => {
    let cancelled = false;
    const renderActivePage = async () => {
      const doc = pdfDocRef.current;
      const canvas = baseCanvasRef.current;
      const overlay = overlayCanvasRef.current;
      if (!doc || !canvas || !overlay || pageOrder.length === 0) return;

      const meta = pageOrder[currentPage - 1];
      if (!meta) return;

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore already completed task
        }
      }

      const page = await doc.getPage(meta.origIndex + 1);
      if (cancelled) return;
      const viewport = page.getViewport({ scale: zoom, rotation: (page.rotate + meta.rotation) % 360 });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      overlay.width = viewport.width;
      overlay.height = viewport.height;

      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const task = page.render({ canvasContext: ctx, viewport });
      renderTaskRef.current = task;
      try {
        await task.promise;
        if (!cancelled) drawAnnotationsOverlay();
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException') {
          // Ignore cancel errors on fast page switches
        }
      }
    };

    renderActivePage();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, zoom, pageOrder, pdfBytes]);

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

  useEffect(() => {
    drawAnnotationsOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotations, selectedAnnId, currentPage, zoom]);

  const drawAnnotationsOverlay = () => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const list = annotations[currentPage] || [];

    for (const ann of list) {
      ctx.save();
      if (ann.type === 'text') {
        const pxSize = ann.fontSize * zoom;
        ctx.font = `600 ${pxSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillStyle = ann.color;
        ctx.fillText(ann.text, ann.nx * overlay.width, ann.ny * overlay.height);
        if (ann.id === selectedAnnId) {
          const w = ctx.measureText(ann.text).width;
          ctx.strokeStyle = '#3b638f';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(
            ann.nx * overlay.width - 4,
            ann.ny * overlay.height - pxSize,
            w + 8,
            pxSize + 8
          );
        }
      } else if (ann.type === 'path' || ann.type === 'highlight') {
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = (ann.type === 'highlight' ? ann.width * 4 : ann.width) * zoom;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (ann.type === 'highlight') ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ann.points.forEach((pt, i) => {
          const x = pt.x * overlay.width;
          const y = pt.y * overlay.height;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        if (ann.id === selectedAnnId && ann.points.length) {
          ctx.globalAlpha = 1;
          const xs = ann.points.map((p) => p.x * overlay.width);
          const ys = ann.points.map((p) => p.y * overlay.height);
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
        const x = ann.nx * overlay.width;
        const y = ann.ny * overlay.height;
        const w = ann.nw * overlay.width;
        const h = ann.nh * overlay.height;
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
  };

  const getNormCoords = (e) => {
    const rect = overlayCanvasRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    };
  };

  const handlePointerDown = (e) => {
    if (!overlayCanvasRef.current) return;
    const pt = getNormCoords(e);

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
        [currentPage]: [...(prev[currentPage] || []), nextAnn]
      }));
      setSelectedAnnId(id);
      return;
    }

    if (tool === 'pen' || tool === 'highlight') {
      const id = `ann-${Date.now()}`;
      drawingRef.current = {
        id,
        type: tool === 'highlight' ? 'highlight' : 'path',
        color: tool === 'highlight' ? '#facc15' : color,
        width: strokeWidth,
        points: [pt]
      };
      setAnnotations((prev) => ({
        ...prev,
        [currentPage]: [...(prev[currentPage] || []), drawingRef.current]
      }));
      return;
    }

    if (tool === 'rect') {
      const id = `ann-${Date.now()}`;
      drawingRef.current = {
        id,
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
        [currentPage]: [...(prev[currentPage] || []), drawingRef.current]
      }));
      return;
    }

    if (tool === 'select') {
      const list = annotations[currentPage] || [];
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
    if (!active) return;
    const pt = getNormCoords(e);

    if (active.draggingId) {
      const dx = pt.x - active.startPt.x;
      const dy = pt.y - active.startPt.y;
      setAnnotations((prev) => ({
        ...prev,
        [currentPage]: (prev[currentPage] || []).map((a) => {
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
        [currentPage]: (prev[currentPage] || []).map((a) => (a.id === active.id ? { ...active } : a))
      }));
    } else if (active.type === 'rect') {
      active.nw = pt.x - active.nx;
      active.nh = pt.y - active.ny;
      setAnnotations((prev) => ({
        ...prev,
        [currentPage]: (prev[currentPage] || []).map((a) => (a.id === active.id ? { ...active } : a))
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
                onClick={() => setCurrentPage(idx + 1)}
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

        {/* PDF Stage */}
        <main className="stage-viewport">
          <div className="pdf-stage-wrap">
            <canvas ref={baseCanvasRef} style={{ display: 'block' }} />
            <canvas
              ref={overlayCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              style={{
                position: 'absolute',
                inset: 0,
                cursor: tool === 'select' ? 'move' : 'crosshair',
                touchAction: 'none'
              }}
            />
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
