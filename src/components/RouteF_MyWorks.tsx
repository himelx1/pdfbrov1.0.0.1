/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  FileText,
  FileCode,
  Search,
  Trash2,
  Play,
  Power,
  AlertTriangle,
  Clock,
  FolderOpen,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Circle,
  RotateCcw,
  Loader2,
  ArrowRight,
  FolderKanban,
  Download,
  X,
} from 'lucide-react';
import {
  ActiveExportJob,
  ParallelLimit,
  RouteType,
  WorkFormat,
  WorkHistoryItem,
  WorkQueueItem,
} from '../types';
import { formatBytes, formatEta } from '../utils/workStorage';

interface RouteF_MyWorksProps {
  workQueue: WorkQueueItem[];
  workHistory: WorkHistoryItem[];
  activeJobs: ActiveExportJob[];
  parallelLimit: ParallelLimit;
  isProcessingOn: boolean;
  onChangeParallelLimit: (limit: ParallelLimit) => void;
  onStartProcessing: () => void;
  onConfirmTurnOffProcessing: () => void;
  onRemoveQueueItem: (id: string) => void;
  onRequeueCompletedItem: (id: string) => void;
  onDownloadOriginalTxt: (id: string, fileName: string) => void;
  onClearCompletedQueue: () => void;
  onDeleteWorkItem: (id: string) => void;
  onClearWorkHistory: () => void;
  onNavigate: (route: RouteType) => void;
}

const PARALLEL_OPTIONS: ParallelLimit[] = [3, 4, 5, 6];

