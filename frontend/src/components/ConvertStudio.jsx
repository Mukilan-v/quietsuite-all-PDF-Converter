import React, { useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Upload,
  Download,
  ExternalLink,
  Trash2,
  FileText,
  Image as ImageIcon,
  FileEdit,
  PackageCheck,
  Gauge,
  Minimize2,
  Maximize2,
  Sparkles,
  Minus,
  Plus
} from 'lucide-react';
import {
  QUALITY_PRESETS,
  buildZipFromBlobs,
  convertHtmlToPdfWithMeta,
  convertImageToWord,
  convertImagesToPdf,
  convertPdfToImages,
  convertPdfToWord,
  parseDocxToHtml,
  parseDocxToHtmlWithMeta,
  renderHtmlToPageImages,
  resizeAndAdjustImageKb,
  resizeAndAdjustPdfKb,
  resizeAndAdjustWordKb
} from '../services/converter.js';
import {
  arrayBufferToDataUrl,
  formatBytes,
  saveLocalFile,
  triggerDownload
} from '../services/storage.js';

const MODES = [
  {
    id: 'pdf-to-word',
    title: 'PDF → Word (.docx)',
    desc: 'Preserves headings, bold/italic styles, and embeds high-DPI scans if image-only.',
    accept: '.pdf',
    multiple: false,
    tag: 'PDF → DOCX'
  },
  {
    id: 'pdf-to-images',
    title: 'PDF → Images',
    desc: 'Render every page up to 300 DPI Ultra Print quality (PNG, JPEG, WebP + ZIP).',
    accept: '.pdf',
    multiple: false,
    tag: 'PDF → PNG/JPG'
  },
  {
    id: 'images-to-pdf',
    title: 'Images → PDF',
    desc: 'Lossless PNG/JPEG PDF builder with A4, Letter, Fit, margins, and orientation.',
    accept: 'image/*',
    multiple: true,
    tag: 'IMG → PDF'
  },
  {
    id: 'word-to-pdf',
    title: 'Word / Doc → PDF',
    desc: 'Convert .docx, .html, .md, or .txt into high-DPI paginated PDFs with tables.',
    accept: '.docx,.html,.md,.txt',
    multiple: false,
    tag: 'DOCX → PDF'
  },
  {
    id: 'word-to-image',
    title: 'Word / Doc → Images',
    desc: 'Render .docx, HTML, or Markdown documents into crisp high-DPI page images.',
    accept: '.docx,.html,.md,.txt',
    multiple: false,
    tag: 'DOCX → PNG/JPG'
  },
  {
    id: 'image-convert',
    title: 'Image Resize, KB & Format',
    desc: 'Resize W×H, reduce or increase file size (KB), and convert PNG/JPG/WebP/BMP/ICO/Word.',
    accept: 'image/*',
    multiple: false,
    tag: 'RESIZE / KB'
  },
  {
    id: 'pdf-kb',
    title: 'PDF Size Reducer & KB',
    desc: 'Reduce or increase PDF file size (KB), optimize pages, and target exact KB size locally.',
    accept: '.pdf',
    multiple: false,
    tag: 'PDF / KB'
  },
  {
    id: 'word-kb',
    title: 'Word Size Reducer & KB',
    desc: 'Compress .docx media & ZIP streams, or reduce/increase Word file size (KB).',
    accept: '.docx',
    multiple: false,
    tag: 'DOCX / KB'
  }
];

