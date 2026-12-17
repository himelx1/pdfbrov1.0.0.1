/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FontItem, LayoutSettings } from '../types';
import { generatePDF, PdfProgressInfo } from './pdfGenerator';

export function canUsePdfWorker(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

interface WorkerProgressMsg {
  type: 'progress';
  id: string;
  percent: number;
  currentPage: number;
  stage: string;
}

interface WorkerLogMsg {
  type: 'log';
  id: string;
  message: string;
}

interface WorkerDoneMsg {
  type: 'done';
  id: string;
  arrayBuffer: ArrayBuffer;
  pageCount: number;
}

interface WorkerErrorMsg {
  type: 'error';
  id: string;
  error: string;
}

type WorkerOutMsg = WorkerProgressMsg | WorkerLogMsg | WorkerDoneMsg | WorkerErrorMsg;

function createPdfWorkerInstance(): Worker {
  return new Worker(new URL('../workers/pdfWorker.ts', import.meta.url), {
    type: 'module',
  });
}

function runCompileOnWorker(
  worker: Worker,
  params: {
    text: string;
    settings: LayoutSettings;
    activeFont: FontItem;
    activeBanglaFont?: FontItem;
    sliceBudgetMs?: number;
    onProgress?: (info: PdfProgressInfo) => void;
    onLog?: (msg: string) => void;
  }
): Promise<{ blob: Blob; pageCount: number }> {
  const jobId = `wjob-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    const onMessage = (event: MessageEvent<WorkerOutMsg>) => {
      const msg = event.data;
      if (!msg || msg.id !== jobId) return;

      if (msg.type === 'progress') {
        params.onProgress?.({
          percent: msg.percent,
          currentPage: msg.currentPage,
          stage: msg.stage,
        });
      } else if (msg.type === 'log') {
        params.onLog?.(msg.message);
      } else if (msg.type === 'done') {
        cleanup();
        const blob = new Blob([msg.arrayBuffer], { type: 'application/pdf' });
        resolve({ blob, pageCount: msg.pageCount });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.error || 'Worker PDF compilation failed'));
      }
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err?.message || 'Worker thread crashed during PDF generation'));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);

    worker.postMessage({
      type: 'compile',
      id: jobId,
      text: params.text,
      settings: params.settings,
      activeFont: params.activeFont,
      activeBanglaFont: params.activeBanglaFont,
      sliceBudgetMs: params.sliceBudgetMs ?? 80,
    });
  });
}

/**
 * Compiles a single PDF off the main thread using a Web Worker when supported,
 * seamlessly falling back to the main thread if unavailable.
 */
export async function compilePdfOffThread(params: {
  text: string;
  settings: LayoutSettings;
  activeFont: FontItem;
  activeBanglaFont?: FontItem;
  onLog?: (msg: string) => void;
  onProgress?: (info: PdfProgressInfo) => void;
}): Promise<{ blob: Blob; pageCount: number }> {
  if (canUsePdfWorker()) {
    let worker: Worker | null = null;
    try {
      worker = createPdfWorkerInstance();
      return await runCompileOnWorker(worker, {
        text: params.text,
        settings: params.settings,
        activeFont: params.activeFont,
        activeBanglaFont: params.activeBanglaFont,
        sliceBudgetMs: 80,
        onProgress: params.onProgress,
        onLog: params.onLog,
      });
    } catch (workerErr) {
      console.warn('Worker PDF export failed, falling back to main thread:', workerErr);
    } finally {
      worker?.terminate();
    }
  }

  const doc = await generatePDF(
    params.text,
    params.settings,
    params.activeFont,
    params.activeBanglaFont,
    params.onLog,
    { onProgress: params.onProgress }
  );
  return {
    blob: doc.output('blob'),
    pageCount: doc.getNumberOfPages(),
  };
}

export interface AdaptiveConcurrencyProfile {
  min: number;
  initial: number;
  max: number;
}

export function getAdaptiveConcurrencyProfile(totalPending: number): AdaptiveConcurrencyProfile {
  const cores =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 4;
  const memGB =
    typeof navigator !== 'undefined' && 'deviceMemory' in navigator
      ? Number((navigator as any).deviceMemory) || 4
      : 4;

  let min = 2;
  let initial = 4;
  let max = 5;

  if (memGB <= 2 || cores <= 2) {
    min = 2;
    initial = 3;
    max = 4;
  } else if (memGB <= 4 || cores <= 6) {
    min = 2;
    initial = 4;
    max = 5;
  } else {
    min = 3;
    initial = 5;
    max = 6;
  }

  if (!canUsePdfWorker()) {
    // Main-thread fallback runs concurrent async slices without overloading single thread
    min = 1;
    initial = 2;
    max = 3;
  }

  const count = Math.max(1, totalPending);
  return {
    min: Math.min(min, count),
    initial: Math.min(initial, count),
    max: Math.min(max, count),
  };
}

/**
 * Runs a batch of TXT -> PDF conversions concurrently using an adaptive Web Worker pool
 * (4–6 concurrent PDFs on capable devices, automatically stepping up/down based on live mobile performance).
 */
export async function runAdaptiveParallelBatch(params: {
  pendingIndices: number[];
  loadText: (index: number) => Promise<string>;
  settings: LayoutSettings;
  activeFont: FontItem;
  activeBanglaFont?: FontItem;
  onItemStart: (index: number) => Promise<void>;
  onItemProgress: (index: number, info: PdfProgressInfo, targetConcurrency: number) => void;
  onItemComplete: (index: number, result: { blob: Blob; pageCount: number }) => Promise<void>;
  onLog?: (msg: string) => void;
}): Promise<void> {
  const {
    pendingIndices,
    loadText,
    settings,
    activeFont,
    activeBanglaFont,
    onItemStart,
    onItemProgress,
    onItemComplete,
    onLog,
  } = params;

  if (pendingIndices.length === 0) return;

  const profile = getAdaptiveConcurrencyProfile(pendingIndices.length);
  let targetConcurrency = profile.initial;
  let maxConcurrency = profile.max;

  const useWorkers = canUsePdfWorker();
  const queue: { index: number; attempt: number }[] = pendingIndices.map((index) => ({
    index,
    attempt: 0,
  }));
  const idleWorkers: Worker[] = [];
  const allWorkers = new Set<Worker>();
  let activeCount = 0;
  let lastScaleChangeAt = Date.now();
  let lastErrorAt = 0;
  let fatalError: Error | null = null;
  let finished = false;

  // Monitor main-thread responsiveness (lag) while visible to auto-adjust concurrency (2..6)
  let lagTimer: ReturnType<typeof setTimeout> | null = null;
  let expectedTickAt = Date.now() + 350;

  const stopLagMonitor = () => {
    if (lagTimer !== null) {
      clearTimeout(lagTimer);
      lagTimer = null;
    }
  };

  const scheduleLagMonitor = () => {
    if (finished) return;
    expectedTickAt = Date.now() + 350;
    lagTimer = setTimeout(() => {
      if (finished) return;
      const now = Date.now();
      const isHidden = typeof document !== 'undefined' && document.hidden;

      if (!isHidden) {
        const jitter = now - expectedTickAt;
        if (jitter > 140 && targetConcurrency > profile.min) {
          targetConcurrency = Math.max(profile.min, targetConcurrency - 1);
          lastScaleChangeAt = now;
          onLog?.(`Auto-tuning batch concurrency down to ${targetConcurrency} for smooth responsiveness.`);
        } else if (
          jitter < 35 &&
          targetConcurrency < maxConcurrency &&
          queue.length > 0 &&
          now - lastScaleChangeAt >= 1500 &&
          now - lastErrorAt >= 4000
        ) {
          targetConcurrency = Math.min(maxConcurrency, targetConcurrency + 1);
          lastScaleChangeAt = now;
          onLog?.(`Device running smoothly — scaling batch concurrency up to ${targetConcurrency} parallel PDFs.`);
          pump();
        }
      }

      scheduleLagMonitor();
    }, 350);
  };

  let resolveDone!: () => void;
  let rejectDone!: (err: Error) => void;
  const donePromise = new Promise<void>((res, rej) => {
    resolveDone = res;
    rejectDone = rej;
  });

  const acquireWorker = (): Worker | null => {
    if (!useWorkers) return null;
    const existing = idleWorkers.pop();
    if (existing) return existing;
    const w = createPdfWorkerInstance();
    allWorkers.add(w);
    return w;
  };

  const releaseWorker = (w: Worker | null, healthy: boolean) => {
    if (!w) return;
    if (healthy && !finished) {
      idleWorkers.push(w);
    } else {
      allWorkers.delete(w);
      w.terminate();
    }
  };

  const processNextItem = async (job: { index: number; attempt: number }) => {
    let worker: Worker | null = null;
    let workerHealthy = true;

    try {
      await onItemStart(job.index);
      const rawText = await loadText(job.index);

      let result: { blob: Blob; pageCount: number };
      if (useWorkers && job.attempt < 2) {
        worker = acquireWorker();
        if (worker) {
          result = await runCompileOnWorker(worker, {
            text: rawText,
            settings,
            activeFont,
            activeBanglaFont,
            sliceBudgetMs: 80,
            onLog,
            onProgress: (info) => onItemProgress(job.index, info, targetConcurrency),
          });
        } else {
          const doc = await generatePDF(rawText, settings, activeFont, activeBanglaFont, onLog, {
            onProgress: (info) => onItemProgress(job.index, info, targetConcurrency),
          });
          result = { blob: doc.output('blob'), pageCount: doc.getNumberOfPages() };
        }
      } else {
        const doc = await generatePDF(rawText, settings, activeFont, activeBanglaFont, onLog, {
          onProgress: (info) => onItemProgress(job.index, info, targetConcurrency),
        });
        result = { blob: doc.output('blob'), pageCount: doc.getNumberOfPages() };
      }

      await onItemComplete(job.index, result);
    } catch (err: any) {
      workerHealthy = false;
      lastErrorAt = Date.now();

      // Step down concurrency on worker crash/memory pressure and retry the file cleanly
      if (job.attempt < 2) {
        if (maxConcurrency > 1) {
          maxConcurrency = Math.max(1, targetConcurrency - 1);
          targetConcurrency = Math.min(targetConcurrency, maxConcurrency);
          lastScaleChangeAt = Date.now();
          onLog?.(`Worker pressure detected on file #${job.index + 1}; reducing concurrency to ${targetConcurrency} and retrying.`);
        }
        queue.unshift({ index: job.index, attempt: job.attempt + 1 });
      } else {
        fatalError = err instanceof Error ? err : new Error(err?.message || 'Batch item failed');
      }
    } finally {
      releaseWorker(worker, workerHealthy);
      activeCount--;
      pump();
    }
  };

  const pump = () => {
    if (finished) return;

    if (fatalError && activeCount === 0) {
      finished = true;
      stopLagMonitor();
      rejectDone(fatalError);
      return;
    }

    while (!fatalError && activeCount < targetConcurrency && queue.length > 0) {
      const next = queue.shift()!;
      activeCount++;
      void processNextItem(next);
    }

    if (queue.length === 0 && activeCount === 0 && !fatalError) {
      finished = true;
      stopLagMonitor();
      resolveDone();
    }
  };

  onLog?.(
    `Starting adaptive parallel batch (${profile.initial} concurrent workers, auto-scaling ${profile.min}–${profile.max} based on device performance)...`
  );

  scheduleLagMonitor();
  pump();

  try {
    await donePromise;
  } finally {
    finished = true;
    stopLagMonitor();
    for (const w of allWorkers) {
      w.terminate();
    }
    allWorkers.clear();
    idleWorkers.length = 0;
  }
}

