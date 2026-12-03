const DB_NAME = 'omnistudio-pwa-vault';
const DB_VERSION = 1;
const STORE_NAME = 'files';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('category', 'category', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalFile(record) {
  const db = await openDb();
  const now = new Date().toISOString();
  const item = {
    id: record.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: record.name || 'Untitled',
    category: record.category || 'DOC',
    mimeType: record.mimeType || 'application/octet-stream',
    dataUrl: record.dataUrl || '',
    textContent: record.textContent ?? null,
    sizeBytes: record.sizeBytes ?? estimateBytes(record.dataUrl, record.textContent),
    tags: record.tags || [],
    syncedServerId: record.syncedServerId || null,
    createdAt: record.createdAt || now,
    updatedAt: now
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listLocalFiles() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result || []).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getLocalFile(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteLocalFile(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getBrowserStorageEstimate() {
  const localFiles = await listLocalFiles();
  const localUsedBytes = localFiles.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);

  let quota = 0;
  let usage = 0;
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      quota = est.quota || 0;
      usage = est.usage || 0;
    } catch {
      // Ignore if restricted
    }
  }

  let persisted = false;
  if (navigator.storage && navigator.storage.persisted) {
    try {
      persisted = await navigator.storage.persisted();
    } catch {
      persisted = false;
    }
  }

  return {
    localFileCount: localFiles.length,
    localUsedBytes,
    browserUsageBytes: usage,
    browserQuotaBytes: quota,
    persisted
  };
}

export async function requestPersistentStorage() {
  if (navigator.storage && navigator.storage.persist) {
    return navigator.storage.persist();
  }
  return false;
}

// --- Spring Boot REST API Client ---

const API_BASE = '/api';

export async function checkBackendHealth() {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function getServerStorageStats() {
  const res = await fetch(`${API_BASE}/storage/stats`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function listServerFiles(category = 'ALL', query = '') {
  const params = new URLSearchParams();
  if (category && category !== 'ALL') params.set('category', category);
  if (query) params.set('q', query);
  const qs = params.toString();
  const res = await fetch(`${API_BASE}/files${qs ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function uploadJsonToServer({ id, name, category, mimeType, dataUrl, textContent, tags = [] }) {
  let contentBase64 = '';
  if (dataUrl) {
    contentBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  } else if (textContent != null) {
    contentBase64 = utf8ToBase64(textContent);
  }

  const res = await fetch(`${API_BASE}/files/json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: id && !id.startsWith('local-') ? id : undefined,
      name,
      category,
      mimeType,
      contentBase64,
      tags
    })
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  return res.json();
}

export async function uploadBlobToServer(fileOrBlob, name, category, tags = []) {
  const formData = new FormData();
  formData.append('file', fileOrBlob, name);
  if (name) formData.append('name', name);
  if (category) formData.append('category', category);
  tags.forEach((t) => formData.append('tags', t));

  const res = await fetch(`${API_BASE}/files`, {
    method: 'POST',
    body: formData
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  return res.json();
}

export async function fetchServerFileBuffer(id) {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const metaRes = await fetch(`${API_BASE}/files/${encodeURIComponent(id)}/meta`);
  const meta = metaRes.ok ? await metaRes.json() : { id, name: 'file', mimeType: 'application/octet-stream' };
  const arrayBuffer = await res.arrayBuffer();
  return { meta, arrayBuffer };
}

export async function renameServerFile(id, name) {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name })
  });
  if (!res.ok) throw new Error(`Rename failed (${res.status})`);
  return res.json();
}

export async function deleteServerFile(id) {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  if (!res.ok) throw new Error(`Delete failed (${res.status})`);
  return res.json();
}

export async function inspectPdfOnServer(blob, fileName = 'document.pdf') {
  const formData = new FormData();
  formData.append('file', blob, fileName);
  const res = await fetch(`${API_BASE}/pdf/inspect`, {
    method: 'POST',
    body: formData
  });
  if (!res.ok) throw new Error(`PDF inspect failed (${res.status})`);
  return res.json();
}

export async function mergePdfsOnServer(files) {
  const formData = new FormData();
  files.forEach((f, idx) => formData.append('files', f, f.name || `part-${idx + 1}.pdf`));
  const res = await fetch(`${API_BASE}/pdf/merge`, {
    method: 'POST',
    body: formData
  });
  if (!res.ok) throw new Error(`Server PDF merge failed (${res.status})`);
  return res.arrayBuffer();
}

// --- Helpers ---

export function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function arrayBufferToDataUrl(buffer, mimeType = 'application/octet-stream') {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function triggerDownload(blobOrUrl, filename) {
  const url = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (typeof blobOrUrl !== 'string') {
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
}

function estimateBytes(dataUrl, textContent) {
  if (dataUrl) {
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return Math.floor((b64.length * 3) / 4);
  }
  if (textContent != null) {
    return new Blob([textContent]).size;
  }
  return 0;
}
