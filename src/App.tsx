/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { FileText, Download, X } from 'lucide-react';
import Header from './components/Header';
import Navigation from './components/Navigation';
import RouteA_PDFPlatform from './components/RouteA_PDFPlatform';
import RouteB_TXTEditor from './components/RouteB_TXTEditor';
import RouteC_InfoPage from './components/RouteC_InfoPage';
import RouteD_WordEliminator from './components/RouteD_WordEliminator';
import RouteE_Tools from './components/RouteE_Tools';
import RouteF_MyWorks from './components/RouteF_MyWorks';
import LoadingScreen from './components/LoadingScreen';
import { TxtEditorTutorial } from './components/tutorials/TxtEditorTutorial';
import { VocabAnalyzerTutorial } from './components/tutorials/VocabAnalyzerTutorial';
import { ToolsHubTutorial } from './components/tutorials/ToolsHubTutorial';
import {
  RouteType,
  LayoutSettings,
  FontItem,
  WorkHistoryItem,
  ActiveExportJob,
  WorkSource,
  BatchTxtEntry,
  ParallelLimit,
  WorkQueueItem,
} from './types';
import { PRELOADED_FONTS, BANGLA_FONTS, downloadGoogleFont, injectFontFace } from './utils/fontLoader';
import {
  compilePdfOffThread,
  ConfigurableQueueControls,
  runConfigurableParallelQueue,
} from './utils/pdfWorkerRunner';
import {
  loadWorkHistory,
  appendWorkHistory,
  removeWorkHistoryItem,
  clearWorkHistoryStorage,
  loadParallelLimit,
  saveParallelLimit,
  loadWorkQueue,
  saveWorkQueueItem,
  saveWorkQueueItems,
  saveWorkQueueTexts,
  getWorkQueueText,
  deleteWorkQueueItem,
  clearCompletedWorkQueueItems,
  triggerBlobDownload,
} from './utils/workStorage';

const DEFAULT_TUTORIAL_TEXT = `#PDFBRO MASTERCLASS#

Welcome to the PDFBRO mobile document formatting and vector compilation platform. This is a fully functional document editor designed to flow text into elegant, highly customized multi-column page layouts.

#I. INLINE FORMATTING ENGINE#
This system processes inline string expressions dynamically during PDF compilation. For example:
- Wrap text in hashes to render #bold font weight#.
- Wrap text in percent signs to render %italic font style%.
- Combine both to achieve #%bold and italic emphasis%#.

#II. ADVANCED PAGES FLOW LAYOUT#
The pages flow algorithm automatically measures text geometry using high-precision HTML5 canvas metrics. When content exceeds the printable column bounds, it seamlessly wraps or breaks across multiple columns or pages.

#III. ALIGNMENT & WORD SPACING#
Whether you select Left, Right, Center, or Justified, the PDF vector translation engine produces a perfect physical sheet layout matching your workspace configuration. When "Justified" is enabled, the layout engine computes proportional word-spacing gaps to fill columns perfectly.

#IV. HEADERS, FOOTERS & MARKERS#
Create up to 3 individual text markers (e.g., #PDFBRO CREATIONS#) with independent alignments and style flags. Use automated page counters to number pages dynamically.`;

async function withBackgroundExportLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    try {
      return await navigator.locks.request('pdfbro_active_export', { mode: 'shared' }, () => task());
    } catch {
      return task();
    }
  }
  return task();
}

async function yieldBetweenDownloads(): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden && typeof MessageChannel !== 'undefined') {
    await new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.onmessage = null;
        ch.port1.close();
        ch.port2.close();
        resolve();
      };
      ch.port2.postMessage(null);
    });
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 120));
}

