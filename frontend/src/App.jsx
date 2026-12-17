import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  LayoutGrid,
  FileText,
  Image as ImageIcon,
  FileEdit,
  ArrowLeftRight,
  Sun,
  Moon,
  Download,
  CheckCircle2,
  Palette
} from 'lucide-react';
import StudioHub from './components/StudioHub.jsx';
import {
  checkBackendHealth,
  deleteLocalFile,
  listLocalFiles
} from './services/storage.js';

const PdfStudio = lazy(() => import('./components/PdfStudio.jsx'));
const ImageLab = lazy(() => import('./components/ImageLab.jsx'));
const DocWriter = lazy(() => import('./components/DocWriter.jsx'));
const ConvertStudio = lazy(() => import('./components/ConvertStudio.jsx'));

const TABS = [
  { id: 'hub', label: 'Workspace', title: 'Workspace Overview', icon: LayoutGrid },
  { id: 'pdf', label: 'PDF Editor', title: 'PDF Studio', icon: FileText },
  { id: 'image', label: 'Image Lab', title: 'Image Lab', icon: ImageIcon },
  { id: 'docs', label: 'Doc Writer', title: 'Doc Writer', icon: FileEdit },
  { id: 'convert', label: 'Convert', title: 'Format Converter', icon: ArrowLeftRight }
];

const COLOR_MODES = [
  { id: 'light', label: 'Daylight Paper', swatch: '#f2f2ef', metaColor: '#ffffff' },
  { id: 'sepia', label: 'Warm Sandstone', swatch: '#d9c8b0', metaColor: '#f3ede1' },
  { id: 'sage', label: 'Calm Sage', swatch: '#9db8a8', metaColor: '#ecf1ed' },
  { id: 'ocean', label: 'Nordic Slate', swatch: '#9ab1c7', metaColor: '#ebf0f5' },
  { id: 'dark', label: 'Matte Charcoal', swatch: '#202328', metaColor: '#131417' },
  { id: 'midnight', label: 'Midnight Navy', swatch: '#1a2840', metaColor: '#0d131f' }
];

