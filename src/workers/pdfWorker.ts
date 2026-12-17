/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FontItem, LayoutSettings } from '../types';
import { generatePDF } from '../utils/pdfGenerator';

interface WorkerCompileRequest {
  type: 'compile';
  id: string;
  text: string;
  settings: LayoutSettings;
  activeFont: FontItem;
  activeBanglaFont?: FontItem;
  sliceBudgetMs?: number;
}

const loadedFontKeys = new Set<string>();

async function ensureWorkerFont(
  font: FontItem | undefined,
  style: 'normal' | 'italic'
): Promise<void> {
  if (!font || font.status !== 'Downloaded and Applied') return;
  const base64 = style === 'italic' ? font.italicBase64 : font.base64;
  if (!base64) return;

  const cacheKey = `${font.name}::${style}::${base64.length}::${base64.slice(0, 24)}`;
  if (loadedFontKeys.has(cacheKey)) return;

  const workerFonts = (self as unknown as { fonts?: { add: (face: FontFace) => void } }).fonts;
  if (typeof FontFace === 'undefined' || !workerFonts || typeof workerFonts.add !== 'function') {
    return;
  }

  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const face = new FontFace(font.name, bytes.buffer, { style, weight: 'normal' });
    await face.load();
    workerFonts.add(face);
    loadedFontKeys.add(cacheKey);
  } catch (err) {
    console.warn(`Worker FontFace load failed for ${font.name} (${style}):`, err);
  }
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerCompileRequest>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = async (event: MessageEvent<WorkerCompileRequest>) => {
  const payload = event.data;
  if (!payload || payload.type !== 'compile') return;

  const { id, text, settings, activeFont, activeBanglaFont, sliceBudgetMs } = payload;

  try {
    await ensureWorkerFont(activeFont, 'normal');
    await ensureWorkerFont(activeFont, 'italic');
    await ensureWorkerFont(activeBanglaFont, 'normal');

    const doc = await generatePDF(
      text,
      settings,
      activeFont,
      activeBanglaFont,
      (message) => {
        workerScope.postMessage({ type: 'log', id, message });
      },
      {
        sliceBudgetMs: sliceBudgetMs ?? 80,
        onProgress: ({ percent, currentPage, stage }) => {
          workerScope.postMessage({
            type: 'progress',
            id,
            percent,
            currentPage,
            stage,
          });
        },
      }
    );

    const pageCount = doc.getNumberOfPages();
    const arrayBuffer = doc.output('arraybuffer') as ArrayBuffer;

    workerScope.postMessage(
      {
        type: 'done',
        id,
        arrayBuffer,
        pageCount,
      },
      [arrayBuffer]
    );
  } catch (err: any) {
    workerScope.postMessage({
      type: 'error',
      id,
      error: err?.message || 'PDF generation failed in worker',
    });
  }
};
