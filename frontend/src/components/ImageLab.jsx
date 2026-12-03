import React, { useEffect, useRef, useState } from 'react';
import {
  ImagePlus,
  Upload,
  Download,
  Save,
  CloudUpload,
  PenTool,
  Eraser,
  Type,
  Square,
  Circle,
  Crop,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  Undo2,
  Redo2,
  Sliders,
  Check,
  X,
  Gauge,
  Minimize2,
  Maximize2,
  Trash2,
  RotateCcw
} from 'lucide-react';
import {
  saveLocalFile,
  triggerDownload,
  uploadJsonToServer
} from '../services/storage.js';
import {
  convertImageToWord,
  convertImagesToPdf,
  resizeAndAdjustImageKb
} from '../services/converter.js';
import OfflineTrustCard from './OfflineTrustCard.jsx';

const DEFAULT_FILTERS = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  blur: 0,
  sepia: 0,
  grayscale: 0,
  hueRotate: 0
};

const PRESETS = [
  { name: 'Original', filters: { ...DEFAULT_FILTERS } },
  { name: 'Vivid HDR', filters: { ...DEFAULT_FILTERS, contrast: 122, saturate: 138, brightness: 104 } },
  { name: 'Film Noir', filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 130, brightness: 96 } },
  { name: 'Golden Hour', filters: { ...DEFAULT_FILTERS, sepia: 38, saturate: 125, brightness: 106 } },
  { name: 'Cyber Neon', filters: { ...DEFAULT_FILTERS, contrast: 125, saturate: 165, hueRotate: 18 } }
];

