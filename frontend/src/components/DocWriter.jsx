import React, { useEffect, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import TextAlign from '@tiptap/extension-text-align';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import ImageExt from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import mammoth from 'mammoth';
import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Highlighter,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  ListOrdered,
  CheckSquare,
  Quote,
  Code,
  Table as TableIcon,
  Image as ImageIcon,
  Undo2,
  Redo2,
  Upload,
  Download,
  Printer,
  Save,
  CloudUpload,
  FilePlus2,
  Trash2
} from 'lucide-react';
import {
  saveLocalFile,
  triggerDownload,
  uploadJsonToServer
} from '../services/storage.js';
import {
  convertHtmlToPdf,
  renderHtmlToPageImages
} from '../services/converter.js';

const TEMPLATES = {
  welcome: `<h1>QuietSuite.all Project Brief</h1><p>Welcome to <strong>Doc Writer</strong> — your distraction-free document studio inside QuietSuite.all.</p><h2>Key Capabilities</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="true">Import &amp; export Microsoft Word (<code>.docx</code>)</li><li data-type="taskItem" data-checked="true">Rich formatting, checklists, tables &amp; embedded images</li><li data-type="taskItem" data-checked="false">Auto-save 100% offline in your browser</li></ul><blockquote>Tip: Export directly to .DOCX, .PDF, .PNG, or .HTML at any time.</blockquote>`,
  meeting: `<h1>Weekly Product Sync</h1><p><strong>Date:</strong> ${new Date().toLocaleDateString()} &nbsp;|&nbsp; <strong>Owner:</strong> Studio Team</p><h2>Agenda</h2><ol><li>Review PWA offline caching metrics</li><li>Finalize Spring Boot REST endpoints</li><li>Sign off on PDF &amp; Image studio release</li></ol><h2>Action Items</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false">Verify offline storage quota</li><li data-type="taskItem" data-checked="false">Run end-to-end build verification</li></ul>`,
  proposal: `<h1>Technical Architecture Proposal</h1><p>Executive summary for the unified creative workspace.</p><table><tbody><tr><th>Module</th><th>Engine</th><th>Storage</th></tr><tr><td>PDF Studio</td><td>PDF.js + pdf-lib + PDFBox</td><td>IndexedDB + Spring Boot</td></tr><tr><td>Image Lab</td><td>HTML5 Canvas + Filters</td><td>IndexedDB + Spring Boot</td></tr><tr><td>Doc Writer</td><td>TipTap + Mammoth + docx</td><td>IndexedDB + Spring Boot</td></tr></tbody></table>`
};

export default function DocWriter({
  incomingFile,
  onClearIncoming,
  backendOnline,
  onNotify,
  onRefreshVault
}) {
  const [fileName, setFileName] = useState('QuietSuite-Doc.docx');
  const [localId, setLocalId] = useState(null);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Highlight.configure({ multicolor: true }),
      TextStyle,
      Color,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Link.configure({ openOnClick: false }),
      ImageExt,
      Placeholder.configure({ placeholder: 'Start writing your document here...' })
    ],
    content: TEMPLATES.welcome,
    onUpdate: ({ editor: ed }) => {
      const text = ed.getText().trim();
      setCharCount(text.length);
      setWordCount(text ? text.split(/\s+/).length : 0);
    }
  });

  useEffect(() => {
    if (!editor) return;
    const text = editor.getText().trim();
    setCharCount(text.length);
    setWordCount(text ? text.split(/\s+/).length : 0);
  }, [editor]);

  useEffect(() => {
    if (!editor || !incomingFile || incomingFile.kind !== 'docs') return;

    const loadIncoming = async () => {
      try {
        if (incomingFile.blank) {
          setFileName(`Untitled-${Date.now().toString().slice(-4)}.docx`);
          setLocalId(null);
          editor.commands.setContent('<h1>Untitled Document</h1><p></p>');
        } else if (incomingFile.html) {
          setFileName(incomingFile.name || 'document.docx');
          setLocalId(incomingFile.localId || null);
          editor.commands.setContent(incomingFile.html);
        } else if (incomingFile.arrayBuffer && incomingFile.name?.toLowerCase().endsWith('.docx')) {
          const result = await mammoth.convertToHtml({ arrayBuffer: incomingFile.arrayBuffer });
          setFileName(incomingFile.name);
          setLocalId(incomingFile.localId || null);
          editor.commands.setContent(result.value || '<p></p>');
        } else if (incomingFile.text != null) {
          setFileName(incomingFile.name || 'notes.txt');
          setLocalId(incomingFile.localId || null);
          const html = incomingFile.name?.endsWith('.html')
            ? incomingFile.text
            : incomingFile.text
                .split('\n')
                .map((line) => `<p>${line.replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</p>`)
                .join('');
          editor.commands.setContent(html);
        }
      } catch (err) {
        onNotify(`Failed to open document: ${err.message}`);
      } finally {
        onClearIncoming?.();
      }
    };

    loadIncoming();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFile, editor]);

