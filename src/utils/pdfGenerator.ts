/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import { LayoutSettings, FontItem } from '../types';
import { isValidTTF } from './fontLoader';

export interface FormattedToken {
  text: string;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  underline: boolean;
}

export interface WordToken {
  text: string;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  underline: boolean;
  hasSpace: boolean;
}

/**
 * Splits text into segments based on whether they contain Bangla characters or English/other characters.
 */
export function splitByLanguage(text: string): { text: string; isBangla: boolean }[] {
  if (!text) return [];
  const result: { text: string; isBangla: boolean }[] = [];
  const regex = /([\u0980-\u09FF]+)/g;
  const parts = text.split(regex);
  for (const part of parts) {
    if (!part) continue;
    const isBangla = /[\u0980-\u09FF]/.test(part);
    result.push({ text: part, isBangla });
  }
  return result;
}

/**
 * 1. Matches all formatting combinations from longest to shortest
 * Symmetrical tags: # for bold, $ for italic, ! for uppercase, @ for underline.
 */
export function parseFormattedText(text: string): FormattedToken[] {
  if (!text) return [];

  // Patterns to check, ordered from quadruple to single
  const patterns: { regex: RegExp; flags: Omit<FormattedToken, 'text'> }[] = [
    // Quadruple
    { regex: /#!\$@([^@]+)@\$!#/g, flags: { bold: true, italic: true, uppercase: true, underline: true } },
    
    // Triple
    { regex: /#!\$([^\$]+)\$!#/g, flags: { bold: true, italic: true, uppercase: true, underline: false } },
    { regex: /#!@([^@]+)@!#/g, flags: { bold: true, italic: false, uppercase: true, underline: true } },
    { regex: /#\$@([^@]+)@\$#/g, flags: { bold: true, italic: true, uppercase: false, underline: true } },
    { regex: /\$!@([^@]+)@!\$/g, flags: { bold: false, italic: true, uppercase: true, underline: true } },
    { regex: /\$!@([^!@]+)!@\$/g, flags: { bold: false, italic: true, uppercase: true, underline: true } },
    
    // Double
    { regex: /#\$([^\$]+)\$#/g, flags: { bold: true, italic: true, uppercase: false, underline: false } },
    { regex: /#!([^!]+)!#/g, flags: { bold: true, italic: false, uppercase: true, underline: false } },
    { regex: /#@([^@]+)@#/g, flags: { bold: true, italic: false, uppercase: false, underline: true } },
    { regex: /\$!([^!]+)!\$/g, flags: { bold: false, italic: true, uppercase: true, underline: false } },
    { regex: /\$@([^@]+)@\$/g, flags: { bold: false, italic: true, uppercase: false, underline: true } },
    { regex: /!@([^@]+)@!/g, flags: { bold: false, italic: false, uppercase: true, underline: true } },
    
    // Single
    { regex: /#([^#]+)#/g, flags: { bold: true, italic: false, uppercase: false, underline: false } },
    { regex: /\$([^\$]+)\$/g, flags: { bold: false, italic: true, uppercase: false, underline: false } },
    { regex: /!([^!]+)!/g, flags: { bold: false, italic: false, uppercase: true, underline: false } },
    { regex: /@([^@]+)@/g, flags: { bold: false, italic: false, uppercase: false, underline: true } },
  ];

  let currentString = text;
  const tokenMap: Record<string, FormattedToken> = {};
  let tokenCounter = 0;

  // Sequentially replace formatted strings with unique placeholders
  for (const { regex, flags } of patterns) {
    currentString = currentString.replace(regex, (match, innerText) => {
      const placeholder = `__PDFBRO_TKN_${tokenCounter}__`;
      tokenMap[placeholder] = {
        text: innerText,
        ...flags,
      };
      tokenCounter++;
      return placeholder;
    });
  }

  // Split by the placeholder regex to reconstruct tokens
  const splitRegex = /(__PDFBRO_TKN_\d+__)/g;
  const parts = currentString.split(splitRegex);
  const result: FormattedToken[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('__PDFBRO_TKN_') && part.endsWith('__')) {
      const token = tokenMap[part];
      if (token) {
        result.push(token);
        continue;
      }
    }
    // Plain text
    result.push({
      text: part,
      bold: false,
      italic: false,
      uppercase: false,
      underline: false,
    });
  }

  return result;
}

/**
 * Splits a paragraph into printable words preserving spacing and styles.
 */
export function getWordTokens(paragraphText: string): WordToken[] {
  const formatted = parseFormattedText(paragraphText);
  const words: WordToken[] = [];

  for (const token of formatted) {
    let txt = token.text;
    if (token.uppercase) {
      txt = txt.toUpperCase();
    }
    
    // Split by spacing blocks but capture them to determine word boundaries
    const parts = txt.split(/(\s+)/);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (words.length > 0) {
          words[words.length - 1].hasSpace = true;
        }
      } else {
        words.push({
          text: part,
          bold: token.bold,
          italic: token.italic,
          uppercase: token.uppercase,
          underline: token.underline,
          hasSpace: false,
        });
      }
    }
    
    if (txt.endsWith(' ') && words.length > 0) {
      words[words.length - 1].hasSpace = true;
    }
  }
  
  return words;
}

/**
 * Page Size Definitions in Inches
 */
export const PAGE_SIZES: Record<string, { width: number; height: number }> = {
  A4: { width: 8.27, height: 11.69 },
  A3: { width: 11.69, height: 16.54 },
  A5: { width: 5.83, height: 8.27 },
  Letter: { width: 8.5, height: 11.0 },
  Legal: { width: 8.5, height: 14.0 },
  Executive: { width: 7.25, height: 10.5 },
  Tabloid: { width: 11.0, height: 17.0 },
};

/**
 * Margin presets in Inches
 */
export const MARGINS: Record<string, number> = {
  '0.2': 0.2,
  '0.3': 0.3,
  '0.4': 0.4,
  '0.5': 0.5,
  '0.6': 0.6,
  '0.7': 0.7,
  '1.0': 1.0,
  '1.5': 1.5,
  '2.0': 2.0,
};

export interface TextBlock {
  type: 'paragraph' | 'list-item' | 'blank-line' | 'page-break' | 'table';
  listType?: 'DOT' | 'NUMBERED' | 'ROMAN';
  listLevel?: number;
  listCount?: number;
  listPrefix?: string;
  text: string;
  alignment?: 'Left' | 'Center' | 'Right' | 'Justified' | 'Auto';
  tableRows?: string[][];
  hasHeader?: boolean;
  isS1?: boolean;
  isSA?: boolean;
}

interface Segment {
  text: string;
  alignment?: 'Left' | 'Center' | 'Right' | 'Justified';
  isPageBreak?: boolean;
}

export function parseAlignmentAndPageBreaks(text: string): Segment[] {
  // Normalize and replace page breaks with a unique token
  let processed = text.replace(/<p>\s*next\s*<p>/gi, ' __PDF_PAGE_BREAK__ ');
  processed = processed.replace(/<p>\s*next\s*<\/p>/gi, ' __PDF_PAGE_BREAK__ ');

  const segments: Segment[] = [];
  let index = 0;

  while (index < processed.length) {
    const nextC = processed.indexOf('<c>', index);
    const nextR = processed.indexOf('<r>', index);
    const nextL = processed.indexOf('<l>', index);
    const nextJ = processed.indexOf('<j>', index);
    const nextPB = processed.indexOf('__PDF_PAGE_BREAK__', index);

    const candidates = [
      { type: 'c', pos: nextC },
      { type: 'r', pos: nextR },
      { type: 'l', pos: nextL },
      { type: 'j', pos: nextJ },
      { type: 'pb', pos: nextPB }
    ].filter(c => c.pos !== -1);

    if (candidates.length === 0) {
      const rest = processed.substring(index);
      if (rest) {
        segments.push({ text: rest });
      }
      break;
    }

    candidates.sort((a, b) => a.pos - b.pos);
    const first = candidates[0];

    if (first.pos > index) {
      segments.push({ text: processed.substring(index, first.pos) });
    }

    if (first.type === 'pb') {
      segments.push({ text: '', isPageBreak: true });
      index = first.pos + '__PDF_PAGE_BREAK__'.length;
    } else {
      const tagOpen = `<${first.type}>`;
      const tagClose1 = `</${first.type}>`;
      const tagClose2 = `<${first.type}>`;

      const startOfContent = first.pos + tagOpen.length;
      let closePos = processed.indexOf(tagClose1, startOfContent);
      let closeLen = tagClose1.length;

      const closePos2 = processed.indexOf(tagClose2, startOfContent);
      if (closePos === -1 || (closePos2 !== -1 && closePos2 < closePos)) {
        closePos = closePos2;
        closeLen = tagClose2.length;
      }

      const alignValue = first.type === 'c' ? 'Center' : first.type === 'r' ? 'Right' : first.type === 'l' ? 'Left' : 'Justified';

      if (closePos === -1) {
        const content = processed.substring(startOfContent);
        segments.push({
          text: content,
          alignment: alignValue
        });
        break;
      } else {
        const content = processed.substring(startOfContent, closePos);
        segments.push({
          text: content,
          alignment: alignValue
        });
        index = closePos + closeLen;
      }
    }
  }

  return segments;
}

export function toRoman(num: number): string {
  const lookup: [string, number][] = [
    ['m', 1000],
    ['cm', 900],
    ['d', 500],
    ['cd', 400],
    ['c', 100],
    ['xc', 90],
    ['l', 50],
    ['xl', 40],
    ['x', 10],
    ['ix', 9],
    ['v', 5],
    ['iv', 4],
    ['i', 1]
  ];
  let roman = '';
  let temp = num;
  for (const [letter, value] of lookup) {
    while (temp >= value) {
      roman += letter;
      temp -= value;
    }
  }
  return roman || 'i';
}

export function getListMarker(line: string): { type: 'DOT' | 'NUMBERED' | 'ROMAN'; level: number; indent: string; content: string } | null {
  // Dot list: <.>, {.}, [.]
  const dot1 = line.match(/^(\s*)<\.>\s*(.*)$/);
  if (dot1) return { type: 'DOT', level: 1, indent: dot1[1], content: dot1[2] };
  const dot2 = line.match(/^(\s*)\{\.\}\s*(.*)$/);
  if (dot2) return { type: 'DOT', level: 2, indent: dot2[1], content: dot2[2] };
  const dot3 = line.match(/^(\s*)\[\.\]\s*(.*)$/);
  if (dot3) return { type: 'DOT', level: 3, indent: dot3[1], content: dot3[2] };

  // Numbered list: <~>, {~}, [~]
  const num1 = line.match(/^(\s*)<~>\s*(.*)$/);
  if (num1) return { type: 'NUMBERED', level: 1, indent: num1[1], content: num1[2] };
  const num2 = line.match(/^(\s*)\{\~\}\s*(.*)$/);
  if (num2) return { type: 'NUMBERED', level: 2, indent: num2[1], content: num2[2] };
  const num3 = line.match(/^(\s*)\[\~\]\s*(.*)$/);
  if (num3) return { type: 'NUMBERED', level: 3, indent: num3[1], content: num3[2] };

  // Roman list: <=>, {=}, [=]
  const rom1 = line.match(/^(\s*)<=>\s*(.*)$/);
  if (rom1) return { type: 'ROMAN', level: 1, indent: rom1[1], content: rom1[2] };
  const rom2 = line.match(/^(\s*)\{=\}\s*(.*)$/);
  if (rom2) return { type: 'ROMAN', level: 2, indent: rom2[1], content: rom2[2] };
  const rom3 = line.match(/^(\s*)\[=\]\s*(.*)$/);
  if (rom3) return { type: 'ROMAN', level: 3, indent: rom3[1], content: rom3[2] };

  return null;
}

interface TextOrTableSection {
  type: 'text' | 'table';
  text: string;
  tableAlign?: 'Left' | 'Center' | 'Right';
}

export function splitTablesAndText(text: string): TextOrTableSection[] {
  const sections: TextOrTableSection[] = [];
  let index = 0;
  let precededByTable = false;
  
  while (index < text.length) {
    const nextT = text.toLowerCase().indexOf('<t>', index);
    const nextTc = text.toLowerCase().indexOf('<tc>', index);
    const nextTr = text.toLowerCase().indexOf('<tr>', index);
    
    // Find the closest opening tag
    const positions = [
      { type: 't', pos: nextT },
      { type: 'tc', pos: nextTc },
      { type: 'tr', pos: nextTr }
    ].filter(p => p.pos !== -1);
    
    if (positions.length === 0) {
      let rest = text.substring(index);
      if (rest) {
        if (precededByTable) {
          if (rest.startsWith('\r\n')) {
            rest = rest.substring(2);
          } else if (rest.startsWith('\n')) {
            rest = rest.substring(1);
          }
        }
        sections.push({ type: 'text', text: rest });
      }
      break;
    }
    
    // Sort to get the earliest opening tag
    positions.sort((a, b) => a.pos - b.pos);
    const first = positions[0];
    
    // Add text before the tag
    if (first.pos > index) {
      let content = text.substring(index, first.pos);
      
      if (precededByTable) {
        if (content.startsWith('\r\n')) {
          content = content.substring(2);
        } else if (content.startsWith('\n')) {
          content = content.substring(1);
        }
      }
      
      // Since this content is immediately followed by a table, strip exactly one trailing newline
      if (content.endsWith('\n')) {
        content = content.slice(0, -1);
      }
      if (content.endsWith('\r')) {
        content = content.slice(0, -1);
      }
      
      sections.push({ type: 'text', text: content });
      precededByTable = false;
    }
    
    const tagOpen = `<${first.type}>`;
    const tagClose = `</${first.type}>`;
    const startOfContent = first.pos + tagOpen.length;
    let closePos = text.toLowerCase().indexOf(tagClose, startOfContent);
    
    const alignValue: 'Left' | 'Center' | 'Right' = first.type === 'tc' ? 'Center' : first.type === 'tr' ? 'Right' : 'Left';
    
    if (closePos === -1) {
      // No closing tag - take rest of text as table content
      const content = text.substring(startOfContent);
      sections.push({
        type: 'table',
        text: content,
        tableAlign: alignValue
      });
      precededByTable = true;
      break;
    } else {
      const content = text.substring(startOfContent, closePos);
      sections.push({
        type: 'table',
        text: content,
        tableAlign: alignValue
      });
      precededByTable = true;
      index = closePos + tagClose.length;
    }
  }
  
  return sections;
}

function toAlphaSerial(num: number): string {
  let s = '';
  let temp = num;
  while (temp > 0) {
    const m = (temp - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    temp = Math.floor((temp - 1) / 26);
  }
  return s;
}

export function parseTextToBlocks(text: string): TextBlock[] {
  const sections = splitTablesAndText(text);
  const blocks: TextBlock[] = [];

  for (const section of sections) {
    if (section.type === 'table') {
      const rawLines = section.text.replace(/\r\n/g, '\n').split('\n');
      const rows: string[][] = [];
      let hasHeader = false;

      // Determine if serial columns are requested
      const isS1 = /<s1>/i.test(section.text);
      const isSA = /<sA>/i.test(section.text);
      let serialIndex = 1;

      for (const rLine of rawLines) {
        let trimmed = rLine.trim();
        if (!trimmed) continue;

        // Skip the serial tags themselves
        if (trimmed.toLowerCase() === '<s1>' || trimmed.toLowerCase() === '<sa>') {
          continue;
        }

        let isCurrentHeader = false;
        if (trimmed.toLowerCase().startsWith('<h>')) {
          hasHeader = true;
          isCurrentHeader = true;
          trimmed = trimmed.substring(3).trim();
        }

        // Detect full-row formatting
        const prefixMarkers: string[] = [];
        let formatText = trimmed;
        let changed = true;
        while (changed && formatText.length >= 2) {
          changed = false;
          const first = formatText[0];
          const last = formatText[formatText.length - 1];
          if (first === last && ['#', '@', '$', '!'].includes(first)) {
            const tempCells = formatText.split('|').map(cell => cell.trim());
            if (tempCells.length > 1) {
              const firstCell = tempCells[0];
              const lastCell = tempCells[tempCells.length - 1];
              if (firstCell.endsWith(first) || lastCell.startsWith(first)) {
                // Either the first cell's opening marker is closed inside the first cell,
                // or the last cell's closing marker is opened inside the last cell.
                // In either case, it's not a single row-level wrapper.
                break;
              }
            }
            prefixMarkers.push(first);
            formatText = formatText.substring(1, formatText.length - 1).trim();
            changed = true;
          }
        }

        const cells = formatText.split('|').map(cell => cell.trim());
        
        // Re-wrap cells if row-level formatting was detected
        if (prefixMarkers.length > 0) {
          const pref = prefixMarkers.join('');
          const suff = [...prefixMarkers].reverse().join('');
          for (let idx = 0; idx < cells.length; idx++) {
            if (cells[idx]) {
              cells[idx] = pref + cells[idx] + suff;
            }
          }
        }

        // Apply automatic serial columns if requested
        if (isS1 || isSA) {
          if (isCurrentHeader) {
            cells.unshift('NO');
          } else {
            const serialVal = isS1 ? serialIndex.toString() : toAlphaSerial(serialIndex);
            cells.unshift(serialVal);
            serialIndex++;
          }
        }

        rows.push(cells);
      }

      if (rows.length > 0) {
        blocks.push({
          type: 'table',
          text: '',
          tableRows: rows,
          hasHeader: hasHeader,
          alignment: section.tableAlign,
          isS1: isS1,
          isSA: isSA
        });
      }
      continue;
    }

    // It's a text section
    const segments = parseAlignmentAndPageBreaks(section.text);
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      if (seg.isPageBreak) {
        blocks.push({
          type: 'page-break',
          text: ''
        });
        continue;
      }

      let segText = seg.text;

      // Trim boundary newlines and spaces that are created around tags to prevent unwanted blank lines
      if (sIdx > 0) {
        const match = segText.match(/^([ \t\r]*\n)/);
        if (match) {
          segText = segText.substring(match[1].length);
        }
      }
      if (sIdx < segments.length - 1) {
        const match = segText.match(/(\n\r*[ \t]*)$/);
        if (match) {
          segText = segText.substring(0, segText.length - match[1].length);
        }
      }

      const lines = segText.replace(/\r\n/g, '\n').split('\n');
      
      // First, parse each line of this segment into a raw block
      interface RawBlock {
        type: 'paragraph' | 'list-item' | 'blank-line';
        listType?: 'DOT' | 'NUMBERED' | 'ROMAN';
        rawLevel?: number; // 1, 2, 3
        text: string;
      }
      
      const raws: RawBlock[] = lines.map(line => {
        const isBlank = line.trim() === '';
        if (isBlank) {
          return { type: 'blank-line', text: '' };
        }
        const marker = getListMarker(line);
        if (marker) {
          return {
            type: 'list-item',
            listType: marker.type,
            rawLevel: marker.level,
            text: marker.content
          };
        }
        return {
          type: 'paragraph',
          text: line
        };
      });
      
      // Now, find and process contiguous list-item segments of the same type
      let i = 0;
      while (i < raws.length) {
        const startRaw = raws[i];
        if (startRaw.type !== 'list-item') {
          blocks.push({
            type: startRaw.type,
            text: startRaw.text,
            alignment: seg.alignment
          });
          i++;
          continue;
        }
        
        const segment: RawBlock[] = [];
        const targetType = startRaw.listType;
        while (i < raws.length && raws[i].type === 'list-item' && raws[i].listType === targetType) {
          segment.push(raws[i]);
          i++;
        }
        
        let minLevel = 3;
        for (const item of segment) {
          if (item.rawLevel !== undefined && item.rawLevel < minLevel) {
            minLevel = item.rawLevel;
          }
        }
        
        const shiftAmount = minLevel > 1 ? minLevel - 1 : 0;
        const counters = [0, 0, 0, 0];
        
        for (const item of segment) {
          const rawLvl = item.rawLevel || 1;
          let effLvl = rawLvl - shiftAmount;
          if (effLvl < 1) effLvl = 1;
          if (effLvl > 3) effLvl = 3;
          
          counters[effLvl]++;
          for (let l = effLvl + 1; l <= 3; l++) {
            counters[l] = 0;
          }
          
          let listCount = counters[effLvl];
          let listPrefix = '';
          if (targetType === 'DOT') {
            listPrefix = '•';
          } else if (targetType === 'ROMAN') {
            listPrefix = `${toRoman(listCount)}.`;
          } else if (targetType === 'NUMBERED') {
            if (effLvl === 1) {
              listPrefix = `${counters[1]}.`;
            } else if (effLvl === 2) {
              listPrefix = `${counters[1]}.${counters[2]}`;
            } else if (effLvl === 3) {
              listPrefix = `${counters[1]}.${counters[2]}.${counters[3]}`;
            }
          }
          
          blocks.push({
            type: 'list-item',
            listType: targetType,
            listLevel: effLvl,
            listCount: listCount,
            listPrefix: listPrefix,
            text: item.text,
            alignment: seg.alignment
          });
        }
      }
    }
  }

  return blocks;
}

type RenderCanvas = HTMLCanvasElement | OffscreenCanvas;
type RenderContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface PrecompressedPdfImage {
  precompressed: true;
  width: number;
  height: number;
  dataStr: string;
  sMaskStr: string;
  decodeParameters: string;
  predictor: number;
  colorSpace: 'DeviceRGB';
}

interface BanglaRenderResult {
  dataUrl: string;
  precompressed?: PrecompressedPdfImage;
  widthPt: number;
}

export interface PdfProgressInfo {
  percent: number;
  currentPage: number;
  stage: string;
}

export interface GeneratePdfOptions {
  onProgress?: (info: PdfProgressInfo) => void;
  sliceBudgetMs?: number;
  shouldAbort?: () => boolean;
}

const BANGLA_RENDER_SCALE = 4.5;
const SUPPORTS_NATIVE_DEFLATE =
  typeof CompressionStream !== 'undefined' && typeof ReadableStream !== 'undefined' && typeof Response !== 'undefined';

function createWorkCanvas(w: number, h: number): RenderCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  }
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    return c;
  }
  return null;
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (isNaN(num)) return [17, 24, 39];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function uint8ToBinaryString(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return out;
}

async function deflateZlibNative(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  }).pipeThrough(new CompressionStream('deflate') as any);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function canvasToDataUrl(canvas: RenderCanvas): Promise<string> {
  if ('toDataURL' in canvas && typeof (canvas as HTMLCanvasElement).toDataURL === 'function') {
    return (canvas as HTMLCanvasElement).toDataURL('image/png');
  }
  if ('convertToBlob' in canvas && typeof (canvas as OffscreenCanvas).convertToBlob === 'function') {
    const blob = await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/png' });
    const buf = new Uint8Array(await blob.arrayBuffer());
    return `data:image/png;base64,${btoa(uint8ToBinaryString(buf))}`;
  }
  return '';
}

async function encodeCanvasToPdfPayload(
  canvas: RenderCanvas,
  ctx: RenderContext2D,
  width: number,
  height: number,
  textRGB: [number, number, number],
  solidRgbCache: Map<string, string>
): Promise<{ precompressed?: PrecompressedPdfImage; dataUrl: string }> {
  if (SUPPORTS_NATIVE_DEFLATE) {
    try {
      const imgData = ctx.getImageData(0, 0, width, height);
      const pixels = imgData.data;

      // Build PNG-filtered alpha scanlines (filter 0 = None per row) directly in flat Uint8Array
      const alphaStride = width + 1;
      const alphaFiltered = new Uint8Array(height * alphaStride);
      for (let row = 0; row < height; row++) {
        const dstBase = row * alphaStride;
        let srcP = row * width * 4 + 3;
        for (let col = 1; col <= width; col++, srcP += 4) {
          alphaFiltered[dstBase + col] = pixels[srcP];
        }
      }

      const rgbKey = `${width}x${height}x${textRGB[0]},${textRGB[1]},${textRGB[2]}`;
      let rgbDataStr = solidRgbCache.get(rgbKey);

      let alphaCompressed: Uint8Array;
      if (rgbDataStr !== undefined) {
        alphaCompressed = await deflateZlibNative(alphaFiltered);
      } else {
        // Constant solid RGB with PNG Sub (row 0) + PNG Up (rows 1..h-1): 99.99% zeros!
        const rgbStride = width * 3 + 1;
        const rgbFiltered = new Uint8Array(height * rgbStride);
        rgbFiltered[0] = 1;
        rgbFiltered[1] = textRGB[0];
        rgbFiltered[2] = textRGB[1];
        rgbFiltered[3] = textRGB[2];
        for (let row = 1; row < height; row++) {
          rgbFiltered[row * rgbStride] = 2;
        }
        const [rgbComp, alphaComp] = await Promise.all([
          deflateZlibNative(rgbFiltered),
          deflateZlibNative(alphaFiltered),
        ]);
        if (rgbComp.length >= 2 && (rgbComp[0] & 0x0f) === 8) {
          rgbDataStr = uint8ToBinaryString(rgbComp);
          if (solidRgbCache.size < 4000) {
            solidRgbCache.set(rgbKey, rgbDataStr);
          }
        }
        alphaCompressed = alphaComp;
      }

      if (
        rgbDataStr !== undefined &&
        alphaCompressed.length >= 2 &&
        (alphaCompressed[0] & 0x0f) === 8
      ) {
        return {
          dataUrl: '',
          precompressed: {
            precompressed: true,
            width,
            height,
            dataStr: rgbDataStr,
            sMaskStr: uint8ToBinaryString(alphaCompressed),
            decodeParameters: `/Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width}`,
            predictor: 15,
            colorSpace: 'DeviceRGB',
          },
        };
      }
    } catch {
      // Fallback cleanly to PNG encoding if native CompressionStream fails
    }
  }

  return { dataUrl: await canvasToDataUrl(canvas) };
}

interface BanglaRunItem {
  text: string;
  xPt: number;
}

interface MeasuredSegment {
  text: string;
  isBangla: boolean;
  widthPt: number;
}

interface MeasuredWord {
  token: WordToken;
  segments: MeasuredSegment[];
  widthPt: number;
}

interface PositionedSegment {
  text: string;
  isBangla: boolean;
  bold: boolean;
  italic: boolean;
  xPt: number;
  widthPt: number;
}

/**
 * Lightweight width measurement using the browser's native HarfBuzz/Uniscribe engine
 * without resizing canvas or encoding PNGs.
 */
function measureBanglaWidth(
  text: string,
  fontName: string,
  fontSizePt: number,
  bold: boolean,
  italic: boolean,
  ctx: RenderContext2D | null,
  cache: Map<string, number>,
  lastStyleRef: { value: string }
): number {
  if (!text) return 0;
  if (!ctx) {
    return text.length * fontSizePt * 0.5;
  }

  const pixelSize = fontSizePt * BANGLA_RENDER_SCALE;
  const styleStr = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${pixelSize}px "${fontName}", sans-serif`;
  const cacheKey = `${text}\u0000${styleStr}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  if (lastStyleRef.value !== styleStr) {
    ctx.font = styleStr;
    lastStyleRef.value = styleStr;
  }

  const textWidth = ctx.measureText(text).width;
  const widthPt = textWidth > 0 ? textWidth / BANGLA_RENDER_SCALE : text.length * fontSizePt * 0.5;
  if (cache.size < 12000) {
    cache.set(cacheKey, widthPt);
  }
  return widthPt;
}

/**
 * Uses HTML5 Canvas / OffscreenCanvas to shape and render Bangla text using the loaded Google Font.
 * This utilizes the browser's native HarfBuzz/Uniscribe script shaping engine,
 * guaranteeing 100% correct conjunct letters, ligatures, and vowel signs placement.
 */
async function renderBanglaToImage(
  text: string,
  fontName: string,
  fontSizePt: number,
  bold: boolean,
  italic: boolean,
  textColorHex: string = '#111827',
  reusableCanvas: RenderCanvas | null,
  solidRgbCache: Map<string, string>
): Promise<BanglaRenderResult> {
  const canvas = reusableCanvas || createWorkCanvas(1, 1);
  if (!canvas) {
    return { dataUrl: '', widthPt: text.length * fontSizePt * 0.5 };
  }
  const ctx = canvas.getContext('2d') as RenderContext2D | null;
  if (!ctx) {
    return { dataUrl: '', widthPt: text.length * fontSizePt * 0.5 };
  }

  const scale = BANGLA_RENDER_SCALE;
  const pixelSize = fontSizePt * scale;
  const styleStr = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${pixelSize}px "${fontName}", sans-serif`;
  ctx.font = styleStr;

  const metrics = ctx.measureText(text);
  const textWidth = metrics.width;
  if (textWidth <= 0) {
    return { dataUrl: '', widthPt: text.length * fontSizePt * 0.5 };
  }

  const xPadding = 2 * scale;
  const canvasW = Math.ceil(textWidth + xPadding * 2);
  const canvasH = Math.ceil(pixelSize * 1.4);
  canvas.width = canvasW;
  canvas.height = canvasH;

  ctx.font = styleStr;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = textColorHex;
  ctx.clearRect(0, 0, canvasW, canvasH);

  const yBaseline = Math.ceil(pixelSize * 1.0);
  ctx.fillText(text, xPadding, yBaseline);

  const encoded = await encodeCanvasToPdfPayload(
    canvas,
    ctx,
    canvasW,
    canvasH,
    parseHexColor(textColorHex),
    solidRgbCache
  );

  return {
    dataUrl: encoded.dataUrl,
    precompressed: encoded.precompressed,
    widthPt: textWidth / scale,
  };
}

/**
 * Renders a contiguous line run of shaped Bangla segments onto a single high-DPI canvas,
 * preserving exact per-word xPt coordinates (including justified spacing) while cutting PDF & zlib overhead ~8-10x.
 */
async function renderBanglaRunToImage(
  items: BanglaRunItem[],
  runStartX: number,
  runEndX: number,
  fontName: string,
  fontSizePt: number,
  bold: boolean,
  italic: boolean,
  textColorHex: string,
  reusableCanvas: RenderCanvas | null,
  solidRgbCache: Map<string, string>
): Promise<{ dataUrl: string; precompressed?: PrecompressedPdfImage; drawX: number; drawW: number; drawH: number } | null> {
  if (!reusableCanvas || items.length === 0) {
    return null;
  }
  const ctx = reusableCanvas.getContext('2d') as RenderContext2D | null;
  if (!ctx) return null;

  const scale = BANGLA_RENDER_SCALE;
  const pixelSize = fontSizePt * scale;
  const styleStr = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${pixelSize}px "${fontName}", sans-serif`;
  const xPaddingPt = 2;
  const xPadding = xPaddingPt * scale;
  const runWidthPt = Math.max(1, runEndX - runStartX);
  const canvasW = Math.ceil(runWidthPt * scale + xPadding * 2);
  const canvasH = Math.ceil(pixelSize * 1.4);

  if (canvasW <= 0 || canvasH <= 0) return null;

  reusableCanvas.width = canvasW;
  reusableCanvas.height = canvasH;

  ctx.font = styleStr;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = textColorHex;
  ctx.clearRect(0, 0, canvasW, canvasH);

  const yBaseline = Math.ceil(pixelSize * 1.0);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const localX = xPadding + (item.xPt - runStartX) * scale;
    ctx.fillText(item.text, localX, yBaseline);
  }

  const encoded = await encodeCanvasToPdfPayload(
    reusableCanvas,
    ctx,
    canvasW,
    canvasH,
    parseHexColor(textColorHex),
    solidRgbCache
  );

  return {
    dataUrl: encoded.dataUrl,
    precompressed: encoded.precompressed,
    drawX: runStartX - xPaddingPt,
    drawW: canvasW / scale,
    drawH: canvasH / scale,
  };
}

/**
 * Main compilation and generation orchestrator for jsPDF
 */
export async function generatePDF(
  text: string,
  settings: LayoutSettings,
  activeFont: FontItem,
  activeBanglaFont?: FontItem,
  onLog?: (msg: string) => void,
  options?: GeneratePdfOptions
): Promise<jsPDF> {
  const log = (msg: string) => onLog?.(msg);
  log(`Starting PDF layout flow compilation...`);

  const sliceBudgetMs = options?.sliceBudgetMs ?? 12;
  const getNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let lastYieldTime = getNow();
  let lastProgressEmitTime = 0;

  // Use MessageChannel so hidden/minimized browser tabs aren't clamped to 1,000ms+ setTimeout throttles
  const yieldQueue: (() => void)[] = [];
  const yieldChannel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
  if (yieldChannel) {
    yieldChannel.port1.onmessage = () => {
      const next = yieldQueue.shift();
      if (next) next();
    };
  }

  try {
    const yieldToBrowser = async () => {
      if (yieldChannel) {
        await new Promise<void>((resolve) => {
          yieldQueue.push(resolve);
          yieldChannel.port2.postMessage(null);
        });
      } else {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      lastYieldTime = getNow();
    };

    const yieldIfNeeded = async () => {
      if (options?.shouldAbort?.()) {
        throw new Error('PDF generation cancelled');
      }
      const isHidden = typeof document !== 'undefined' && document.hidden;
      const effectiveBudget = isHidden ? Math.max(sliceBudgetMs, 150) : sliceBudgetMs;
      if (getNow() - lastYieldTime >= effectiveBudget) {
        await yieldToBrowser();
        if (options?.shouldAbort?.()) {
          throw new Error('PDF generation cancelled');
        }
      }
    };

    const emitProgress = (percent: number, pageNum: number, stage: string, force = false) => {
      if (!options?.onProgress) return;
      const now = getNow();
      const minInterval = typeof document !== 'undefined' && document.hidden ? 250 : 80;
      if (force || now - lastProgressEmitTime >= minInterval) {
        lastProgressEmitTime = now;
        options.onProgress({
          percent: Math.min(99, Math.max(0, Math.round(percent))),
          currentPage: pageNum,
          stage,
        });
      }
    };

    emitProgress(2, 1, 'Preparing fonts & layout...', true);

    // Ensure all browser/worker-loaded fonts are fully ready before measuring or drawing
    const fontSet =
      typeof document !== 'undefined'
        ? (document as any).fonts
        : typeof self !== 'undefined'
        ? (self as any).fonts
        : null;
    if (fontSet?.ready) {
      try {
        await fontSet.ready;
      } catch (fontErr) {
        console.warn('Font loading check failed:', fontErr);
      }
    }

    // Resolve Theme Colors
    const isCream = settings.documentTheme === 'Cream';
    const isCharcoal = settings.documentTheme === 'Charcoal Black';

    const bgHex = isCream ? '#FAF4E6' : isCharcoal ? '#1A1A1A' : null;
    const textHex = isCream ? '#000000' : isCharcoal ? '#FFFFFF' : '#111827';
    const elementHex = isCream ? '#000000' : isCharcoal ? '#FFFFFF' : '#111827';
    const metaTextHex = isCream ? '#000000' : isCharcoal ? '#FFFFFF' : '#4B5563';

    const borderRGB = isCream ? [0, 0, 0] : isCharcoal ? [255, 255, 255] : [209, 213, 219];
    const tableHeaderBgRGB = isCream ? [235, 225, 205] : isCharcoal ? [40, 40, 40] : [243, 244, 246];

    // Persistent 1x1 measurement canvas (never resized, so ctx.font stays cached)
    const measureBanglaCanvas = createWorkCanvas(1, 1);
    const measureBanglaCtx = measureBanglaCanvas ? (measureBanglaCanvas.getContext('2d') as RenderContext2D | null) : null;
    const lastMeasureFontStyleRef = { value: '' };
    const banglaWidthCache = new Map<string, number>();
    const solidRgbDeflateCache = new Map<string, string>();

    // Shared offscreen canvas + bounded cache for single-segment Bangla renders
    const sharedBanglaCanvas = createWorkCanvas(1, 1);
    const banglaCache = new Map<string, { dataUrl: string; precompressed?: PrecompressedPdfImage; widthPt: number; key: string }>();
    const getBanglaRender = async (
      textStr: string,
      fontNameStr: string,
      sizePt: number,
      boldFlag: boolean,
      italicFlag: boolean,
      colorHexStr: string = textHex
    ) => {
      const key = `${textStr}_${fontNameStr}_${sizePt}_${boldFlag}_${italicFlag}_${colorHexStr}`;
      const cached = banglaCache.get(key);
      if (cached) {
        return cached;
      }
      const result = await renderBanglaToImage(
        textStr,
        fontNameStr,
        sizePt,
        boldFlag,
        italicFlag,
        colorHexStr,
        sharedBanglaCanvas,
        solidRgbDeflateCache
      );
      const cachedResult = { ...result, key };
      if (banglaCache.size < 1500) {
        banglaCache.set(key, cachedResult);
      }
      return cachedResult;
    };

  // Compute paper geometry (in points: 1 inch = 72 points)
  let paperWidth = 8.5;
  let paperHeight = 11.0;

  if (settings.pageSizePreset === 'Custom') {
    const w = parseFloat(settings.customWidth);
    const h = parseFloat(settings.customHeight);
    paperWidth = isNaN(w) || w <= 0 ? 8.5 : w;
    paperHeight = isNaN(h) || h <= 0 ? 11.0 : h;
  } else {
    const dims = PAGE_SIZES[settings.pageSizePreset] || PAGE_SIZES.Letter;
    paperWidth = dims.width;
    paperHeight = dims.height;
  }

  log(`Paper metrics: ${paperWidth} in x ${paperHeight} in`);

  // Compute margins
  let mTop = 0.5, mBottom = 0.5, mLeft = 0.5, mRight = 0.5;
  if (settings.marginPreset === 'Custom') {
    const mt = parseFloat(settings.customMarginTop);
    const mb = parseFloat(settings.customMarginBottom);
    const ml = parseFloat(settings.customMarginLeft);
    const mr = parseFloat(settings.customMarginRight);
    mTop = isNaN(mt) ? 0.5 : mt;
    mBottom = isNaN(mb) ? 0.5 : mb;
    mLeft = isNaN(ml) ? 0.5 : ml;
    mRight = isNaN(mr) ? 0.5 : mr;
  } else {
    const val = MARGINS[settings.marginPreset] ?? 0.5;
    mTop = val;
    mBottom = val;
    mLeft = val;
    mRight = val;
  }

  log(`Margin borders: Left ${mLeft} in, Right ${mRight} in, Top ${mTop} in, Bottom ${mBottom} in`);

  // Convert to points for jsPDF
  const ptW = paperWidth * 72;
  const ptH = paperHeight * 72;
  const ptL = mLeft * 72;
  const ptR = mRight * 72;
  const ptT = mTop * 72;
  const ptB = mBottom * 72;

  const printableW = ptW - ptL - ptR;
  const printableH = ptH - ptT - ptB;

  log(`Printable grid: Width ${printableW.toFixed(1)} pt, Height ${printableH.toFixed(1)} pt`);

  // Define compression
  const compress = settings.compression === 'Maximum';

  // Instantiate jsPDF
  const doc = new jsPDF({
    orientation: paperWidth > paperHeight ? 'landscape' : 'portrait',
    unit: 'pt',
    format: [ptW, ptH],
    compress: compress,
  });

  // Instance-scoped fast path for precompressed /FlateDecode RGBA images (bypasses JS PNG decode + filterSub + zlibSync)
  const origProcessRGBA = (doc as any).processRGBA;
  (doc as any).processRGBA = function (imgData: any, index: number, alias: string) {
    if (imgData && imgData.precompressed) {
      return {
        alias,
        data: imgData.dataStr,
        index,
        filter: 'FlateDecode',
        decodeParameters: imgData.decodeParameters,
        sMask: imgData.sMaskStr,
        predictor: imgData.predictor,
        width: imgData.width,
        height: imgData.height,
        bitsPerComponent: 8,
        sMaskBitsPerComponent: 8,
        colorSpace: imgData.colorSpace || 'DeviceRGB',
      };
    }
    return origProcessRGBA.call(this, imgData, index, alias);
  };

  // Track active jsPDF graphics state to skip redundant setFont/setFontSize/setTextColor calls
  let activeDocFontKey = '';
  let activeDocFontSize = -1;
  let activeDocTextColor = '';

  const resetDocStateCache = () => {
    activeDocFontKey = '';
    activeDocFontSize = -1;
    activeDocTextColor = '';
  };

  const setDocFontSafe = (family: string, style: string) => {
    const key = `${family}\u0000${style}`;
    if (activeDocFontKey !== key) {
      doc.setFont(family, style);
      activeDocFontKey = key;
    }
  };

  const setDocFontSizeSafe = (size: number) => {
    if (activeDocFontSize !== size) {
      doc.setFontSize(size);
      activeDocFontSize = size;
    }
  };

  const setDocTextColorSafe = (hex: string) => {
    if (activeDocTextColor !== hex) {
      doc.setTextColor(hex);
      activeDocTextColor = hex;
    }
  };

  const addNewPage = () => {
    doc.addPage([ptW, ptH]);
    resetDocStateCache();
    if (bgHex) {
      doc.setFillColor(bgHex);
      doc.rect(0, 0, ptW, ptH, 'F');
    }
  };

  // Fill background for page 1
  if (bgHex) {
    doc.setFillColor(bgHex);
    doc.rect(0, 0, ptW, ptH, 'F');
  }

  // Setup Font Family
  let fontName = 'helvetica';
  let fallbackToHelvetica = false;

  if (activeFont.base64 && activeFont.status === 'Downloaded and Applied') {
    if (!isValidTTF(activeFont.base64)) {
      log(`Warning: Custom font "${activeFont.name}" binary format failed validation. Falling back to standard Helvetica.`);
      fallbackToHelvetica = true;
    } else {
      try {
        const filename = `${activeFont.id}.ttf`;
        doc.addFileToVFS(filename, activeFont.base64);
        doc.addFont(filename, activeFont.name, 'normal');
        fontName = activeFont.name;
        log(`Successfully embedded and activated custom font: ${activeFont.name}`);

        // Register italic variant if present
        if (activeFont.italicBase64) {
          if (isValidTTF(activeFont.italicBase64)) {
            const italicFilename = `${activeFont.id}-italic.ttf`;
            doc.addFileToVFS(italicFilename, activeFont.italicBase64);
            doc.addFont(italicFilename, activeFont.name, 'italic');
            log(`Successfully embedded italic variant for custom font: ${activeFont.name}`);
          } else {
            log(`Warning: Italic variant for custom font "${activeFont.name}" failed validation.`);
          }
        }
      } catch (err) {
        log(`Warning: Failed to compile custom font into jsPDF VFS, falling back to standard Helvetica.`);
        fallbackToHelvetica = true;
        console.error(err);
      }
    }
  } else {
    log(`Using standard vector font: Helvetica`);
  }

  // Setup Bangla Font Family
  let banglaFontName = '';
  let fallbackBanglaToHelvetica = false;

  if (activeBanglaFont && activeBanglaFont.base64 && activeBanglaFont.status === 'Downloaded and Applied') {
    if (!isValidTTF(activeBanglaFont.base64)) {
      log(`Warning: Bangla font "${activeBanglaFont.name}" binary format failed validation. Falling back to standard Helvetica.`);
      fallbackBanglaToHelvetica = true;
    } else {
      try {
        const filename = `${activeBanglaFont.id}.ttf`;
        doc.addFileToVFS(filename, activeBanglaFont.base64);
        doc.addFont(filename, activeBanglaFont.name, 'normal');
        banglaFontName = activeBanglaFont.name;
        log(`Successfully embedded and activated Bangla font: ${activeBanglaFont.name}`);
      } catch (err) {
        log(`Warning: Failed to compile Bangla font into jsPDF VFS, falling back to standard Helvetica.`);
        fallbackBanglaToHelvetica = true;
        console.error(err);
      }
    }
  } else {
    log(`No active Bangla font or standard system fallback will be used.`);
  }

  // Parse font settings
  const fontSize = parseFloat(settings.fontSize) || 11;
  const lineSpacing = parseFloat(settings.lineSpacing) || 1.4;
  const linePtHeight = fontSize * lineSpacing;

  log(`Typography parameters: Font Size ${fontSize} pt, Line Spacing multiplier ${lineSpacing}, Line Height ${linePtHeight.toFixed(1)} pt`);

  // Compute multi-column geometry
  const colCount = parseInt(settings.columns) || 1;
  const colGap = 15; // Point-based gap between newspaper columns
  const colW = (printableW - (colCount - 1) * colGap) / colCount;

  log(`Columns: ${colCount} Column(s) of width ${colW.toFixed(1)} pt`);

  // Layout Flow cursor state
  let currentPage = 1;
  let currentCol = 0;
  let cursorY = ptT + fontSize; // Start at top margin + baseline of first line

  // Get font style mappings supporting segments
  const selectFontForSegment = (isBangla: boolean, bold: boolean, italic: boolean) => {
    const activeFontToUse = isBangla ? (banglaFontName || 'helvetica') : fontName;
    const isFallback = isBangla ? fallbackBanglaToHelvetica : fallbackToHelvetica;

    if (activeFontToUse === 'helvetica' || isFallback) {
      if (bold && italic) return setDocFontSafe('helvetica', 'bolditalic');
      if (bold) return setDocFontSafe('helvetica', 'bold');
      if (italic) return setDocFontSafe('helvetica', 'italic');
      return setDocFontSafe('helvetica', 'normal');
    } else {
      try {
        if (isBangla) {
          return setDocFontSafe(activeFontToUse, 'normal');
        } else {
          if (italic && activeFont.italicBase64) {
            return setDocFontSafe(activeFontToUse, 'italic');
          }
          return setDocFontSafe(activeFontToUse, 'normal');
        }
      } catch (err) {
        console.warn(`Font selection failed for custom font "${activeFontToUse}". Reverting to Helvetica.`, err);
        activeDocFontKey = '';
        if (isBangla) {
          fallbackBanglaToHelvetica = true;
        } else {
          fallbackToHelvetica = true;
        }
        return setDocFontSafe('helvetica', 'normal');
      }
    }
  };

  // Precompute body space width once for consistent & fast line wrapping
  selectFontForSegment(false, false, false);
  setDocFontSizeSafe(fontSize);
  const bodySpaceW = doc.getTextWidth(' ');

  // Measure and tokenize a WordToken once (no PNG encoding during measurement!)
  const measureAndTokenizeWord = (word: WordToken): MeasuredWord => {
    const rawSegments = splitByLanguage(word.text);
    const segments: MeasuredSegment[] = [];
    let totalW = 0;
    const currentBanglaFont = banglaFontName || 'Noto Sans Bengali';

    for (let i = 0; i < rawSegments.length; i++) {
      const seg = rawSegments[i];
      let segW = 0;
      if (seg.isBangla) {
        segW = measureBanglaWidth(
          seg.text,
          currentBanglaFont,
          fontSize,
          word.bold,
          word.italic,
          measureBanglaCtx,
          banglaWidthCache,
          lastMeasureFontStyleRef
        );
      } else {
        try {
          selectFontForSegment(false, word.bold, word.italic);
          setDocFontSizeSafe(fontSize);
          segW = doc.getTextWidth(seg.text);
        } catch (err) {
          console.error(`Font measurement crash for segment "${seg.text}":`, err);
          segW = seg.text.length * (fontSize * 0.5);
        }
      }
      segments.push({ text: seg.text, isBangla: seg.isBangla, widthPt: segW });
      totalW += segW;
    }

    return { token: word, segments, widthPt: totalW };
  };

  // Draw a non-Bangla vector segment (respecting caller's text color when requested)
  const drawNonBanglaSegment = (
    segText: string,
    x: number,
    y: number,
    bold: boolean,
    italic: boolean,
    size: number,
    overrideHex?: string
  ): number => {
    try {
      selectFontForSegment(false, bold, italic);
      setDocFontSizeSafe(size);
      const segW = doc.getTextWidth(segText);
      if (overrideHex) {
        setDocTextColorSafe(overrideHex);
      }

      if (bold && fontName !== 'helvetica' && !fallbackToHelvetica) {
        doc.text(segText, x, y);
        doc.text(segText, x + 0.2, y);
        doc.text(segText, x + 0.4, y);
      } else {
        doc.text(segText, x, y);
      }
      return segW;
    } catch (err) {
      console.error(`Font rendering crash for segment "${segText}":`, err);
      try {
        activeDocFontKey = '';
        setDocFontSafe('helvetica', bold ? 'bold' : 'normal');
        setDocFontSizeSafe(size);
        if (overrideHex) {
          setDocTextColorSafe(overrideHex);
        }
        doc.text(segText, x, y);
        return doc.getTextWidth(segText);
      } catch (fallbackErr) {
        console.error('Fatal Helvetica draw failure:', fallbackErr);
        return segText.length * (size * 0.5);
      }
    }
  };

  let lineRunSequence = 0;

  // Draw a full wrapped line (used for both body paragraphs and table cells) with Bangla Line-Run Batching
  const drawWrappedLine = async (
    words: MeasuredWord[],
    startX: number,
    y: number,
    spaceGap: number,
    aliasPrefix: string
  ) => {
    if (words.length === 0) return;

    const positionedSegments: PositionedSegment[] = [];
    const underlines: { x1: number; x2: number }[] = [];
    let xCursor = startX;

    for (let i = 0; i < words.length; i++) {
      const mWord = words[i];
      if (mWord.token.underline) {
        underlines.push({ x1: xCursor, x2: xCursor + mWord.widthPt });
      }
      let segX = xCursor;
      for (let j = 0; j < mWord.segments.length; j++) {
        const seg = mWord.segments[j];
        positionedSegments.push({
          text: seg.text,
          isBangla: seg.isBangla,
          bold: mWord.token.bold,
          italic: mWord.token.italic,
          xPt: segX,
          widthPt: seg.widthPt,
        });
        segX += seg.widthPt;
      }
      xCursor += mWord.widthPt + spaceGap;
    }

    const currentBanglaFont = banglaFontName || 'Noto Sans Bengali';
    let sIdx = 0;
    while (sIdx < positionedSegments.length) {
      const seg = positionedSegments[sIdx];
      if (!seg.isBangla) {
        drawNonBanglaSegment(seg.text, seg.xPt, y, seg.bold, seg.italic, fontSize, textHex);
        sIdx++;
        continue;
      }

      // Batch consecutive Bangla segments sharing the same (bold, italic) into one high-DPI canvas image
      const runStartIdx = sIdx;
      const runStartX = seg.xPt;
      let runEndX = seg.xPt + seg.widthPt;
      sIdx++;

      while (sIdx < positionedSegments.length) {
        const nextSeg = positionedSegments[sIdx];
        if (!nextSeg.isBangla || nextSeg.bold !== seg.bold || nextSeg.italic !== seg.italic) {
          break;
        }
        const nextEndX = nextSeg.xPt + nextSeg.widthPt;
        if ((nextEndX - runStartX) * BANGLA_RENDER_SCALE + 4 * BANGLA_RENDER_SCALE > 3800) {
          break;
        }
        runEndX = nextEndX;
        sIdx++;
      }

      const runCount = sIdx - runStartIdx;
      if (runCount === 1) {
        const single = positionedSegments[runStartIdx];
        const renderResult = await getBanglaRender(single.text, currentBanglaFont, fontSize, single.bold, single.italic, textHex);
        if (renderResult.precompressed || renderResult.dataUrl) {
          try {
            try {
              setDocFontSafe('helvetica', 'normal');
              setDocFontSizeSafe(fontSize);
              doc.text(single.text, single.xPt, y, { renderingMode: 'invisible' });
            } catch {
              // ignore fallback
            }

            if (renderResult.precompressed) {
              doc.addImage(
                renderResult.precompressed as any,
                'RGBA',
                single.xPt,
                y - fontSize,
                renderResult.widthPt,
                fontSize * 1.4,
                renderResult.key
              );
            } else {
              doc.addImage(
                renderResult.dataUrl,
                'PNG',
                single.xPt,
                y - fontSize,
                renderResult.widthPt,
                fontSize * 1.4,
                renderResult.key,
                'FAST'
              );
            }
          } catch (addImgErr) {
            console.error('jsPDF addImage failed for Bangla segment, falling back to basic text:', addImgErr);
            try {
              selectFontForSegment(true, single.bold, single.italic);
              setDocFontSizeSafe(fontSize);
              setDocTextColorSafe(textHex);
              doc.text(single.text, single.xPt, y);
            } catch {
              // ignore
            }
          }
        }
      } else {
        const runItems: BanglaRunItem[] = [];
        const runTextParts: string[] = [];
        for (let k = runStartIdx; k < sIdx; k++) {
          const item = positionedSegments[k];
          runItems.push({ text: item.text, xPt: item.xPt });
          runTextParts.push(item.text);
        }

        const renderedRun = await renderBanglaRunToImage(
          runItems,
          runStartX,
          runEndX,
          currentBanglaFont,
          fontSize,
          seg.bold,
          seg.italic,
          textHex,
          sharedBanglaCanvas,
          solidRgbDeflateCache
        );

        if (renderedRun && (renderedRun.precompressed || renderedRun.dataUrl)) {
          try {
            try {
              setDocFontSafe('helvetica', 'normal');
              setDocFontSizeSafe(fontSize);
              doc.text(runTextParts.join(' '), runStartX, y, { renderingMode: 'invisible' });
            } catch {
              // ignore fallback
            }

            lineRunSequence++;
            const runAlias = `${aliasPrefix}-${lineRunSequence}`;
            if (renderedRun.precompressed) {
              doc.addImage(
                renderedRun.precompressed as any,
                'RGBA',
                renderedRun.drawX,
                y - fontSize,
                renderedRun.drawW,
                renderedRun.drawH,
                runAlias
              );
            } else {
              doc.addImage(
                renderedRun.dataUrl,
                'PNG',
                renderedRun.drawX,
                y - fontSize,
                renderedRun.drawW,
                renderedRun.drawH,
                runAlias,
                'FAST'
              );
            }
          } catch (addImgErr) {
            console.error('jsPDF addImage failed for Bangla line run, falling back:', addImgErr);
            for (let k = runStartIdx; k < sIdx; k++) {
              const item = positionedSegments[k];
              try {
                selectFontForSegment(true, item.bold, item.italic);
                setDocFontSizeSafe(fontSize);
                setDocTextColorSafe(textHex);
                doc.text(item.text, item.xPt, y);
              } catch {
                // ignore
              }
            }
          }
        }
      }
    }

    if (underlines.length > 0) {
      try {
        const underlineOffset = fontSize * 0.15;
        const thickness = Math.max(0.5, fontSize * 0.05);
        doc.setLineWidth(thickness);
        doc.setDrawColor(elementHex);
        for (let u = 0; u < underlines.length; u++) {
          const lineSeg = underlines[u];
          doc.line(lineSeg.x1, y + underlineOffset, lineSeg.x2, y + underlineOffset);
        }
      } catch (err) {
        console.error('Underline line rendering failed:', err);
      }
    }
  };

  // Helper to measure any text string with the correct segment fonts (uses measureBanglaWidth - no PNG render!)
  const measureTextWithFonts = (textStr: string, bold: boolean, italic: boolean, size: number): number => {
    const segments = splitByLanguage(textStr);
    let totalW = 0;
    const currentBanglaFont = banglaFontName || 'Noto Sans Bengali';
    for (const seg of segments) {
      if (seg.isBangla) {
        totalW += measureBanglaWidth(
          seg.text,
          currentBanglaFont,
          size,
          bold,
          italic,
          measureBanglaCtx,
          banglaWidthCache,
          lastMeasureFontStyleRef
        );
      } else {
        try {
          selectFontForSegment(false, bold, italic);
          setDocFontSizeSafe(size);
          totalW += doc.getTextWidth(seg.text);
        } catch {
          totalW += seg.text.length * (size * 0.5);
        }
      }
    }
    return totalW;
  };

  // Helper to draw any text string with the correct segment fonts supporting alignments
  const drawTextWithFonts = async (
    textStr: string,
    x: number,
    y: number,
    bold: boolean,
    italic: boolean,
    size: number,
    align: 'left' | 'center' | 'right' = 'left',
    colorHexStr: string = textHex
  ) => {
    const segments = splitByLanguage(textStr);
    let totalW = 0;
    if (align !== 'left') {
      totalW = measureTextWithFonts(textStr, bold, italic, size);
    }

    let startX = x;
    if (align === 'center') {
      startX = x - totalW / 2;
    } else if (align === 'right') {
      startX = x - totalW;
    }

    let currentX = startX;
    for (const seg of segments) {
      let segW = 0;
      if (seg.isBangla) {
        const currentBanglaFont = banglaFontName || 'Noto Sans Bengali';
        const renderResult = await getBanglaRender(seg.text, currentBanglaFont, size, bold, italic, colorHexStr);
        segW = renderResult.widthPt;
        if (renderResult.precompressed || renderResult.dataUrl) {
          try {
            try {
              setDocFontSafe('helvetica', 'normal');
              setDocFontSizeSafe(size);
              doc.text(seg.text, currentX, y, { renderingMode: 'invisible' });
            } catch {
              // ignore fallback
            }

            if (renderResult.precompressed) {
              doc.addImage(
                renderResult.precompressed as any,
                'RGBA',
                currentX,
                y - size,
                segW,
                size * 1.4,
                renderResult.key
              );
            } else {
              doc.addImage(
                renderResult.dataUrl,
                'PNG',
                currentX,
                y - size,
                segW,
                size * 1.4,
                renderResult.key,
                'FAST'
              );
            }
          } catch (addImgErr) {
            console.error('jsPDF addImage failed for Bangla segment in drawTextWithFonts:', addImgErr);
            try {
              selectFontForSegment(true, bold, italic);
              setDocFontSizeSafe(size);
              doc.text(seg.text, currentX, y);
            } catch {
              // ignore
            }
          }
        }
      } else {
        segW = drawNonBanglaSegment(seg.text, currentX, y, bold, italic, size);
      }
      currentX += segW;
    }
  };

  // Parse input text into structural paragraph & list blocks
  const blocks = parseTextToBlocks(text);
  const totalBlocks = Math.max(1, blocks.length);
  await yieldIfNeeded();
  emitProgress(5, currentPage, 'Laying out pages...', true);
  
  for (let pIdx = 0; pIdx < blocks.length; pIdx++) {
    const block = blocks[pIdx];
    await yieldIfNeeded();
    emitProgress(5 + (pIdx / totalBlocks) * 80, currentPage, `Compiling page ${currentPage}...`);

    // Handle manual page break blocks
    if (block.type === 'page-break') {
      addNewPage();
      currentPage++;
      currentCol = 0;
      cursorY = ptT + fontSize;
      continue;
    }

    // Handle blank-line blocks
    if (block.type === 'blank-line') {
      if (cursorY + fontSize > ptH - ptB) {
        currentCol++;
        if (currentCol >= colCount) {
          addNewPage();
          currentPage++;
          currentCol = 0;
        }
        cursorY = ptT + fontSize;
      } else {
        cursorY += linePtHeight;
      }
      continue;
    }

    // Handle table blocks
    if (block.type === 'table') {
      const rows = block.tableRows || [];
      if (rows.length > 0) {
        let numCols = 0;
        for (const r of rows) {
          if (r.length > numCols) numCols = r.length;
        }

        if (numCols > 0) {
          const cellPadding = 6;
          const cellPaddingY = 5;
          const tableW = colW;

          // Compute column widths proportionally based on natural widths of cells, but ensuring minimum widths to avoid overflow
          const minColWidths = Array(numCols).fill(0);
          const maxColWidths = Array(numCols).fill(0);

          for (let c = 0; c < numCols; c++) {
            const isSerial = c === 0 && (block.isS1 || block.isSA);
            let maxWordW = 0;
            let maxLineW = 0;
            for (let rIdx = 0; rIdx < rows.length; rIdx++) {
              await yieldIfNeeded();
              const row = rows[rIdx];
              const cellText = row[c] || '';
              const isHeaderCell = block.hasHeader && rIdx === 0;

              const lines = cellText.split('\n');
              for (const line of lines) {
                const lineTokens = getWordTokens(line);
                if (isHeaderCell) {
                  for (const t of lineTokens) {
                    t.bold = true;
                    t.text = t.text.toUpperCase();
                  }
                }
                let lineW = 0;
                for (let tIdx = 0; tIdx < lineTokens.length; tIdx++) {
                  const t = lineTokens[tIdx];
                  const mWord = measureAndTokenizeWord(t);
                  if (mWord.widthPt > maxWordW) maxWordW = mWord.widthPt;
                  const spacingW = tIdx > 0 ? bodySpaceW : 0;
                  lineW += spacingW + mWord.widthPt;
                }
                if (lineW > maxLineW) maxLineW = lineW;
              }
            }
            if (isSerial) {
              const pad = 4;
              const exactW = Math.max(15, maxLineW + 2 * pad);
              minColWidths[c] = exactW;
              maxColWidths[c] = exactW; // No demand to expand
            } else {
              // Give a safe fallback minimum width for a column or longest word + cellPadding * 2
              minColWidths[c] = Math.max(35, maxWordW + 2 * cellPadding);
              maxColWidths[c] = Math.max(minColWidths[c], maxLineW + 2 * cellPadding);
            }
          }

          const sumMinW = minColWidths.reduce((a, b) => a + b, 0);
          const colWidths = Array(numCols).fill(0);

          if (sumMinW >= tableW) {
            // Scale proportionally if we absolutely have to (extremely narrow available area or too many columns)
            for (let c = 0; c < numCols; c++) {
              colWidths[c] = (minColWidths[c] / sumMinW) * tableW;
            }
          } else {
            const serialIndices: number[] = [];
            for (let c = 0; c < numCols; c++) {
              if (c === 0 && (block.isS1 || block.isSA)) {
                serialIndices.push(c);
              }
            }

            // Assign exact minimum width to serial columns
            for (const sIdx of serialIndices) {
              colWidths[sIdx] = minColWidths[sIdx];
            }

            const nonSerialCols = numCols - serialIndices.length;
            if (nonSerialCols > 0) {
              const remainingSpace = tableW - sumMinW;

              // Compute non-serial demands
              const nonSerialDemands = Array(numCols).fill(0);
              for (let c = 0; c < numCols; c++) {
                if (!serialIndices.includes(c)) {
                  nonSerialDemands[c] = maxColWidths[c] - minColWidths[c];
                }
              }
              const totalNonSerialDemand = nonSerialDemands.reduce((a, b) => a + b, 0);

              if (totalNonSerialDemand > 0) {
                for (let c = 0; c < numCols; c++) {
                  if (serialIndices.includes(c)) {
                    // Already assigned
                  } else {
                    colWidths[c] = minColWidths[c] + (nonSerialDemands[c] / totalNonSerialDemand) * remainingSpace;
                  }
                }
              } else {
                // Distribute remaining space equally among non-serial columns
                for (let c = 0; c < numCols; c++) {
                  if (serialIndices.includes(c)) {
                    // Already assigned
                  } else {
                    colWidths[c] = minColWidths[c] + remainingSpace / nonSerialCols;
                  }
                }
              }
            } else {
              // Fallback if there are only serial columns
              for (let c = 0; c < numCols; c++) {
                colWidths[c] = minColWidths[c] + (tableW - sumMinW) / numCols;
              }
            }
          }

          const wrapCellText = (textStr: string, maxW: number, isHeaderCell: boolean): { words: MeasuredWord[]; width: number }[] => {
            const wrapped: { words: MeasuredWord[]; width: number }[] = [];
            const rawLines = textStr.split('\n');

            for (const rawLine of rawLines) {
              const tokens = getWordTokens(rawLine);
              if (isHeaderCell) {
                for (const t of tokens) {
                  t.bold = true;
                  t.text = t.text.toUpperCase();
                }
              }

              if (tokens.length === 0) {
                wrapped.push({ words: [], width: 0 });
                continue;
              }

              let currentLineWords: MeasuredWord[] = [];
              let currentLineW = 0;

              for (let wIdx = 0; wIdx < tokens.length; wIdx++) {
                const mWord = measureAndTokenizeWord(tokens[wIdx]);
                const spacingW = currentLineWords.length > 0 ? bodySpaceW : 0;

                if (currentLineWords.length === 0 || currentLineW + spacingW + mWord.widthPt <= maxW) {
                  currentLineWords.push(mWord);
                  currentLineW += spacingW + mWord.widthPt;
                } else {
                  wrapped.push({ words: currentLineWords, width: currentLineW });
                  currentLineWords = [mWord];
                  currentLineW = mWord.widthPt;
                }
              }
              if (currentLineWords.length > 0) {
                wrapped.push({ words: currentLineWords, width: currentLineW });
              }
            }
            return wrapped.length > 0 ? wrapped : [{ words: [], width: 0 }];
          };

          const wrapRow = (rowCells: string[], isHeaderRow: boolean): { words: MeasuredWord[]; width: number }[][] => {
            return Array.from({ length: numCols }).map((_, c) => {
              const cellText = rowCells[c] || '';
              const textW = colWidths[c] - 2 * cellPadding;
              return wrapCellText(cellText, textW, isHeaderRow);
            });
          };

          const getRowHeight = (wrappedRow: { words: MeasuredWord[]; width: number }[][]): number => {
            let maxL = 1;
            for (const cell of wrappedRow) {
              if (cell.length > maxL) maxL = cell.length;
            }
            return maxL * (fontSize * 1.3) + 2 * cellPaddingY;
          };

          const headerRow = block.hasHeader ? rows[0] : null;
          const dataRows = block.hasHeader ? rows.slice(1) : rows;

          const wrappedHeader = headerRow ? wrapRow(headerRow, true) : null;
          const headerHeight = wrappedHeader ? getRowHeight(wrappedHeader) : 0;

          const wrappedDataRows: { wrapped: { words: MeasuredWord[]; width: number }[][]; height: number }[] = [];
          for (const row of dataRows) {
            await yieldIfNeeded();
            const wrapped = wrapRow(row, false);
            const height = getRowHeight(wrapped);
            wrappedDataRows.push({ wrapped, height });
          }

          const drawRow = async (wrappedCells: { words: MeasuredWord[]; width: number }[][], y: number, rowH: number, isHeader: boolean) => {
            const colXOrigin = ptL + currentCol * (colW + colGap);

            // Draw header background
            if (isHeader) {
              doc.setFillColor(tableHeaderBgRGB[0], tableHeaderBgRGB[1], tableHeaderBgRGB[2]);
              doc.rect(colXOrigin, y, tableW, rowH, 'F');
            }

            // Draw cell text
            let currentX = colXOrigin;
            for (let c = 0; c < numCols; c++) {
              const cellLines = wrappedCells[c];
              if (!cellLines) {
                currentX += colWidths[c];
                continue;
              }

              const textW = colWidths[c] - 2 * cellPadding;

              const isSerial = c === 0 && (block.isS1 || block.isSA);
              const alignOption = isSerial ? 'Center' : (block.alignment || 'Left');
              const alignLower = alignOption.toLowerCase() as 'left' | 'center' | 'right';

              const lineHeight = fontSize * 1.3;
              for (let lineIdx = 0; lineIdx < cellLines.length; lineIdx++) {
                const line = cellLines[lineIdx];
                const lineY = y + cellPaddingY + fontSize + lineIdx * lineHeight;

                let startX = currentX + cellPadding;
                if (alignLower === 'center') {
                  startX = currentX + cellPadding + (textW - line.width) / 2;
                } else if (alignLower === 'right') {
                  startX = currentX + cellPadding + (textW - line.width);
                }

                await drawWrappedLine(line.words, startX, lineY, bodySpaceW, `t-${pIdx}-${c}-${lineIdx}`);
              }

              currentX += colWidths[c];
            }

            // Draw cell borders
            doc.setDrawColor(borderRGB[0], borderRGB[1], borderRGB[2]);
            doc.setLineWidth(0.5);

            // Horizontal borders
            doc.line(colXOrigin, y, colXOrigin + tableW, y);
            doc.line(colXOrigin, y + rowH, colXOrigin + tableW, y + rowH);

            // Vertical borders
            let borderX = colXOrigin;
            for (let c = 0; c <= numCols; c++) {
              doc.line(borderX, y, borderX, y + rowH);
              if (c < numCols) borderX += colWidths[c];
            }
          };

          const advanceColumnOrPage = () => {
            currentCol++;
            if (currentCol >= colCount) {
              addNewPage();
              currentPage++;
              currentCol = 0;
            }
            cursorY = ptT;
          };

          // Render Header Row first (if present)
          if (wrappedHeader) {
            if (cursorY + headerHeight > ptH - ptB) {
              advanceColumnOrPage();
            }
            await drawRow(wrappedHeader, cursorY, headerHeight, true);
            cursorY += headerHeight;
          }

          // Render Data Rows
          for (const dataRow of wrappedDataRows) {
            await yieldIfNeeded();
            if (cursorY + dataRow.height > ptH - ptB) {
              advanceColumnOrPage();
              // Repeat Header row if present
              if (wrappedHeader) {
                await drawRow(wrappedHeader, cursorY, headerHeight, true);
                cursorY += headerHeight;
              }
            }
            await drawRow(dataRow.wrapped, cursorY, dataRow.height, false);
            cursorY += dataRow.height;
          }

          // Add spacing below table block
          cursorY += linePtHeight * 0.5;
        }
      }
      continue;
    }

    const isList = block.type === 'list-item';
    const listLevel = block.listLevel || 1;
    const levelShift = (listLevel - 1) * 24;
    const listMarkerIndent = 8 + levelShift;
    const listTextIndent = 28 + levelShift;
    const blockColW = isList ? (colW - listTextIndent) : colW;

    // Determine prefix and block text to wrap
    let blockText = block.text;
    let prefix = '';
    if (isList) {
      if (block.listType === 'DOT') {
        prefix = '•';
      } else if (block.listType === 'NUMBERED') {
        prefix = `${block.listCount}.`;
      } else if (block.listType === 'ROMAN') {
        prefix = `${toRoman(block.listCount!)}.`;
      }
    }

    // Split block into Word tokens (with nested styling metadata)
    const words = getWordTokens(blockText);
    if (words.length === 0) continue;

    // Wrap word tokens to fit column width `blockColW` (precomputing segments & widths once)
    const wrappedLines: { words: MeasuredWord[]; width: number }[] = [];
    let currentLineWords: MeasuredWord[] = [];
    let currentLineW = 0;
    const spaceW = bodySpaceW;

    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      if ((wIdx & 31) === 0) {
        await yieldIfNeeded();
      }
      const mWord = measureAndTokenizeWord(words[wIdx]);

      // Width of space before word if it's not the start of a line
      const spacingW = currentLineWords.length > 0 ? spaceW : 0;

      if (currentLineW + spacingW + mWord.widthPt <= blockColW) {
        currentLineWords.push(mWord);
        currentLineW += spacingW + mWord.widthPt;
      } else {
        // Line full - push to lines
        if (currentLineWords.length > 0) {
          wrappedLines.push({ words: currentLineWords, width: currentLineW });
        }
        // Next line starts with this word
        currentLineWords = [mWord];
        currentLineW = mWord.widthPt;
      }
    }

    // Push final remaining words in paragraph
    if (currentLineWords.length > 0) {
      wrappedLines.push({ words: currentLineWords, width: currentLineW });
    }

    // Now flow wrapped lines of paragraph into our pages/columns grid
    for (let lIdx = 0; lIdx < wrappedLines.length; lIdx++) {
      await yieldIfNeeded();
      emitProgress(5 + (pIdx / totalBlocks) * 80, currentPage, `Rendering page ${currentPage}...`);
      const line = wrappedLines[lIdx];
      const isParagraphLastLine = lIdx === wrappedLines.length - 1;

      // Check vertical page overflow boundaries
      if (cursorY + fontSize > ptH - ptB) {
        currentCol++;
        if (currentCol >= colCount) {
          addNewPage();
          currentPage++;
          currentCol = 0;
        }
        cursorY = ptT + fontSize;
      }

      // Compute column left origin coordinate
      const colXOrigin = ptL + currentCol * (colW + colGap);

      // Perform Alignment Style
      const currentIndent = isList ? listTextIndent : 0;
      let xCursor = colXOrigin + currentIndent;
      let justifyExtraSpace = 0;

      const align = block.alignment || settings.alignment;
      const remainingW = blockColW - line.width;

      if (align === 'Center') {
        xCursor = colXOrigin + currentIndent + Math.max(0, remainingW / 2);
      } else if (align === 'Right') {
        xCursor = colXOrigin + currentIndent + Math.max(0, remainingW);
      } else if (align === 'Justified' || align === 'Auto') {
        if (!isParagraphLastLine && line.words.length > 1 && remainingW > 0) {
          justifyExtraSpace = remainingW / (line.words.length - 1);
        }
      }

      // Draw prefix if this is the first line of the list-item block
      if (isList && lIdx === 0) {
        setDocTextColorSafe(textHex);
        const prefixStr = block.listPrefix || '';
        const prefixX = colXOrigin + listMarkerIndent;
        await drawTextWithFonts(prefixStr, prefixX, cursorY, false, false, fontSize, 'left', textHex);
      }

      // Render all words in the line with Bangla Line-Run Batching
      await drawWrappedLine(line.words, xCursor, cursorY, spaceW + justifyExtraSpace, `p-${currentPage}-${pIdx}-${lIdx}`);

      // Move vertical cursor to next text row
      cursorY += linePtHeight;
    }
  }

  log(`Layout flow complete. Total pages compiled: ${currentPage}`);

  // ------------------------------------------------------------------------
  // PAGE DECORATIONS PASS (HEADERS, FOOTERS, PAGE NUMBERS, CUSTOM OVERLAYS)
  // ------------------------------------------------------------------------
  log(`Executing static meta layers decoration pass...`);
  const totalPagesCount = doc.getNumberOfPages();
  emitProgress(85, currentPage, 'Adding page numbers & headers...', true);

  for (let pNum = 1; pNum <= totalPagesCount; pNum++) {
    await yieldIfNeeded();
    emitProgress(85 + (pNum / Math.max(1, totalPagesCount)) * 13, pNum, `Finalizing page ${pNum} of ${totalPagesCount}...`);
    doc.setPage(pNum);
    resetDocStateCache();

    // 1. Draw Page Counter
    if (settings.markerPlacement !== 'None') {
      const counterVal = formatCounter(pNum, totalPagesCount, settings.counterStyle);
      const cFontSize = parseFloat(settings.counterFontSize) || 8;

      setDocFontSafe('helvetica', 'normal');
      setDocFontSizeSafe(cFontSize);
      setDocTextColorSafe(metaTextHex);

      const counterW = doc.getTextWidth(counterVal);
      const coords = getOverlayCoordinates(
        settings.markerPlacement as any,
        counterW,
        ptW,
        ptH,
        ptL,
        ptR,
        ptT,
        ptB,
        cFontSize
      );

      doc.text(counterVal, coords.x, coords.y, { align: coords.align });
    }

    // 2. Draw Custom Meta Overlay Text Items (up to 3)
    if (settings.customTexts && settings.customTexts.length > 0) {
      for (const overlay of settings.customTexts) {
        if (!overlay.text.trim()) continue;

        let displayVal = overlay.text;
        if (overlay.uppercase) {
          displayVal = displayVal.toUpperCase();
        }

        const overlayFontSize = 8;
        setDocTextColorSafe(metaTextHex);

        const textW = measureTextWithFonts(displayVal, overlay.bold, false, overlayFontSize);
        const coords = getOverlayCoordinates(
          overlay.placement,
          textW,
          ptW,
          ptH,
          ptL,
          ptR,
          ptT,
          ptB,
          overlayFontSize
        );

        await drawTextWithFonts(displayVal, coords.x, coords.y, overlay.bold, false, overlayFontSize, coords.align as any, metaTextHex);
      }
    }
  }

  emitProgress(99, totalPagesCount, 'Packaging PDF file...', true);
  await yieldToBrowser();
  log(`Document compilation successful.`);
  return doc;
  } finally {
    if (yieldChannel) {
      yieldChannel.port1.onmessage = null;
      yieldChannel.port1.close();
      yieldChannel.port2.close();
    }
  }
}

/**
 * Formats the current page number into chosen decoration style
 */
function formatCounter(current: number, total: number, style: string): string {
  switch (style) {
    case 'Page 1, Page 2':
      return `Page ${current}`;
    case '1, 2, 3':
      return `${current}`;
    case '1/4, 2/4, 3/4':
      return `${current}/${total}`;
    case '(1), (2), (3)':
      return `(${current})`;
    case '[1], [2], [3]':
      return `[${current}]`;
    default:
      return `${current}`;
  }
}

/**
 * Calculates correct coordinate systems (x, y) and alignments based on placement configurations
 */
function getOverlayCoordinates(
  placement: 'Top Left' | 'Top Center' | 'Top Right' | 'Bottom Left' | 'Bottom Center' | 'Bottom Right',
  textWidth: number,
  pageW: number,
  pageH: number,
  mL: number,
  mR: number,
  mT: number,
  mB: number,
  fontSize: number
): { x: number; y: number; align: 'left' | 'center' | 'right' } {
  // Vertically place inside standard headers/footers buffers
  const headerY = mT - 15; // 15 points above the text margins bounds
  const footerY = pageH - mB + 15; // 15 points below margins bounds

  switch (placement) {
    case 'Top Left':
      return { x: mL, y: headerY, align: 'left' };
    case 'Top Center':
      return { x: pageW / 2, y: headerY, align: 'center' };
    case 'Top Right':
      return { x: pageW - mR, y: headerY, align: 'right' };
    case 'Bottom Left':
      return { x: mL, y: footerY + fontSize, align: 'left' };
    case 'Bottom Center':
      return { x: pageW / 2, y: footerY + fontSize, align: 'center' };
    case 'Bottom Right':
      return { x: pageW - mR, y: footerY + fontSize, align: 'right' };
  }
}
