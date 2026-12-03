import React, { useState } from 'react';
import {
  Database,
  Server,
  Smartphone,
  Upload,
  Download,
  Trash2,
  FolderOpen,
  CloudUpload,
  RefreshCw,
  ShieldCheck,
  Search
} from 'lucide-react';
import {
  deleteLocalFile,
  deleteServerFile,
  fetchServerFileBuffer,
  formatBytes,
  renameServerFile,
  requestPersistentStorage,
  saveLocalFile,
  triggerDownload,
  uploadBlobToServer,
  uploadJsonToServer
} from '../services/storage.js';

export default function StorageVault({
  localFiles,
  serverFiles,
  browserEstimate,
  serverStats,
  backendOnline,
  onRefreshVault,
  onOpenStoredFile,
  onNotify
}) {
  const [filter, setFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState(null);

  const matches = (item) => {
    const catOk = filter === 'ALL' || item.category === filter;
    const qOk = !query.trim() || item.name.toLowerCase().includes(query.trim().toLowerCase());
    return catOk && qOk;
  };

  const filteredLocal = localFiles.filter(matches);
  const filteredServer = serverFiles.filter(matches);

  const handlePersistRequest = async () => {
    const ok = await requestPersistentStorage();
    await onRefreshVault();
    onNotify(ok ? 'Browser granted persistent offline storage!' : 'Browser manages storage automatically.');
  };

  const handleDirectUploadToServer = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await uploadBlobToServer(file, file.name, null, ['vault-upload']);
      await onRefreshVault();
      onNotify(`Uploaded ${file.name} to Spring Boot REST API`);
    } catch (err) {
      onNotify(`Upload failed: ${err.message}`);
    }
    e.target.value = '';
  };

  const handleSyncLocalItem = async (item) => {
    if (!backendOnline) {
      onNotify('Start Spring Boot backend on :8085 to sync');
      return;
    }
    setBusyId(item.id);
    try {
      const serverMeta = await uploadJsonToServer({
        name: item.name,
        category: item.category,
        mimeType: item.mimeType,
        dataUrl: item.dataUrl,
        textContent: item.textContent,
        tags: ['synced-from-pwa']
      });
      await saveLocalFile({ ...item, syncedServerId: serverMeta.id });
      await onRefreshVault();
      onNotify(`Synced "${item.name}" to Spring Boot REST API`);
    } catch (err) {
      onNotify(`Sync error: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteLocal = async (item) => {
    try {
      await deleteLocalFile(item.id);
      await onRefreshVault();
      onNotify(`Removed "${item.name}" from local IndexedDB`);
    } catch (err) {
      onNotify(`Delete failed: ${err.message}`);
    }
  };

  const handleClearAllLocal = async () => {
    if (!localFiles.length) return;
    if (!window.confirm(`Delete all ${localFiles.length} local offline file(s)?`)) return;
    try {
      await Promise.all(localFiles.map((f) => deleteLocalFile(f.id)));
      await onRefreshVault();
      onNotify('Cleared all local offline files');
    } catch (err) {
      onNotify(`Clear failed: ${err.message}`);
    }
  };

  const handleDownloadLocal = (item) => {
    try {
      if (item.dataUrl) {
        triggerDownload(item.dataUrl, item.name);
      } else {
        triggerDownload(new Blob([item.textContent || ''], { type: item.mimeType || 'text/html' }), item.name);
      }
      onNotify(`Downloaded "${item.name}"`);
    } catch (err) {
      onNotify(`Download failed: ${err.message}`);
    }
  };

  const handleDeleteServer = async (item) => {
    try {
      await deleteServerFile(item.id);
      await onRefreshVault();
      onNotify(`Deleted "${item.name}" from Spring Boot workspace`);
    } catch (err) {
      onNotify(`Server delete failed: ${err.message}`);
    }
  };

  const handleRenameServer = async (item) => {
    const next = window.prompt('Rename file on Spring Boot server:', item.name);
    if (!next || next.trim() === item.name) return;
    try {
      await renameServerFile(item.id, next.trim());
      await onRefreshVault();
      onNotify(`Renamed to "${next.trim()}"`);
    } catch (err) {
      onNotify(`Rename failed: ${err.message}`);
    }
  };

  const handleDownloadServer = async (item) => {
    try {
      const { meta, arrayBuffer } = await fetchServerFileBuffer(item.id);
      triggerDownload(new Blob([arrayBuffer], { type: meta.mimeType }), meta.name);
    } catch (err) {
      onNotify(`Download failed: ${err.message}`);
    }
  };

  return (
    <div className="hub-container">
      {/* Header Controls */}
      <div className="glass-panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Database size={20} style={{ color: '#9b7742' }} />
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>Storage &amp; Spring Boot REST Vault</h2>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Browser IndexedDB + Java Spring Boot Workspace
            </div>
          </div>
        </div>

        <div className="toolbar-group">
          {['ALL', 'PDF', 'IMAGE', 'DOC'].map((cat) => (
            <button
              key={cat}
              className={`btn ${filter === cat ? 'active-tool' : ''}`}
              onClick={() => setFilter(cat)}
            >
              {cat}
            </button>
          ))}
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
            <input
              className="studio-input"
              placeholder="Search files..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ paddingLeft: 30, width: 180 }}
            />
          </div>
          <button className="btn" onClick={onRefreshVault}>
            <RefreshCw size={14} /> Refresh
          </button>
          {backendOnline && (
            <label className="btn btn-primary">
              <Upload size={14} /> Upload to API
              <input type="file" style={{ display: 'none' }} onChange={handleDirectUploadToServer} />
            </label>
          )}
        </div>
      </div>

      {/* Browser Storage & Server Storage Summary */}
      <div className="bento-grid-3" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <div className="glass-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Smartphone size={16} style={{ color: '#4d7c8a' }} /> Browser IndexedDB
            </span>
            <button className="btn" style={{ padding: '4px 9px', fontSize: 11 }} onClick={handlePersistRequest}>
              <ShieldCheck size={12} /> {browserEstimate.persisted ? 'Persisted' : 'Request Persist'}
            </button>
          </div>
          <div style={{ fontSize: 24, fontWeight: 800 }}>{formatBytes(browserEstimate.localUsedBytes)}</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            {browserEstimate.localFileCount} offline items • Origin Quota:{' '}
            {browserEstimate.browserQuotaBytes ? formatBytes(browserEstimate.browserQuotaBytes) : 'Dynamic'}
          </div>
        </div>

        <div className="glass-panel">
          <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <Server size={16} style={{ color: '#447a62' }} /> Spring Boot Server Storage
          </div>
          <div style={{ fontSize: 24, fontWeight: 800 }}>
            {backendOnline ? formatBytes(serverStats?.usedBytes || 0) : 'Offline'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            {backendOnline
              ? `${serverStats?.totalFiles || 0} files stored • ${formatBytes(serverStats?.quotaBytes || 0)} configured cap`
              : 'Run backend to enable server storage sync'}
          </div>
        </div>

        <div className="glass-panel">
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Active REST API Endpoints</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
            <div>GET /api/health &nbsp;•&nbsp; /api/storage/stats</div>
            <div>GET / POST / DELETE /api/files</div>
            <div>POST /api/pdf/inspect &nbsp;•&nbsp; /api/pdf/merge</div>
          </div>
        </div>
      </div>

      {/* Two-Column Vault Lists */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        {/* Local IndexedDB Files */}
        <div className="glass-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Offline PWA Vault ({filteredLocal.length})</h3>
            {localFiles.length > 0 && (
              <button className="btn btn-danger" style={{ padding: '4px 9px', fontSize: 11 }} onClick={handleClearAllLocal}>
                <Trash2 size={12} /> Clear All
              </button>
            )}
          </div>
          {filteredLocal.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No offline files match filter.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredLocal.map((item) => (
                <div
                  key={item.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {item.category} • {formatBytes(item.sizeBytes)} •{' '}
                      {item.syncedServerId ? 'Synced' : 'Local only'}
                    </div>
                  </div>
                  <div className="toolbar-group">
                    <button className="btn btn-icon" title="Open in Editor" onClick={() => onOpenStoredFile(item, 'local')}>
                      <FolderOpen size={14} />
                    </button>
                    <button className="btn btn-icon" title="Download" onClick={() => handleDownloadLocal(item)}>
                      <Download size={14} />
                    </button>
                    <button
                      className="btn btn-icon"
                      title="Sync to Spring Boot API"
                      disabled={busyId === item.id}
                      onClick={() => handleSyncLocalItem(item)}
                    >
                      <CloudUpload size={14} />
                    </button>
                    <button className="btn btn-icon btn-danger" title="Delete Local" onClick={() => handleDeleteLocal(item)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Spring Boot Server Files */}
        <div className="glass-panel">
          <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Spring Boot REST Storage ({filteredServer.length})</h3>
          {!backendOnline ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              Spring Boot backend is currently offline. Start the server on port 8085 to browse server files.
            </div>
          ) : filteredServer.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No files stored on server yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredServer.map((item) => (
                <div
                  key={item.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {item.category} • {formatBytes(item.sizeBytes)} • ID: <code>{item.id}</code>
                    </div>
                  </div>
                  <div className="toolbar-group">
                    <button className="btn btn-icon" title="Open in Editor" onClick={() => onOpenStoredFile(item, 'server')}>
                      <FolderOpen size={14} />
                    </button>
                    <button className="btn btn-icon" title="Download" onClick={() => handleDownloadServer(item)}>
                      <Download size={14} />
                    </button>
                    <button className="btn" style={{ padding: '6px 9px', fontSize: 11 }} onClick={() => handleRenameServer(item)}>
                      Rename
                    </button>
                    <button className="btn btn-icon btn-danger" title="Delete Server File" onClick={() => handleDeleteServer(item)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