export interface ConfigurableQueueControls {
  kick: () => void;
  abortAll: () => void;
}

/**
 * Runs an individual-item FIFO parallel PDF queue using Web Workers up to the user's
 * selected concurrency limit (3, 4, 5, or 6 PDFs simultaneously).
 * Supports dynamically picking up newly uploaded files, dynamically changing concurrency
 * mid-run, and immediate Worker termination when Processing is turned OFF.
 */
export async function runConfigurableParallelQueue(params: {
  getConcurrencyLimit: () => number;
  pullNextItemId: () => string | null;
  loadJobInput: (id: string) => Promise<{
    text: string;
    settings: LayoutSettings;
    activeFont: FontItem;
    activeBanglaFont?: FontItem;
  }>;
  isAborted: () => boolean;
  onRegisterControls?: (controls: ConfigurableQueueControls) => void;
  onItemProgress: (id: string, info: PdfProgressInfo) => void;
  onItemComplete: (id: string, result: { blob: Blob; pageCount: number }) => Promise<void>;
  onItemError: (id: string, errorMessage: string) => Promise<void>;
  onLog?: (msg: string) => void;
}): Promise<void> {
  const {
    getConcurrencyLimit,
    pullNextItemId,
    loadJobInput,
    isAborted,
    onRegisterControls,
    onItemProgress,
    onItemComplete,
    onItemError,
    onLog,
  } = params;

  const useWorkers = canUsePdfWorker();
  const idleWorkers: Worker[] = [];
  const allWorkers = new Set<Worker>();
  let activeCount = 0;
  let finished = false;
  let forceStopped = false;

  let resolveDone!: () => void;
  const donePromise = new Promise<void>((res) => {
    resolveDone = res;
  });

  const terminateAllWorkers = () => {
    for (const w of allWorkers) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
    allWorkers.clear();
    idleWorkers.length = 0;
  };

  const acquireWorker = (): Worker | null => {
    if (!useWorkers || forceStopped || isAborted()) return null;
    const existing = idleWorkers.pop();
    if (existing) return existing;
    const w = createPdfWorkerInstance();
    allWorkers.add(w);
    return w;
  };

  const releaseWorker = (w: Worker | null, healthy: boolean) => {
    if (!w) return;
    if (healthy && !finished && !forceStopped && !isAborted()) {
      idleWorkers.push(w);
    } else {
      allWorkers.delete(w);
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
  };

  const processItem = async (id: string) => {
    let worker: Worker | null = null;
    let workerHealthy = true;

    try {
      if (forceStopped || isAborted()) return;
      const input = await loadJobInput(id);
      if (forceStopped || isAborted()) return;

      let result: { blob: Blob; pageCount: number } | null = null;

      if (useWorkers) {
        for (let attempt = 0; attempt < 2; attempt++) {
          if (forceStopped || isAborted()) return;
          if (attempt === 0) {
            worker = acquireWorker();
            if (worker) {
              try {
                result = await runCompileOnWorker(worker, {
                  text: input.text,
                  settings: input.settings,
                  activeFont: input.activeFont,
                  activeBanglaFont: input.activeBanglaFont,
                  sliceBudgetMs: 80,
                  onLog,
                  onProgress: (info) => {
                    if (!forceStopped && !isAborted()) {
                      onItemProgress(id, info);
                    }
                  },
                });
                break;
              } catch (workerErr) {
                workerHealthy = false;
                releaseWorker(worker, false);
                worker = null;
                if (forceStopped || isAborted()) return;
                console.warn(`Worker failed for item ${id}, falling back to main thread:`, workerErr);
              }
            }
          } else {
            const doc = await generatePDF(
              input.text,
              input.settings,
              input.activeFont,
              input.activeBanglaFont,
              onLog,
              {
                shouldAbort: () => forceStopped || isAborted(),
                onProgress: (info) => {
                  if (!forceStopped && !isAborted()) {
                    onItemProgress(id, info);
                  }
                },
              }
            );
            if (forceStopped || isAborted()) return;
            result = { blob: doc.output('blob'), pageCount: doc.getNumberOfPages() };
          }
        }
      } else {
        const doc = await generatePDF(
          input.text,
          input.settings,
          input.activeFont,
          input.activeBanglaFont,
          onLog,
          {
            shouldAbort: () => forceStopped || isAborted(),
            onProgress: (info) => {
              if (!forceStopped && !isAborted()) {
                onItemProgress(id, info);
              }
            },
          }
        );
        if (forceStopped || isAborted()) return;
        result = { blob: doc.output('blob'), pageCount: doc.getNumberOfPages() };
      }

      if (forceStopped || isAborted() || !result) return;
      await onItemComplete(id, result);
    } catch (err: any) {
      workerHealthy = false;
      if (!forceStopped && !isAborted()) {
        await onItemError(id, err?.message || 'PDF generation failed');
      }
    } finally {
      releaseWorker(worker, workerHealthy);
      activeCount--;
      if (!forceStopped && !isAborted()) {
        pump();
      } else if (!finished) {
        finished = true;
        terminateAllWorkers();
        resolveDone();
      }
    }
  };

  const pump = () => {
    if (finished) return;

    if (forceStopped || isAborted()) {
      finished = true;
      terminateAllWorkers();
      resolveDone();
      return;
    }

    const limit = Math.max(1, Math.min(6, getConcurrencyLimit()));
    while (activeCount < limit) {
      if (forceStopped || isAborted()) break;
      const nextId = pullNextItemId();
      if (!nextId) break;
      activeCount++;
      void processItem(nextId);
    }

    if (activeCount === 0) {
      finished = true;
      resolveDone();
    }
  };

  onRegisterControls?.({
    kick: () => {
      if (!finished && !forceStopped && !isAborted()) {
        pump();
      }
    },
    abortAll: () => {
      forceStopped = true;
      finished = true;
      terminateAllWorkers();
      resolveDone();
    },
  });

  pump();

  try {
    await donePromise;
  } finally {
    finished = true;
    terminateAllWorkers();
  }
}
