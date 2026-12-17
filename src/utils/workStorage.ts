/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BatchJobRecord, ParallelLimit, WorkHistoryItem, WorkQueueItem } from '../types';

const WORK_HISTORY_KEY = 'pdfbro_work_history_v1';
const PARALLEL_LIMIT_KEY = 'pdfbro_parallel_limit_v1';
const MAX_HISTORY_ITEMS = 500;

const IDB_NAME = 'pdfbro_batch_db';
const IDB_VERSION = 2;
const STORE_BATCHES = 'batches';
const STORE_TEXTS = 'batchTexts';
const STORE_QUEUE = 'workQueue';
const STORE_QUEUE_TEXTS = 'workQueueTexts';

// Fallback in-memory storage when IndexedDB is unavailable
const memoryBatches = new Map<string, BatchJobRecord>();
const memoryTexts = new Map<string, string>();
const memoryQueue = new Map<string, WorkQueueItem>();
const memoryQueueTexts = new Map<string, string>();

// ============================================================================
// MY WORKS METADATA STORAGE (localStorage - metadata only, never file blobs)
// ============================================================================

export function loadWorkHistory(): WorkHistoryItem[] {
  try {
    const raw = localStorage.getItem(WORK_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
}

export function saveWorkHistory(items: WorkHistoryItem[]): void {
  try {
    localStorage.setItem(WORK_HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch (err) {
    console.warn('Failed to persist My Works metadata:', err);
  }
}

export function appendWorkHistory(
  entry: Omit<WorkHistoryItem, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
): WorkHistoryItem[] {
  const current = loadWorkHistory();
  const newItem: WorkHistoryItem = {
    id: entry.id || `work-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: entry.createdAt ?? Date.now(),
    fileName: entry.fileName,
    format: entry.format,
    source: entry.source,
    pageCount: entry.pageCount,
    wordCount: entry.wordCount,
    sizeBytes: entry.sizeBytes,
    queueItemId: entry.queueItemId,
  };
  const updated = [newItem, ...current].slice(0, MAX_HISTORY_ITEMS);
  saveWorkHistory(updated);
  return updated;
}

export function removeWorkHistoryItem(id: string): WorkHistoryItem[] {
  const current = loadWorkHistory();
  const updated = current.filter((item) => item.id !== id);
  saveWorkHistory(updated);
  return updated;
}

export function clearWorkHistoryStorage(): WorkHistoryItem[] {
  try {
    localStorage.removeItem(WORK_HISTORY_KEY);
  } catch {
    // ignore
  }
  return [];
}

// ============================================================================
// TRANSIENT BATCH CHECKPOINT & PENDING TXT STORAGE (IndexedDB)
// ============================================================================

function openBatchDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_BATCHES)) {
          db.createObjectStore(STORE_BATCHES, { keyPath: 'batchId' });
        }
        if (!db.objectStoreNames.contains(STORE_TEXTS)) {
          db.createObjectStore(STORE_TEXTS);
        }
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_QUEUE_TEXTS)) {
          db.createObjectStore(STORE_QUEUE_TEXTS);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        console.warn('IndexedDB open error:', request.error);
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

function textKey(batchId: string, index: number): string {
  return `${batchId}::${index}`;
}

export async function saveBatchRecord(record: BatchJobRecord): Promise<void> {
  memoryBatches.set(record.batchId, record);
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_BATCHES, 'readwrite');
      tx.objectStore(STORE_BATCHES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveBatchFileText(batchId: string, index: number, text: string): Promise<void> {
  const key = textKey(batchId, index);
  memoryTexts.set(key, text);
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TEXTS, 'readwrite');
      tx.objectStore(STORE_TEXTS).put(text, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getBatchFileText(batchId: string, index: number): Promise<string | undefined> {
  const key = textKey(batchId, index);
  const db = await openBatchDb();
  if (!db) return memoryTexts.get(key);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TEXTS, 'readonly');
      const req = tx.objectStore(STORE_TEXTS).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : memoryTexts.get(key));
      req.onerror = () => resolve(memoryTexts.get(key));
    } catch {
      resolve(memoryTexts.get(key));
    }
  });
}

export async function deleteBatchFileText(batchId: string, index: number): Promise<void> {
  const key = textKey(batchId, index);
  memoryTexts.delete(key);
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TEXTS, 'readwrite');
      tx.objectStore(STORE_TEXTS).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Loads the most recent unfinished batch on boot/reload.
 * CRITICAL RESUME RULE:
 * Any item that was still 'processing' when the browser closed/refreshed
 * did NOT finish, so it is reset back to 'pending' and batch status becomes
 * 'interrupted'. Clicking Continue will therefore restart from that exact
 * interrupted file (e.g., file 3 instead of skipping to file 4).
 */
export async function loadActiveOrInterruptedBatch(): Promise<BatchJobRecord | null> {
  const db = await openBatchDb();
  let records: BatchJobRecord[] = [];

  if (db) {
    records = await new Promise<BatchJobRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_BATCHES, 'readonly');
        const req = tx.objectStore(STORE_BATCHES).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  } else {
    records = Array.from(memoryBatches.values());
  }

  if (records.length === 0) return null;

  // Sort newest first
  records.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));

  for (const record of records) {
    if (record.status === 'completed') {
      continue;
    }

    let changed = false;
    const normalizedFiles = record.files.map((f) => {
      if (f.status === 'processing') {
        changed = true;
        return { ...f, status: 'pending' as const };
      }
      return f;
    });

    const hasPending = normalizedFiles.some((f) => f.status === 'pending' || f.status === 'failed');
    if (!hasPending) {
      await clearBatch(record.batchId);
      continue;
    }

    const normalized: BatchJobRecord = {
      ...record,
      status: 'interrupted',
      files: normalizedFiles,
      updatedAt: changed ? Date.now() : record.updatedAt,
    };

    if (changed || record.status === 'running') {
      await saveBatchRecord(normalized);
    }

    return normalized;
  }

  return null;
}

export async function clearBatch(batchId: string): Promise<void> {
  const existing = memoryBatches.get(batchId);
  memoryBatches.delete(batchId);
  if (existing) {
    existing.files.forEach((f) => memoryTexts.delete(textKey(batchId, f.index)));
  }

  const db = await openBatchDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_BATCHES, STORE_TEXTS], 'readwrite');
      const batchStore = tx.objectStore(STORE_BATCHES);
      const textStore = tx.objectStore(STORE_TEXTS);

      const getReq = batchStore.get(batchId);
      getReq.onsuccess = () => {
        const rec = getReq.result as BatchJobRecord | undefined;
        if (rec?.files) {
          for (const f of rec.files) {
            textStore.delete(textKey(batchId, f.index));
          }
        }
        batchStore.delete(batchId);
      };
      getReq.onerror = () => {
        batchStore.delete(batchId);
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ============================================================================
// INDIVIDUAL FIFO WORK QUEUE & RETAINED TXT STORAGE (IndexedDB)
// ============================================================================

export function loadParallelLimit(): ParallelLimit {
  try {
    const raw = localStorage.getItem(PARALLEL_LIMIT_KEY);
    const num = Number(raw);
    if (num === 3 || num === 4 || num === 5 || num === 6) {
      return num;
    }
  } catch {
    // ignore
  }
  return 4;
}

export function saveParallelLimit(limit: ParallelLimit): void {
  try {
    localStorage.setItem(PARALLEL_LIMIT_KEY, String(limit));
  } catch {
    // ignore
  }
}

export async function saveWorkQueueItem(item: WorkQueueItem): Promise<void> {
  memoryQueue.set(item.id, item);
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveWorkQueueItems(items: WorkQueueItem[]): Promise<void> {
  if (items.length === 0) return;
  for (const item of items) {
    memoryQueue.set(item.id, item);
  }
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveWorkQueueTexts(entries: { id: string; text: string }[]): Promise<void> {
  if (entries.length === 0) return;
  for (const entry of entries) {
    memoryQueueTexts.set(entry.id, entry.text);
  }
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE_TEXTS, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE_TEXTS);
      for (const entry of entries) {
        store.put(entry.text, entry.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getWorkQueueText(id: string): Promise<string | undefined> {
  const db = await openBatchDb();
  if (!db) return memoryQueueTexts.get(id);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE_TEXTS, 'readonly');
      const req = tx.objectStore(STORE_QUEUE_TEXTS).get(id);
      req.onsuccess = () =>
        resolve(typeof req.result === 'string' ? req.result : memoryQueueTexts.get(id));
      req.onerror = () => resolve(memoryQueueTexts.get(id));
    } catch {
      resolve(memoryQueueTexts.get(id));
    }
  });
}

/**
 * Loads all FIFO queue items on startup.
 * Any item that was still 'processing' when the browser closed/refreshed
 * did NOT finish and download, so it is reset to 'undone' at 0% so
 * clicking Process restarts it cleanly from the beginning (0%).
 */
export async function loadWorkQueue(): Promise<WorkQueueItem[]> {
  const db = await openBatchDb();
  let items: WorkQueueItem[] = [];

  if (db) {
    items = await new Promise<WorkQueueItem[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_QUEUE, 'readonly');
        const req = tx.objectStore(STORE_QUEUE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  } else {
    items = Array.from(memoryQueue.values());
  }

  items.sort((a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt));

  const changedItems: WorkQueueItem[] = [];
  const normalized = items.map((item) => {
    if (item.status === 'processing') {
      const updated: WorkQueueItem = {
        ...item,
        status: 'undone',
        progressPercent: 0,
        currentPage: 0,
        stageLabel: 'Undone (will restart from 0%)',
      };
      changedItems.push(updated);
      return updated;
    }
    return item;
  });

  if (changedItems.length > 0) {
    await saveWorkQueueItems(changedItems);
  }

  return normalized;
}

export async function deleteWorkQueueItem(id: string): Promise<void> {
  memoryQueue.delete(id);
  memoryQueueTexts.delete(id);
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_QUEUE, STORE_QUEUE_TEXTS], 'readwrite');
      tx.objectStore(STORE_QUEUE).delete(id);
      tx.objectStore(STORE_QUEUE_TEXTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearCompletedWorkQueueItems(completedIds: string[]): Promise<void> {
  if (completedIds.length === 0) return;
  for (const id of completedIds) {
    memoryQueue.delete(id);
    memoryQueueTexts.delete(id);
  }
  const db = await openBatchDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_QUEUE, STORE_QUEUE_TEXTS], 'readwrite');
      const qStore = tx.objectStore(STORE_QUEUE);
      const tStore = tx.objectStore(STORE_QUEUE_TEXTS);
      for (const id of completedIds) {
        qStore.delete(id);
        tStore.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ============================================================================
// DOWNLOAD HELPER & FORMATTERS
// ============================================================================

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 2000);
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !isFinite(seconds) || seconds <= 0) return 'Calculating...';
  if (seconds < 60) return `~${Math.ceil(seconds)}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.ceil(seconds % 60);
  return `~${mins}m ${secs}s left`;
}