export default function ConvertStudio({
  backendOnline,
  onNotify,
  onRefreshVault,
  onOpenConverted
}) {
  const [mode, setMode] = useState('pdf-to-word');
  const [sourceFiles, setSourceFiles] = useState([]);
  const [qualityPreset, setQualityPreset] = useState('high'); // standard | high | ultra
  const [imageFormat, setImageFormat] = useState('image/png');
  const [pageSize, setPageSize] = useState('A4');
  const [marginMode, setMarginMode] = useState('NORMAL');
  const [orientation, setOrientation] = useState('AUTO');
  const [imgTarget, setImgTarget] = useState('image/jpeg');
  const [resizeW, setResizeW] = useState(0);
  const [resizeH, setResizeH] = useState(0);
  const [origDims, setOrigDims] = useState({ width: 0, height: 0 });
  const [lockAspect, setLockAspect] = useState(true);
  const [kbMode, setKbMode] = useState('auto'); // auto | reduce | increase
  const [targetKb, setTargetKb] = useState(100);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState([]);

  const activeModeMeta = MODES.find((m) => m.id === mode) || MODES[0];

  const handleSelectMode = (nextMode) => {
    setMode(nextMode);
    if (nextMode === 'pdf-kb' || nextMode === 'word-kb') {
      setKbMode('reduce');
    }
    setSourceFiles([]);
    setResults([]);
  };

  // Universal "Drop Anything" auto-detector
  const handleUniversalFile = async (files) => {
    const list = Array.from(files || []);
    if (!list.length) return;

    const first = list[0];
    const lower = first.name.toLowerCase();

    let detectedMode = mode;
    if (list.length > 1 && list.every((f) => f.type.startsWith('image/') || f.name.toLowerCase().match(/\.(png|jpe?g|webp|gif|bmp|svg)$/))) {
      detectedMode = 'images-to-pdf';
    } else if (lower.endsWith('.pdf') || first.type === 'application/pdf') {
      if (mode !== 'pdf-to-word' && mode !== 'pdf-to-images' && mode !== 'pdf-kb') detectedMode = 'pdf-to-images';
    } else if (first.type.startsWith('image/') || lower.match(/\.(png|jpe?g|webp|gif|bmp|svg)$/)) {
      if (mode !== 'images-to-pdf' && mode !== 'image-convert') detectedMode = 'images-to-pdf';
    } else if (lower.endsWith('.docx')) {
      if (mode !== 'word-to-pdf' && mode !== 'word-to-image' && mode !== 'word-kb') detectedMode = 'word-to-pdf';
    } else if (lower.match(/\.(html|md|txt)$/)) {
      if (mode !== 'word-to-pdf' && mode !== 'word-to-image') detectedMode = 'word-to-pdf';
    }

    const prepared = await Promise.all(
      list.map(
        (file) =>
          new Promise((resolve) => {
            if (file.type.startsWith('image/') || file.name.toLowerCase().match(/\.(png|jpe?g|webp|gif|bmp|svg|ico)$/)) {
              const r = new FileReader();
              r.onload = () => {
                const img = new Image();
                img.onload = () =>
                  resolve({ name: file.name, file, dataUrl: r.result, size: file.size, width: img.width, height: img.height });
                img.onerror = () =>
                  resolve({ name: file.name, file, dataUrl: r.result, size: file.size, width: 0, height: 0 });
                img.src = r.result;
              };
              r.readAsDataURL(file);
            } else {
              resolve({ name: file.name, file, dataUrl: null, size: file.size, width: 0, height: 0 });
            }
          })
      )
    );

    if (prepared[0]?.width) {
      setOrigDims({ width: prepared[0].width, height: prepared[0].height });
      setResizeW(prepared[0].width);
      setResizeH(prepared[0].height);
    }

    const targetMeta = MODES.find((m) => m.id === detectedMode) || activeModeMeta;
    setMode(detectedMode);
    if (targetMeta.multiple && detectedMode === mode) {
      setSourceFiles((prev) => [...prev, ...prepared]);
    } else {
      setSourceFiles(targetMeta.multiple ? prepared : prepared.slice(0, 1));
    }
    setResults([]);
    if (detectedMode !== mode) {
      onNotify(`Auto-selected "${targetMeta.title}" for ${first.name}`);
    }
  };

  const handleFilesSelected = async (e) => {
    await handleUniversalFile(e.target.files);
    e.target.value = '';
  };

  const moveSource = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= sourceFiles.length) return;
    const next = [...sourceFiles];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setSourceFiles(next);
  };

  const handleOpenSourceForEdit = async (sf) => {
    if (!sf?.file || !onOpenConverted) return;
    const lower = sf.name.toLowerCase();
    try {
      if (lower.endsWith('.pdf') || sf.file.type === 'application/pdf') {
        const buf = await sf.file.arrayBuffer();
        onOpenConverted({
          kind: 'pdf',
          name: sf.name,
          bytes: new Uint8Array(buf)
        });
      } else if (sf.dataUrl || sf.file.type.startsWith('image/')) {
        let dataUrl = sf.dataUrl;
        if (!dataUrl) {
          dataUrl = arrayBufferToDataUrl(await sf.file.arrayBuffer(), sf.file.type || 'image/png');
        }
        onOpenConverted({
          kind: 'image',
          name: sf.name,
          dataUrl
        });
      } else if (lower.endsWith('.docx')) {
        const html = await parseDocxToHtml(await sf.file.arrayBuffer());
        onOpenConverted({
          kind: 'docs',
          name: sf.name,
          html
        });
      } else {
        const raw = await sf.file.text();
        const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const html = lower.endsWith('.html')
          ? raw
          : raw
              .split(/\r?\n/)
              .map((l) => `<p>${esc(l) || '<br>'}</p>`)
              .join('');
        onOpenConverted({
          kind: 'docs',
          name: sf.name,
          html
        });
      }
    } catch (err) {
      onNotify(`Could not open ${sf.name}: ${err.message}`);
    }
  };

  const autoSaveToBrowser = async (items) => {
    try {
      for (const resItem of items) {
        const buf = await resItem.blob.arrayBuffer();
        const dataUrl = resItem.dataUrl || arrayBufferToDataUrl(buf, resItem.mimeType);
        const category = resItem.kind === 'pdf' ? 'PDF' : resItem.kind === 'image' ? 'IMAGE' : 'DOC';
        await saveLocalFile({
          name: resItem.name,
          category,
          mimeType: resItem.mimeType,
          dataUrl: resItem.kind === 'docs' && resItem.html ? undefined : dataUrl,
          textContent: resItem.kind === 'docs' && resItem.html ? resItem.html : null,
          sizeBytes: resItem.sizeBytes
        });
      }
      await onRefreshVault?.();
    } catch {
      // Ignore if IndexedDB quota is restricted
    }
  };

  const runConversion = async () => {
    if (sourceFiles.length === 0) {
      onNotify('Select at least one input file first');
      return;
    }
    setBusy(true);
    setResults([]);

    try {
      const first = sourceFiles[0];
      const baseName = first.name.replace(/\.[^.]+$/, '');
      const preset = QUALITY_PRESETS[qualityPreset] || QUALITY_PRESETS.high;
      let outputItems = [];
      let doneMessage = '';

      if (mode === 'pdf-to-word') {
        const bytes = new Uint8Array(await first.file.arrayBuffer());
        const out = await convertPdfToWord(bytes, first.name, backendOnline, qualityPreset);
        outputItems = [
          {
            id: `res-${Date.now()}`,
            name: out.docxName,
            kind: 'docs',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            blob: out.blob,
            html: out.htmlPreview,
            sizeBytes: out.blob.size,
            subtitle: `${out.pageCount} page(s) • ${preset.label}`
          }
        ];
        doneMessage = `Converted ${first.name} to Word & auto-saved to browser`;
      } else if (mode === 'pdf-to-images') {
        const bytes = new Uint8Array(await first.file.arrayBuffer());
        const pages = await convertPdfToImages(bytes, imageFormat, qualityPreset, backendOnline);
        const ext = imageFormat === 'image/jpeg' ? 'jpg' : imageFormat === 'image/webp' ? 'webp' : 'png';
        outputItems = await Promise.all(
          pages.map(async (p) => {
            const blob = await (await fetch(p.dataUrl)).blob();
            return {
              id: `res-${Date.now()}-${p.page}`,
              name: `${baseName}-page-${p.page}.${ext}`,
              kind: 'image',
              mimeType: imageFormat,
              blob,
              dataUrl: p.dataUrl,
              sizeBytes: blob.size,
              subtitle: `Page ${p.page} • ${p.width}×${p.height} (${p.dpi || preset.dpi} DPI)`
            };
          })
        );
        doneMessage = `Rendered ${outputItems.length} page(s) & auto-saved to browser`;
      } else if (mode === 'images-to-pdf') {
        let pdfBytes = null;
        if (backendOnline) {
          try {
            const fd = new FormData();
            sourceFiles.forEach((sf) => fd.append('files', sf.file, sf.name));
            fd.append('pageSize', pageSize);
            fd.append('marginMode', marginMode);
            fd.append('orientation', orientation);
            const res = await fetch('/api/convert/images-to-pdf', { method: 'POST', body: fd });
            if (res.ok) {
              pdfBytes = new Uint8Array(await res.arrayBuffer());
            }
          } catch {
            pdfBytes = null;
          }
        }
        if (!pdfBytes) {
          pdfBytes = await convertImagesToPdf(sourceFiles, pageSize, { marginMode, orientation });
        }
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        outputItems = [
          {
            id: `res-${Date.now()}`,
            name: `${baseName}-hq.pdf`,
            kind: 'pdf',
            mimeType: 'application/pdf',
            blob,
            bytes: pdfBytes,
            sizeBytes: blob.size,
            subtitle: `${sourceFiles.length} image(s) • ${pageSize} • ${orientation}`
          }
        ];
        doneMessage = `Created ${baseName}-hq.pdf & auto-saved to browser`;
      } else if (mode === 'word-to-pdf' || mode === 'word-to-image') {
        const lower = first.name.toLowerCase();
        let html = '';
        let skippedExts = [];
        if (lower.endsWith('.docx')) {
          const parsed = await parseDocxToHtmlWithMeta(await first.file.arrayBuffer());
          html = parsed.html;
          skippedExts = parsed.skippedExts || [];
        } else {
          const text = await first.file.text();
          if (lower.endsWith('.html')) {
            html = text;
          } else {
            const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            html = text
              .split(/\r?\n/)
              .map((l) => {
                if (l.startsWith('### ')) return `<h3>${esc(l.slice(4))}</h3>`;
                if (l.startsWith('## ')) return `<h2>${esc(l.slice(3))}</h2>`;
                if (l.startsWith('# ')) return `<h1>${esc(l.slice(2))}</h1>`;
                if (l.startsWith('- ') || l.startsWith('* ')) return `<p>• ${esc(l.slice(2))}</p>`;
                return `<p>${esc(l) || '<br>'}</p>`;
              })
              .join('');
          }
        }

        if (mode === 'word-to-pdf') {
          const outPdf = await convertHtmlToPdfWithMeta(html, qualityPreset);
          const blob = new Blob([outPdf.bytes], { type: 'application/pdf' });
          const skipNote = skippedExts.length ? ` • Skipped unsupported: ${skippedExts.join(', ')}` : '';
          outputItems = [
            {
              id: `res-${Date.now()}`,
              name: `${baseName}.pdf`,
              kind: 'pdf',
              mimeType: 'application/pdf',
              blob,
              bytes: outPdf.bytes,
              sizeBytes: blob.size,
              subtitle: `Document → PDF • ${outPdf.pageCount} page(s) • ${preset.label}${skipNote}`
            }
          ];
          doneMessage = `Converted ${first.name} (${outPdf.pageCount} page(s)) to PDF & auto-saved to browser`;
        } else {
          const pages = await renderHtmlToPageImages(html, imageFormat, qualityPreset);
          const ext = imageFormat === 'image/jpeg' ? 'jpg' : imageFormat === 'image/webp' ? 'webp' : 'png';
          outputItems = await Promise.all(
            pages.map(async (p) => {
              const blob = await (await fetch(p.dataUrl)).blob();
              return {
                id: `res-${Date.now()}-${p.page}`,
                name: `${baseName}-page-${p.page}.${ext}`,
                kind: 'image',
                mimeType: imageFormat,
                blob,
                dataUrl: p.dataUrl,
                sizeBytes: blob.size,
                subtitle: `Page ${p.page} • ${p.width}×${p.height} (${p.dpi} DPI)`
              };
            })
          );
          doneMessage = `Rendered ${outputItems.length} image(s) & auto-saved to browser`;
        }
      } else if (mode === 'image-convert') {
        if (imgTarget === 'docx') {
          const resizedFirst =
            resizeW && resizeH && (resizeW !== origDims.width || resizeH !== origDims.height)
              ? (await resizeAndAdjustImageKb(first.dataUrl, { width: resizeW, height: resizeH, targetMime: 'image/png', kbMode: 'auto' })).dataUrl
              : first.dataUrl;
          const blob = await convertImageToWord(resizedFirst, first.name);
          outputItems = [
            {
              id: `res-${Date.now()}`,
              name: `${baseName}.docx`,
              kind: 'docs',
              mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              blob,
              html: `<h1>${baseName}</h1><p><img src="${resizedFirst}" /></p>`,
              sizeBytes: blob.size,
              subtitle: 'Image embedded inside Word (.docx)'
            }
          ];
          doneMessage = `Converted ${first.name} to Word & auto-saved to browser`;
        } else {
          const out = await resizeAndAdjustImageKb(first.dataUrl, {
            width: resizeW || origDims.width,
            height: resizeH || origDims.height,
            targetMime: imgTarget,
            kbMode,
            targetKb,
            quality: preset.imgQuality
          });
          const kbLabel = kbMode === 'auto' ? preset.label : `${kbMode === 'reduce' ? 'Reduced' : 'Increased'} → ${(out.bytesLength / 1024).toFixed(1)} KB`;
          outputItems = [
            {
              id: `res-${Date.now()}`,
              name: `${baseName}.${out.ext}`,
              kind: 'image',
              mimeType: out.mimeType,
              blob: out.blob,
              dataUrl: out.dataUrl,
              sizeBytes: out.bytesLength,
              subtitle: `${out.width}×${out.height} • ${out.ext.toUpperCase()} • ${kbLabel} (was ${(first.size / 1024).toFixed(1)} KB)`
            }
          ];
          doneMessage = `Converted ${first.name} (${(out.bytesLength / 1024).toFixed(1)} KB) & auto-saved to browser`;
        }
      } else if (mode === 'pdf-kb') {
        const bytes = new Uint8Array(await first.file.arrayBuffer());
        const out = await resizeAndAdjustPdfKb(bytes, {
          kbMode,
          targetKb,
          quality: preset.imgQuality
        });
        const suffix = kbMode === 'reduce' ? 'reduced' : kbMode === 'increase' ? 'resized' : 'optimized';
        outputItems = [
          {
            id: `res-${Date.now()}`,
            name: `${baseName}-${suffix}.pdf`,
            kind: 'pdf',
            mimeType: 'application/pdf',
            blob: out.blob,
            bytes: out.bytes,
            sizeBytes: out.bytesLength,
            subtitle: `${out.pageCount} page(s) • ${out.method} • ${(out.bytesLength / 1024).toFixed(1)} KB (was ${(first.size / 1024).toFixed(1)} KB)`
          }
        ];
        doneMessage = `PDF ${suffix} to ${(out.bytesLength / 1024).toFixed(1)} KB & auto-saved to browser`;
      } else if (mode === 'word-kb') {
        const buf = await first.file.arrayBuffer();
        const out = await resizeAndAdjustWordKb(buf, { kbMode, targetKb });
        let htmlPreview = `<h1>${baseName}</h1><p>Word file adjusted to ${(out.bytesLength / 1024).toFixed(1)} KB.</p>`;
        try {
          htmlPreview = await parseDocxToHtml(await out.blob.arrayBuffer());
        } catch {
          // Keep clean fallback preview if OOXML preview parse skips empty styles
        }
        const suffix = kbMode === 'reduce' ? 'reduced' : kbMode === 'increase' ? 'resized' : 'compressed';
        outputItems = [
          {
            id: `res-${Date.now()}`,
            name: `${baseName}-${suffix}.docx`,
            kind: 'docs',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            blob: out.blob,
            html: htmlPreview,
            sizeBytes: out.bytesLength,
            subtitle: `${out.method} • ${(out.bytesLength / 1024).toFixed(1)} KB (was ${(first.size / 1024).toFixed(1)} KB)`
          }
        ];
        doneMessage = `Word document ${suffix} to ${(out.bytesLength / 1024).toFixed(1)} KB & auto-saved to browser`;
      }

      setResults(outputItems);
      await autoSaveToBrowser(outputItems);
      onNotify(doneMessage || 'Converted & auto-saved to browser');
    } catch (err) {
      onNotify(`Conversion error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadAllZip = async () => {
    if (results.length < 2) return;
    const zipBlob = await buildZipFromBlobs(results.map((r) => ({ name: r.name, blob: r.blob })));
    const base = (sourceFiles[0]?.name || 'quietsuite-converted').replace(/\.[^.]+$/, '');
    triggerDownload(zipBlob, `${base}-converted.zip`);
    onNotify(`Downloaded ${results.length} files as ${base}-converted.zip`);
  };

  return (
    <div className="hub-container">
      <div className="glass-panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ArrowLeftRight size={20} style={{ color: 'var(--accent-indigo)' }} />
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>High-Quality Format Converter</h2>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Drop any PDF, Word (.docx), Image, HTML, or Markdown file — renders up to 300 DPI Ultra Print quality.
            </div>
          </div>
        </div>

        <div className="toolbar-group">
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>Quality:</span>
          <select
            className="studio-select"
            value={qualityPreset}
            onChange={(e) => setQualityPreset(e.target.value)}
          >
            <option value="standard">Standard (150 DPI)</option>
            <option value="high">High Print (220 DPI)</option>
            <option value="ultra">Ultra Studio (300 DPI)</option>
          </select>
        </div>
      </div>

      {/* Mode Selector Grid */}
      <div className="bento-grid-4">
        {MODES.map((m) => (
          <button
            key={m.id}
            className="studio-card"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              borderColor: mode === m.id ? 'var(--accent-indigo)' : undefined,
              background: mode === m.id ? 'var(--bg-surface)' : undefined
            }}
            onClick={() => handleSelectMode(m.id)}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <span className="chip">{m.tag}</span>
              {mode === m.id && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-indigo)' }}>Active</span>}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4, color: 'var(--text-primary)' }}>
                {m.title}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {m.desc}
              </div>
            </div>
          </button>
        ))}
      </div>

      {/* Converter Workspace */}
      <div className="bento-bottom" style={{ gridTemplateColumns: '1fr 1.2fr' }}>
        {/* Input & Options */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 14.5 }}>1. Input &amp; Quality Settings ({activeModeMeta.title})</div>

          <label
            className="universal-dropzone"
            style={{ padding: '20px 16px' }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleUniversalFile(e.dataTransfer?.files);
            }}
          >
            <input
              type="file"
              accept=".pdf,image/*,.docx,.html,.md,.txt"
              multiple
              style={{ display: 'none' }}
              onChange={handleFilesSelected}
            />
            <Upload size={26} style={{ color: 'var(--accent-indigo)', marginBottom: 6 }} />
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
              Drop Any File or Click to Browse
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
              Auto-detects <code>.pdf</code>, images, <code>.docx</code>, <code>.html</code>, <code>.md</code>, <code>.txt</code>
            </div>
          </label>

          {sourceFiles.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {sourceFiles.map((sf, idx) => (
                <div
                  key={`${sf.name}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    gap: 8
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {idx + 1}. {sf.name}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{formatBytes(sf.size)}</div>
                  </div>
                  <div className="toolbar-group">
                    <button
                      className="btn"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={() => handleOpenSourceForEdit(sf)}
                      title="Open directly in Studio Editor with Copy Text enabled"
                    >
                      <ExternalLink size={12} /> Edit
                    </button>
                    {activeModeMeta.multiple && (
                      <>
                        <button className="btn btn-icon" onClick={() => moveSource(idx, -1)}>
                          <ArrowUp size={13} />
                        </button>
                        <button className="btn btn-icon" onClick={() => moveSource(idx, 1)}>
                          <ArrowDown size={13} />
                        </button>
                      </>
                    )}
                    <button
                      className="btn btn-icon btn-danger"
                      onClick={() => setSourceFiles((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Mode-Specific Controls */}
          {(mode === 'pdf-to-images' || mode === 'word-to-image') && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Output Image Format</span>
              <select className="studio-select" value={imageFormat} onChange={(e) => setImageFormat(e.target.value)}>
                <option value="image/png">PNG (Lossless)</option>
                <option value="image/jpeg">JPEG (High Quality 96%)</option>
                <option value="image/webp">WebP (Crisp Modern)</option>
              </select>
            </div>
          )}

          {mode === 'images-to-pdf' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>PDF Page Size</span>
                <select className="studio-select" value={pageSize} onChange={(e) => setPageSize(e.target.value)}>
                  <option value="A4">A4 (Standard)</option>
                  <option value="LETTER">US Letter</option>
                  <option value="FIT">Fit Exact Image Size</option>
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Orientation</span>
                <select className="studio-select" value={orientation} onChange={(e) => setOrientation(e.target.value)}>
                  <option value="AUTO">Auto Match Image</option>
                  <option value="PORTRAIT">Portrait</option>
                  <option value="LANDSCAPE">Landscape</option>
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Page Margin</span>
                <select className="studio-select" value={marginMode} onChange={(e) => setMarginMode(e.target.value)}>
                  <option value="NONE">Borderless (0px)</option>
                  <option value="NORMAL">Normal (24pt)</option>
                  <option value="WIDE">Wide (44pt)</option>
                </select>
              </div>
            </div>
          )}

          {mode === 'image-convert' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Target Format</span>
                <select className="studio-select" value={imgTarget} onChange={(e) => setImgTarget(e.target.value)}>
                  <option value="image/jpeg">JPEG (.jpg)</option>
                  <option value="image/png">PNG (.png Lossless)</option>
                  <option value="image/webp">WebP (.webp)</option>
                  <option value="image/bmp">BMP (.bmp)</option>
                  <option value="image/x-icon">ICO (.ico Icon)</option>
                  <option value="docx">Word Document (.docx)</option>
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <span>Width (px)</span>
                  <input
                    type="number"
                    min="16"
                    max="8000"
                    className="studio-input"
                    value={resizeW || ''}
                    onChange={(e) => {
                      const nextW = Math.max(1, Number(e.target.value) || 0);
                      setResizeW(nextW);
                      if (lockAspect && origDims.width && origDims.height) {
                        setResizeH(Math.max(1, Math.round((nextW * origDims.height) / origDims.width)));
                      }
                    }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <span>Height (px)</span>
                  <input
                    type="number"
                    min="16"
                    max="8000"
                    className="studio-input"
                    value={resizeH || ''}
                    onChange={(e) => {
                      const nextH = Math.max(1, Number(e.target.value) || 0);
                      setResizeH(nextH);
                      if (lockAspect && origDims.width && origDims.height) {
                        setResizeW(Math.max(1, Math.round((nextH * origDims.width) / origDims.height)));
                      }
                    }}
                  />
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} />
                  Lock aspect ratio
                </label>
                {origDims.width > 0 && (
                  <div className="toolbar-group">
                    {[0.5, 0.75, 1, 1.5, 2].map((factor) => (
                      <button
                        key={factor}
                        type="button"
                        className="btn"
                        style={{ padding: '4px 8px', fontSize: 11 }}
                        onClick={() => {
                          setResizeW(Math.round(origDims.width * factor));
                          setResizeH(Math.round(origDims.height * factor));
                        }}
                      >
                        {Math.round(factor * 100)}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {(mode === 'pdf-kb' || mode === 'word-kb' || (mode === 'image-convert' && imgTarget !== 'docx')) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderRadius: 8, background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                  <Gauge size={15} style={{ color: 'var(--accent-indigo)' }} />
                  Target File Size (KB)
                </span>
                <div className="toolbar-group">
                  <button
                    type="button"
                    className={`btn ${kbMode === 'auto' ? 'active-tool' : ''}`}
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setKbMode('auto')}
                  >
                    <Sparkles size={12} /> Auto
                  </button>
                  <button
                    type="button"
                    className={`btn ${kbMode === 'reduce' ? 'active-tool' : ''}`}
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setKbMode('reduce')}
                  >
                    <Minimize2 size={12} /> Reduce KB
                  </button>
                  <button
                    type="button"
                    className={`btn ${kbMode === 'increase' ? 'active-tool' : ''}`}
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={() => setKbMode('increase')}
                  >
                    <Maximize2 size={12} /> Increase KB
                  </button>
                </div>
              </div>

              {/* Always-visible Manual KB Input with Icon & Steppers */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Manual KB Count {sourceFiles[0]?.size ? `(Current: ${(sourceFiles[0].size / 1024).toFixed(0)} KB)` : ''}
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <button
                    type="button"
                    className="btn btn-icon"
                    style={{ width: 28, height: 28 }}
                    title="Decrease by 10 KB"
                    onClick={() => {
                      const nextVal = Math.max(5, (Number(targetKb) || 50) - 10);
                      setTargetKb(nextVal);
                      if (kbMode === 'auto') {
                        const origKb = (sourceFiles[0]?.size || 0) / 1024;
                        setKbMode(origKb && nextVal >= origKb ? 'increase' : 'reduce');
                      }
                    }}
                  >
                    <Minus size={12} />
                  </button>
                  <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                    <Gauge size={13} style={{ position: 'absolute', left: 9, color: 'var(--text-muted)', pointerEvents: 'none' }} />
                    <input
                      type="number"
                      min="5"
                      max="10240"
                      className="studio-input"
                      style={{ width: 112, paddingLeft: 28, paddingRight: 30, fontWeight: 700 }}
                      value={targetKb}
                      placeholder="KB"
                      onChange={(e) => {
                        const nextVal = Math.max(5, Number(e.target.value) || 5);
                        setTargetKb(nextVal);
                        if (kbMode === 'auto') {
                          const origKb = (sourceFiles[0]?.size || 0) / 1024;
                          setKbMode(origKb && nextVal >= origKb ? 'increase' : 'reduce');
                        }
                      }}
                    />
                    <span style={{ position: 'absolute', right: 8, fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', pointerEvents: 'none' }}>
                      KB
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-icon"
                    style={{ width: 28, height: 28 }}
                    title="Increase by 10 KB"
                    onClick={() => {
                      const nextVal = Math.min(10240, (Number(targetKb) || 50) + 10);
                      setTargetKb(nextVal);
                      if (kbMode === 'auto') {
                        const origKb = (sourceFiles[0]?.size || 0) / 1024;
                        setKbMode(origKb && nextVal >= origKb ? 'increase' : 'reduce');
                      }
                    }}
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>

              <div className="chip-row">
                {[20, 50, 100, 200, 500, 1024].map((kb) => (
                  <button
                    key={kb}
                    type="button"
                    className={`btn ${kbMode !== 'auto' && targetKb === kb ? 'active-tool' : ''}`}
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    onClick={() => {
                      setTargetKb(kb);
                      const origKb = (sourceFiles[0]?.size || 0) / 1024;
                      setKbMode(origKb && kb >= origKb ? 'increase' : 'reduce');
                    }}
                  >
                    {kb >= 1024 ? '1 MB' : `${kb} KB`}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button className="btn btn-primary" disabled={busy || sourceFiles.length === 0} onClick={runConversion}>
            <ArrowRight size={15} /> {busy ? 'Converting at High Quality...' : 'Convert Now'}
          </button>
        </div>

        {/* Converted Output */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 14.5 }}>2. Converted Output ({results.length})</div>
            {results.length > 1 && (
              <button className="btn btn-primary" onClick={handleDownloadAllZip}>
                <PackageCheck size={14} /> Download All (.ZIP)
              </button>
            )}
          </div>

          {results.length === 0 ? (
            <div
              style={{
                padding: 36,
                textAlign: 'center',
                borderRadius: 10,
                border: '1px dashed var(--border-subtle)',
                color: 'var(--text-muted)',
                fontSize: 13
              }}
            >
              Drop any file on the left and click <strong>Convert Now</strong> for high-DPI output.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 460, overflowY: 'auto' }}>
              {results.map((item) => (
                <div
                  key={item.id}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      {item.kind === 'pdf' ? (
                        <FileText size={18} style={{ color: '#874747' }} />
                      ) : item.kind === 'image' ? (
                        <ImageIcon size={18} style={{ color: '#3d6978' }} />
                      ) : (
                        <FileEdit size={18} style={{ color: '#3b6651' }} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.name}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {item.subtitle} • {formatBytes(item.sizeBytes)}
                        </div>
                      </div>
                    </div>

                    <div className="toolbar-group">
                      <span className="badge-pill online">Auto-saved</span>
                      <button className="btn" title="Open in Studio Editor" onClick={() => onOpenConverted(item)}>
                        <ExternalLink size={13} /> Edit
                      </button>
                      <button className="btn btn-primary" onClick={() => triggerDownload(item.blob, item.name)}>
                        <Download size={14} /> Download
                      </button>
                    </div>
                  </div>

                  {item.kind === 'image' && item.dataUrl && (
                    <img
                      src={item.dataUrl}
                      alt={item.name}
                      style={{
                        maxHeight: 160,
                        objectFit: 'contain',
                        borderRadius: 6,
                        background: '#fff',
                        alignSelf: 'flex-start',
                        border: '1px solid var(--border-subtle)'
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