function markdownOrTextToHtml(text) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith('### ')) return `<h3>${esc(line.slice(4))}</h3>`;
      if (line.startsWith('## ')) return `<h2>${esc(line.slice(3))}</h2>`;
      if (line.startsWith('# ')) return `<h1>${esc(line.slice(2))}</h1>`;
      if (line.startsWith('- ') || line.startsWith('* ')) return `<p>• ${esc(line.slice(2))}</p>`;
      return `<p>${esc(line) || '<br>'}</p>`;
    })
    .join('');
}

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !editor) return;
    try {
      if (file.name.toLowerCase().endsWith('.docx')) {
        const buf = await file.arrayBuffer();
        const res = await mammoth.convertToHtml({ arrayBuffer: buf });
        editor.commands.setContent(res.value || '<p></p>');
      } else {
        const text = await file.text();
        if (file.name.toLowerCase().endsWith('.html')) {
          editor.commands.setContent(text);
        } else {
          editor.commands.setContent(markdownOrTextToHtml(text));
        }
      }
      setFileName(file.name);
      onNotify(`Imported ${file.name}`);
    } catch (err) {
      onNotify(`Import failed: ${err.message}`);
    }
    e.target.value = '';
  };

  const handleInsertImage = (e) => {
    const file = e.target.files?.[0];
    if (!file || !editor) return;
    const reader = new FileReader();
    reader.onload = () => {
      editor.chain().focus().setImage({ src: reader.result }).run();
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const buildDocxBlob = async () => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = editor.getHTML();
    const children = [];

    const appendImage = async (src) => {
      try {
        const res = await fetch(src);
        const blob = await res.blob();
        const bmp = await createImageBitmap(blob);
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d').drawImage(bmp, 0, 0);
        const b64 = c.toDataURL('image/png').split(',')[1];
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const ratio = Math.min(1, 520 / bmp.width);
        children.push(
          new Paragraph({
            children: [
              new ImageRun({
                data: bytes,
                transformation: { width: Math.round(bmp.width * ratio), height: Math.round(bmp.height * ratio) },
                type: 'png'
              })
            ]
          })
        );
      } catch {
        // Ignore broken image
      }
    };

    for (const node of Array.from(wrapper.childNodes)) {
      const tag = node.nodeName?.toUpperCase();
      const text = node.textContent || '';

      if (tag === 'IMG' && node.getAttribute?.('src')) {
        await appendImage(node.getAttribute('src'));
        continue;
      }

      if (!text.trim() && tag !== 'BR' && tag !== 'TABLE' && !node.querySelector?.('img')) continue;

      if (tag === 'H1') {
        children.push(new Paragraph({ text, heading: HeadingLevel.HEADING_1 }));
      } else if (tag === 'H2') {
        children.push(new Paragraph({ text, heading: HeadingLevel.HEADING_2 }));
      } else if (tag === 'H3') {
        children.push(new Paragraph({ text, heading: HeadingLevel.HEADING_3 }));
      } else if (tag === 'UL' || tag === 'OL') {
        node.querySelectorAll('li').forEach((li) => {
          children.push(
            new Paragraph({
              children: [new TextRun(`• ${li.textContent || ''}`)]
            })
          );
        });
      } else if (tag === 'TABLE') {
        node.querySelectorAll('tr').forEach((tr) => {
          const cells = Array.from(tr.querySelectorAll('th,td')).map((c) => c.textContent?.trim() || '');
          if (cells.length) {
            children.push(new Paragraph({ children: [new TextRun(cells.join('  |  '))] }));
          }
        });
      } else if (tag === 'BLOCKQUOTE') {
        children.push(new Paragraph({ children: [new TextRun({ text, italics: true })] }));
      } else {
        if (text.trim()) children.push(new Paragraph({ children: [new TextRun(text)] }));
        if (node.querySelectorAll) {
          for (const im of Array.from(node.querySelectorAll('img'))) {
            if (im.getAttribute('src')) await appendImage(im.getAttribute('src'));
          }
        }
      }
    }

    if (children.length === 0) {
      children.push(new Paragraph(' '));
    }

    const doc = new Document({
      sections: [{ children }]
    });
    return Packer.toBlob(doc);
  };

  const handleExportDocx = async () => {
    if (!editor) return;
    setBusy(true);
    try {
      const blob = await buildDocxBlob();
      const base = fileName.replace(/\.[^.]+$/, '');
      triggerDownload(blob, `${base}.docx`);
      const saved = await saveLocalFile({
        id: localId,
        name: `${base}.html`,
        category: 'DOC',
        mimeType: 'text/html',
        textContent: editor.getHTML()
      });
      setLocalId(saved.id);
      await onRefreshVault?.();
      onNotify(`Exported ${base}.docx & auto-saved to browser`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportPdfFile = async () => {
    if (!editor) return;
    setBusy(true);
    try {
      const pdfBytes = await convertHtmlToPdf(editor.getHTML());
      const base = fileName.replace(/\.[^.]+$/, '');
      triggerDownload(new Blob([pdfBytes], { type: 'application/pdf' }), `${base}.pdf`);
      onNotify(`Exported ${base}.pdf`);
    } catch (err) {
      onNotify(`Doc → PDF failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportPngPages = async () => {
    if (!editor) return;
    setBusy(true);
    try {
      const pages = await renderHtmlToPageImages(editor.getHTML(), 'image/png');
      const base = fileName.replace(/\.[^.]+$/, '');
      pages.forEach((p) => triggerDownload(p.dataUrl, `${base}-page-${p.page}.png`));
      onNotify(`Exported ${pages.length} page PNG image(s)`);
    } catch (err) {
      onNotify(`Doc → Image failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportHtml = () => {
    if (!editor) return;
    const base = fileName.replace(/\.[^.]+$/, '');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${base}</title><style>body{font-family:system-ui,sans-serif;max-width:800px;margin:40px auto;line-height:1.6;padding:0 20px;}</style></head><body>${editor.getHTML()}</body></html>`;
    triggerDownload(new Blob([html], { type: 'text/html' }), `${base}.html`);
    onNotify(`Exported ${base}.html`);
  };

  const handleSaveLocal = async () => {
    if (!editor) return;
    setBusy(true);
    try {
      const html = editor.getHTML();
      const saved = await saveLocalFile({
        id: localId,
        name: fileName.endsWith('.html') ? fileName : `${fileName.replace(/\.[^.]+$/, '')}.html`,
        category: 'DOC',
        mimeType: 'text/html',
        textContent: html
      });
      setLocalId(saved.id);
      await onRefreshVault?.();
      onNotify('Saved document to Offline IndexedDB Vault');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncServer = async () => {
    if (!editor) return;
    if (!backendOnline) {
      onNotify('Backend offline — saved locally instead');
      return handleSaveLocal();
    }
    setBusy(true);
    try {
      const html = editor.getHTML();
      const syncName = fileName.endsWith('.html') ? fileName : `${fileName.replace(/\.[^.]+$/, '')}.html`;
      const serverMeta = await uploadJsonToServer({
        name: syncName,
        category: 'DOC',
        mimeType: 'text/html',
        textContent: html,
        tags: ['doc-writer']
      });
      const savedLocal = await saveLocalFile({
        id: localId,
        name: syncName,
        category: 'DOC',
        mimeType: 'text/html',
        textContent: html,
        syncedServerId: serverMeta.id
      });
      setLocalId(savedLocal.id);
      await onRefreshVault?.();
      onNotify(`Synced "${syncName}" to Spring Boot REST API`);
    } catch (err) {
      onNotify(`Sync failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!editor) return null;

  return (
    <div className="workbench">
      {/* Toolbar */}
      <div className="workbench-toolbar">
        <div className="toolbar-group">
          <input
            className="studio-input"
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            style={{ width: 185, fontWeight: 600 }}
          />
          <button
            className="btn"
            onClick={() => {
              setFileName(`Document-${Date.now().toString().slice(-4)}.docx`);
              setLocalId(null);
              editor.commands.setContent('<h1>Untitled Document</h1><p></p>');
            }}
          >
            <FilePlus2 size={14} /> New
          </button>
          <label className="btn">
            <Upload size={14} /> Import
            <input
              type="file"
              accept=".docx,.html,.md,.txt"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />
          </label>
          <select
            className="studio-select"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value && TEMPLATES[e.target.value]) {
                editor.commands.setContent(TEMPLATES[e.target.value]);
                e.target.value = '';
              }
            }}
          >
            <option value="" disabled>
              Templates...
            </option>
            <option value="welcome">Project Brief</option>
            <option value="meeting">Meeting Notes</option>
            <option value="proposal">Tech Proposal</option>
          </select>
        </div>

        <div className="toolbar-group">
          <button className="btn btn-icon" onClick={() => editor.chain().focus().undo().run()}>
            <Undo2 size={14} />
          </button>
          <button className="btn btn-icon" onClick={() => editor.chain().focus().redo().run()}>
            <Redo2 size={14} />
          </button>
          <div className="toolbar-divider" />
          <button
            className={`btn ${editor.isActive('heading', { level: 1 }) ? 'active-tool' : ''}`}
            style={{ padding: '6px 9px' }}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          >
            H1
          </button>
          <button
            className={`btn ${editor.isActive('heading', { level: 2 }) ? 'active-tool' : ''}`}
            style={{ padding: '6px 9px' }}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('bold') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('italic') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('underline') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            <UnderlineIcon size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('strike') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('highlight') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleHighlight({ color: '#fde047' }).run()}
          >
            <Highlighter size={14} />
          </button>
          <div className="toolbar-divider" />
          <button className="btn btn-icon" onClick={() => editor.chain().focus().setTextAlign('left').run()}>
            <AlignLeft size={14} />
          </button>
          <button className="btn btn-icon" onClick={() => editor.chain().focus().setTextAlign('center').run()}>
            <AlignCenter size={14} />
          </button>
          <button className="btn btn-icon" onClick={() => editor.chain().focus().setTextAlign('right').run()}>
            <AlignRight size={14} />
          </button>
          <div className="toolbar-divider" />
          <button
            className={`btn btn-icon ${editor.isActive('bulletList') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <List size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('orderedList') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('taskList') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          >
            <CheckSquare size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('blockquote') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Quote size={14} />
          </button>
          <button
            className={`btn btn-icon ${editor.isActive('codeBlock') ? 'active-tool' : ''}`}
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          >
            <Code size={14} />
          </button>
          <button
            className="btn btn-icon"
            onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
            title="Insert 3x3 Table"
          >
            <TableIcon size={14} />
          </button>
          <label className="btn btn-icon" title="Insert Image">
            <ImageIcon size={14} />
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleInsertImage} />
          </label>
        </div>

        <div className="toolbar-group">
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)', marginRight: 4 }}>
            {wordCount} words • {charCount} chars
          </span>
          <button className="btn" disabled={busy} onClick={handleSaveLocal}>
            <Save size={14} /> Save
          </button>
          <button className="btn btn-emerald" disabled={busy} onClick={handleExportDocx}>
            <Download size={14} /> .DOCX
          </button>
          <button className="btn" disabled={busy} onClick={handleExportPdfFile} title="Export as PDF">
            .PDF
          </button>
          <button className="btn" disabled={busy} onClick={handleExportPngPages} title="Export Pages as PNG">
            .PNG
          </button>
          <button className="btn" onClick={handleExportHtml}>
            .HTML
          </button>
          <button className="btn btn-icon" onClick={() => window.print()} title="Print / Save as PDF">
            <Printer size={14} />
          </button>
          <button
            className="btn btn-icon btn-danger"
            onClick={() => {
              editor.commands.setContent('<p></p>');
              onNotify('Cleared document content');
            }}
            title="Clear Document"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Paper Canvas */}
      <div className="doc-paper-stage">
        <div className="doc-paper">
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}