export default function App() {
  const [activeTab, setActiveTab] = useState('hub');
  const [theme, setTheme] = useState(() => localStorage.getItem('omnistudio-theme') || 'light');
  const [backendOnline, setBackendOnline] = useState(false);
  const [localFiles, setLocalFiles] = useState([]);
  const [incomingFile, setIncomingFile] = useState(null);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [toast, setToast] = useState(null);
  const [showIntroBlur, setShowIntroBlur] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => setShowIntroBlur(false), 1150);
    return () => clearTimeout(t);
  }, []);

  const notify = useCallback((message) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('omnistudio-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    const modeObj = COLOR_MODES.find((m) => m.id === theme);
    if (meta && modeObj) meta.setAttribute('content', modeObj.metaColor);
  }, [theme]);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const refreshRecent = useCallback(async () => {
    try {
      const locals = await listLocalFiles();
      setLocalFiles(locals);
    } catch {
      // Ignore IndexedDB error if restricted
    }

    try {
      await checkBackendHealth();
      setBackendOnline(true);
    } catch {
      setBackendOnline(false);
    }
  }, []);

  useEffect(() => {
    refreshRecent();
    const interval = setInterval(refreshRecent, 20000);
    return () => clearInterval(interval);
  }, [refreshRecent]);

  const handleOpenExternalFile = useCallback(
    async (file) => {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        const buf = await file.arrayBuffer();
        setIncomingFile({ kind: 'pdf', name: file.name, bytes: new Uint8Array(buf) });
        setActiveTab('pdf');
      } else if (file.type.startsWith('image/') || lower.match(/\.(png|jpe?g|webp|gif|bmp|svg|ico)$/)) {
        const reader = new FileReader();
        reader.onload = () => {
          setIncomingFile({ kind: 'image', name: file.name, dataUrl: reader.result });
          setActiveTab('image');
        };
        reader.readAsDataURL(file);
      } else {
        const buf = await file.arrayBuffer();
        const text = lower.endsWith('.docx') ? null : new TextDecoder().decode(buf);
        setIncomingFile({ kind: 'docs', name: file.name, arrayBuffer: buf, text });
        setActiveTab('docs');
      }
      notify(`Opened ${file.name}`);
    },
    [notify]
  );

  // Support PWA File Handling API when installed
  useEffect(() => {
    if ('launchQueue' in window && window.launchQueue) {
      window.launchQueue.setConsumer(async (launchParams) => {
        if (!launchParams.files?.length) return;
        const handle = launchParams.files[0];
        const file = await handle.getFile();
        handleOpenExternalFile(file);
      });
    }
  }, [handleOpenExternalFile]);

  const handleCreateBlank = (kind) => {
    setIncomingFile({ kind, blank: true });
    setActiveTab(kind);
  };

  const handleOpenStoredFile = (item) => {
    if (item.category === 'PDF') {
      setIncomingFile({ kind: 'pdf', name: item.name, dataUrl: item.dataUrl, localId: item.id });
      setActiveTab('pdf');
    } else if (item.category === 'IMAGE') {
      setIncomingFile({ kind: 'image', name: item.name, dataUrl: item.dataUrl, localId: item.id });
      setActiveTab('image');
    } else {
      setIncomingFile({ kind: 'docs', name: item.name, html: item.textContent || '', localId: item.id });
      setActiveTab('docs');
    }
  };

  const handleDeleteStoredFile = async (item) => {
    try {
      await deleteLocalFile(item.id);
      await refreshRecent();
      notify(`Deleted "${item.name}"`);
    } catch (err) {
      notify(`Delete failed: ${err.message}`);
    }
  };

  const handleClearAllRecent = async () => {
    if (!localFiles.length) return;
    try {
      await Promise.all(localFiles.map((f) => deleteLocalFile(f.id)));
      await refreshRecent();
      notify('Cleared recent browser files');
    } catch (err) {
      notify(`Clear failed: ${err.message}`);
    }
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const isEditorTab = activeTab === 'pdf' || activeTab === 'image' || activeTab === 'docs';

  return (
    <>
      {showIntroBlur && (
        <div className="intro-blur-veil" aria-hidden="true">
          <div className="intro-veil-pill">
            <div className="intro-veil-brand">
              <img
                src="./icons/icon-192.png?v=4"
                alt="QuietSuite.all"
                className="brand-mark"
                style={{ width: 26, height: 26, objectFit: 'cover', background: 'transparent' }}
              />
              <span>QuietSuite.all</span>
            </div>
            <div className="intro-veil-welcome">Welcome to your 100% offline workspace</div>
          </div>
        </div>
      )}
      <div className={`studio-shell-top ${showIntroBlur ? 'intro-reveal' : ''}`}>
      {/* Unified Top Studio Header */}
      <header className="studio-header">
        <button className="header-brand" onClick={() => setActiveTab('hub')} title="QuietSuite.all Workspace">
          <img
            src="./icons/icon-192.png?v=4"
            alt="QuietSuite.all"
            className="brand-mark"
            style={{ objectFit: 'cover', background: 'transparent' }}
          />
          <span className="header-brand-name">QuietSuite.all</span>
        </button>

        <nav className="header-tabs">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                className={`header-tab ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="header-right">
          <span className="badge-pill online">
            <span className="dot-pulse" />
            100% Offline Ready
          </span>
          {installPrompt && (
            <button className="btn btn-primary" onClick={handleInstallPwa}>
              <Download size={13} /> Install
            </button>
          )}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 8,
              padding: '3px 8px'
            }}
            title="Color Design Mode"
          >
            <Palette size={14} style={{ color: 'var(--text-secondary)' }} />
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: (COLOR_MODES.find((m) => m.id === theme) || COLOR_MODES[0]).swatch,
                border: '1px solid var(--border-glow)'
              }}
            />
            <select
              className="studio-select"
              value={theme}
              onChange={(e) => {
                setTheme(e.target.value);
                const chosen = COLOR_MODES.find((m) => m.id === e.target.value);
                if (chosen) notify(`Color mode: ${chosen.label}`);
              }}
              style={{ border: 'none', background: 'transparent', padding: '3px 4px', fontSize: 12, fontWeight: 600 }}
            >
              {COLOR_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <button
            className="btn btn-icon"
            onClick={() => setTheme((t) => (t === 'dark' || t === 'midnight' ? 'light' : 'dark'))}
            title="Quick Toggle Light / Dark"
          >
            {theme === 'dark' || theme === 'midnight' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className={`studio-main ${isEditorTab ? 'tight' : ''}`}>
        {activeTab === 'hub' && (
          <StudioHub
            onNavigate={setActiveTab}
            onOpenExternalFile={handleOpenExternalFile}
            onCreateBlank={handleCreateBlank}
            localFiles={localFiles}
            onOpenStoredFile={handleOpenStoredFile}
            onDeleteStoredFile={handleDeleteStoredFile}
            onClearAllRecent={handleClearAllRecent}
          />
        )}

        <Suspense
          fallback={
            <div className="glass-panel" style={{ maxWidth: 420, margin: '40px auto', textAlign: 'center', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              Loading tool...
            </div>
          }
        >
          {activeTab === 'pdf' && (
            <PdfStudio
              incomingFile={incomingFile}
              onClearIncoming={() => setIncomingFile(null)}
              backendOnline={backendOnline}
              onNotify={notify}
              onRefreshVault={refreshRecent}
              onOpenInDocs={(docItem) => {
                setIncomingFile({ kind: 'docs', name: docItem.name, html: docItem.html || '<p></p>' });
                setActiveTab('docs');
              }}
            />
          )}

          {activeTab === 'image' && (
            <ImageLab
              incomingFile={incomingFile}
              onClearIncoming={() => setIncomingFile(null)}
              onNotify={notify}
              onRefreshVault={refreshRecent}
            />
          )}

          {activeTab === 'docs' && (
            <DocWriter
              incomingFile={incomingFile}
              onClearIncoming={() => setIncomingFile(null)}
              onNotify={notify}
              onRefreshVault={refreshRecent}
            />
          )}

          {activeTab === 'convert' && (
            <ConvertStudio
              backendOnline={backendOnline}
              onNotify={notify}
              onRefreshVault={refreshRecent}
              onOpenConverted={(item) => {
                if (item.kind === 'pdf') {
                  setIncomingFile({ kind: 'pdf', name: item.name, bytes: item.bytes });
                  setActiveTab('pdf');
                } else if (item.kind === 'image') {
                  setIncomingFile({ kind: 'image', name: item.name, dataUrl: item.dataUrl });
                  setActiveTab('image');
                } else {
                  setIncomingFile({ kind: 'docs', name: item.name, html: item.html || '<p></p>' });
                  setActiveTab('docs');
                }
              }}
            />
          )}
        </Suspense>
      </main>

      {toast && (
        <div className="toast-banner">
          <CheckCircle2 size={16} style={{ color: '#6ab091' }} />
          <span>{toast}</span>
        </div>
      )}
    </div>
    </>
  );
}