export default function ImageLab({
  incomingFile,
  onClearIncoming,
  backendOnline,
  onNotify,
  onRefreshVault
}) {
  const [fileName, setFileName] = useState('QuietSuite-Artwork.png');
  const [localId, setLocalId] = useState(null);
  const [tool, setTool] = useState('brush'); // brush | eraser | text | rect | circle | crop
  const [color, setColor] = useState('#3b6ea5');
  const [brushSize, setBrushSize] = useState(8);
  const [textInput, setTextInput] = useState('QuietSuite.all');
  const [fontSize, setFontSize] = useState(34);
  const [filters, setFilters] = useState({ ...DEFAULT_FILTERS });
  const [exportFormat, setExportFormat] = useState('image/png');
  const [canvasSize, setCanvasSize] = useState({ width: 960, height: 640 });
  const [resizeW, setResizeW] = useState(960);
  const [resizeH, setResizeH] = useState(640);
  const [lockRatio, setLockRatio] = useState(true);
  const [kbMode, setKbMode] = useState('auto'); // auto | reduce | increase
  const [targetKb, setTargetKb] = useState(100);
  const [cropRect, setCropRect] = useState(null);
  const [busy, setBusy] = useState(false);

  const canvasRef = useRef(null);
  const historyRef = useRef([]);
  const historyIdxRef = useRef(-1);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const drawStateRef = useRef(null);

  const filterCss = `brightness(${filters.brightness}%) contrast(${filters.contrast}%) saturate(${filters.saturate}%) blur(${filters.blur}px) sepia(${filters.sepia}%) grayscale(${filters.grayscale}%) hue-rotate(${filters.hueRotate}deg)`;

  const pushHistory = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const snap = canvas.toDataURL('image/png');
    const next = historyRef.current.slice(0, historyIdxRef.current + 1);
    next.push(snap);
    if (next.length > 25) next.shift();
    historyRef.current = next;
    historyIdxRef.current = next.length - 1;
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(false);
  };

  const restoreHistoryAt = (idx) => {
    const snap = historyRef.current[idx];
    if (!snap) return;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      canvas.width = img.width;
      canvas.height = img.height;
      setCanvasSize({ width: img.width, height: img.height });
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      historyIdxRef.current = idx;
      setCanUndo(idx > 0);
      setCanRedo(idx < historyRef.current.length - 1);
    };
    img.src = snap;
  };

  const initBlankCanvas = (w = 960, h = 640) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = w;
    canvas.height = h;
    setCanvasSize({ width: w, height: h });
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1e2126');
    grad.addColorStop(1, '#2a2e35');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 32, w - 64, h - 64);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 32px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('QuietSuite.all Image Lab', 64, 108);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Draw, stamp text, add shapes, crop, or apply live filters.', 64, 142);

    setFilters({ ...DEFAULT_FILTERS });
    historyRef.current = [];
    historyIdxRef.current = -1;
    pushHistory();
  };

  const loadImageSrc = (src, name, existingId = null) => {
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = img.width;
      canvas.height = img.height;
      setCanvasSize({ width: img.width, height: img.height });
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, img.width, img.height);
      ctx.drawImage(img, 0, 0);
      setFileName(name || 'edited-image.png');
      setLocalId(existingId);
      setFilters({ ...DEFAULT_FILTERS });
      setCropRect(null);
      historyRef.current = [];
      historyIdxRef.current = -1;
      pushHistory();
    };
    img.src = src;
  };

  useEffect(() => {
    if (incomingFile && incomingFile.kind === 'image') {
      if (incomingFile.dataUrl) {
        loadImageSrc(incomingFile.dataUrl, incomingFile.name, incomingFile.localId || null);
      } else if (incomingFile.blank) {
        initBlankCanvas();
      }
      onClearIncoming?.();
    } else if (historyRef.current.length === 0) {
      initBlankCanvas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFile]);

  const getCoords = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height
    };
  };

  const handlePointerDown = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const pt = getCoords(e);

    if (tool === 'text') {
      ctx.save();
      ctx.fillStyle = color;
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(textInput || 'Text', pt.x, pt.y);
      ctx.restore();
      pushHistory();
      return;
    }

    if (tool === 'crop') {
      drawStateRef.current = { mode: 'crop', start: pt };
      setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
      return;
    }

    if (tool === 'rect' || tool === 'circle') {
      const snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
      drawStateRef.current = { mode: tool, start: pt, snapshot };
      return;
    }

    // Brush or Eraser
    drawStateRef.current = { mode: tool, last: pt };
    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
  };

  const handlePointerMove = (e) => {
    const st = drawStateRef.current;
    if (!st) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const pt = getCoords(e);

    if (st.mode === 'crop') {
      setCropRect({
        x: Math.min(st.start.x, pt.x),
        y: Math.min(st.start.y, pt.y),
        w: Math.abs(pt.x - st.start.x),
        h: Math.abs(pt.y - st.start.y)
      });
      return;
    }

    if (st.mode === 'rect' || st.mode === 'circle') {
      ctx.putImageData(st.snapshot, 0, 0);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, brushSize / 2);
      const w = pt.x - st.start.x;
      const h = pt.y - st.start.y;
      if (st.mode === 'rect') {
        ctx.strokeRect(st.start.x, st.start.y, w, h);
      } else {
        const radius = Math.hypot(w, h) / 2;
        ctx.beginPath();
        ctx.arc(st.start.x + w / 2, st.start.y + h / 2, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    if (st.mode === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
    } else {
      ctx.strokeStyle = color;
    }
    ctx.beginPath();
    ctx.moveTo(st.last.x, st.last.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
    st.last = pt;
  };

  const handlePointerUp = () => {
    const st = drawStateRef.current;
    drawStateRef.current = null;
    if (!st) return;
    if (st.mode !== 'crop') {
      pushHistory();
    }
  };

  const applyCrop = () => {
    if (!cropRect || cropRect.w < 10 || cropRect.h < 10) {
      onNotify('Drag a crop area on the canvas first');
      return;
    }
    const canvas = canvasRef.current;
    const temp = document.createElement('canvas');
    temp.width = Math.round(cropRect.w);
    temp.height = Math.round(cropRect.h);
    temp.getContext('2d').drawImage(
      canvas,
      cropRect.x,
      cropRect.y,
      cropRect.w,
      cropRect.h,
      0,
      0,
      temp.width,
      temp.height
    );
    canvas.width = temp.width;
    canvas.height = temp.height;
    setCanvasSize({ width: temp.width, height: temp.height });
    canvas.getContext('2d').drawImage(temp, 0, 0);
    setCropRect(null);
    setTool('brush');
    pushHistory();
    onNotify(`Cropped to ${temp.width}×${temp.height}`);
  };

  const transformCanvas = (kind) => {
    const canvas = canvasRef.current;
    const temp = document.createElement('canvas');
    if (kind === 'rotate') {
      temp.width = canvas.height;
      temp.height = canvas.width;
      const tctx = temp.getContext('2d');
      tctx.translate(temp.width / 2, temp.height / 2);
      tctx.rotate(Math.PI / 2);
      tctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    } else {
      temp.width = canvas.width;
      temp.height = canvas.height;
      const tctx = temp.getContext('2d');
      tctx.translate(kind === 'flipH' ? temp.width : 0, kind === 'flipV' ? temp.height : 0);
      tctx.scale(kind === 'flipH' ? -1 : 1, kind === 'flipV' ? -1 : 1);
      tctx.drawImage(canvas, 0, 0);
    }
    canvas.width = temp.width;
    canvas.height = temp.height;
    setCanvasSize({ width: temp.width, height: temp.height });
    canvas.getContext('2d').drawImage(temp, 0, 0);
    pushHistory();
  };

  const renderFilteredDataUrl = (mime = exportFormat) => {
    const canvas = canvasRef.current;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext('2d');
    if (mime === 'image/jpeg') {
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, out.width, out.height);
    }
    const supportsFilter = typeof octx.filter === 'string';
    if (supportsFilter) {
      octx.filter = filterCss;
      octx.drawImage(canvas, 0, 0);
    } else {
      // Fallback pixel processing for older iOS/Safari WebKit without ctx.filter
      octx.drawImage(canvas, 0, 0);
      const imgData = octx.getImageData(0, 0, out.width, out.height);
      const d = imgData.data;
      const b = filters.brightness / 100;
      const c = filters.contrast / 100;
      const gAmt = filters.grayscale / 100;
      const sAmt = filters.sepia / 100;
      for (let i = 0; i < d.length; i += 4) {
        let r = d[i] * b;
        let g = d[i + 1] * b;
        let bl = d[i + 2] * b;
        r = (r - 128) * c + 128;
        g = (g - 128) * c + 128;
        bl = (bl - 128) * c + 128;
        if (gAmt > 0) {
          const lum = 0.299 * r + 0.587 * g + 0.114 * bl;
          r = r * (1 - gAmt) + lum * gAmt;
          g = g * (1 - gAmt) + lum * gAmt;
          bl = bl * (1 - gAmt) + lum * gAmt;
        }
        if (sAmt > 0) {
          const sr = r * 0.393 + g * 0.769 + bl * 0.189;
          const sg = r * 0.349 + g * 0.686 + bl * 0.168;
          const sb = r * 0.272 + g * 0.534 + bl * 0.131;
          r = r * (1 - sAmt) + sr * sAmt;
          g = g * (1 - sAmt) + sg * sAmt;
          bl = bl * (1 - sAmt) + sb * sAmt;
        }
        d[i] = Math.max(0, Math.min(255, r));
        d[i + 1] = Math.max(0, Math.min(255, g));
        d[i + 2] = Math.max(0, Math.min(255, bl));
      }
      octx.putImageData(imgData, 0, 0);
    }
    return out.toDataURL(mime, 0.92);
  };

  const handleUploadImage = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadImageSrc(reader.result, file.name);
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  useEffect(() => {
    setResizeW(canvasSize.width);
    setResizeH(canvasSize.height);
  }, [canvasSize]);

  const handleApplyResize = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = Math.max(16, Math.round(Number(resizeW) || canvas.width));
    const h = Math.max(16, Math.round(Number(resizeH) || canvas.height));
    const temp = document.createElement('canvas');
    temp.width = w;
    temp.height = h;
    const tctx = temp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(canvas, 0, 0, w, h);
    canvas.width = w;
    canvas.height = h;
    setCanvasSize({ width: w, height: h });
    canvas.getContext('2d').drawImage(temp, 0, 0);
    pushHistory();
    onNotify(`Resized canvas to ${w}×${h} px`);
  };

  const handleExport = async () => {
    setBusy(true);
    try {
      const pngDataUrl = renderFilteredDataUrl('image/png');
      const out = await resizeAndAdjustImageKb(pngDataUrl, {
        width: resizeW || canvasSize.width,
        height: resizeH || canvasSize.height,
        targetMime: exportFormat,
        kbMode,
        targetKb,
        quality: 0.94
      });
      const base = fileName.replace(/\.[^.]+$/, '');
      const outName = `${base}.${out.ext}`;
      triggerDownload(out.blob, outName);
      const saved = await saveLocalFile({
        id: localId,
        name: outName,
        category: 'IMAGE',
        mimeType: out.mimeType,
        dataUrl: out.dataUrl,
        sizeBytes: out.bytesLength
      });
      setLocalId(saved.id);
      await onRefreshVault?.();
      onNotify(`Exported & auto-saved ${outName} (${out.width}×${out.height}, ${(out.bytesLength / 1024).toFixed(1)} KB)`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLocal = async () => {
    setBusy(true);
    try {
      const dataUrl = renderFilteredDataUrl(exportFormat);
      const saved = await saveLocalFile({
        id: localId,
        name: fileName,
        category: 'IMAGE',
        mimeType: exportFormat,
        dataUrl
      });
      setLocalId(saved.id);
      await onRefreshVault?.();
      onNotify('Saved image to Offline IndexedDB Vault');
    } finally {
      setBusy(false);
    }
  };

  const handleExportAsPdf = async () => {
    setBusy(true);
    try {
      const dataUrl = renderFilteredDataUrl('image/png');
      const pdfBytes = await convertImagesToPdf([{ dataUrl }], 'A4');
      const base = fileName.replace(/\.[^.]+$/, '');
      triggerDownload(new Blob([pdfBytes], { type: 'application/pdf' }), `${base}.pdf`);
      onNotify(`Exported ${base}.pdf`);
    } catch (err) {
      onNotify(`Image → PDF failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportAsWord = async () => {
    setBusy(true);
    try {
      const dataUrl = renderFilteredDataUrl('image/png');
      const blob = await convertImageToWord(dataUrl, fileName);
      const base = fileName.replace(/\.[^.]+$/, '');
      triggerDownload(blob, `${base}.docx`);
      onNotify(`Exported ${base}.docx`);
    } catch (err) {
      onNotify(`Image → Word failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncServer = async () => {
    if (!backendOnline) {
      onNotify('Backend offline — saved to Local Vault instead');
      return handleSaveLocal();
    }
    setBusy(true);
    try {
      const dataUrl = renderFilteredDataUrl(exportFormat);
      const serverMeta = await uploadJsonToServer({
        name: fileName,
        category: 'IMAGE',
        mimeType: exportFormat,
        dataUrl,
        tags: ['image-lab']
      });
      const savedLocal = await saveLocalFile({
        id: localId,
        name: fileName,
        category: 'IMAGE',
        mimeType: exportFormat,
        dataUrl,
        syncedServerId: serverMeta.id
      });
      setLocalId(savedLocal.id);
      await onRefreshVault?.();
      onNotify(`Synced "${fileName}" to Spring Boot REST API`);
    } catch (err) {
      onNotify(`Sync failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setCropRect(null);
    pushHistory();
    onNotify('Cleared image canvas');
  };

  return (
    <div className="workbench">
      <div className="workbench-toolbar">
        <div className="toolbar-group">
          <input
            className="studio-input"
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            style={{ width: 185, fontWeight: 600 }}
          />
          <button className="btn" onClick={() => initBlankCanvas(960, 640)}>
            <ImagePlus size={14} /> New
          </button>
          <label className="btn">
            <Upload size={14} /> Open
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleUploadImage} />
          </label>
          <button className="btn btn-icon" disabled={!canUndo} onClick={() => restoreHistoryAt(historyIdxRef.current - 1)}>
            <Undo2 size={15} />
          </button>
          <button className="btn btn-icon" disabled={!canRedo} onClick={() => restoreHistoryAt(historyIdxRef.current + 1)}>
            <Redo2 size={15} />
          </button>
        </div>

        <div className="toolbar-group">
          <button className={`btn btn-icon ${tool === 'brush' ? 'active-tool' : ''}`} onClick={() => setTool('brush')} title="Brush">
            <PenTool size={15} />
          </button>
          <button className={`btn btn-icon ${tool === 'eraser' ? 'active-tool' : ''}`} onClick={() => setTool('eraser')} title="Eraser">
            <Eraser size={15} />
          </button>
          <button className={`btn btn-icon ${tool === 'text' ? 'active-tool' : ''}`} onClick={() => setTool('text')} title="Stamp Text">
            <Type size={15} />
          </button>
          <button className={`btn btn-icon ${tool === 'rect' ? 'active-tool' : ''}`} onClick={() => setTool('rect')} title="Rectangle">
            <Square size={15} />
          </button>
          <button className={`btn btn-icon ${tool === 'circle' ? 'active-tool' : ''}`} onClick={() => setTool('circle')} title="Circle">
            <Circle size={15} />
          </button>
          <button className={`btn btn-icon ${tool === 'crop' ? 'active-tool' : ''}`} onClick={() => setTool('crop')} title="Drag to Crop">
            <Crop size={15} />
          </button>
          {cropRect && (
            <>
              <button className="btn btn-emerald" onClick={applyCrop}>
                <Check size={14} /> Apply Crop
              </button>
              <button className="btn" onClick={() => setCropRect(null)}>
                <X size={14} />
              </button>
            </>
          )}
          <div className="toolbar-divider" />
          <button className="btn btn-icon" onClick={() => transformCanvas('rotate')} title="Rotate 90°">
            <RotateCw size={15} />
          </button>
          <button className="btn btn-icon" onClick={() => transformCanvas('flipH')} title="Flip Horizontal">
            <FlipHorizontal size={15} />
          </button>
          <button className="btn btn-icon" onClick={() => transformCanvas('flipV')} title="Flip Vertical">
            <FlipVertical size={15} />
          </button>
          <button className="btn btn-icon btn-danger" onClick={handleClearCanvas} title="Clear / Delete Canvas">
            <Trash2 size={15} />
          </button>
        </div>

        <div className="toolbar-group">
          <select className="studio-select" value={exportFormat} onChange={(e) => setExportFormat(e.target.value)}>
            <option value="image/png">PNG</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/webp">WebP</option>
            <option value="image/bmp">BMP</option>
            <option value="image/x-icon">ICO</option>
          </select>
          <button className="btn" disabled={busy} onClick={handleSaveLocal}>
            <Save size={14} /> Save
          </button>
          <button className="btn btn-prism" onClick={handleExport}>
            <Download size={14} /> Export
          </button>
          <button className="btn" disabled={busy} onClick={handleExportAsPdf} title="Convert Image to PDF">
            .PDF
          </button>
          <button className="btn" disabled={busy} onClick={handleExportAsWord} title="Convert Image to Word">
            .DOCX
          </button>
        </div>
      </div>

      <div className="workbench-body two-col">
        <main className="stage-viewport">
          <div className="checkerboard-bg" style={{ maxWidth: '100%', maxHeight: '100%' }}>
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              style={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: '72vh',
                filter: filterCss,
                cursor: tool === 'crop' ? 'crosshair' : 'crosshair',
                touchAction: 'none'
              }}
            />
            {cropRect && (
              <div
                style={{
                  position: 'absolute',
                  left: `${(cropRect.x / canvasSize.width) * 100}%`,
                  top: `${(cropRect.y / canvasSize.height) * 100}%`,
                  width: `${(cropRect.w / canvasSize.width) * 100}%`,
                  height: `${(cropRect.h / canvasSize.height) * 100}%`,
                  border: '2px dashed #3b638f',
                  background: 'rgba(59, 99, 143, 0.16)',
                  pointerEvents: 'none'
                }}
              />
            )}
          </div>
        </main>

        <aside className="side-pane">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 className="pane-title">
              <Sliders size={12} style={{ marginRight: 5 }} /> Brush &amp; Filters
            </h4>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {canvasSize.width}×{canvasSize.height}
            </span>
          </div>

          <div className="slider-row">
            <span className="slider-label">
              <span>Color</span>
              <code>{color}</code>
            </span>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              style={{ width: '100%', height: 32, border: 'none', background: 'transparent' }}
            />
          </div>

          <div className="slider-row">
            <span className="slider-label">
              <span>Brush / Stroke</span>
              <span>{brushSize}px</span>
            </span>
            <input type="range" min="1" max="50" value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} />
          </div>

          {tool === 'text' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderRadius: 10, background: 'var(--bg-surface)' }}>
              <input
                className="studio-input"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Click canvas to stamp..."
              />
              <div className="slider-row">
                <span className="slider-label">
                  <span>Text Size</span>
                  <span>{fontSize}px</span>
                </span>
                <input type="range" min="14" max="96" value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))} />
              </div>
            </div>
          )}

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div className="pane-title">Quick Presets</div>
              <button
                className="btn"
                style={{ padding: '3px 7px', fontSize: 10.5 }}
                onClick={() => setFilters({ ...DEFAULT_FILTERS })}
                title="Reset All Filters"
              >
                <RotateCcw size={11} /> Reset
              </button>
            </div>
            <div className="chip-row">
              {PRESETS.map((p) => (
                <button
                  key={p.name}
                  className="btn"
                  style={{ padding: '5px 10px', fontSize: 11.5 }}
                  onClick={() => setFilters({ ...p.filters })}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
            {[
              ['brightness', 'Brightness', 30, 200, '%'],
              ['contrast', 'Contrast', 30, 200, '%'],
              ['saturate', 'Saturation', 0, 220, '%'],
              ['blur', 'Blur', 0, 14, 'px'],
              ['sepia', 'Sepia', 0, 100, '%'],
              ['grayscale', 'Grayscale', 0, 100, '%'],
              ['hueRotate', 'Hue Shift', 0, 360, '°']
            ].map(([key, label, min, max, unit]) => (
              <div className="slider-row" key={key}>
                <span className="slider-label">
                  <span>{label}</span>
                  <span>
                    {filters[key]}
                    {unit}
                  </span>
                </span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  value={filters[key]}
                  onChange={(e) => setFilters((f) => ({ ...f, [key]: Number(e.target.value) }))}
                />
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
            <h4 className="pane-title">Resize &amp; Size (KB)</h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <input
                type="number"
                className="studio-input"
                value={resizeW}
                onChange={(e) => {
                  const nw = Math.max(1, Number(e.target.value) || 1);
                  setResizeW(nw);
                  if (lockRatio && canvasSize.width) {
                    setResizeH(Math.max(1, Math.round((nw * canvasSize.height) / canvasSize.width)));
                  }
                }}
                placeholder="W"
              />
              <input
                type="number"
                className="studio-input"
                value={resizeH}
                onChange={(e) => {
                  const nh = Math.max(1, Number(e.target.value) || 1);
                  setResizeH(nh);
                  if (lockRatio && canvasSize.height) {
                    setResizeW(Math.max(1, Math.round((nh * canvasSize.width) / canvasSize.height)));
                  }
                }}
                placeholder="H"
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={lockRatio} onChange={(e) => setLockRatio(e.target.checked)} />
                Lock ratio
              </label>
              <button className="btn" style={{ padding: '4px 9px', fontSize: 11 }} onClick={handleApplyResize}>
                Apply Size
              </button>
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className={`btn ${kbMode === 'auto' ? 'active-tool' : ''}`}
                style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
                onClick={() => setKbMode('auto')}
              >
                Auto
              </button>
              <button
                type="button"
                className={`btn ${kbMode === 'reduce' ? 'active-tool' : ''}`}
                style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
                onClick={() => setKbMode('reduce')}
              >
                <Minimize2 size={11} /> Reduce
              </button>
              <button
                type="button"
                className={`btn ${kbMode === 'increase' ? 'active-tool' : ''}`}
                style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
                onClick={() => setKbMode('increase')}
              >
                <Maximize2 size={11} /> Increase
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <Gauge size={13} /> Manual KB
              </span>
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                <input
                  type="number"
                  min="5"
                  max="10240"
                  className="studio-input"
                  style={{ width: 105, paddingRight: 28, fontWeight: 700 }}
                  value={targetKb}
                  onChange={(e) => {
                    const val = Math.max(5, Number(e.target.value) || 5);
                    setTargetKb(val);
                    if (kbMode === 'auto') setKbMode('reduce');
                  }}
                />
                <span style={{ position: 'absolute', right: 8, fontSize: 10.5, fontWeight: 700, color: 'var(--text-muted)', pointerEvents: 'none' }}>
                  KB
                </span>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 'auto', paddingTop: 8 }}>
            <OfflineTrustCard compact />
          </div>
        </aside>
      </div>
    </div>
  );
}
