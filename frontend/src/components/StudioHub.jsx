import React, { useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  FileEdit,
  ArrowLeftRight,
  UploadCloud,
  ArrowRight,
  Plus,
  Trash2,
  Download
} from 'lucide-react';
import { formatBytes, triggerDownload } from '../services/storage.js';
import OfflineTrustCard from './OfflineTrustCard.jsx';

export default function StudioHub({
  onNavigate,
  onOpenExternalFile,
  onCreateBlank,
  localFiles,
  onOpenStoredFile,
  onDeleteStoredFile,
  onClearAllRecent
}) {
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) onOpenExternalFile(file);
  };

  const handleFileInput = (e) => {
    const file = e.target.files?.[0];
    if (file) onOpenExternalFile(file);
    e.target.value = '';
  };

  const handleDownloadSaved = (item) => {
    if (item.dataUrl) {
      triggerDownload(item.dataUrl, item.name);
    } else {
      triggerDownload(new Blob([item.textContent || ''], { type: item.mimeType || 'text/html' }), item.name);
    }
  };

  const recentItems = localFiles.slice(0, 8);

  return (
    <div className="hub-container">
      {/* Compact Command Header */}
      <section className="command-strip">
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>
            Workspace Overview
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            Create, edit, or convert PDF, Image, and Word documents directly in your browser.
          </div>
        </div>

        <div className="toolbar-group">
          <button className="btn btn-primary" onClick={() => onCreateBlank('pdf')}>
            <Plus size={14} /> New PDF
          </button>
          <button className="btn" onClick={() => onCreateBlank('image')}>
            <Plus size={14} /> New Image
          </button>
          <button className="btn" onClick={() => onCreateBlank('docs')}>
            <Plus size={14} /> New Document
          </button>
          <button className="btn" onClick={() => onNavigate('convert')}>
            <ArrowLeftRight size={14} /> Convert Formats
          </button>
        </div>
      </section>

      {/* Compact Universal Drop Bar */}
      <label
        className={`drop-bar ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <input
          type="file"
          accept=".pdf,image/*,.docx,.md,.txt,.html"
          style={{ display: 'none' }}
          onChange={handleFileInput}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <UploadCloud size={22} style={{ color: 'var(--accent-indigo)' }} />
          <div>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
              Open or Drop Any File to Launch Its Editor
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Supports <code>.pdf</code>, <code>.png</code>, <code>.jpg</code>, <code>.webp</code>,{' '}
              <code>.docx</code>, <code>.md</code>, <code>.txt</code>, <code>.html</code>
            </div>
          </div>
        </div>
        <span className="btn" style={{ pointerEvents: 'none' }}>
          Choose File
        </span>
      </label>

      {/* Split Workspace: 2x2 Editors & Converter (Left) + 100% Offline & Auto-Saved Recent (Right) */}
      <div className="hub-split">
        <div className="tools-grid-2x2">
          <div className="tool-tile">
            <div className="tile-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="tile-badge pdf">
                  <FileText size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>PDF Studio</h3>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Edit, Sign &amp; Merge</span>
                </div>
              </div>
              <button className="btn" onClick={() => onNavigate('pdf')}>
                Open <ArrowRight size={13} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Annotate text, freehand sign, highlight, redact, rotate/reorder pages, merge PDFs, and export to Word or PNG.
            </p>
            <div className="chip-row">
              <span className="chip">Annotate</span>
              <span className="chip">Merge PDF</span>
              <span className="chip">PDF → Word</span>
            </div>
          </div>

          <div className="tool-tile">
            <div className="tile-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="tile-badge image">
                  <ImageIcon size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>Image Lab</h3>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Canvas, Resize &amp; Filters</span>
                </div>
              </div>
              <button className="btn" onClick={() => onNavigate('image')}>
                Open <ArrowRight size={13} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Draw, stamp text &amp; shapes, crop, resize W×H, tune KB size, apply color filters, and export PNG/JPG/WebP/PDF/Word.
            </p>
            <div className="chip-row">
              <span className="chip">Resize &amp; KB</span>
              <span className="chip">Filters</span>
              <span className="chip">IMG → PDF</span>
            </div>
          </div>

          <div className="tool-tile">
            <div className="tile-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="tile-badge docs">
                  <FileEdit size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>Doc Writer</h3>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Word, MD &amp; Rich Text</span>
                </div>
              </div>
              <button className="btn" onClick={() => onNavigate('docs')}>
                Open <ArrowRight size={13} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Write structured documents with tables, checklists, templates, and import/export Word <code>.docx</code>, PDF, PNG, or HTML.
            </p>
            <div className="chip-row">
              <span className="chip">.DOCX Support</span>
              <span className="chip">Tables</span>
              <span className="chip">Export PDF</span>
            </div>
          </div>

          <div className="tool-tile">
            <div className="tile-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="tile-badge convert">
                  <ArrowLeftRight size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>Format Converter</h3>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>PDF ↔ Word ↔ Image</span>
                </div>
              </div>
              <button className="btn" onClick={() => onNavigate('convert')}>
                Open <ArrowRight size={13} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Convert PDF to Word or Images, Images to PDF, PDF/Word/Image size reducer (KB), and auto-save outputs in your browser.
            </p>
            <div className="chip-row">
              <span className="chip">PDF / Word KB</span>
              <span className="chip">Image KB</span>
              <span className="chip">Auto-Saved</span>
            </div>
          </div>
        </div>

        {/* Right Column: 100% Offline Static Text & Auto-Saved Browser Recent Files */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <OfflineTrustCard />

          <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                Recent Browser Files ({localFiles.length})
              </div>
              {localFiles.length > 0 && (
                <button
                  className="btn btn-danger"
                  style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={onClearAllRecent}
                >
                  <Trash2 size={12} /> Clear All
                </button>
              )}
            </div>

            {recentItems.length === 0 ? (
              <div
                style={{
                  padding: 20,
                  textAlign: 'center',
                  borderRadius: 8,
                  border: '1px dashed var(--border-subtle)',
                  color: 'var(--text-muted)',
                  fontSize: 12.5
                }}
              >
                Converted and edited files are automatically saved in your laptop browser here.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {recentItems.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)'
                    }}
                  >
                    <button
                      type="button"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        textAlign: 'left',
                        background: 'transparent',
                        border: 'none',
                        color: 'inherit',
                        cursor: 'pointer',
                        padding: 0,
                        fontFamily: 'inherit'
                      }}
                      onClick={() => onOpenStoredFile(item)}
                    >
                      <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {item.category} • {formatBytes(item.sizeBytes)}
                      </div>
                    </button>
                    <div className="toolbar-group">
                      <button
                        className="btn btn-icon"
                        style={{ width: 28, height: 28 }}
                        title="Open in Editor"
                        onClick={() => onOpenStoredFile(item)}
                      >
                        <ArrowRight size={13} />
                      </button>
                      <button
                        className="btn btn-icon"
                        style={{ width: 28, height: 28 }}
                        title="Download"
                        onClick={() => handleDownloadSaved(item)}
                      >
                        <Download size={13} />
                      </button>
                      <button
                        className="btn btn-icon btn-danger"
                        style={{ width: 28, height: 28 }}
                        title="Delete"
                        onClick={() => onDeleteStoredFile?.(item)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