export default function RouteF_MyWorks({
  workQueue,
  workHistory,
  activeJobs,
  parallelLimit,
  isProcessingOn,
  onChangeParallelLimit,
  onStartProcessing,
  onConfirmTurnOffProcessing,
  onRemoveQueueItem,
  onRequeueCompletedItem,
  onDownloadOriginalTxt,
  onClearCompletedQueue,
  onDeleteWorkItem,
  onClearWorkHistory,
  onNavigate,
}: RouteF_MyWorksProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | WorkFormat>('ALL');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [showTurnOffModal, setShowTurnOffModal] = useState(false);

  // Expandable dropdown sections
  const [isQueueExpanded, setIsQueueExpanded] = useState(true);
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(true);

  // Split workQueue strictly in FIFO order (ascending sequence)
  const sortedQueue = useMemo(
    () => [...workQueue].sort((a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt)),
    [workQueue]
  );

  const pendingOrActiveItems = useMemo(
    () => sortedQueue.filter((item) => item.status !== 'completed'),
    [sortedQueue]
  );

  const completedQueueItems = useMemo(
    () =>
      [...sortedQueue]
        .filter((item) => item.status === 'completed')
        .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt)),
    [sortedQueue]
  );

  const processingCount = useMemo(
    () => pendingOrActiveItems.filter((i) => i.status === 'processing').length,
    [pendingOrActiveItems]
  );
  const queuedCount = useMemo(
    () => pendingOrActiveItems.filter((i) => i.status === 'queued').length,
    [pendingOrActiveItems]
  );
  const undoneCount = useMemo(
    () => pendingOrActiveItems.filter((i) => i.status === 'undone').length,
    [pendingOrActiveItems]
  );

  const completedQueueIdSet = useMemo(
    () => new Set(completedQueueItems.map((c) => c.id)),
    [completedQueueItems]
  );

  // Filter completed queue items with search & format filter
  const filteredCompletedQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (formatFilter === 'TXT') return [];
    return completedQueueItems.filter((item) => {
      if (!q) return true;
      return (
        item.outputName.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        (item.sourceLabel && item.sourceLabel.toLowerCase().includes(q))
      );
    });
  }, [completedQueueItems, searchQuery, formatFilter]);

  // Filter metadata history (excluding entries already shown in completedQueueItems to avoid duplicates)
  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workHistory.filter((item) => {
      if (item.queueItemId && completedQueueIdSet.has(item.queueItemId)) {
        return false;
      }
      const matchesFormat = formatFilter === 'ALL' || item.format === formatFilter;
      const matchesQuery =
        !q ||
        item.fileName.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q) ||
        item.format.toLowerCase().includes(q);
      return matchesFormat && matchesQuery;
    });
  }, [workHistory, completedQueueIdSet, searchQuery, formatFilter]);

  const totalCompletedCount = completedQueueItems.length + filteredHistory.length;
  const totalQueueSectionCount = pendingOrActiveItems.length + activeJobs.length;

  const formatTimestamp = (ts: number) => {
    try {
      const date = new Date(ts);
      const now = new Date();
      const sameDay =
        date.getFullYear() === now.getFullYear() &&
        date.getMonth() === now.getMonth() &&
        date.getDate() === now.getDate();

      const timeStr = date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });

      if (sameDay) return `Today, ${timeStr}`;
      return `${date.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      })}, ${timeStr}`;
    } catch {
      return '';
    }
  };

  const handleRequestTurnOff = () => {
    setShowTurnOffModal(true);
  };

  const handleConfirmStop = () => {
    setShowTurnOffModal(false);
    onConfirmTurnOffProcessing();
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F19] p-4 md:p-6 font-sans">
      <div className="mx-auto max-w-5xl space-y-6 pb-12">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1F2937] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400">
              <FolderKanban className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white tracking-tight">My Works</h1>
              <p className="text-xs text-[#9CA3AF] font-mono tabular-nums mt-0.5">
                {processingCount} processing · {queuedCount} queued · {undoneCount} undone · {completedQueueItems.length + workHistory.filter((h) => !h.queueItemId || !completedQueueIdSet.has(h.queueItemId)).length} completed
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('A')}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#374151] bg-[#111827] px-4 text-xs font-semibold text-white hover:bg-[#1F2937] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Upload TXT / ZIP</span>
            <ArrowRight className="h-3.5 w-3.5 text-blue-400" />
          </button>
        </div>

        {/* =================================================================== */}
        {/* PROCESSING CONTROL BAR (PARALLEL 3/4/5/6 + PROCESS / TURN OFF)       */}
        {/* =================================================================== */}
        <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Parallel Concurrency Limit Selector */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div>
                <p className="text-xs font-semibold text-white">Parallel PDF Processing</p>
                <p className="text-[11px] text-[#9CA3AF]">
                  Choose how many PDFs convert simultaneously in FIFO order
                </p>
              </div>

              <div
                className="inline-flex items-center gap-1 rounded-lg border border-[#1F2937] bg-[#0B0F19] p-1 self-start sm:self-auto"
                role="group"
                aria-label="Parallel PDF limit"
              >
                {PARALLEL_OPTIONS.map((limit) => {
                  const selected = parallelLimit === limit;
                  return (
                    <button
                      key={limit}
                      type="button"
                      onClick={() => onChangeParallelLimit(limit)}
                      className={`min-h-[38px] min-w-[44px] rounded-md px-3 text-xs font-bold font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selected
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#9CA3AF] hover:bg-[#1F2937] hover:text-white'
                      }`}
                    >
                      {limit}x
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ON / OFF State & Action Button */}
            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 border-t border-[#1F2937] pt-3 lg:border-t-0 lg:pt-0">
              <div className="flex items-center gap-2 text-xs">
                {isProcessingOn ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-blue-400 shrink-0" />
                    <span className="font-semibold text-blue-400 whitespace-nowrap">
                      Processing: ON ({parallelLimit} parallel)
                    </span>
                  </>
                ) : (
                  <>
                    <Power className="h-4 w-4 text-[#9CA3AF] shrink-0" />
                    <span className="font-semibold text-[#9CA3AF] whitespace-nowrap">
                      Processing: OFF
                    </span>
                  </>
                )}
              </div>

              {isProcessingOn ? (
                <button
                  type="button"
                  onClick={handleRequestTurnOff}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-4 text-xs font-bold text-red-400 hover:bg-red-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Power className="h-4 w-4" />
                  <span>Turn Off Processing</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pendingOrActiveItems.length === 0}
                  onClick={onStartProcessing}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>
                    {pendingOrActiveItems.length > 0
                      ? `Process (${pendingOrActiveItems.length})`
                      : 'Process'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {undoneCount > 0 && !isProcessingOn && (
            <div className="flex items-center gap-2 border-t border-[#1F2937] pt-3 text-xs text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {undoneCount} unfinished {undoneCount === 1 ? 'file is' : 'files are'} marked undone. Clicking Process restarts unfinished files from 0% while keeping completed PDFs.
              </span>
            </div>
          )}
        </section>

        {/* =================================================================== */}
        {/* EXPANDABLE DROPDOWN 1: FIFO PROCESSING & QUEUED WORK ITEMS          */}
        {/* =================================================================== */}
        <section className="rounded-xl border border-[#1F2937] bg-[#111827] overflow-hidden">
          <button
            type="button"
            onClick={() => setIsQueueExpanded((v) => !v)}
            className="flex w-full min-h-[52px] items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#1F2937]/40 transition-colors cursor-pointer"
            aria-expanded={isQueueExpanded}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {isProcessingOn || activeJobs.length > 0 ? (
                <Loader2 className="h-4 w-4 animate-spin text-blue-400 shrink-0" />
              ) : (
                <Clock className="h-4 w-4 text-[#9CA3AF] shrink-0" />
              )}
              <span className="text-sm font-bold text-white truncate">
                Processing Queue (FIFO)
              </span>
              <span className="text-xs font-mono tabular-nums text-[#9CA3AF] shrink-0">
                {totalQueueSectionCount} {totalQueueSectionCount === 1 ? 'file' : 'files'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 text-xs text-[#9CA3AF]">
              <span className="hidden sm:inline">
                {isQueueExpanded ? 'Hide queue' : 'Show queue'}
              </span>
              {isQueueExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </div>
          </button>

          {isQueueExpanded && (
            <div className="border-t border-[#1F2937] divide-y divide-[#1F2937]">
              {/* Single Direct PDF Editor Exports (Individual Progress) */}
              {activeJobs.map((job) => (
                <div key={job.id} className="bg-[#0B0F19]/40 p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{job.fileName}</p>
                        <p className="text-xs text-[#9CA3AF] truncate">
                          PDF Editor Export · {job.stageLabel}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-sm font-bold font-mono tabular-nums text-blue-400">
                        {job.progressPercent}%
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#9CA3AF]">
                        Page {Math.max(1, job.currentPage)} · {formatEta(job.etaSeconds)}
                      </p>
                    </div>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#1F2937]">
                    <div
                      className="h-full rounded-full bg-blue-500 transition-all duration-150"
                      style={{ width: `${Math.max(2, Math.min(100, job.progressPercent))}%` }}
                    />
                  </div>
                </div>
              ))}

              {/* Individual FIFO TXT Queue Items */}
              {pendingOrActiveItems.length > 0 ? (
                pendingOrActiveItems.map((item, idx) => {
                  const isItemProcessing = item.status === 'processing';
                  const isItemUndone = item.status === 'undone';
                  const progressVal = isItemProcessing ? item.progressPercent : 0;

                  return (
                    <div
                      key={item.id}
                      className={`p-4 space-y-2.5 transition-colors ${
                        isItemProcessing ? 'bg-blue-500/[0.04]' : 'bg-transparent'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="mt-1 font-mono tabular-nums text-xs text-[#9CA3AF] w-6 shrink-0">
                            {idx + 1}.
                          </span>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              {isItemProcessing ? (
                                <Loader2 className="h-4 w-4 animate-spin text-blue-400 shrink-0" />
                              ) : isItemUndone ? (
                                <RotateCcw className="h-4 w-4 text-amber-400 shrink-0" />
                              ) : (
                                <Circle className="h-4 w-4 text-[#6B7280] shrink-0" />
                              )}
                              <p className="text-sm font-semibold text-white truncate">
                                {item.outputName}
                              </p>
                            </div>

                            <p className="mt-0.5 text-xs text-[#9CA3AF] font-mono tabular-nums truncate">
                              {item.fileName} · {formatBytes(item.sizeBytes)} ·{' '}
                              {item.sourceType === 'zip'
                                ? `ZIP: ${item.sourceLabel || 'Archive'}`
                                : 'Multiple TXT'}{' '}
                              ·{' '}
                              <span
                                className={
                                  isItemProcessing
                                    ? 'text-blue-400'
                                    : isItemUndone
                                    ? 'text-amber-400'
                                    : 'text-[#9CA3AF]'
                                }
                              >
                                {isItemProcessing
                                  ? `Processing · Page ${Math.max(1, item.currentPage)}`
                                  : isItemUndone
                                  ? 'Undone (restarts at 0%)'
                                  : 'Queued (FIFO)'}
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <p
                              className={`text-sm font-bold font-mono tabular-nums ${
                                isItemProcessing
                                  ? 'text-blue-400'
                                  : isItemUndone
                                  ? 'text-amber-400'
                                  : 'text-[#9CA3AF]'
                              }`}
                            >
                              {progressVal}%
                            </p>
                            <p className="text-[11px] text-[#6B7280] max-w-[140px] truncate">
                              {item.stageLabel}
                            </p>
                          </div>

                          {!isItemProcessing && (
                            <button
                              type="button"
                              onClick={() => onRemoveQueueItem(item.id)}
                              aria-label={`Remove ${item.outputName} from queue`}
                              title="Remove from queue"
                              className="flex h-10 w-10 items-center justify-center rounded-lg text-[#6B7280] hover:bg-red-500/10 hover:text-red-400 transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Individual Progress Bar per PDF */}
                      <div className="pl-9">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#1F2937]">
                          <div
                            className={`h-full rounded-full transition-all duration-150 ${
                              isItemProcessing
                                ? 'bg-blue-500'
                                : isItemUndone
                                ? 'bg-amber-500/40'
                                : 'bg-[#374151]'
                            }`}
                            style={{
                              width: `${
                                isItemProcessing ? Math.max(3, Math.min(100, progressVal)) : 0
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : activeJobs.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm font-semibold text-white">No files waiting in queue</p>
                  <p className="text-xs text-[#9CA3AF] max-w-md mx-auto">
                    Upload multiple TXT files or a ZIP archive from the PDF Editor to add individual PDF tasks in FIFO order.
                  </p>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* =================================================================== */}
        {/* EXPANDABLE DROPDOWN 2: COMPLETED WORK & PROCESSING HISTORY          */}
        {/* =================================================================== */}
        <section className="rounded-xl border border-[#1F2937] bg-[#111827] overflow-hidden">
          <button
            type="button"
            onClick={() => setIsHistoryExpanded((v) => !v)}
            className="flex w-full min-h-[52px] items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#1F2937]/40 transition-colors cursor-pointer"
            aria-expanded={isHistoryExpanded}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span className="text-sm font-bold text-white truncate">
                Completed &amp; Processing History
              </span>
              <span className="text-xs font-mono tabular-nums text-[#9CA3AF] shrink-0">
                {totalCompletedCount} {totalCompletedCount === 1 ? 'item' : 'items'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 text-xs text-[#9CA3AF]">
              <span className="hidden sm:inline">
                {isHistoryExpanded ? 'Hide history' : 'Show history'}
              </span>
              {isHistoryExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </div>
          </button>

          {isHistoryExpanded && (
            <div className="border-t border-[#1F2937] p-4 space-y-4">
              {/* Search, Format Filter & Clear Actions */}
              {(completedQueueItems.length > 0 || workHistory.length > 0) && (
                <div className="flex flex-col md:flex-row gap-2.5 md:items-center justify-between">
                  <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
                    <div className="relative flex-1">
                      <Search className="absolute top-3 left-3 h-4 w-4 text-[#6B7280]" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search completed PDFs or original TXT names..."
                        className="h-10 w-full rounded-lg border border-[#1F2937] bg-[#0B0F19] pl-9 pr-3 text-xs text-white placeholder-[#6B7280] outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="flex items-center gap-1 rounded-lg border border-[#1F2937] bg-[#0B0F19] p-1 shrink-0 self-start sm:self-auto">
                      {(['ALL', 'PDF', 'TXT'] as const).map((fmt) => {
                        const active = formatFilter === fmt;
                        return (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => setFormatFilter(fmt)}
                            className={`h-8 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              active
                                ? 'bg-[#2563EB] text-white'
                                : 'text-[#9CA3AF] hover:text-white'
                            }`}
                          >
                            {fmt === 'ALL' ? 'All' : fmt}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clear Completed / History */}
                  <div className="flex items-center gap-2 shrink-0">
                    {!confirmClearAll ? (
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(true)}
                        className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#0B0F19] px-3 text-xs font-semibold text-[#9CA3AF] hover:border-red-500/40 hover:text-red-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Clear Completed</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-[#9CA3AF]">Clear completed?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onClearCompletedQueue();
                            onClearWorkHistory();
                            setConfirmClearAll(false);
                          }}
                          className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearAll(false)}
                          className="h-9 rounded-lg border border-[#374151] px-2.5 text-xs text-[#9CA3AF] hover:text-white cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Completed Queue Items (with retained original TXT) */}
              {filteredCompletedQueue.length > 0 && (
                <div className="divide-y divide-[#1F2937] rounded-lg border border-[#1F2937] bg-[#0B0F19] overflow-hidden">
                  {filteredCompletedQueue.map((item) => {
                    const details: string[] = ['Completed'];
                    if (item.pageCount !== undefined) {
                      details.push(`${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}`);
                    }
                    if (item.pdfSizeBytes !== undefined) {
                      details.push(`PDF ${formatBytes(item.pdfSizeBytes)}`);
                    }
                    details.push(`TXT: ${item.fileName} (${formatBytes(item.sizeBytes)})`);
                    details.push(formatTimestamp(item.completedAt ?? item.createdAt));

                    return (
                      <div
                        key={item.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 hover:bg-[#1F2937]/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
                            <CheckCircle2 className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate" title={item.outputName}>
                              {item.outputName}
                            </p>
                            <p className="mt-0.5 text-xs text-[#9CA3AF] font-mono tabular-nums truncate">
                              {details.join(' · ')}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => onDownloadOriginalTxt(item.id, item.fileName)}
                            title="Download retained original TXT"
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#111827] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1F2937] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5 text-emerald-400" />
                            <span>TXT</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onRequeueCompletedItem(item.id)}
                            title="Re-queue this TXT to generate PDF again from 0%"
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#111827] px-2.5 text-xs font-medium text-[#D1D5DB] hover:bg-[#1F2937] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-blue-400" />
                            <span>Re-run</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onRemoveQueueItem(item.id)}
                            aria-label={`Remove ${item.outputName}`}
                            title="Remove completed item"
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-red-500/10 hover:text-red-400 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Other Recent Works Metadata History (Editor / TXT Editor / Tools) */}
              {filteredHistory.length > 0 && (
                <div className="divide-y divide-[#1F2937] rounded-lg border border-[#1F2937] bg-[#0B0F19] overflow-hidden">
                  {filteredHistory.map((item) => {
                    const isPdf = item.format === 'PDF';
                    const metaParts: string[] = [item.format];
                    if (item.pageCount !== undefined) {
                      metaParts.push(`${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}`);
                    }
                    if (item.wordCount !== undefined) {
                      metaParts.push(`${item.wordCount.toLocaleString()} words`);
                    }
                    if (item.sizeBytes !== undefined) {
                      metaParts.push(formatBytes(item.sizeBytes));
                    }
                    metaParts.push(item.source);
                    metaParts.push(formatTimestamp(item.createdAt));

                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#1F2937]/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                              isPdf
                                ? 'bg-blue-500/10 text-blue-400'
                                : 'bg-emerald-500/10 text-emerald-400'
                            }`}
                          >
                            {isPdf ? (
                              <FileText className="h-4 w-4" />
                            ) : (
                              <FileCode className="h-4 w-4" />
                            )}
                          </div>

                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate" title={item.fileName}>
                              {item.fileName}
                            </p>
                            <p className="mt-0.5 text-xs text-[#9CA3AF] font-mono tabular-nums truncate">
                              {metaParts.join(' · ')}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onDeleteWorkItem(item.id)}
                          aria-label={`Remove ${item.fileName} from history`}
                          title="Remove metadata entry"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6B7280] hover:bg-red-500/10 hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Empty / Filtered Empty States */}
              {filteredCompletedQueue.length === 0 && filteredHistory.length === 0 && (
                <div className="flex flex-col items-center justify-center rounded-lg border border-[#1F2937] bg-[#0B0F19] p-8 text-center space-y-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1F2937] text-[#9CA3AF]">
                    <FolderOpen className="h-5 w-5" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <h3 className="text-sm font-bold text-white">
                      {completedQueueItems.length > 0 || workHistory.length > 0
                        ? 'No matching completed works'
                        : 'No completed works yet'}
                    </h3>
                    <p className="text-xs text-[#9CA3AF] leading-relaxed">
                      {completedQueueItems.length > 0 || workHistory.length > 0
                        ? 'Clear your search or format filter to see all saved history.'
                        : 'Completed PDFs, retained TXT files, and TXT Editor exports will appear here.'}
                    </p>
                  </div>
                  {completedQueueItems.length === 0 && workHistory.length === 0 && (
                    <button
                      type="button"
                      onClick={() => onNavigate('A')}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-blue-500 transition-colors cursor-pointer"
                    >
                      <span>Open PDF Editor</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* =================================================================== */}
      {/* TURN OFF PROCESSING CONFIRMATION DIALOG                             */}
      {/* =================================================================== */}
      {showTurnOffModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          onClick={() => setShowTurnOffModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#1F2937] bg-[#111827] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-red-400">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Turn Off Processing?</h3>
                  <p className="text-xs text-[#9CA3AF] mt-0.5">
                    Stop parallel PDF generation now
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowTurnOffModal(false)}
                aria-label="Close confirmation"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-[#1F2937] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-[#1F2937] bg-[#0B0F19] p-3.5 text-xs text-[#D1D5DB] leading-relaxed">
              <p>• New queued tasks will stop starting immediately.</p>
              <p>
                • Unfinished or partially processed files will be marked as{' '}
                <span className="font-semibold text-amber-400">Undone</span> and will restart from{' '}
                <span className="font-mono font-semibold text-white">0%</span> when you click Process again.
              </p>
              <p>
                • All completed &amp; downloaded PDFs and retained TXT files remain safely preserved.
              </p>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowTurnOffModal(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#374151] bg-[#1F2937] px-4 text-xs font-bold text-white hover:bg-[#374151] transition-colors cursor-pointer whitespace-nowrap"
              >
                Keep Running
              </button>
              <button
                type="button"
                onClick={handleConfirmStop}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 px-4 text-xs font-bold text-white hover:bg-red-500 transition-colors cursor-pointer whitespace-nowrap"
              >
                Turn Off Processing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