export default function App() {
  // Startup Loading Screen State
  const [isLoadingScreen, setIsLoadingScreen] = useState<boolean>(true);

  // Navigation State (Starts at 'A' - PDF Editor)
  const [currentRoute, setCurrentRoute] = useState<RouteType>('A');
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);

  // Loading Screen Timer
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoadingScreen(false);
    }, 1300);
    return () => clearTimeout(timer);
  }, []);

  // PDF Platform States (Isolated from TXT Editor)
  const [textContent, setTextContent] = useState<string>('');
  const [settings, setSettings] = useState<LayoutSettings>({
    pageSizePreset: 'Letter',
    customWidth: '8.5',
    customHeight: '11.0',
    marginPreset: '0.5',
    customMarginTop: '0.5',
    customMarginBottom: '0.5',
    customMarginLeft: '0.5',
    customMarginRight: '0.5',
    columns: '1',
    fontSize: '11',
    lineSpacing: '1.4',
    alignment: 'Left',
    markerPlacement: 'Bottom Center',
    counterStyle: 'Page 1, Page 2',
    counterFontSize: '8',
    customTexts: [],
    compression: 'Balanced',
    documentTheme: 'White',
  });

  // Fonts state management
  const [fontsList, setFontsList] = useState<FontItem[]>(PRELOADED_FONTS);
  const [activeFont, setActiveFont] = useState<FontItem>({
    id: 'poppins',
    name: 'Poppins',
    category: 'Sans-Serif',
    status: 'Not Downloaded',
  });

  // Bangla Fonts state management
  const [banglaFontsList, setBanglaFontsList] = useState<FontItem[]>(BANGLA_FONTS);
  const [activeBanglaFont, setActiveBanglaFont] = useState<FontItem>({
    id: 'noto-sans-bengali',
    name: 'Noto Sans Bengali',
    category: 'Sans-Serif',
    status: 'Not Downloaded',
  });

  // Compiler & Background Export Coordinator State
  const [compilationLogs, setCompilationLogs] = useState<string[]>([]);
  const [workHistory, setWorkHistory] = useState<WorkHistoryItem[]>(() => loadWorkHistory());
  const [activeJobs, setActiveJobs] = useState<ActiveExportJob[]>([]);
  const [workQueue, setWorkQueue] = useState<WorkQueueItem[]>([]);
  const workQueueRef = useRef<WorkQueueItem[]>([]);
  const [parallelLimit, setParallelLimit] = useState<ParallelLimit>(() => loadParallelLimit());
  const parallelLimitRef = useRef<ParallelLimit>(parallelLimit);
  const [isProcessingOn, setIsProcessingOn] = useState<boolean>(false);
  const processingTokenRef = useRef<number>(0);
  const queueControlsRef = useRef<ConfigurableQueueControls | null>(null);
  const nextSequenceRef = useRef<number>(1);

  const isCompiling = activeJobs.length > 0 || isProcessingOn;

  // Logger helper
  const addLog = (msg: string) => {
    setCompilationLogs((prev) => [...prev, `${new Date().toLocaleTimeString()}: ${msg}`]);
  };

  const clearLogs = () => {
    setCompilationLogs([]);
  };

  // Compile default startup fonts (Poppins & Noto Sans Bengali) in background on initial boot
  useEffect(() => {
    const loadDefaultFonts = async () => {
      // 1. Load English font (Poppins)
      try {
        const poppinsFont = PRELOADED_FONTS.find((f) => f.id === 'poppins');
        if (poppinsFont) {
          const fontData = await downloadGoogleFont('Poppins', 'normal');
          injectFontFace('Poppins', fontData.base64, fontData.format, 'normal');
          
          let italicBase64: string | undefined = undefined;
          try {
            const italicFontData = await downloadGoogleFont('Poppins', 'italic');
            italicBase64 = italicFontData.base64;
            injectFontFace('Poppins', italicFontData.base64, italicFontData.format, 'italic');
          } catch (e) {
            console.warn('Failed to load default italic Poppins on boot:', e);
          }
          
          const updatedFont: FontItem = {
            ...poppinsFont,
            base64: fontData.base64,
            italicBase64,
            status: 'Downloaded and Applied',
          };
          setFontsList((prev) => prev.map((f) => (f.id === 'poppins' ? updatedFont : f)));
          setActiveFont(updatedFont);
        }
      } catch (err) {
        console.error('Failed to load default font Poppins on boot:', err);
      }

      // 2. Load default Bangla font (Noto Sans Bengali)
      try {
        const defaultBangla = BANGLA_FONTS.find((f) => f.id === 'noto-sans-bengali');
        if (defaultBangla) {
          const fontData = await downloadGoogleFont('Noto Sans Bengali');
          injectFontFace('Noto Sans Bengali', fontData.base64, fontData.format);

          const updatedFont: FontItem = {
            ...defaultBangla,
            base64: fontData.base64,
            status: 'Downloaded and Applied',
          };
          setBanglaFontsList((prev) => prev.map((f) => (f.id === 'noto-sans-bengali' ? updatedFont : f)));
          setActiveBanglaFont(updatedFont);
        }
      } catch (err) {
        console.error('Failed to load default Bangla font Noto Sans Bengali on boot:', err);
      }
    };
    loadDefaultFonts();

    // Load persisted FIFO work queue and normalize any interrupted 'processing' items to 'undone' (0%)
    loadWorkQueue().then((loadedItems) => {
      workQueueRef.current = loadedItems;
      setWorkQueue(loadedItems);
      const maxSeq = loadedItems.reduce((max, item) => Math.max(max, item.sequence || 0), 0);
      nextSequenceRef.current = maxSeq + 1;
    });
  }, []);

  // Export Filename Popup State
  const [showExportModal, setShowExportModal] = useState<boolean>(false);
  const [exportFilename, setExportFilename] = useState<string>('');

  // PDF Editor Tutorial State
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(false);
  const [showFirstTimePrompt, setShowFirstTimePrompt] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pdfbro_tutorial_seen') === null;
    } catch {
      return false;
    }
  });

  const handleStartTutorial = () => {
    try {
      localStorage.setItem('pdfbro_tutorial_seen', 'true');
    } catch (e) {
      console.warn(e);
    }
    setShowFirstTimePrompt(false);
    setIsTutorialOpen(true);
  };

  const handleDismissPrompt = () => {
    try {
      localStorage.setItem('pdfbro_tutorial_seen', 'true');
    } catch (e) {
      console.warn(e);
    }
    setShowFirstTimePrompt(false);
  };

  const handleOpenTutorial = () => {
    setIsTutorialOpen(true);
  };

  // Work History Metadata Helpers
  const recordWork = useCallback(
    (entry: Omit<WorkHistoryItem, 'id' | 'createdAt'>) => {
      const updated = appendWorkHistory(entry);
      setWorkHistory(updated);
    },
    []
  );

  const handleDeleteWorkItem = useCallback((id: string) => {
    setWorkHistory(removeWorkHistoryItem(id));
  }, []);

  const handleClearWorkHistory = useCallback(() => {
    setWorkHistory(clearWorkHistoryStorage());
  }, []);

  // Compute rolling ETA from elapsed time & percentage
  const computeEta = (startedAt: number, percent: number): number | null => {
    if (percent < 5) return null;
    const elapsedSec = (Date.now() - startedAt) / 1000;
    if (elapsedSec < 0.4) return null;
    const totalEstimatedSec = elapsedSec / (percent / 100);
    return Math.max(1, Math.round(totalEstimatedSec - elapsedSec));
  };

  // Run single non-blocking PDF export (used by PDF Editor Export)
  const runSinglePdfExportJob = useCallback(
    async ({
      text,
      fileName,
      source,
      customSettings,
      kind,
    }: {
      text: string;
      fileName: string;
      source: WorkSource;
      customSettings: LayoutSettings;
      kind: 'editor-pdf';
    }) => {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const startedAt = Date.now();

      setActiveJobs((prev) => [
        ...prev,
        {
          id: jobId,
          kind,
          fileName,
          progressPercent: 1,
          currentPage: 1,
          stageLabel: 'Initializing export...',
          startedAt,
          etaSeconds: null,
        },
      ]);

      setCompilationLogs([]);
      const logWriter = (msg: string) => {
        setCompilationLogs((prev) => [...prev, `${new Date().toLocaleTimeString()}: ${msg}`]);
      };

      try {
        await withBackgroundExportLock(async () => {
          logWriter(`Loading layout grid settings for ${fileName}...`);
          const { blob, pageCount } = await compilePdfOffThread({
            text,
            settings: customSettings,
            activeFont,
            activeBanglaFont,
            onLog: logWriter,
            onProgress: ({ percent, currentPage, stage }) => {
              setActiveJobs((prev) =>
                prev.map((j) =>
                  j.id === jobId
                    ? {
                        ...j,
                        progressPercent: percent,
                        currentPage,
                        stageLabel: stage,
                        etaSeconds: computeEta(startedAt, percent),
                      }
                    : j
                )
              );
            },
          });

          logWriter(`Streaming file binary payload...`);
          triggerBlobDownload(blob, fileName);

          recordWork({
            fileName,
            format: 'PDF',
            source,
            pageCount,
            sizeBytes: blob.size,
          });

          logWriter(`Export Completed successfully as ${fileName}.`);
        });
      } catch (err: any) {
        logWriter(`Critical Compilation Error: ${err.message || 'System crash'}`);
        console.error(err);
      } finally {
        setActiveJobs((prev) => prev.filter((j) => j.id !== jobId));
      }
    },
    [activeFont, activeBanglaFont, recordWork]
  );

  // Triggered when user clicks Export button in header
  const handleOpenExportModal = () => {
    setExportFilename('');
    setShowExportModal(true);
  };

  const handleConfirmExport = () => {
    setShowExportModal(false);

    let cleanName = exportFilename.trim();
    if (cleanName.toLowerCase().endsWith('.pdf')) {
      cleanName = cleanName.slice(0, -4).trim();
    }
    if (!cleanName) {
      cleanName = 'Document';
    }
    const finalFileName = `${cleanName}.pdf`;

    void runSinglePdfExportJob({
      text: textContent,
      fileName: finalFileName,
      source: 'PDF Editor',
      customSettings: { ...settings, customTexts: [...settings.customTexts] },
      kind: 'editor-pdf',
    });
  };

  // Ensure fonts snapshot is injected & loaded with base64 for Web Workers
  const resolveFontPair = useCallback(
    async (
      enCandidate?: FontItem,
      bnCandidate?: FontItem
    ): Promise<{ enFont: FontItem; bnFont?: FontItem }> => {
      let enFont = enCandidate || activeFont;
      let bnFont = bnCandidate ?? activeBanglaFont;

      if (enFont.base64 && enFont.status === 'Downloaded and Applied') {
        injectFontFace(enFont.name, enFont.base64, 'truetype', 'normal');
        if (enFont.italicBase64) {
          injectFontFace(enFont.name, enFont.italicBase64, 'truetype', 'italic');
        }
      } else if (enFont.id === activeFont.id && activeFont.base64) {
        enFont = activeFont;
      } else if (!enFont.id.startsWith('custom-')) {
        try {
          const loaded = await downloadGoogleFont(enFont.name, 'normal');
          injectFontFace(enFont.name, loaded.base64, loaded.format, 'normal');
          let italicBase64: string | undefined;
          try {
            const italicLoaded = await downloadGoogleFont(enFont.name, 'italic');
            italicBase64 = italicLoaded.base64;
            injectFontFace(enFont.name, italicLoaded.base64, italicLoaded.format, 'italic');
          } catch {
            // italic optional
          }
          enFont = {
            ...enFont,
            base64: loaded.base64,
            italicBase64,
            status: 'Downloaded and Applied',
          };
        } catch {
          // fallback gracefully
        }
      }

      if (bnFont) {
        if (bnFont.base64 && bnFont.status === 'Downloaded and Applied') {
          injectFontFace(bnFont.name, bnFont.base64, 'truetype', 'normal');
        } else if (activeBanglaFont && bnFont.id === activeBanglaFont.id && activeBanglaFont.base64) {
          bnFont = activeBanglaFont;
        } else {
          try {
            const loaded = await downloadGoogleFont(bnFont.name);
            injectFontFace(bnFont.name, loaded.base64, loaded.format);
            bnFont = { ...bnFont, base64: loaded.base64, status: 'Downloaded and Applied' };
          } catch {
            // fallback gracefully
          }
        }
      }

      return { enFont, bnFont };
    },
    [activeFont, activeBanglaFont]
  );

  const handleChangeParallelLimit = useCallback(
    (limit: ParallelLimit) => {
      parallelLimitRef.current = limit;
      setParallelLimit(limit);
      saveParallelLimit(limit);
      queueControlsRef.current?.kick();
    },
    []
  );

  // Add uploaded TXT or extracted ZIP TXT files to My Works in strict FIFO order
  const handleEnqueueFiles = useCallback(
    async (entries: BatchTxtEntry[], sourceType: 'txt' | 'zip', sourceLabel?: string): Promise<number> => {
      if (entries.length === 0) return 0;

      const now = Date.now();
      const newItems: WorkQueueItem[] = [];
      const textEntries: { id: string; text: string }[] = [];

      for (const entry of entries) {
        const seq = nextSequenceRef.current++;
        const id = `wq-${now}-${seq}-${Math.random().toString(36).slice(2, 6)}`;
        newItems.push({
          id,
          sequence: seq,
          fileName: entry.fileName,
          outputName: entry.outputName,
          sizeBytes: entry.sizeBytes,
          sourceType,
          sourceLabel,
          status: 'queued',
          progressPercent: 0,
          currentPage: 0,
          stageLabel: 'Queued (FIFO)',
          createdAt: now,
          settingsSnapshot: {
            ...settings,
            customTexts: [...settings.customTexts],
          },
          activeFontSnapshot: { ...activeFont },
          activeBanglaFontSnapshot: activeBanglaFont ? { ...activeBanglaFont } : undefined,
        });
        textEntries.push({ id, text: entry.content });
      }

      await saveWorkQueueTexts(textEntries);
      await saveWorkQueueItems(newItems);

      const merged = [...workQueueRef.current, ...newItems].sort(
        (a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt)
      );
      workQueueRef.current = merged;
      setWorkQueue(merged);

      // If processing is already ON, pick up new FIFO files immediately as slots free up
      queueControlsRef.current?.kick();
      return newItems.length;
    },
    [settings, activeFont, activeBanglaFont]
  );

  // Start / Restart FIFO parallel processing (unfinished/undone items always restart at 0%)
  const handleStartProcessing = useCallback(async () => {
    if (isProcessingOn) {
      queueControlsRef.current?.kick();
      return;
    }

    const currentItems = workQueueRef.current;
    const unfinished = currentItems.filter(
      (item) => item.status === 'queued' || item.status === 'undone'
    );
    if (unfinished.length === 0) return;

    const { enFont, bnFont } = await resolveFontPair(activeFont, activeBanglaFont);
    const currentSettingsSnapshot: LayoutSettings = {
      ...settings,
      customTexts: [...settings.customTexts],
    };

    // Reset all unfinished / undone items cleanly back to 'queued' at 0%
    const preparedItems = currentItems.map((item) =>
      item.status === 'queued' || item.status === 'undone'
        ? {
            ...item,
            status: 'queued' as const,
            progressPercent: 0,
            currentPage: 0,
            stageLabel: 'Waiting in FIFO queue',
            error: undefined,
            settingsSnapshot: item.settingsSnapshot || currentSettingsSnapshot,
            activeFontSnapshot: enFont,
            activeBanglaFontSnapshot: bnFont,
          }
        : item
    );

    workQueueRef.current = preparedItems;
    setWorkQueue(preparedItems);
    await saveWorkQueueItems(preparedItems.filter((i) => i.status === 'queued'));

    const myToken = ++processingTokenRef.current;
    setIsProcessingOn(true);

    // Serialize browser auto-downloads so simultaneous worker completions never drop downloads
    let downloadQueue = Promise.resolve();
    const enqueueDownload = (blob: Blob, outputName: string) => {
      const next = downloadQueue.then(async () => {
        if (processingTokenRef.current !== myToken) return;
        triggerBlobDownload(blob, outputName);
        await yieldBetweenDownloads();
      });
      downloadQueue = next.catch(() => {});
      return next;
    };

    try {
      await withBackgroundExportLock(async () => {
        await runConfigurableParallelQueue({
          getConcurrencyLimit: () => parallelLimitRef.current,
          isAborted: () => processingTokenRef.current !== myToken,
          onRegisterControls: (controls) => {
            queueControlsRef.current = controls;
          },
          pullNextItemId: () => {
            if (processingTokenRef.current !== myToken) return null;
            const sorted = [...workQueueRef.current].sort(
              (a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt)
            );
            const nextItem = sorted.find(
              (item) => item.status === 'queued' || item.status === 'undone'
            );
            if (!nextItem) return null;

            const updatedItem: WorkQueueItem = {
              ...nextItem,
              status: 'processing',
              progressPercent: 1,
              currentPage: 1,
              stageLabel: 'Starting...',
            };
            const updatedList = workQueueRef.current.map((item) =>
              item.id === nextItem.id ? updatedItem : item
            );
            workQueueRef.current = updatedList;
            setWorkQueue(updatedList);
            void saveWorkQueueItem(updatedItem);

            return nextItem.id;
          },
          loadJobInput: async (id) => {
            const item = workQueueRef.current.find((i) => i.id === id);
            const rawText = (await getWorkQueueText(id)) ?? '';
            return {
              text: rawText,
              settings: item?.settingsSnapshot || currentSettingsSnapshot,
              activeFont: item?.activeFontSnapshot || enFont,
              activeBanglaFont: item?.activeBanglaFontSnapshot || bnFont,
            };
          },
          onItemProgress: (id, { percent, currentPage, stage }) => {
            if (processingTokenRef.current !== myToken) return;
            const updatedList = workQueueRef.current.map((item) =>
              item.id === id && item.status === 'processing'
                ? {
                    ...item,
                    progressPercent: percent,
                    currentPage,
                    stageLabel: stage,
                  }
                : item
            );
            workQueueRef.current = updatedList;
            setWorkQueue(updatedList);
          },
          onItemComplete: async (id, { blob, pageCount }) => {
            if (processingTokenRef.current !== myToken) return;
            const item = workQueueRef.current.find((i) => i.id === id);
            if (!item) return;

            // Update visual progress to downloading state
            const downloadingList = workQueueRef.current.map((w) =>
              w.id === id
                ? { ...w, progressPercent: 99, currentPage: pageCount, stageLabel: 'Downloading PDF...' }
                : w
            );
            workQueueRef.current = downloadingList;
            setWorkQueue(downloadingList);

            await enqueueDownload(blob, item.outputName);
            if (processingTokenRef.current !== myToken) return;

            const completedAt = Date.now();
            recordWork({
              fileName: item.outputName,
              format: 'PDF',
              source: item.sourceType === 'zip' ? 'Batch ZIP to PDF' : 'Multiple TXT to PDF',
              pageCount,
              sizeBytes: blob.size,
              queueItemId: item.id,
            });

            // Mark completed ONLY AFTER download + metadata succeed, retaining original TXT in IndexedDB
            const completedItem: WorkQueueItem = {
              ...item,
              status: 'completed',
              progressPercent: 100,
              currentPage: pageCount,
              stageLabel: 'Completed & downloaded',
              pageCount,
              pdfSizeBytes: blob.size,
              completedAt,
            };
            const updatedList = workQueueRef.current.map((w) =>
              w.id === id ? completedItem : w
            );
            workQueueRef.current = updatedList;
            setWorkQueue(updatedList);
            await saveWorkQueueItem(completedItem);

            addLog(`Completed & downloaded: ${item.outputName} (${pageCount} pages)`);
          },
          onItemError: async (id, errorMessage) => {
            if (processingTokenRef.current !== myToken) return;
            const item = workQueueRef.current.find((i) => i.id === id);
            if (!item) return;
            const undoneItem: WorkQueueItem = {
              ...item,
              status: 'undone',
              progressPercent: 0,
              currentPage: 0,
              stageLabel: 'Undone (will restart from 0%)',
              error: errorMessage,
            };
            const updatedList = workQueueRef.current.map((w) =>
              w.id === id ? undoneItem : w
            );
            workQueueRef.current = updatedList;
            setWorkQueue(updatedList);
            await saveWorkQueueItem(undoneItem);
            addLog(`File marked undone (${item.fileName}): ${errorMessage}`);
          },
          onLog: addLog,
        });

        await downloadQueue;
      });
    } finally {
      if (processingTokenRef.current === myToken) {
        queueControlsRef.current = null;
        setIsProcessingOn(false);
      }
    }
  }, [isProcessingOn, activeFont, activeBanglaFont, settings, resolveFontPair, recordWork]);

  // Turn Off Processing after user confirmation
  const handleConfirmTurnOffProcessing = useCallback(async () => {
    processingTokenRef.current++;
    queueControlsRef.current?.abortAll();
    queueControlsRef.current = null;
    setIsProcessingOn(false);

    const changed: WorkQueueItem[] = [];
    const updatedList = workQueueRef.current.map((item) => {
      if (item.status === 'processing' || item.status === 'queued') {
        const undoneItem: WorkQueueItem = {
          ...item,
          status: 'undone',
          progressPercent: 0,
          currentPage: 0,
          stageLabel: 'Undone (will restart from 0%)',
        };
        changed.push(undoneItem);
        return undoneItem;
      }
      return item;
    });

    workQueueRef.current = updatedList;
    setWorkQueue(updatedList);

    if (changed.length > 0) {
      await saveWorkQueueItems(changed);
    }
    addLog(`Processing turned OFF. ${changed.length} unfinished file(s) marked undone; completed PDFs preserved.`);
  }, []);

  const handleRemoveQueueItem = useCallback(async (id: string) => {
    const target = workQueueRef.current.find((i) => i.id === id);
    if (target?.status === 'processing') return;
    const updatedList = workQueueRef.current.filter((i) => i.id !== id);
    workQueueRef.current = updatedList;
    setWorkQueue(updatedList);
    await deleteWorkQueueItem(id);
  }, []);

  const handleRequeueCompletedItem = useCallback(async (id: string) => {
    const target = workQueueRef.current.find((i) => i.id === id);
    if (!target) return;
    const requeued: WorkQueueItem = {
      ...target,
      sequence: nextSequenceRef.current++,
      status: 'queued',
      progressPercent: 0,
      currentPage: 0,
      stageLabel: 'Queued (re-run from 0%)',
      error: undefined,
      settingsSnapshot: {
        ...settings,
        customTexts: [...settings.customTexts],
      },
      activeFontSnapshot: { ...activeFont },
      activeBanglaFontSnapshot: activeBanglaFont ? { ...activeBanglaFont } : undefined,
    };
    const updatedList = workQueueRef.current
      .map((i) => (i.id === id ? requeued : i))
      .sort((a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt));
    workQueueRef.current = updatedList;
    setWorkQueue(updatedList);
    await saveWorkQueueItem(requeued);
    queueControlsRef.current?.kick();
  }, [settings, activeFont, activeBanglaFont]);

  const handleDownloadOriginalTxt = useCallback(async (id: string, fileName: string) => {
    const txt = await getWorkQueueText(id);
    if (txt === undefined) return;
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, fileName);
  }, []);

  const handleClearCompletedQueue = useCallback(async () => {
    const completedIds = workQueueRef.current
      .filter((i) => i.status === 'completed')
      .map((i) => i.id);
    if (completedIds.length === 0) return;
    const idSet = new Set(completedIds);
    const remaining = workQueueRef.current.filter((i) => !idSet.has(i.id));
    workQueueRef.current = remaining;
    setWorkQueue(remaining);
    await clearCompletedWorkQueueItems(completedIds);
  }, []);

  const handleStartProcessingAndOpenWorks = useCallback(() => {
    setCurrentRoute('F');
    void handleStartProcessing();
  }, [handleStartProcessing]);

  const pendingQueueCount = workQueue.filter((i) => i.status !== 'completed').length;
  const activeQueueCount = workQueue.filter((i) => i.status === 'processing').length;

  // 1. Initial boot loading screen
  if (isLoadingScreen) {
    return <LoadingScreen />;
  }

  return (
    <div className="flex h-screen flex-col bg-[#0B0F19] text-[#F9FAFB] overflow-hidden">
      
      {/* Persistent Header */}
      <Header
        onToggleMenu={() => setIsMenuOpen(!isMenuOpen)}
        onExport={handleOpenExportModal}
        isCompiling={isCompiling}
        currentRoute={currentRoute}
        onNavigate={(route) => setCurrentRoute(route)}
        onOpenTutorial={handleOpenTutorial}
      />

      {/* Slideout navigation overlay menu */}
      <Navigation
        isOpen={isMenuOpen}
        onClose={() => setIsMenuOpen(false)}
        activeRoute={currentRoute}
        onNavigate={(route) => setCurrentRoute(route)}
        onCompilationLogs={compilationLogs}
        clearLogs={clearLogs}
        activeJobsCount={activeJobs.length + activeQueueCount}
        hasResumableBatch={pendingQueueCount > 0 && !isProcessingOn}
      />

      {/* Primary routing views containers */}
      <div className="flex-1 overflow-hidden min-h-0">
        {currentRoute === 'A' && (
          <RouteA_PDFPlatform
            textContent={textContent}
            setTextContent={setTextContent}
            settings={settings}
            setSettings={setSettings}
            activeFont={activeFont}
            setActiveFont={setActiveFont}
            fontsList={fontsList}
            setFontsList={setFontsList}
            activeBanglaFont={activeBanglaFont}
            setActiveBanglaFont={setActiveBanglaFont}
            banglaFontsList={banglaFontsList}
            setBanglaFontsList={setBanglaFontsList}
            isCompiling={isCompiling}
            onCompilationLogs={compilationLogs}
            clearLogs={clearLogs}
            addLog={addLog}
            isTutorialOpen={isTutorialOpen}
            setIsTutorialOpen={setIsTutorialOpen}
            showFirstTimePrompt={showFirstTimePrompt}
            onStartTutorial={handleStartTutorial}
            onDismissPrompt={handleDismissPrompt}
            pendingQueueCount={pendingQueueCount}
            isProcessingOn={isProcessingOn}
            parallelLimit={parallelLimit}
            onChangeParallelLimit={handleChangeParallelLimit}
            onEnqueueFiles={handleEnqueueFiles}
            onStartProcessingAndOpenWorks={handleStartProcessingAndOpenWorks}
            onNavigateToWorks={() => setCurrentRoute('F')}
          />
        )}

        {currentRoute === 'B' && (
          <>
            <RouteB_TXTEditor onRecordWork={recordWork} />
            <TxtEditorTutorial 
              isOpen={isTutorialOpen} 
              onClose={() => setIsTutorialOpen(false)} 
            />
          </>
        )}

        {currentRoute === 'C' && (
          <RouteC_InfoPage onBack={() => setCurrentRoute('A')} />
        )}

        {currentRoute === 'D' && (
          <>
            <RouteD_WordEliminator onRecordWork={recordWork} />
            <VocabAnalyzerTutorial 
              isOpen={isTutorialOpen} 
              onClose={() => setIsTutorialOpen(false)} 
            />
          </>
        )}

        {currentRoute === 'E' && (
          <>
            <RouteE_Tools />
            <ToolsHubTutorial 
              isOpen={isTutorialOpen} 
              onClose={() => setIsTutorialOpen(false)} 
            />
          </>
        )}

        {currentRoute === 'F' && (
          <RouteF_MyWorks
            workQueue={workQueue}
            workHistory={workHistory}
            activeJobs={activeJobs}
            parallelLimit={parallelLimit}
            isProcessingOn={isProcessingOn}
            onChangeParallelLimit={handleChangeParallelLimit}
            onStartProcessing={() => void handleStartProcessing()}
            onConfirmTurnOffProcessing={() => void handleConfirmTurnOffProcessing()}
            onRemoveQueueItem={(id) => void handleRemoveQueueItem(id)}
            onRequeueCompletedItem={(id) => void handleRequeueCompletedItem(id)}
            onDownloadOriginalTxt={(id, fileName) => void handleDownloadOriginalTxt(id, fileName)}
            onClearCompletedQueue={() => void handleClearCompletedQueue()}
            onDeleteWorkItem={handleDeleteWorkItem}
            onClearWorkHistory={handleClearWorkHistory}
            onNavigate={(route) => setCurrentRoute(route)}
          />
        )}
      </div>

      {/* PDF Export Filename Popup Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#1F2937] bg-[#111827] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#1F2937] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="rounded-full bg-blue-500/10 p-2 text-blue-400">
                  <FileText className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                  Export PDF
                </h3>
              </div>
              <button
                onClick={() => setShowExportModal(false)}
                className="rounded-lg p-1 text-[#9CA3AF] hover:bg-[#1F2937] hover:text-white transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            
            <div className="space-y-2">
              <label htmlFor="export-filename-input" className="block text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF]">
                File name:
              </label>
              <input
                id="export-filename-input"
                type="text"
                autoFocus
                value={exportFilename}
                onChange={(e) => setExportFilename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleConfirmExport();
                  }
                }}
                placeholder="Enter file name (e.g. My Report)"
                className="w-full rounded-lg bg-[#0B0F19] border border-[#1F2937] px-3.5 py-2.5 text-xs text-white focus:border-blue-500 focus:outline-none transition-all placeholder:text-gray-600 font-medium"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setShowExportModal(false)}
                className="flex-1 rounded-lg bg-[#1F2937] hover:bg-[#374151] text-[#F9FAFB] text-xs font-bold py-2.5 px-4 border border-[#374151]/50 transition-all active:scale-95 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmExport}
                className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold py-2.5 px-4 transition-all active:scale-95 shadow-md shadow-blue-600/20 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>Export</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
