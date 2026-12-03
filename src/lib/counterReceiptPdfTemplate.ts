import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFName,
  PDFRawStream,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  PdfDetectedCell,
  PdfFontFamily,
  PdfOverlayField,
  PdfRecipientGridOverride,
} from '@/lib/counterReceiptPdf';

const IDB_NAME = 'dealflow_counter_pdf_templates_db';
const IDB_STORE = 'pdf_files';
const PDF_MIME = 'application/pdf';

const memoryPdfCache = new Map<string, ArrayBuffer>();

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePdfTemplateBlob(id: string, buffer: ArrayBuffer): Promise<void> {
  const safeCopy = buffer.slice(0);
  memoryPdfCache.set(id, safeCopy);

  try {
    const db = await openPdfDb();
    const blob = new Blob([safeCopy.slice(0)], { type: PDF_MIME });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(blob, id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (err) {
    console.warn('[counterReceiptPdfTemplate] Falha ao persistir no IndexedDB (mantido em memória):', err);
  }
}

export async function getPdfTemplateBlob(id: string): Promise<ArrayBuffer | null> {
  const cached = memoryPdfCache.get(id);
  if (cached) {
    return cached.slice(0);
  }

  try {
    const db = await openPdfDb();
    const stored = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => {
        db.close();
        resolve(req.result ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });

    if (!stored) return null;

    let buf: ArrayBuffer | null = null;
    if (stored instanceof Blob) {
      buf = await stored.arrayBuffer();
    } else if (stored instanceof ArrayBuffer) {
      buf = stored;
    } else if (ArrayBuffer.isView(stored)) {
      buf = stored.buffer.slice(stored.byteOffset, stored.byteOffset + stored.byteLength);
    }

    if (buf) {
      memoryPdfCache.set(id, buf.slice(0));
      return buf.slice(0);
    }
    return null;
  } catch (err) {
    console.warn('[counterReceiptPdfTemplate] Falha ao ler do IndexedDB:', err);
    return null;
  }
}

export async function deletePdfTemplateBlob(id: string): Promise<void> {
  memoryPdfCache.delete(id);
  try {
    const db = await openPdfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // ignore
  }
}

// Aceita {{variavel}} e também identificadores compactos {uf}, {cep}, {vl}, {vu}
const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}|\{\s*(uf|cep|vl|vu)\s*\}/gi;

export interface PdfTemplateInspection {
  pageCount: number;
  acroFields: string[];
}

export interface PdfTextBlock {
  blockKey: string;
  page: number; // 1-based
  text: string;
  xPct: number;
  /** Posição X exata do texto original no PDF (pode diferir de xPct em campos alinhados à direita) */
  origXPct: number;
  yPct: number;
  /** Largura exata do texto original no PDF (usada para ocultar/mascarar apenas o texto original) */
  origWidthPct: number;
  /** Largura útil disponível dentro da célula para o texto substituído */
  availableWidthPct: number;
  heightPct: number;
  fontSize: number;
  fontFamily: PdfFontFamily;
  align: 'left' | 'right';
  bold: boolean;
}

function detectPdfFontFamily(fontName: string, styleFamily: string): PdfFontFamily {
  const combined = `${fontName} ${styleFamily}`.toLowerCase();
  if (/courier|mono|consolas|lucida\s*console|menlo|dejavu\s*sans\s*mono/i.test(combined)) {
    return 'mono';
  }
  if (/times|serif|garamond|cambria|georgia|palatino|book\s*antiqua|century/i.test(combined) && !/sans-serif/i.test(combined)) {
    return 'serif';
  }
  return 'sans';
}

interface VerticalBorderSegment {
  x: number;
  minY: number;
  maxY: number;
}

/**
 * Extrai todos os segmentos verticais de borda/tabela (retângulos `re` e linhas `m ... l`)
 * diretamente do content stream de uma página PDF, em coordenadas de página.
 * Usado para detectar exatamente a parede direita de cada célula (ex.: quadros DANFE)
 * e impedir que colunas vizinhas se fundam ou que textos ultrapassem a linha vertical.
 */
function extractVerticalBordersFromStream(
  streamText: string,
  initialCtm: Matrix6 = [1, 0, 0, 1, 0, 0]
): VerticalBorderSegment[] {
  const segments: VerticalBorderSegment[] = [];
  const tokens = tokenizePdfContentStream(streamText);
  const ctmStack: Matrix6[] = [];
  let ctm: Matrix6 = [...initialCtm] as Matrix6;
  const numBuf: number[] = [];
  let startX = 0;
  let startY = 0;
  let curX = 0;
  let curY = 0;

  const transformPt = (x: number, y: number): [number, number] => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

  const addIfVertical = (x1: number, y1: number, x2: number, y2: number) => {
    const [px1, py1] = transformPt(x1, y1);
    const [px2, py2] = transformPt(x2, y2);
    if (Math.abs(px1 - px2) <= 1.8 && Math.abs(py2 - py1) >= 5) {
      segments.push({
        x: (px1 + px2) / 2,
        minY: Math.min(py1, py2),
        maxY: Math.max(py1, py2),
      });
    }
  };

  for (const tok of tokens) {
    if (tok.type === 'num' && tok.numVal !== undefined) {
      numBuf.push(tok.numVal);
      if (numBuf.length > 12) numBuf.shift();
      continue;
    }
    if (tok.type !== 'op') continue;

    switch (tok.text) {
      case 'q':
        ctmStack.push([...ctm] as Matrix6);
        numBuf.length = 0;
        break;
      case 'Q':
        if (ctmStack.length > 0) ctm = ctmStack.pop()!;
        numBuf.length = 0;
        break;
      case 'cm':
        if (numBuf.length >= 6) {
          ctm = multiplyMatrix(numBuf.slice(-6) as Matrix6, ctm);
        }
        numBuf.length = 0;
        break;
      case 'm':
        if (numBuf.length >= 2) {
          [curX, curY] = numBuf.slice(-2);
          startX = curX;
          startY = curY;
        }
        numBuf.length = 0;
        break;
      case 'l':
        if (numBuf.length >= 2) {
          const [nx, ny] = numBuf.slice(-2);
          addIfVertical(curX, curY, nx, ny);
          curX = nx;
          curY = ny;
        }
        numBuf.length = 0;
        break;
      case 'c':
        // Curva Bézier cúbica (cantos arredondados de quadros DANFE): atualiza ponto atual para (x3, y3)
        if (numBuf.length >= 6) {
          const [, , , , x3, y3] = numBuf.slice(-6);
          curX = x3;
          curY = y3;
        }
        numBuf.length = 0;
        break;
      case 'v':
      case 'y':
        if (numBuf.length >= 4) {
          const [, , x3, y3] = numBuf.slice(-4);
          curX = x3;
          curY = y3;
        }
        numBuf.length = 0;
        break;
      case 'h':
        // Fecha o caminho de volta ao ponto inicial (frequentemente a borda vertical esquerda/direita!)
        addIfVertical(curX, curY, startX, startY);
        curX = startX;
        curY = startY;
        numBuf.length = 0;
        break;
      case 're':
        if (numBuf.length >= 4) {
          const [rx, ry, rw, rh] = numBuf.slice(-4);
          addIfVertical(rx, ry, rx, ry + rh);
          addIfVertical(rx + rw, ry, rx + rw, ry + rh);
          startX = rx;
          startY = ry;
          curX = rx;
          curY = ry;
        }
        numBuf.length = 0;
        break;
      default:
        numBuf.length = 0;
        break;
    }
  }

  return segments;
}

async function extractVerticalBordersByPage(buffer: ArrayBuffer): Promise<Map<number, VerticalBorderSegment[]>> {
  const byPage = new Map<number, VerticalBorderSegment[]>();
  try {
    const pdfDoc = await PDFDocument.load(buffer.slice(0), {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const decoder = new TextDecoder('latin1');
    const pages = pdfDoc.getPages();

    pages.forEach((page, idx) => {
      const cropBox = page.getCropBox();
      const cropX = cropBox.x || 0;
      const cropY = cropBox.y || 0;
      const pageSegs: VerticalBorderSegment[] = [];

      const collectFromStream = (streamObj: unknown) => {
        if (!(streamObj instanceof PDFRawStream)) return;
        const decoded = decodePDFRawStream(streamObj).decode();
        const text = decoder.decode(decoded);
        for (const seg of extractVerticalBordersFromStream(text)) {
          pageSegs.push({
            x: seg.x - cropX,
            minY: seg.minY - cropY,
            maxY: seg.maxY - cropY,
          });
        }
      };

      const contentsObj = page.node.lookup(PDFName.of('Contents'));
      if (contentsObj) {
        const streams =
          contentsObj instanceof PDFArray
            ? contentsObj.asArray().map((r) => pdfDoc.context.lookup(r))
            : [contentsObj];
        for (const s of streams) {
          collectFromStream(s);
        }
      }

      if (pageSegs.length > 0) {
        byPage.set(idx + 1, pageSegs);
      }
    });
  } catch {
    // fallback silencioso se não conseguir ler streams
  }
  return byPage;
}

/**
 * Extrai automaticamente todos os blocos/linhas de texto editáveis de um PDF usando PDF.js,
 * preservando coordenadas exatas, tamanho de fonte e separação de colunas de tabelas
 * para permitir edição direta igual ao editor de blocos do Word (.docx).
 */
export async function extractPdfTextBlocks(buffer: ArrayBuffer): Promise<PdfTextBlock[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer.slice(0)) });
  const pdf = await loadingTask.promise;
  const verticalBordersByPage = await extractVerticalBordersByPage(buffer);
  const blocks: PdfTextBlock[] = [];

  try {
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const pageW = viewport.width || 595;
      const pageH = viewport.height || 842;
      const pageVBorders = verticalBordersByPage.get(pageNum) || [];

      const hasVerticalBorderBetween = (xLeft: number, xRight: number, y: number): boolean => {
        if (xRight <= xLeft + 1) return false;
        for (const vb of pageVBorders) {
          if (vb.x > xLeft + 1 && vb.x < xRight - 0.5 && vb.minY <= y + 4 && vb.maxY >= y - 2) {
            return true;
          }
        }
        return false;
      };

      const content = await page.getTextContent();
      const styles = (content.styles || {}) as Record<string, { fontFamily?: string }>;

      interface RawItem {
        str: string;
        x: number;
        rightX: number;
        baselineY: number;
        fontSize: number;
        fontFamily: PdfFontFamily;
        bold: boolean;
      }

      const items: RawItem[] = [];
      for (const raw of content.items) {
        if (!('str' in raw) || typeof raw.str !== 'string') continue;
        if (!raw.str.trim()) continue;
        const tr = raw.transform as number[];
        if (!Array.isArray(tr) || tr.length < 6) continue;

        const fontSize = Math.max(
          6,
          Math.min(32, Math.max(Math.hypot(tr[0], tr[1]), Math.hypot(tr[2], tr[3])) || 10)
        );
        const rawX = tr[4];
        const baselineY = tr[5];
        const rawWidth = typeof raw.width === 'number' && raw.width > 0 ? raw.width : raw.str.length * fontSize * 0.5;
        // Compensa espaços iniciais/finais no TextItem para que .trim() nunca desloque o texto para a esquerda!
        const leadingSpaces = raw.str.length - raw.str.trimStart().length;
        const trailingSpaces = raw.str.length - raw.str.trimEnd().length;
        const trimmedStr = raw.str.trim();
        const spaceWidth = Math.min(fontSize * 0.28, rawWidth / Math.max(1, raw.str.length));
        const x = rawX + leadingSpaces * spaceWidth;
        const width = Math.max(2, rawWidth - (leadingSpaces + trailingSpaces) * spaceWidth);
        const fontName = ('fontName' in raw && typeof raw.fontName === 'string' ? raw.fontName : '') || '';
        const styleFamily = styles[fontName]?.fontFamily || '';
        const bold = /bold|black|heavy|demi|semibold/i.test(`${fontName} ${styleFamily}`);
        const fontFamily = detectPdfFontFamily(fontName, styleFamily);

        // Só divide um único TextItem com 2+ identificadores se houver separação de coluna
        // (2+ espaços entre eles ou uma borda vertical cruzando o item).
        // Se estiverem na mesma célula separados por apenas 1 espaço (ex.: "{{r}} {{1}} {{2}}"),
        // mantém juntos no mesmo bloco para preservar o alinhamento exato da linha!
        PLACEHOLDER_REGEX.lastIndex = 0;
        const phMatches: Array<{ start: number; end: number; token: string }> = [];
        let pm: RegExpExecArray | null;
        while ((pm = PLACEHOLDER_REGEX.exec(trimmedStr)) !== null) {
          phMatches.push({ start: pm.index, end: pm.index + pm[0].length, token: pm[0] });
        }

        let shouldSplitItem = false;
        if (phMatches.length >= 2 && trimmedStr.length > 0) {
          for (let k = 0; k < phMatches.length - 1; k++) {
            const between = trimmedStr.slice(phMatches[k].end, phMatches[k + 1].start);
            const xA = x + (phMatches[k].start / trimmedStr.length) * width;
            const xB = x + (phMatches[k + 1].start / trimmedStr.length) * width;
            if (/\s{2,}|\t/.test(between) || hasVerticalBorderBetween(xA, xB, baselineY)) {
              shouldSplitItem = true;
              break;
            }
          }
        }

        if (shouldSplitItem) {
          for (const m of phMatches) {
            const subX = x + (m.start / trimmedStr.length) * width;
            const subW = ((m.end - m.start) / trimmedStr.length) * width;
            items.push({
              str: m.token,
              x: subX,
              rightX: subX + subW,
              baselineY,
              fontSize,
              fontFamily,
              bold,
            });
          }
        } else {
          items.push({
            str: trimmedStr,
            x,
            rightX: x + width,
            baselineY,
            fontSize,
            fontFamily,
            bold,
          });
        }
      }

      // Ordena de cima para baixo (baselineY decrescente no PDF) e da esquerda para a direita
      items.sort((a, b) => {
        if (Math.abs(b.baselineY - a.baselineY) > Math.max(3, Math.min(a.fontSize, b.fontSize) * 0.45)) {
          return b.baselineY - a.baselineY;
        }
        return a.x - b.x;
      });

      interface LineGroup {
        text: string;
        minX: number;
        maxRightX: number;
        baselineY: number;
        fontSize: number;
        fontFamily: PdfFontFamily;
        boldCount: number;
        totalCount: number;
      }

      const groups: LineGroup[] = [];
      for (const item of items) {
        const prev = groups[groups.length - 1];
        const sameLine =
          prev && Math.abs(item.baselineY - prev.baselineY) <= Math.max(3, prev.fontSize * 0.45);
        const gap = prev ? item.x - prev.maxRightX : Infinity;

        // Nunca funde dois identificadores adjacentes ou itens separados por linha vertical de tabela
        const prevTrim = prev ? prev.text.trimEnd() : '';
        const itemTrim = item.str.trimStart();
        const separatePlaceholders = prevTrim.endsWith('}') && itemTrim.startsWith('{');
        const separatedByBorder = prev ? hasVerticalBorderBetween(prev.minX, item.x, item.baselineY) : false;
        const hasBraces = prevTrim.includes('{') || prevTrim.includes('}') || itemTrim.includes('{') || itemTrim.includes('}');
        const maxAllowedGap = hasBraces ? Math.max(5, prev ? prev.fontSize * 0.75 : 6) : Math.max(18, prev ? prev.fontSize * 1.9 : 18);

        const sameColumn =
          sameLine &&
          !separatePlaceholders &&
          !separatedByBorder &&
          gap >= -(prev ? prev.fontSize * 0.5 : 4) &&
          gap <= maxAllowedGap;

        if (prev && sameColumn) {
          const needsSpace = gap > prev.fontSize * 0.16 && !prev.text.endsWith(' ') && !item.str.startsWith(' ');
          prev.text = `${prev.text}${needsSpace ? ' ' : ''}${item.str}`;
          prev.maxRightX = Math.max(prev.maxRightX, item.rightX);
          prev.fontSize = Math.max(prev.fontSize, item.fontSize);
          prev.boldCount += item.bold ? 1 : 0;
          prev.totalCount += 1;
        } else {
          groups.push({
            text: item.str,
            minX: item.x,
            maxRightX: item.rightX,
            baselineY: item.baselineY,
            fontSize: item.fontSize,
            fontFamily: item.fontFamily,
            boldCount: item.bold ? 1 : 0,
            totalCount: 1,
          });
        }
      }

      groups.forEach((g, idx) => {
        const cleanText = g.text.replace(/\s+/g, ' ').trim();
        if (!cleanText) return;

        // Procura o próximo bloco de texto à direita na mesma linha (ex.: NCM 87116000 após a descrição)
        // para definir a largura real da coluna sem depender de linhas vetoriais falsas
        let rightWall = pageW * 0.96;
        for (const other of groups) {
          if (other === g) continue;
          const dy = Math.abs(other.baselineY - g.baselineY);
          if (dy <= Math.max(4, g.fontSize * 0.55) && other.minX > g.minX + 4) {
            rightWall = Math.min(rightWall, other.minX - 4);
          }
        }

        const origXPct = Math.max(0, Math.min(0.95, (g.minX - 0.5) / pageW));
        const topFromTopPt = pageH - (g.baselineY + g.fontSize * 0.84);
        const yPct = Math.max(0, Math.min(0.97, topFromTopPt / pageH));
        const origWidthPct = Math.max(0.02, Math.min(1 - origXPct, (g.maxRightX - g.minX + 1.5) / pageW));
        const availableWidthPct = Math.max(
          origWidthPct,
          Math.min(1 - origXPct, (rightWall - g.minX) / pageW)
        );
        const heightPct = Math.max(0.011, Math.min(1 - yPct, (g.fontSize * 0.96) / pageH));

        blocks.push({
          blockKey: `pdf-p${pageNum}-b${idx}`,
          page: pageNum,
          text: cleanText,
          xPct: origXPct,
          origXPct,
          yPct,
          origWidthPct,
          availableWidthPct,
          heightPct,
          fontSize: Math.round(g.fontSize * 10) / 10,
          fontFamily: g.fontFamily,
          align: 'left',
          bold: g.boldCount > g.totalCount / 2,
        });
      });
    }
  } finally {
    await loadingTask.destroy?.().catch(() => {});
  }

  return mergeWrappedPlaceholderBlocks(blocks);
}

/**
 * Une automaticamente identificadores {{...}} que o Word/PDF quebrou em 2 linhas
 * dentro de colunas estreitas (ex.: linha 1 "{{val" + linha 2 "or}}" -> "{{valor}}").
 */
function hasUnclosedPlaceholder(text: string): boolean {
  const lastOpen = text.lastIndexOf('{{');
  if (lastOpen === -1) return false;
  const lastClose = text.lastIndexOf('}}');
  return lastOpen > lastClose;
}

function mergeWrappedPlaceholderBlocks(blocks: PdfTextBlock[]): PdfTextBlock[] {
  const consumed = new Set<number>();
  const result: PdfTextBlock[] = [];

  for (let i = 0; i < blocks.length; i++) {
    if (consumed.has(i)) continue;
    const b1 = blocks[i];

    if (hasUnclosedPlaceholder(b1.text)) {
      let mergedIdx = -1;
      let bestDist = Infinity;

      for (let j = i + 1; j < blocks.length; j++) {
        if (consumed.has(j)) continue;
        const b2 = blocks[j];
        if (b2.page !== b1.page) continue;
        if (!b2.text.includes('}}')) continue;

        const dy = b2.yPct - b1.yPct;
        const dx = Math.abs(b2.xPct - b1.xPct);
        if (dy > 0 && dy <= 0.045 && dx <= 0.045 && dy < bestDist) {
          bestDist = dy;
          mergedIdx = j;
        }
      }

      if (mergedIdx !== -1) {
        const b2 = blocks[mergedIdx];
        consumed.add(mergedIdx);
        const minX = Math.min(b1.xPct, b2.xPct);
        const maxOrigRight = Math.max(b1.xPct + b1.origWidthPct, b2.xPct + b2.origWidthPct);
        const maxAvailRight = Math.max(b1.xPct + b1.availableWidthPct, b2.xPct + b2.availableWidthPct);
        const bottomY = Math.max(b1.yPct + b1.heightPct, b2.yPct + b2.heightPct);

        result.push({
          ...b1,
          text: `${b1.text.trimEnd()}${b2.text.trimStart()}`,
          xPct: minX,
          origXPct: Math.min(b1.origXPct, b2.origXPct),
          origWidthPct: Math.min(1 - minX, maxOrigRight - minX),
          availableWidthPct: Math.min(1 - minX, maxAvailRight - minX),
          heightPct: Math.min(1 - b1.yPct, bottomY - b1.yPct),
        });
        continue;
      }
    }

    result.push(b1);
  }

  return result;
}

/**
 * Converte automaticamente todos os blocos do PDF que contêm identificadores {{...}}
 * em campos de substituição prontos (com máscara branca exata sobre o {{...}} original),
 * permitindo subir um PDF já com os identificadores e emitir/exportar direto.
 */
export function buildAutoPlaceholderPdfOverlays(blocks: PdfTextBlock[]): PdfOverlayField[] {
  // Detecta o tamanho de fonte do CPF para manter o CEP no mesmo tamanho visual
  const cpfBlock = blocks.find((b) => /\{\{\s*(cliente_cpf|cpf|cliente_documento)\s*\}\}/i.test(b.text));
  const cpfFontSize = cpfBlock?.fontSize;

  // Detecta blocos de "Série" (normalizando acentos NFD/NFC) para centralizar o {{numero}} logo acima da Série
  const normalizeStr = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const serieBlocks = blocks.filter((b) => /\bserie\b/.test(normalizeStr(b.text)));

  const overlays: PdfOverlayField[] = [];
  for (const b of blocks) {
    PLACEHOLDER_REGEX.lastIndex = 0;
    if (!PLACEHOLDER_REGEX.test(b.text)) continue;

    const trimmed = b.text.trim();
    const isCepOnly = /^(\{\{\s*(cep|cliente_cep)\s*\}\}|\{\s*cep\s*\})$/i.test(trimmed);
    const isCpfOrCnpjToken = /\{\{\s*(cliente_cpf|cpf|cliente_documento)\s*\}\}/i.test(trimmed);
    const isCenteredShortToken = /^(\{\{\s*(codigo|q|quantidade|r|1|2)\s*\}\}|\{\s*uf\s*\})$/i.test(trimmed);
    const hasRandomToken = /\{\{\s*(r|1|2)\s*\}\}/i.test(trimmed);
    const hasNumeroToken = /\{\{\s*numero\s*\}\}/i.test(trimmed);

    let xPct = b.xPct;
    let widthPct = isCenteredShortToken || hasRandomToken ? b.origWidthPct : b.availableWidthPct;
    let align: 'left' | 'center' | 'right' =
      isCenteredShortToken || hasRandomToken || isCpfOrCnpjToken ? 'center' : b.align;

    // Se houver um bloco "Série ..." abaixo do {{numero}}, centraliza exatamente no eixo da Série;
    // caso contrário, centraliza no próprio centro do bloco original.
    if (hasNumeroToken) {
      const bCenter = b.origXPct + b.origWidthPct / 2;
      let nearestSerie: PdfTextBlock | null = null;
      let bestScore = Infinity;
      for (const s of serieBlocks) {
        if (s.page !== b.page) continue;
        const dy = s.yPct - b.yPct;
        const sCenter = s.origXPct + s.origWidthPct / 2;
        const dx = Math.abs(sCenter - bCenter);
        if (dy > 0 && dy <= 0.08 && dx <= 0.22) {
          const score = dy + dx;
          if (score < bestScore) {
            bestScore = score;
            nearestSerie = s;
          }
        }
      }
      if (nearestSerie) {
        const serieCenterX = nearestSerie.origXPct + nearestSerie.origWidthPct / 2;
        // Garante que boxW nunca ultrapasse a margem direita para não deslocar o eixo central!
        const maxSymW = Math.max(0.04, Math.min(serieCenterX, 1 - serieCenterX) * 2);
        const boxW = Math.min(maxSymW, Math.max(b.origWidthPct, nearestSerie.origWidthPct));
        xPct = serieCenterX - boxW / 2;
        widthPct = boxW;
        align = 'center';
      } else {
        const maxSymW = Math.max(0.04, Math.min(bCenter, 1 - bCenter) * 2);
        const boxW = Math.min(maxSymW, b.origWidthPct);
        xPct = bCenter - boxW / 2;
        widthPct = boxW;
        align = 'center';
      }
    }

    overlays.push({
      id: `ov-auto-${b.blockKey}`,
      sourceBlockKey: b.blockKey,
      page: b.page,
      xPct,
      origXPct: b.origXPct,
      yPct: b.yPct,
      origYPct: b.yPct,
      widthPct,
      maskWidthPct: b.origWidthPct,
      heightPct: b.heightPct,
      text: b.text,
      fontSize: isCepOnly && cpfFontSize ? cpfFontSize : b.fontSize,
      color: '#000000',
      align,
      maskBackground: true,
    });
  }
  return overlays;
}

/**
 * Inspeciona um arquivo PDF original sem convertê-lo:
 * retorna quantidade de páginas e nomes de campos AcroForm preenchíveis (se houver).
 */
export async function inspectPdfTemplate(buffer: ArrayBuffer): Promise<PdfTemplateInspection> {
  try {
    const pdfDoc = await PDFDocument.load(buffer.slice(0), {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const pageCount = pdfDoc.getPageCount();
    const acroFields: string[] = [];

    try {
      const form = pdfDoc.getForm();
      for (const field of form.getFields()) {
        const name = field.getName();
        if (name && !acroFields.includes(name)) {
          acroFields.push(name);
        }
      }
    } catch {
      // PDF sem AcroForm — comportamento esperado para PDFs comuns
    }

    return { pageCount, acroFields };
  } catch {
    // Fallback com PDF.js caso o PDF tenha estrutura não-padrão
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer.slice(0)) });
    const pdf = await loadingTask.promise;
    const pageCount = pdf.numPages || 1;
    await loadingTask.destroy?.().catch(() => {});
    return { pageCount, acroFields: [] };
  }
}

/**
 * Extrai todas as variáveis {{...}} usadas nos overlays e nos campos AcroForm do modelo PDF.
 */
export function extractPdfTemplateVariables(
  overlays: PdfOverlayField[] = [],
  acroFields: string[] = []
): string[] {
  const found = new Set<string>();

  for (const fieldName of acroFields) {
    const clean = fieldName.replace(/^\{\{\s*|\s*\}\}$/g, '').trim();
    if (clean) found.add(`{{${clean}}}`);
  }

  for (const ov of overlays) {
    PLACEHOLDER_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PLACEHOLDER_REGEX.exec(ov.text || '')) !== null) {
      if (m[2]) {
        found.add(`{${m[2].toLowerCase()}}`);
      } else if (m[1]) {
        found.add(`{{${m[1].trim()}}}`);
      }
    }
  }

  return Array.from(found);
}

function buildNormalizedValueMap(values: Record<string, string>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const clean = k.replace(/^\{\{?\s*|\s*\}?\}$/g, '').trim();
    // Em PDFs, campos vazios ('—') devem ficar em branco em vez de imprimir um hífen '-'
    const normalized = v === '—' ? '' : (v ?? '');
    map[clean] = normalized;
    map[clean.toLowerCase()] = normalized;
  }
  return map;
}

export function resolvePdfOverlayText(text: string, values: Record<string, string>): string {
  const map = buildNormalizedValueMap(values);
  return (text || '').replace(PLACEHOLDER_REGEX, (full, doubleKey?: string, singleKey?: string) => {
    const clean = (doubleKey || singleKey || '').trim();
    if (clean in map) return map[clean];
    const lower = clean.toLowerCase();
    if (lower in map) return map[lower];
    return full;
  });
}

/**
 * Garante compatibilidade com WinAnsi (StandardFonts Helvetica), preservando todos os acentos
 * do português (á, é, í, ó, ú, ã, õ, ç, â, ê, ô, à, º, ª, °, –, —, •) sem lançar erro em caracteres raros.
 */
function sanitizeForWinAnsi(input: string): string {
  return input
    .replace(/\u2014/g, '-') // em-dash fallback seguro
    .replace(/\u2013/g, '-') // en-dash
    .replace(/\u00A0/g, ' ') // nbsp
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ');
}

function parseHexColor(hex?: string): { r: number; g: number; b: number } {
  const clean = (hex || '#000000').replace('#', '').trim();
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
    };
  }
  return { r: 0, g: 0, b: 0 };
}

function wrapTextToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      const w = font.widthOfTextAtSize(candidate, fontSize);
      if (w <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return lines;
}

type Matrix6 = [number, number, number, number, number, number];

interface HideRegion {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function multiplyMatrix(a: Matrix6, b: Matrix6): Matrix6 {
  return [
    b[0] * a[0] + b[2] * a[1],
    b[1] * a[0] + b[3] * a[1],
    b[0] * a[2] + b[2] * a[3],
    b[1] * a[2] + b[3] * a[3],
    b[0] * a[4] + b[2] * a[5] + b[4],
    b[1] * a[4] + b[3] * a[5] + b[5],
  ];
}

interface PdfStreamToken {
  type: 'op' | 'num' | 'other';
  text: string;
  start: number;
  end: number;
  numVal?: number;
}

function tokenizePdfContentStream(src: string): PdfStreamToken[] {
  const tokens: PdfStreamToken[] = [];
  const len = src.length;
  let i = 0;

  const isWs = (ch: string) => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0';
  const isDelim = (ch: string) =>
    ch === '(' || ch === ')' || ch === '<' || ch === '>' || ch === '[' || ch === ']' || ch === '{' || ch === '}' || ch === '/' || ch === '%';

  while (i < len) {
    while (i < len && isWs(src[i])) i++;
    if (i >= len) break;

    const ch = src[i];
    const start = i;

    if (ch === '%') {
      while (i < len && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }

    if (ch === '(') {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '(') depth++;
        else if (src[i] === ')') depth--;
        i++;
      }
      tokens.push({ type: 'other', text: src.slice(start, i), start, end: i });
      continue;
    }

    if (ch === '<') {
      if (src[i + 1] === '<') {
        i += 2;
        tokens.push({ type: 'other', text: '<<', start, end: i });
      } else {
        i++;
        while (i < len && src[i] !== '>') i++;
        if (i < len) i++;
        tokens.push({ type: 'other', text: src.slice(start, i), start, end: i });
      }
      continue;
    }

    if (ch === '>') {
      if (src[i + 1] === '>') {
        i += 2;
        tokens.push({ type: 'other', text: '>>', start, end: i });
      } else {
        i++;
        tokens.push({ type: 'other', text: '>', start, end: i });
      }
      continue;
    }

    if (ch === '[' || ch === ']') {
      i++;
      tokens.push({ type: 'other', text: ch, start, end: i });
      continue;
    }

    if (ch === '/') {
      i++;
      while (i < len && !isWs(src[i]) && !isDelim(src[i])) i++;
      tokens.push({ type: 'other', text: src.slice(start, i), start, end: i });
      continue;
    }

    while (i < len && !isWs(src[i]) && !isDelim(src[i])) i++;
    const text = src.slice(start, i);
    const numVal = Number(text);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text) && Number.isFinite(numVal)) {
      tokens.push({ type: 'num', text, start, end: i, numVal });
    } else {
      tokens.push({ type: 'op', text, start, end: i });
    }
  }

  return tokens;
}

/**
 * Oculta diretamente no content stream do PDF (via `3 Tr` — modo de renderização invisível)
 * os operadores de texto (`Tj`, `TJ`, `'`, `"`) que caem exatamente sobre os identificadores
 * `{{...}}` substituídos.
 *
 * Vantagem: remove 100% do texto original (inclusive chaves `{}`) SEM desenhar retângulo branco
 * por cima das bordas/linhas da tabela, mantendo TODAS as linhas do PDF intactas!
 */
function hideTextOperatorsInStream(
  streamText: string,
  regions: HideRegion[]
): { modified: boolean; output: string; matchedRegionIds: Set<string> } {
  const matchedRegionIds = new Set<string>();
  if (regions.length === 0) {
    return { modified: false, output: streamText, matchedRegionIds };
  }

  const tokens = tokenizePdfContentStream(streamText);
  const ctmStack: Matrix6[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let tm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let tlm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let tl = 0;
  let inText = false;
  const numBuf: number[] = [];

  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (const tok of tokens) {
    if (tok.type === 'num' && tok.numVal !== undefined) {
      numBuf.push(tok.numVal);
      if (numBuf.length > 12) numBuf.shift();
      continue;
    }

    if (tok.type !== 'op') {
      continue;
    }

    const op = tok.text;
    switch (op) {
      case 'q':
        ctmStack.push([...ctm] as Matrix6);
        numBuf.length = 0;
        break;
      case 'Q':
        if (ctmStack.length > 0) ctm = ctmStack.pop()!;
        numBuf.length = 0;
        break;
      case 'cm':
        if (numBuf.length >= 6) {
          const m = numBuf.slice(-6) as Matrix6;
          ctm = multiplyMatrix(m, ctm);
        }
        numBuf.length = 0;
        break;
      case 'BT':
        inText = true;
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
        numBuf.length = 0;
        break;
      case 'ET':
        inText = false;
        numBuf.length = 0;
        break;
      case 'Tm':
        if (numBuf.length >= 6) {
          const m = numBuf.slice(-6) as Matrix6;
          tm = m;
          tlm = [...m] as Matrix6;
        }
        numBuf.length = 0;
        break;
      case 'Td':
        if (numBuf.length >= 2) {
          const [tx, ty] = numBuf.slice(-2);
          tlm = multiplyMatrix([1, 0, 0, 1, tx, ty], tlm);
          tm = [...tlm] as Matrix6;
        }
        numBuf.length = 0;
        break;
      case 'TD':
        if (numBuf.length >= 2) {
          const [tx, ty] = numBuf.slice(-2);
          tl = -ty;
          tlm = multiplyMatrix([1, 0, 0, 1, tx, ty], tlm);
          tm = [...tlm] as Matrix6;
        }
        numBuf.length = 0;
        break;
      case 'TL':
        if (numBuf.length >= 1) {
          tl = numBuf[numBuf.length - 1];
        }
        numBuf.length = 0;
        break;
      case 'T*':
        tlm = multiplyMatrix([1, 0, 0, 1, 0, -tl], tlm);
        tm = [...tlm] as Matrix6;
        numBuf.length = 0;
        break;
      case 'Tj':
      case 'TJ':
      case "'":
      case '"': {
        if (inText) {
          if (op === "'" || op === '"') {
            tlm = multiplyMatrix([1, 0, 0, 1, 0, -tl], tlm);
            tm = [...tlm] as Matrix6;
          }
          const combined = multiplyMatrix(tm, ctm);
          const x = combined[4];
          const y = combined[5];

          let hit = false;
          for (const r of regions) {
            if (x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY) {
              matchedRegionIds.add(r.id);
              hit = true;
            }
          }
          if (hit) {
            replacements.push({ start: tok.start, end: tok.end, text: `3 Tr ${op} 0 Tr` });
          }
        }
        numBuf.length = 0;
        break;
      }
      default:
        numBuf.length = 0;
        break;
    }
  }

  if (replacements.length === 0) {
    return { modified: false, output: streamText, matchedRegionIds };
  }

  let out = '';
  let lastIdx = 0;
  for (const rep of replacements) {
    out += streamText.slice(lastIdx, rep.start) + rep.text;
    lastIdx = rep.end;
  }
  out += streamText.slice(lastIdx);
  return { modified: true, output: out, matchedRegionIds };
}

function hideOriginalTextOnPdfPage(
  pdfDoc: PDFDocument,
  page: ReturnType<PDFDocument['getPages']>[number],
  regions: HideRegion[]
): Set<string> {
  const matched = new Set<string>();
  if (regions.length === 0) return matched;

  try {
    const contentsObj = page.node.lookup(PDFName.of('Contents'));
    if (!contentsObj) return matched;

    const decoder = new TextDecoder('latin1');
    const encodeLatin1 = (s: string): Uint8Array => {
      const arr = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i) & 0xff;
      return arr;
    };

    const processRefOrStream = (refOrObj: unknown, replaceFn: (newStreamRef: unknown) => void) => {
      const looked = pdfDoc.context.lookup(refOrObj as never);
      if (!(looked instanceof PDFRawStream)) return;
      const decodedBytes = decodePDFRawStream(looked).decode();
      const text = decoder.decode(decodedBytes);
      const res = hideTextOperatorsInStream(text, regions);
      res.matchedRegionIds.forEach((id) => matched.add(id));
      if (res.modified) {
        const newStream = pdfDoc.context.flateStream(encodeLatin1(res.output));
        const newRef = pdfDoc.context.register(newStream);
        replaceFn(newRef);
      }
    };

    if (contentsObj instanceof PDFArray) {
      const refs = contentsObj.asArray();
      for (let i = 0; i < refs.length; i++) {
        processRefOrStream(refs[i], (newRef) => {
          contentsObj.set(i, newRef as never);
        });
      }
    } else {
      const rawRef = page.node.get(PDFName.of('Contents'));
      processRefOrStream(rawRef, (newRef) => {
        page.node.set(PDFName.of('Contents'), newRef as never);
      });
    }
  } catch (err) {
    console.warn('[counterReceiptPdfTemplate] Fallback para máscara branca:', err);
  }

  return matched;
}

interface HLineCandidate {
  pageY: number;
  width: number;
  isDashed: boolean;
  /** Tokens numéricos de Y a ajustar e o fator ctm[3] local para converter deltaPt -> deltaLocalY */
  yTokens: Array<{ start: number; end: number; origVal: number; scaleY: number }>;
}

/**
 * Desloca verticalmente (em pt, + sobe / - desce) a linha horizontal (tracejada ou contínua)
 * logo abaixo da linha do produto diretamente no content stream do PDF,
 * mantendo 100% das linhas verticais das colunas intactas!
 */
function shiftHorizontalLineInStream(
  streamText: string,
  refBaselineY: number,
  pageW: number,
  deltaPt: number,
  initialCtm: Matrix6 = [1, 0, 0, 1, 0, 0],
  targetPageY?: number
): { modified: boolean; output: string; doCtms: Map<string, Matrix6> } {
  const doCtms = new Map<string, Matrix6>();
  if (!deltaPt && typeof targetPageY !== 'number') return { modified: false, output: streamText, doCtms };

  const tokens = tokenizePdfContentStream(streamText);
  const ctmStack: Matrix6[] = [];
  const dashStack: boolean[] = [];
  let ctm: Matrix6 = [...initialCtm] as Matrix6;
  let isDashed = false;
  const numToks: PdfStreamToken[] = [];
  let lastName: string | null = null;
  let curXTok: PdfStreamToken | null = null;
  let curYTok: PdfStreamToken | null = null;
  let curX = 0;
  let curY = 0;
  let lastArrayNonEmpty = false;
  let inArray = false;
  let arrayItemCount = 0;

  const transformPt = (x: number, y: number): [number, number] => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

  const candidates: HLineCandidate[] = [];

  for (let ti = 0; ti < tokens.length; ti++) {
    const tok = tokens[ti];
    if (tok.type === 'other') {
      if (tok.text === '[') {
        inArray = true;
        arrayItemCount = 0;
      } else if (tok.text === ']') {
        inArray = false;
        lastArrayNonEmpty = arrayItemCount > 0;
      } else if (tok.text.startsWith('/')) {
        lastName = tok.text.slice(1);
      }
      continue;
    }

    if (tok.type === 'num' && tok.numVal !== undefined) {
      if (inArray) {
        arrayItemCount++;
      } else {
        numToks.push(tok);
        if (numToks.length > 12) numToks.shift();
      }
      continue;
    }

    if (tok.type !== 'op') continue;

    switch (tok.text) {
      case 'q':
        ctmStack.push([...ctm] as Matrix6);
        dashStack.push(isDashed);
        numToks.length = 0;
        break;
      case 'Q':
        if (ctmStack.length > 0) ctm = ctmStack.pop()!;
        if (dashStack.length > 0) isDashed = dashStack.pop()!;
        numToks.length = 0;
        break;
      case 'cm':
        if (numToks.length >= 6) {
          const vals = numToks.slice(-6).map((t) => t.numVal!) as Matrix6;
          ctm = multiplyMatrix(vals, ctm);
        }
        numToks.length = 0;
        break;
      case 'Do':
        if (lastName) {
          doCtms.set(lastName, [...ctm] as Matrix6);
        }
        numToks.length = 0;
        break;
      case 'd':
        isDashed = lastArrayNonEmpty;
        numToks.length = 0;
        break;
      case 'm':
        if (numToks.length >= 2) {
          curXTok = numToks[numToks.length - 2];
          curYTok = numToks[numToks.length - 1];
          curX = curXTok.numVal!;
          curY = curYTok.numVal!;
        }
        numToks.length = 0;
        break;
      case 'l':
        if (numToks.length >= 2 && curYTok) {
          const nxTok = numToks[numToks.length - 2];
          const nyTok = numToks[numToks.length - 1];
          const nx = nxTok.numVal!;
          const ny = nyTok.numVal!;
          const [px1, py1] = transformPt(curX, curY);
          const [px2, py2] = transformPt(nx, ny);
          const segW = Math.abs(px2 - px1);
          const scaleY = ctm[3] || 1;

          if (Math.abs(py1 - py2) <= 2 && segW >= 1.5) {
            const pageY = (py1 + py2) / 2;
            // Faixa abaixo da descrição do produto (entre 2pt e 220pt abaixo da baseline)
            if (pageY < refBaselineY - 2 && pageY > refBaselineY - 220) {
              candidates.push({
                pageY,
                width: segW,
                isDashed,
                yTokens: [
                  { start: curYTok.start, end: curYTok.end, origVal: curY, scaleY },
                  { start: nyTok.start, end: nyTok.end, origVal: ny, scaleY },
                ],
              });
            }
          }
          curXTok = nxTok;
          curYTok = nyTok;
          curX = nx;
          curY = ny;
        }
        numToks.length = 0;
        break;
      case 're': {
        // Ignora retângulos de clipping (seguidos de W ou W*)
        const nextOp = tokens[ti + 1];
        const isClip = nextOp?.type === 'op' && (nextOp.text === 'W' || nextOp.text === 'W*');
        if (!isClip && numToks.length >= 4) {
          const [rxTok, ryTok, rwTok, rhTok] = numToks.slice(-4);
          const rx = rxTok.numVal!;
          const ry = ryTok.numVal!;
          const rw = rwTok.numVal!;
          const rh = rhTok.numVal!;
          const [px1, py1] = transformPt(rx, ry);
          const [px2, py2] = transformPt(rx + rw, ry + rh);
          const segW = Math.abs(px2 - px1);
          const segH = Math.abs(py2 - py1);
          const scaleY = ctm[3] || 1;

          if (segH <= 3 && segW >= 1.5) {
            const pageY = (py1 + py2) / 2;
            if (pageY < refBaselineY - 2 && pageY > refBaselineY - 220) {
              candidates.push({
                pageY,
                width: segW,
                isDashed: isDashed || segW < 25,
                yTokens: [{ start: ryTok.start, end: ryTok.end, origVal: ry, scaleY }],
              });
            }
          }
        }
        numToks.length = 0;
        break;
      }
      default:
        numToks.length = 0;
        break;
    }
  }

  if (candidates.length === 0) {
    return { modified: false, output: streamText, doCtms };
  }

  // Agrupa candidatos por linha horizontal (mesmo pageY dentro de ±2.5pt)
  interface YCluster {
    pageY: number;
    totalWidth: number;
    hasDashed: boolean;
    segmentCount: number;
    items: HLineCandidate[];
  }
  const clusters: YCluster[] = [];
  for (const c of candidates) {
    const existing = clusters.find((cl) => Math.abs(cl.pageY - c.pageY) <= 2.5);
    if (existing) {
      existing.totalWidth += c.width;
      existing.hasDashed = existing.hasDashed || c.isDashed;
      existing.segmentCount += 1;
      existing.items.push(c);
    } else {
      clusters.push({
        pageY: c.pageY,
        totalWidth: c.width,
        hasDashed: c.isDashed,
        segmentCount: 1,
        items: [c],
      });
    }
  }

  // Prioriza a linha tracejada (ou feita de vários tracinhos) mais próxima abaixo da descrição do produto
  const wideClusters = clusters.filter((cl) => cl.totalWidth >= pageW * 0.1);
  if (wideClusters.length === 0) {
    return { modified: false, output: streamText, doCtms };
  }
  const dashedClusters = wideClusters.filter((cl) => cl.hasDashed || cl.segmentCount >= 4);
  const pool = dashedClusters.length > 0 ? dashedClusters : wideClusters;
  // Mais próxima abaixo de refBaselineY = maior pageY
  pool.sort((a, b) => b.pageY - a.pageY);
  const targetCluster = pool[0];
  const effectiveDeltaPt =
    typeof targetPageY === 'number' && Number.isFinite(targetPageY)
      ? targetPageY - targetCluster.pageY
      : deltaPt;
  if (Math.abs(effectiveDeltaPt) < 0.25) {
    return { modified: false, output: streamText, doCtms };
  }

  // Deduplica tokens por posição start para não substituir o mesmo token duas vezes
  const tokenMap = new Map<number, { start: number; end: number; origVal: number; scaleY: number }>();
  for (const item of targetCluster.items) {
    for (const yt of item.yTokens) {
      tokenMap.set(yt.start, yt);
    }
  }

  const reps = Array.from(tokenMap.values()).sort((a, b) => a.start - b.start);
  if (reps.length === 0) return { modified: false, output: streamText, doCtms };

  let out = '';
  let lastIdx = 0;
  for (const r of reps) {
    const nextVal = r.origVal + effectiveDeltaPt / (r.scaleY || 1);
    const formatted = Number(nextVal.toFixed(3)).toString();
    out += streamText.slice(lastIdx, r.start) + formatted;
    lastIdx = r.end;
  }
  out += streamText.slice(lastIdx);
  return { modified: true, output: out, doCtms };
}

function shiftProductRowLineOnPage(
  pdfDoc: PDFDocument,
  page: ReturnType<PDFDocument['getPages']>[number],
  refBaselineY: number,
  pageW: number,
  deltaPt: number,
  targetPageY?: number
): void {
  if (!deltaPt && typeof targetPageY !== 'number') return;
  try {
    const contentsObj = page.node.lookup(PDFName.of('Contents'));
    if (!contentsObj) return;

    const decoder = new TextDecoder('latin1');
    const encodeLatin1 = (s: string): Uint8Array => {
      const arr = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i) & 0xff;
      return arr;
    };

    let movedAny = false;
    const allDoCtms = new Map<string, Matrix6>();

    const processRefOrStream = (refOrObj: unknown, replaceFn: (newRef: unknown) => void) => {
      const looked = pdfDoc.context.lookup(refOrObj as never);
      if (!(looked instanceof PDFRawStream)) return;
      const decodedBytes = decodePDFRawStream(looked).decode();
      const text = decoder.decode(decodedBytes);
      const res = shiftHorizontalLineInStream(text, refBaselineY, pageW, deltaPt, undefined, targetPageY);
      res.doCtms.forEach((m, name) => allDoCtms.set(name, m));
      if (res.modified) {
        movedAny = true;
        const newStream = pdfDoc.context.flateStream(encodeLatin1(res.output));
        const newRef = pdfDoc.context.register(newStream);
        replaceFn(newRef);
      }
    };

    if (contentsObj instanceof PDFArray) {
      const refs = contentsObj.asArray();
      for (let i = 0; i < refs.length; i++) {
        processRefOrStream(refs[i], (newRef) => {
          contentsObj.set(i, newRef as never);
        });
      }
    } else {
      const rawRef = page.node.get(PDFName.of('Contents'));
      processRefOrStream(rawRef, (newRef) => {
        page.node.set(PDFName.of('Contents'), newRef as never);
      });
    }

    // Se a linha tracejada estiver dentro de um Form XObject (ex.: PDF exportado do Canva/Chrome/DANFE),
    // aplica o mesmo deslocamento dentro do XObject usando a matriz CTM do operador Do!
    if (!movedAny) {
      const resources = page.node.lookup(PDFName.of('Resources'));
      if (resources instanceof PDFDict) {
        const xObjects = resources.lookup(PDFName.of('XObject'));
        if (xObjects instanceof PDFDict) {
          for (const key of xObjects.keys()) {
            const nameStr = key.decodeText();
            const xObj = xObjects.lookup(key);
            if (!(xObj instanceof PDFRawStream)) continue;
            const subtype = xObj.dict.lookup(PDFName.of('Subtype'));
            if (subtype !== PDFName.of('Form')) continue;

            const doCtm = allDoCtms.get(nameStr) || ([1, 0, 0, 1, 0, 0] as Matrix6);
            const decodedBytes = decodePDFRawStream(xObj).decode();
            const text = decoder.decode(decodedBytes);
            const res = shiftHorizontalLineInStream(text, refBaselineY, pageW, deltaPt, doCtm, targetPageY);
            if (res.modified) {
              const newStream = pdfDoc.context.flateStream(encodeLatin1(res.output), xObj.dict);
              const newRef = pdfDoc.context.register(newStream);
              xObjects.set(key, newRef);
              movedAny = true;
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[counterReceiptPdfTemplate] Falha ao mover linha do produto:', err);
  }
}

interface VectorBoxCandidate {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Extrai todos os retângulos/caixas fechadas (com ou sem cantos arredondados) de um content stream do PDF,
 * separando cada subpath (novo `m` ou `re`) para suportar PDFs que desenham várias células num único `S`.
 */
function extractVectorBoxesFromStream(
  streamText: string,
  initialCtm: Matrix6 = [1, 0, 0, 1, 0, 0]
): { boxes: VectorBoxCandidate[]; doCtms: Map<string, Matrix6> } {
  const tokens = tokenizePdfStream(streamText);
  const ctmStack: Matrix6[] = [];
  let ctm: Matrix6 = [...initialCtm] as Matrix6;
  const doCtms = new Map<string, Matrix6>();
  const numBuf: number[] = [];
  let lastName: string | null = null;

  let subpaths: Array<Array<{ x: number; y: number }>> = [];
  let currentSubpath: Array<{ x: number; y: number }> = [];
  const boxes: VectorBoxCandidate[] = [];

  const flushSubpath = () => {
    if (currentSubpath.length > 0) {
      subpaths.push(currentSubpath);
      currentSubpath = [];
    }
  };

  for (const tok of tokens) {
    if (tok.type === 'number') {
      const n = Number(tok.value);
      if (Number.isFinite(n)) numBuf.push(n);
      continue;
    }
    if (tok.type === 'name') {
      lastName = tok.value.startsWith('/') ? tok.value.slice(1) : tok.value;
      continue;
    }
    if (tok.type !== 'op') {
      numBuf.length = 0;
      continue;
    }

    const op = tok.value;
    switch (op) {
      case 'q':
        ctmStack.push([...ctm] as Matrix6);
        numBuf.length = 0;
        break;
      case 'Q':
        if (ctmStack.length > 0) ctm = ctmStack.pop()!;
        numBuf.length = 0;
        break;
      case 'cm':
        if (numBuf.length >= 6) {
          ctm = multiplyMatrix(numBuf.slice(-6) as Matrix6, ctm);
        }
        numBuf.length = 0;
        break;
      case 'Do':
        if (lastName) doCtms.set(lastName, [...ctm] as Matrix6);
        lastName = null;
        numBuf.length = 0;
        break;
      case 'm':
        if (numBuf.length >= 2) {
          flushSubpath();
          const [lx, ly] = numBuf.slice(-2);
          currentSubpath.push(applyMatrix(lx, ly, ctm));
        }
        numBuf.length = 0;
        break;
      case 'l':
        if (numBuf.length >= 2) {
          const [lx, ly] = numBuf.slice(-2);
          currentSubpath.push(applyMatrix(lx, ly, ctm));
        }
        numBuf.length = 0;
        break;
      case 'c':
        if (numBuf.length >= 6) {
          const [x1, y1, x2, y2, x3, y3] = numBuf.slice(-6);
          currentSubpath.push(applyMatrix(x1, y1, ctm));
          currentSubpath.push(applyMatrix(x2, y2, ctm));
          currentSubpath.push(applyMatrix(x3, y3, ctm));
        }
        numBuf.length = 0;
        break;
      case 'v':
      case 'y':
        if (numBuf.length >= 4) {
          const [x1, y1, x2, y2] = numBuf.slice(-4);
          currentSubpath.push(applyMatrix(x1, y1, ctm));
          currentSubpath.push(applyMatrix(x2, y2, ctm));
        }
        numBuf.length = 0;
        break;
      case 're':
        if (numBuf.length >= 4) {
          flushSubpath();
          const [rx, ry, rw, rh] = numBuf.slice(-4);
          subpaths.push([
            applyMatrix(rx, ry, ctm),
            applyMatrix(rx + rw, ry, ctm),
            applyMatrix(rx + rw, ry + rh, ctm),
            applyMatrix(rx, ry + rh, ctm),
          ]);
        }
        numBuf.length = 0;
        break;
      case 'h':
        flushSubpath();
        numBuf.length = 0;
        break;
      case 'S':
      case 's':
      case 'B':
      case 'b':
      case 'B*':
      case 'b*': {
        flushSubpath();
        for (const pts of subpaths) {
          if (pts.length < 4) continue;
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const p of pts) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
          const w = maxX - minX;
          const h = maxY - minY;
          if (w >= 14 && h >= 11 && h <= 65) {
            boxes.push({ x0: minX, y0: minY, x1: maxX, y1: maxY });
          }
        }
        subpaths = [];
        currentSubpath = [];
        numBuf.length = 0;
        break;
      }
      case 'f':
      case 'F':
      case 'f*':
      case 'n':
        subpaths = [];
        currentSubpath = [];
        numBuf.length = 0;
        break;
      default:
        numBuf.length = 0;
        break;
    }
  }

  return { boxes, doCtms };
}

/**
 * Suprime (transforma em `n` — sem desenho) os paths vetoriais cujo bounding box esteja dentro do bloco alvo
 */
function suppressVectorPathsInBoxInStream(
  streamText: string,
  box: { minX: number; minY: number; maxX: number; maxY: number },
  initialCtm: Matrix6 = [1, 0, 0, 1, 0, 0]
): { modified: boolean; output: string; doCtms: Map<string, Matrix6> } {
  const tokens = tokenizePdfStream(streamText);
  const ctmStack: Matrix6[] = [];
  let ctm: Matrix6 = [...initialCtm] as Matrix6;
  const doCtms = new Map<string, Matrix6>();
  const numBuf: number[] = [];
  let lastName: string | null = null;
  let pathPoints: Array<{ x: number; y: number }> = [];
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (const tok of tokens) {
    if (tok.type === 'number') {
      const n = Number(tok.value);
      if (Number.isFinite(n)) numBuf.push(n);
      continue;
    }
    if (tok.type === 'name') {
      lastName = tok.value.startsWith('/') ? tok.value.slice(1) : tok.value;
      continue;
    }
    if (tok.type !== 'op') {
      numBuf.length = 0;
      continue;
    }

    const op = tok.value;
    switch (op) {
      case 'q':
        ctmStack.push([...ctm] as Matrix6);
        numBuf.length = 0;
        break;
      case 'Q':
        if (ctmStack.length > 0) ctm = ctmStack.pop()!;
        numBuf.length = 0;
        break;
      case 'cm':
        if (numBuf.length >= 6) {
          ctm = multiplyMatrix(numBuf.slice(-6) as Matrix6, ctm);
        }
        numBuf.length = 0;
        break;
      case 'Do':
        if (lastName) doCtms.set(lastName, [...ctm] as Matrix6);
        lastName = null;
        numBuf.length = 0;
        break;
      case 'm':
      case 'l':
        if (numBuf.length >= 2) {
          const [lx, ly] = numBuf.slice(-2);
          pathPoints.push(applyMatrix(lx, ly, ctm));
        }
        numBuf.length = 0;
        break;
      case 'c':
        if (numBuf.length >= 6) {
          const [x1, y1, x2, y2, x3, y3] = numBuf.slice(-6);
          pathPoints.push(applyMatrix(x1, y1, ctm));
          pathPoints.push(applyMatrix(x2, y2, ctm));
          pathPoints.push(applyMatrix(x3, y3, ctm));
        }
        numBuf.length = 0;
        break;
      case 'v':
      case 'y':
        if (numBuf.length >= 4) {
          const [x1, y1, x2, y2] = numBuf.slice(-4);
          pathPoints.push(applyMatrix(x1, y1, ctm));
          pathPoints.push(applyMatrix(x2, y2, ctm));
        }
        numBuf.length = 0;
        break;
      case 're':
        if (numBuf.length >= 4) {
          const [rx, ry, rw, rh] = numBuf.slice(-4);
          pathPoints.push(applyMatrix(rx, ry, ctm));
          pathPoints.push(applyMatrix(rx + rw, ry, ctm));
          pathPoints.push(applyMatrix(rx + rw, ry + rh, ctm));
          pathPoints.push(applyMatrix(rx, ry + rh, ctm));
        }
        numBuf.length = 0;
        break;
      case 'S':
      case 's':
      case 'B':
      case 'b':
      case 'B*':
      case 'b*': {
        if (pathPoints.length >= 2) {
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const p of pathPoints) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
          const inside =
            minX >= box.minX &&
            maxX <= box.maxX &&
            minY >= box.minY &&
            maxY <= box.maxY;
          if (inside) {
            replacements.push({ start: tok.start, end: tok.end, text: 'n' });
          }
        }
        pathPoints = [];
        numBuf.length = 0;
        break;
      }
      case 'f':
      case 'F':
      case 'f*':
      case 'n':
        pathPoints = [];
        numBuf.length = 0;
        break;
      default:
        numBuf.length = 0;
        break;
    }
  }

  if (replacements.length === 0) {
    return { modified: false, output: streamText, doCtms };
  }

  let out = '';
  let lastIdx = 0;
  for (const r of replacements) {
    out += streamText.slice(lastIdx, r.start) + r.text;
    lastIdx = r.end;
  }
  out += streamText.slice(lastIdx);
  return { modified: true, output: out, doCtms };
}

/**
 * Encontra no canvas renderizado (escala 2x) as 3 faixas horizontais exatas (topPt, bottomPt, leftPt, rightPt)
 * do bloco Destinatário, e fornece um helper `snapVerticalDivider(approxXPt, topPt, bottomPt)` que trava
 * cada divisória vertical exatamente no pixel da linha real do PDF (dentro de ±5pt) sem nunca confundir com letras!
 */
function detectHorizontalRowBandsFromCanvas(
  canvas: HTMLCanvasElement,
  scale: number,
  pageH: number,
  bandTopY: number,
  bandBottomY: number,
  maxRightXPt?: number
): {
  bands: Array<{ topPt: number; bottomPt: number; leftPt: number; rightPt: number }>;
  snapDividerPt: (approxXPt: number, topPt: number, bottomPt: number) => number;
  findRealVerticalDividersPt: (
    topPt: number,
    bottomPt: number,
    leftPt: number,
    rightPt: number,
    expectedCount: number
  ) => number[];
} | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const W = canvas.width;
  const H = canvas.height;
  const imgData = ctx.getImageData(0, 0, W, H).data;

  const isDark = (px: number, py: number): boolean => {
    if (px < 0 || px >= W || py < 0 || py >= H) return false;
    const idx = (py * W + px) * 4;
    return imgData[idx] + imgData[idx + 1] + imgData[idx + 2] < 620;
  };

  const cyMin = Math.max(2, Math.floor((pageH - bandTopY) * scale));
  const cyMax = Math.min(H - 3, Math.ceil((pageH - bandBottomY) * scale));
  if (cyMax - cyMin < 30) return null;

  const scanXMin = Math.floor(W * 0.02);
  const scanXMax = maxRightXPt
    ? Math.min(Math.floor(W * 0.98), Math.ceil(maxRightXPt * scale))
    : Math.floor(W * 0.98);
  const scanSpan = Math.max(40, scanXMax - scanXMin);

  const hLineCandidates: Array<{ y: number; leftX: number; rightX: number }> = [];
  for (let y = cyMin; y <= cyMax; y++) {
    let darkCount = 0;
    let firstX = -1;
    let lastX = -1;
    for (let x = scanXMin; x <= scanXMax; x++) {
      if (isDark(x, y)) {
        darkCount++;
        if (firstX === -1) firstX = x;
        lastX = x;
      }
    }
    if (darkCount / scanSpan >= 0.45 && lastX - firstX >= scanSpan * 0.5) {
      hLineCandidates.push({ y, leftX: firstX, rightX: lastX });
    }
  }

  if (hLineCandidates.length < 4) return null;

  // Agrupa pixels da mesma borda horizontal (tolerância 3pt)
  const hClusters: Array<{ topY: number; botY: number; leftX: number; rightX: number }> = [];
  let grp = [hLineCandidates[0]];
  for (let i = 1; i < hLineCandidates.length; i++) {
    if (hLineCandidates[i].y - grp[grp.length - 1].y <= Math.ceil(3.5 * scale)) {
      grp.push(hLineCandidates[i]);
    } else {
      hClusters.push({
        topY: grp[0].y,
        botY: grp[grp.length - 1].y,
        leftX: Math.min(...grp.map((c) => c.leftX)),
        rightX: Math.max(...grp.map((c) => c.rightX)),
      });
      grp = [hLineCandidates[i]];
    }
  }
  hClusters.push({
    topY: grp[0].y,
    botY: grp[grp.length - 1].y,
    leftX: Math.min(...grp.map((c) => c.leftX)),
    rightX: Math.max(...grp.map((c) => c.rightX)),
  });

  const rowBands: Array<{ topPt: number; bottomPt: number; leftPt: number; rightPt: number }> = [];
  for (let i = 0; i < hClusters.length - 1; i++) {
    // Usa o centro de cada cluster de borda horizontal para alinhar 100% pixel-a-pixel com o PDF original
    const topPx = (hClusters[i].topY + hClusters[i].botY) / 2;
    const botPx = (hClusters[i + 1].topY + hClusters[i + 1].botY) / 2;
    const hPt = (botPx - topPx) / scale;
    if (hPt >= 12 && hPt <= 52) {
      rowBands.push({
        topPt: pageH - topPx / scale,
        bottomPt: pageH - botPx / scale,
        leftPt: Math.min(hClusters[i].leftX, hClusters[i + 1].leftX) / scale,
        rightPt: Math.max(hClusters[i].rightX, hClusters[i + 1].rightX) / scale,
      });
    }
  }

  if (rowBands.length < 2) return null;

  // Se houver mais de 3 faixas na banda, pega as 3 últimas (mais próximas de MUNICÍPIO/BAIRRO/NOME, nunca NATUREZA DA OPERAÇÃO!)
  const bands3 = rowBands.length > 3 ? rowBands.slice(-3) : rowBands.slice(0, 3);
  const firstBand = bands3[0];
  const lastBand = bands3[bands3.length - 1];
  const approxLeftPx = Math.round(Math.min(...bands3.map((b) => b.leftPt)) * scale);
  const approxRightPx = Math.round(Math.max(...bands3.map((b) => b.rightPt)) * scale);
  const blockTopPx = Math.round((pageH - firstBand.topPt) * scale);
  const blockBotPx = Math.round((pageH - lastBand.bottomPt) * scale);
  const blockHeightPx = Math.max(10, blockBotPx - blockTopPx);

  let exactLeftPx = approxLeftPx;
  for (let x = Math.max(1, approxLeftPx - Math.round(14 * scale)); x <= Math.min(W - 2, approxLeftPx + Math.round(4 * scale)); x++) {
    let dark = 0;
    for (let y = blockTopPx + 3; y <= blockBotPx - 3; y++) {
      if (isDark(x, y)) dark++;
    }
    if (dark / blockHeightPx >= 0.55) {
      exactLeftPx = x;
      break;
    }
  }

  let exactRightPx = approxRightPx;
  for (let x = Math.min(W - 2, approxRightPx + Math.round(10 * scale)); x >= Math.max(1, approxRightPx - Math.round(6 * scale)); x--) {
    let dark = 0;
    for (let y = blockTopPx + 3; y <= blockBotPx - 3; y++) {
      if (isDark(x, y)) dark++;
    }
    if (dark / blockHeightPx >= 0.55) {
      exactRightPx = x;
      break;
    }
  }

  const alignedBands = bands3.map((b) => ({
    ...b,
    leftPt: exactLeftPx / scale,
    rightPt: exactRightPx / scale,
  }));

  const snapDividerPt = (approxXPt: number, topPt: number, bottomPt: number): number => {
    const centerPx = Math.round(approxXPt * scale);
    const searchRadius = Math.round(6 * scale);
    const topPx = Math.round((pageH - topPt) * scale);
    const botPx = Math.round((pageH - bottomPt) * scale);
    const yStart = Math.round(topPx + (botPx - topPx) * 0.15);
    const yEnd = Math.round(botPx - (botPx - topPx) * 0.15);
    const span = Math.max(4, yEnd - yStart + 1);

    let bestX = centerPx;
    let bestScore = 0;
    for (let x = Math.max(1, centerPx - searchRadius); x <= Math.min(W - 2, centerPx + searchRadius); x++) {
      let dark = 0;
      for (let y = yStart; y <= yEnd; y++) {
        if (isDark(x, y)) dark++;
      }
      const ratio = dark / span;
      if (ratio >= 0.65 && ratio > bestScore) {
        bestScore = ratio;
        bestX = x;
      }
    }
    return bestX / scale;
  };

  // Encontra TODAS as divisórias verticais REAIS dentro de uma faixa horizontal [topPt, bottomPt]:
  // Uma divisória real é contínua em >= 78% da altura [12%..88%] numa única coluna de pixel (letras nunca atingem 78%!).
  const findRealVerticalDividersPt = (
    topPt: number,
    bottomPt: number,
    leftPt: number,
    rightPt: number,
    expectedCount: number
  ): number[] => {
    const topPx = Math.round((pageH - topPt) * scale);
    const botPx = Math.round((pageH - bottomPt) * scale);
    const yStart = Math.round(topPx + (botPx - topPx) * 0.14);
    const yEnd = Math.round(botPx - (botPx - topPx) * 0.14);
    const span = Math.max(6, yEnd - yStart + 1);

    const xMin = Math.max(1, Math.round((leftPt + 10) * scale));
    const xMax = Math.min(W - 2, Math.round((rightPt - 10) * scale));

    const hitCols: Array<{ x: number; ratio: number }> = [];
    for (let x = xMin; x <= xMax; x++) {
      let dark = 0;
      for (let y = yStart; y <= yEnd; y++) {
        if (isDark(x, y)) dark++;
      }
      const ratio = dark / span;
      if (ratio >= 0.78) {
        hitCols.push({ x, ratio });
      }
    }

    // Agrupa colunas adjacentes (junta `][` de células vizinhas em 1 único X exato)
    const clusters: Array<{ xPt: number; score: number }> = [];
    if (hitCols.length > 0) {
      let grp = [hitCols[0]];
      for (let i = 1; i < hitCols.length; i++) {
        if (hitCols[i].x - grp[grp.length - 1].x <= Math.ceil(4 * scale)) {
          grp.push(hitCols[i]);
        } else {
          const avgX = grp.reduce((s, c) => s + c.x, 0) / grp.length;
          const maxScore = Math.max(...grp.map((c) => c.ratio));
          clusters.push({ xPt: avgX / scale, score: maxScore });
          grp = [hitCols[i]];
        }
      }
      const avgX = grp.reduce((s, c) => s + c.x, 0) / grp.length;
      const maxScore = Math.max(...grp.map((c) => c.ratio));
      clusters.push({ xPt: avgX / scale, score: maxScore });
    }

    // Se encontrou exatamente o número esperado (ou mais, mantém os mais fortes e ordena por X)
    const selected =
      clusters.length > expectedCount
        ? [...clusters]
            .sort((a, b) => b.score - a.score)
            .slice(0, expectedCount)
            .sort((a, b) => a.xPt - b.xPt)
        : clusters.sort((a, b) => a.xPt - b.xPt);

    return selected.map((c) => c.xPt);
  };

  return {
    bands: alignedBands,
    snapDividerPt,
    findRealVerticalDividersPt,
  };
}

/**
 * Detecta automaticamente as células do bloco DESTINATÁRIO / REMETENTE (3 linhas:
 * NOME/RAZÃO SOCIAL + CNPJ/CPF, ENDEREÇO + BAIRRO/DISTRITO + CEP, MUNICÍPIO + UF + FONE/FAX + INSCRIÇÃO ESTADUAL).
 * Usa 4 estratégias em cascata (rótulos DANFE -> overlays/placeholders {{...}} -> caixas vetoriais -> grade DANFE padrão)
 * para NUNCA falhar, mesmo em PDFs com fontes convertidas em curvas ou imagem de fundo.
 */
export async function detectPdfRecipientCells(
  buffer: ArrayBuffer,
  overlays?: PdfOverlayField[]
): Promise<PdfRecipientGridOverride | null> {
  try {
    interface PageTextToken {
      str: string;
      norm: string;
      x: number;
      y: number;
      width: number;
      fontSize: number;
    }

    const textTokens: PageTextToken[] = [];
    let pageW = 595;
    let pageH = 842;
    let renderedCanvas: HTMLCanvasElement | null = null;
    const canvasRenderScale = 2;

    // 1. Extrai textos da página 1 E renderiza canvas 2x para medição exata das bordas reais do PDF
    try {
      const pdfjsLib = await import('pdfjs-dist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });

      try {
        const pdf = await loadingTask.promise;
        if (pdf.numPages >= 1) {
          const page = await pdf.getPage(1);
          const viewport = page.getViewport({ scale: 1 });
          pageW = viewport.width;
          pageH = viewport.height;

          const textContent = await page.getTextContent();
          for (const raw of textContent.items as Array<{
            str?: string;
            transform?: number[];
            width?: number;
            height?: number;
          }>) {
            const str = (raw.str || '').trim();
            if (!str || !Array.isArray(raw.transform)) continue;
            const fontSize = Math.max(3, Math.hypot(raw.transform[0], raw.transform[1]) || raw.height || 6);
            const norm = str
              .toUpperCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/\s+/g, ' ');
            textTokens.push({
              str,
              norm,
              x: Number(raw.transform[4]) || 0,
              y: Number(raw.transform[5]) || 0,
              width: Number(raw.width) || str.length * fontSize * 0.5,
              fontSize,
            });
          }

          if (typeof document !== 'undefined') {
            try {
              const vp2 = page.getViewport({ scale: canvasRenderScale });
              const c = document.createElement('canvas');
              c.width = Math.floor(vp2.width);
              c.height = Math.floor(vp2.height);
              const ctx = c.getContext('2d');
              if (ctx) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, c.width, c.height);
                await page.render({ canvasContext: ctx, viewport: vp2, canvas: c } as never).promise;
                renderedCanvas = c;
              }
            } catch {
              renderedCanvas = null;
            }
          }
        }
      } finally {
        await loadingTask.destroy?.().catch(() => {});
      }
    } catch (txtErr) {
      console.warn('[detectPdfRecipientCells] Aviso ao extrair textos via pdfjs:', txtErr);
    }

    // Agrupa tokens em frases próximas na mesma linha Y (gap máximo 4pt para não juntar UF com FONE / FAX!)
    const sortedTokens = [...textTokens].sort((a, b) => b.y - a.y || a.x - b.x);
    const labelClusters: PageTextToken[] = [];
    for (const tok of sortedTokens) {
      if (/\{\{/.test(tok.str)) continue;
      const last = labelClusters[labelClusters.length - 1];
      if (
        last &&
        Math.abs(last.y - tok.y) <= 2.5 &&
        tok.x - (last.x + last.width) <= 4 &&
        tok.x >= last.x - 1.5
      ) {
        const mergedStr = `${last.str} ${tok.str}`.replace(/\s+/g, ' ').trim();
        last.str = mergedStr;
        last.norm = mergedStr
          .toUpperCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ');
        last.width = Math.max(last.width, tok.x + tok.width - last.x);
      } else {
        labelClusters.push({ ...tok });
      }
    }

    // Estratégia A: Rótulos DANFE no texto do PDF
    // Primeiro ancora em BAIRRO / DISTRITO e MUNICÍPIO (que só existem no bloco Destinatário, nunca no Emitente!)
    const findAnchor = (re: RegExp, nearY?: number) => {
      const matchY = (t: PageTextToken) => nearY === undefined || Math.abs(t.y - nearY) <= 8;
      return (
        labelClusters.find((t) => matchY(t) && re.test(t.norm)) ||
        textTokens.find((t) => !/\{\{/.test(t.str) && matchY(t) && re.test(t.norm))
      );
    };

    const bairroTok = findAnchor(/BAIRRO\s*\/?\s*DISTRITO|^\s*BAIRRO\s*$/);
    const municipioTok = findAnchor(/MUNICIPIO/);
    const estStepY =
      bairroTok && municipioTok ? Math.max(15, Math.min(40, Math.abs(bairroTok.y - municipioTok.y))) : 23;
    const row1EstY = bairroTok ? bairroTok.y + estStepY : municipioTok ? municipioTok.y + estStepY * 2 : undefined;
    const row2EstY = bairroTok?.y ?? (municipioTok ? municipioTok.y + estStepY : undefined);
    const row3EstY = municipioTok?.y ?? (bairroTok ? bairroTok.y - estStepY : undefined);

    const nomeTok = findAnchor(/NOME\s*\/?\s*RAZAO|RAZAO\s*SOCIAL/, row1EstY);
    const cnpjTok = findAnchor(/CNPJ\s*\/?\s*CPF|CPF\s*\/?\s*CNPJ/, nomeTok?.y ?? row1EstY);
    const dataEmissaoTok = findAnchor(/DATA\s*(?:DA\s*)?EMISS/, nomeTok?.y ?? row1EstY);
    const enderecoTok = findAnchor(/^ENDERECO/, row2EstY);
    const cepTok = findAnchor(/^CEP$/, row2EstY);
    const dataSaidaTok = findAnchor(/DATA\s*(?:DA\s*)?(?:SAIDA|ENTRADA)/, row2EstY);
    const ufTok = findAnchor(/^UF$/, row3EstY);
    const foneTok = findAnchor(/FONE\s*\/?\s*FAX|^FONE$|^TELEFONE/, row3EstY);
    const ieTok = findAnchor(/INSCRICAO\s*ESTADUAL/, row3EstY);
    const horaSaidaTok = findAnchor(/HORA\s*(?:DA\s*)?SAIDA/, row3EstY);

    // Estratégia B: Placeholders/Overlays {{cliente_nome}}, {{cliente_cpf}}, {{endereco}}, {{bairro}}, {{cep}}, {{municipio}}, {uf}, {{telefone}}
    const findOverlayPt = (re: RegExp): { x: number; y: number } | null => {
      if (!overlays || overlays.length === 0) return null;
      const ov = overlays.find((o) => (o.page || 1) === 1 && re.test(o.text || ''));
      if (!ov) return null;
      const x = (ov.origXPct ?? ov.xPct) * pageW;
      const y = pageH - (ov.origYPct ?? ov.yPct) * pageH;
      return { x, y };
    };

    const ovNome = findOverlayPt(/\{\{\s*cliente_nome\s*\}\}/i);
    const ovCpf = findOverlayPt(/\{\{\s*(cliente_cpf|cpf|cliente_documento)\s*\}\}/i);
    const ovEndereco = findOverlayPt(/\{\{\s*(endereco|cliente_endereco|cliente_logradouro)\s*\}\}/i);
    const ovBairro = findOverlayPt(/\{\{\s*(bairro|cliente_bairro)\s*\}\}/i);
    const ovCep = findOverlayPt(/\{\{?\s*(cep|cliente_cep)\s*\}?\}/i);
    const ovMunicipio = findOverlayPt(/\{\{\s*(municipio|cliente_cidade)\s*\}\}/i);
    const ovUf = findOverlayPt(/\{\{?\s*(uf|cliente_uf)\s*\}?\}/i);
    const ovFone = findOverlayPt(/\{\{\s*(cliente_telefone|telefone)\s*\}\}/i);

    const anchorYs = [
      nomeTok?.y,
      cnpjTok?.y,
      bairroTok?.y,
      cepTok?.y,
      municipioTok?.y,
      ufTok?.y,
      foneTok?.y,
      ieTok?.y,
      ovNome?.y,
      ovCpf?.y,
      ovEndereco?.y,
      ovBairro?.y,
      ovCep?.y,
      ovMunicipio?.y,
      ovUf?.y,
      ovFone?.y,
    ].filter((v): v is number => typeof v === 'number');

    // Mantém bandTopY estritamente acima de NOME / RAZÃO SOCIAL (+9pt), NUNCA invadindo NATUREZA DA OPERAÇÃO / INSCRIÇÃO ESTADUAL do Emitente!
    const hasAnchors = anchorYs.length >= 1;
    const topRefY =
      nomeTok?.y ??
      cnpjTok?.y ??
      ovNome?.y ??
      (bairroTok ? bairroTok.y + estStepY : hasAnchors ? Math.max(...anchorYs) : pageH * 0.72);
    const botRefY =
      municipioTok?.y ??
      ufTok?.y ??
      ovMunicipio?.y ??
      (bairroTok ? bairroTok.y - estStepY : hasAnchors ? Math.min(...anchorYs) : pageH * 0.56);
    const bandTopY = topRefY + 9;
    const bandBottomY = botRefY - 24;

    // 2. Extrai caixas vetoriais reais do stream do PDF (Contents + Form XObjects)
    // Cada stream/XObject é isolado em try/catch para que filtros não-suportados nunca abortem a detecção!
    const allBoxes: VectorBoxCandidate[] = [];
    try {
      const pdfDoc = await PDFDocument.load(buffer.slice(0), { ignoreEncryption: true });
      const page = pdfDoc.getPages()[0];
      if (page) {
        const decoder = new TextDecoder('latin1');
        const allDoCtms = new Map<string, Matrix6>();

        const contentsObj = page.node.lookup(PDFName.of('Contents'));
        const inspectStreamObj = (refOrObj: unknown) => {
          try {
            const looked = pdfDoc.context.lookup(refOrObj as never);
            if (!(looked instanceof PDFRawStream)) return;
            const decodedBytes = decodePDFRawStream(looked).decode();
            const text = decoder.decode(decodedBytes);
            const res = extractVectorBoxesFromStream(text);
            allBoxes.push(...res.boxes);
            res.doCtms.forEach((m, name) => allDoCtms.set(name, m));
          } catch {
            // Ignora stream com filtro exótico
          }
        };

        if (contentsObj instanceof PDFArray) {
          for (const ref of contentsObj.asArray()) inspectStreamObj(ref);
        } else if (contentsObj) {
          inspectStreamObj(page.node.get(PDFName.of('Contents')));
        }

        const resources = page.node.lookup(PDFName.of('Resources'));
        if (resources instanceof PDFDict) {
          const xObjects = resources.lookup(PDFName.of('XObject'));
          if (xObjects instanceof PDFDict) {
            for (const key of xObjects.keys()) {
              try {
                const xObj = xObjects.lookup(key);
                if (!(xObj instanceof PDFRawStream)) continue;
                if (xObj.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Form')) continue;
                const nameStr = key.decodeText();
                const doCtm = allDoCtms.get(nameStr) || ([1, 0, 0, 1, 0, 0] as Matrix6);
                const decodedBytes = decodePDFRawStream(xObj).decode();
                const text = decoder.decode(decodedBytes);
                const res = extractVectorBoxesFromStream(text, doCtm);
                allBoxes.push(...res.boxes);
              } catch {
                // Ignora XObject individual com filtro não suportado
              }
            }
          }
        }
      }
    } catch (vecErr) {
      console.warn('[detectPdfRecipientCells] Fallback para detecção por rótulos/overlays:', vecErr);
    }

    // Filtra caixas que pertencem à faixa vertical do bloco Destinatário e deduplica
    const bandBoxes = allBoxes
      .filter((b) => {
        const w = b.x1 - b.x0;
        const h = b.y1 - b.y0;
        const cy = (b.y0 + b.y1) / 2;
        return w >= 16 && w <= pageW * 0.92 && h >= 12 && h <= 58 && cy >= bandBottomY && cy <= bandTopY;
      })
      .filter((b, idx, arr) => {
        return (
          arr.findIndex(
            (o) =>
              Math.abs(o.x0 - b.x0) < 1.5 &&
              Math.abs(o.y0 - b.y0) < 1.5 &&
              Math.abs(o.x1 - b.x1) < 1.5 &&
              Math.abs(o.y1 - b.y1) < 1.5
          ) === idx
        );
      });

    // Estratégia #1 (CIRÚRGICA): usa o canvas 2x para as 3 faixas horizontais EXATAS + trava cada divisória
    // vertical nas coordenadas dos rótulos DANFE (nunca cria divisórias falsas em letras nem junta UF+FONE+IE!)
    let validRows: VectorBoxCandidate[][] = [];
    if (renderedCanvas) {
      const rightDividerXsForCanvas = [dataEmissaoTok?.x, dataSaidaTok?.x, horaSaidaTok?.x].filter(
        (v): v is number => typeof v === 'number' && v > pageW * 0.55
      );
      const maxRightX =
        rightDividerXsForCanvas.length > 0 ? Math.min(...rightDividerXsForCanvas) - 1.5 : undefined;
      const canvasResult = detectHorizontalRowBandsFromCanvas(
        renderedCanvas,
        canvasRenderScale,
        pageH,
        bandTopY,
        bandBottomY,
        maxRightX
      );

      if (canvasResult && canvasResult.bands.length >= 3) {
        const [b0, b1, b2] = canvasResult.bands;
        const leftEdge = Math.min(b0.leftPt, b1.leftPt, b2.leftPt);
        const rightEdge = Math.max(b0.rightPt, b1.rightPt, b2.rightPt);
        const spanW = rightEdge - leftEdge;

        const buildSnappedRow = (
          band: { topPt: number; bottomPt: number },
          rawDividerXs: number[],
          minGapPt = 14
        ): VectorBoxCandidate[] => {
          const snapped = rawDividerXs
            .map((x) => canvasResult.snapDividerPt(x, band.topPt, band.bottomPt))
            .filter((x) => x > leftEdge + 10 && x < rightEdge - 10)
            .sort((a, b) => a - b);
          // Garante separação mínima entre divisórias (nunca cria célula de largura 0)
          const cleanDivs: number[] = [];
          for (const x of snapped) {
            if (cleanDivs.length === 0 || x - cleanDivs[cleanDivs.length - 1] >= minGapPt) {
              cleanDivs.push(x);
            }
          }
          const xs = [leftEdge, ...cleanDivs, rightEdge];
          const boxes: VectorBoxCandidate[] = [];
          for (let i = 0; i < xs.length - 1; i++) {
            boxes.push({ x0: xs[i], y0: band.bottomPt, x1: xs[i + 1], y1: band.topPt });
          }
          return boxes;
        };

        // 1º tenta ler as divisórias verticais REAIS diretamente dos pixels da linha (>= 78% de altura contínua);
        // só usa posição de rótulo como complemento se alguma divisória não tiver sido encontrada.
        const realR1 = canvasResult.findRealVerticalDividersPt(b0.topPt, b0.bottomPt, leftEdge, rightEdge, 1);
        const realR2 = canvasResult.findRealVerticalDividersPt(b1.topPt, b1.bottomPt, leftEdge, rightEdge, 2);
        const realR3 = canvasResult.findRealVerticalDividersPt(b2.topPt, b2.bottomPt, leftEdge, rightEdge, 3);

        const r1Divs =
          realR1.length === 1
            ? realR1
            : [cnpjTok ? cnpjTok.x - 2.2 : ovCpf ? ovCpf.x - 2.2 : leftEdge + spanW * 0.79];

        const r2Divs =
          realR2.length === 2
            ? realR2
            : [
                bairroTok ? bairroTok.x - 2.2 : ovBairro ? ovBairro.x - 2.2 : leftEdge + spanW * 0.615,
                cepTok ? cepTok.x - 2.2 : ovCep ? ovCep.x - 2.2 : leftEdge + spanW * 0.885,
              ];

        const r3D1 =
          ufTok
            ? ufTok.x - 2.2
            : realR2.length >= 1
              ? realR2[0]
              : bairroTok
                ? bairroTok.x - 2.2
                : ovUf
                  ? ovUf.x - 2.2
                  : leftEdge + spanW * 0.615;
        const r3D2 =
          foneTok && foneTok.x - 2.2 > r3D1 + 14
            ? foneTok.x - 2.2
            : ovFone && ovFone.x - 2.2 > r3D1 + 14
              ? ovFone.x - 2.2
              : r3D1 + Math.max(18, spanW * 0.05);
        const r3D3 =
          ieTok && ieTok.x - 2.2 > r3D2 + 24 && ieTok.x - 2.2 < rightEdge - 20
            ? ieTok.x - 2.2
            : realR2.length >= 2 && realR2[1] > r3D2 + 24
              ? realR2[1]
              : cepTok && cepTok.x - 2.2 > r3D2 + 24 && cepTok.x - 2.2 < rightEdge - 20
                ? cepTok.x - 2.2
                : (r3D2 + rightEdge) / 2;

        const r3Divs = realR3.length === 3 ? realR3 : [r3D1, r3D2, r3D3];

        validRows = [
          buildSnappedRow(b0, r1Divs, 20),
          buildSnappedRow(b1, r2Divs, 20),
          buildSnappedRow(b2, r3Divs, 14),
        ];
      }
    }

    // Estratégia #2: caixas vetoriais extraídas do stream do PDF
    if (validRows.length < 2) {
      bandBoxes.sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0);
      const groupedRows: VectorBoxCandidate[][] = [];
      for (const box of bandBoxes) {
        const targetRow = groupedRows.find((r) => Math.abs(r[0].y1 - box.y1) <= 5);
        if (targetRow) {
          targetRow.push(box);
        } else {
          groupedRows.push([box]);
        }
      }

      validRows = groupedRows
        .filter((r) => r.length >= 2)
        .sort((a, b) => b[0].y1 - a[0].y1)
        .slice(0, 3);
    }

    // Fallback determinístico pelos rótulos DANFE, placeholders {{...}} ou grade padrão DANFE A4
    if (validRows.length < 2) {
      const row1Y = nomeTok?.y ?? cnpjTok?.y ?? (ovNome ? ovNome.y + 8 : ovCpf ? ovCpf.y + 8 : undefined);
      const row2Y =
        bairroTok?.y ??
        cepTok?.y ??
        enderecoTok?.y ??
        (ovBairro ? ovBairro.y + 8 : ovCep ? ovCep.y + 8 : ovEndereco ? ovEndereco.y + 8 : undefined);
      const row3Y =
        municipioTok?.y ??
        ufTok?.y ??
        foneTok?.y ??
        ieTok?.y ??
        (ovMunicipio ? ovMunicipio.y + 8 : ovUf ? ovUf.y + 8 : ovFone ? ovFone.y + 8 : undefined);

      let stepH = 22;
      if (row1Y !== undefined && row2Y !== undefined) {
        stepH = Math.max(15, Math.min(40, Math.abs(row1Y - row2Y)));
      } else if (row2Y !== undefined && row3Y !== undefined) {
        stepH = Math.max(15, Math.min(40, Math.abs(row2Y - row3Y)));
      } else if (row1Y !== undefined && row3Y !== undefined) {
        stepH = Math.max(15, Math.min(40, Math.abs(row1Y - row3Y) / 2));
      }

      const r1Top =
        (row1Y !== undefined
          ? row1Y
          : row2Y !== undefined
            ? row2Y + stepH
            : row3Y !== undefined
              ? row3Y + stepH * 2
              : pageH * 0.72) + 7.5;
      const r2Top = r1Top - stepH;
      const r3Top = r2Top - stepH;

      const leftCandidates = [
        nomeTok?.x,
        enderecoTok?.x,
        municipioTok?.x,
        ovNome?.x,
        ovEndereco?.x,
        ovMunicipio?.x,
      ].filter((v): v is number => typeof v === 'number');
      const leftEdge = leftCandidates.length > 0 ? Math.max(6, Math.min(...leftCandidates) - 2.5) : 14;

      const rightDividerXs = [dataEmissaoTok?.x, dataSaidaTok?.x, horaSaidaTok?.x].filter(
        (v): v is number => typeof v === 'number' && v > leftEdge + 150
      );
      const rightEdge =
        rightDividerXs.length > 0
          ? Math.min(...rightDividerXs) - 2.5
          : Math.max(leftEdge + 220, pageW - leftEdge);

      const buildRowFromStops = (topY: number, bottomY: number, stops: number[]): VectorBoxCandidate[] => {
        const cleanStops = Array.from(
          new Set(stops.filter((x) => x > leftEdge + 12 && x < rightEdge - 12))
        ).sort((a, b) => a - b);
        const xs = [leftEdge, ...cleanStops, rightEdge];
        const row: VectorBoxCandidate[] = [];
        for (let i = 0; i < xs.length - 1; i++) {
          row.push({ x0: xs[i], y0: bottomY, x1: xs[i + 1], y1: topY });
        }
        return row;
      };

      const row1Stops = [
        cnpjTok
          ? cnpjTok.x - 2.5
          : ovCpf
            ? ovCpf.x - 2.5
            : leftEdge + (rightEdge - leftEdge) * 0.72,
      ];
      const row2Stops = [
        bairroTok
          ? bairroTok.x - 2.5
          : ovBairro
            ? ovBairro.x - 2.5
            : leftEdge + (rightEdge - leftEdge) * 0.56,
        cepTok
          ? cepTok.x - 2.5
          : ovCep
            ? ovCep.x - 2.5
            : leftEdge + (rightEdge - leftEdge) * 0.81,
      ];
      const row3Stops = [
        ufTok
          ? ufTok.x - 2.5
          : ovUf
            ? ovUf.x - 2.5
            : leftEdge + (rightEdge - leftEdge) * 0.56,
        foneTok
          ? foneTok.x - 2.5
          : ovFone
            ? ovFone.x - 2.5
            : leftEdge + (rightEdge - leftEdge) * 0.61,
        ieTok
          ? ieTok.x - 2.5
          : leftEdge + (rightEdge - leftEdge) * 0.81,
      ];

      validRows = [
        buildRowFromStops(r1Top, r2Top, row1Stops),
        buildRowFromStops(r2Top, r3Top, row2Stops),
        buildRowFromStops(r3Top, r3Top - stepH, row3Stops),
      ];
    }

    if (validRows.length === 0) return null;

    // Garante que nenhuma célula com rótulo DANFE conhecido fique mesclada (ex: UF + FONE/FAX + INSCRIÇÃO ESTADUAL)
    const ensureRowDividersFromLabels = (
      row: VectorBoxCandidate[],
      labelXs: Array<number | undefined>
    ): VectorBoxCandidate[] => {
      if (row.length === 0) return row;
      const rLeft = row[0].x0;
      const rRight = row[row.length - 1].x1;
      const rTop = row[0].y1;
      const rBot = row[0].y0;
      const stops = [rLeft, ...row.map((b) => b.x1)];

      for (const lx of labelXs) {
        if (typeof lx !== 'number') continue;
        const targetX = lx - 2.2;
        if (targetX <= rLeft + 10 || targetX >= rRight - 10) continue;
        const alreadyNear = stops.some((s) => Math.abs(s - targetX) <= 10);
        if (!alreadyNear) {
          stops.push(targetX);
        }
      }

      stops.sort((a, b) => a - b);
      const uniqueStops: number[] = [];
      for (const s of stops) {
        if (uniqueStops.length === 0 || s - uniqueStops[uniqueStops.length - 1] >= 10) {
          uniqueStops.push(s);
        }
      }
      if (uniqueStops.length < 2) return row;

      const out: VectorBoxCandidate[] = [];
      for (let i = 0; i < uniqueStops.length - 1; i++) {
        out.push({ x0: uniqueStops[i], y0: rBot, x1: uniqueStops[i + 1], y1: rTop });
      }
      return out;
    };

    if (validRows.length >= 1) {
      validRows[0] = ensureRowDividersFromLabels(validRows[0], [cnpjTok?.x]);
    }
    if (validRows.length >= 2) {
      validRows[1] = ensureRowDividersFromLabels(validRows[1], [bairroTok?.x, cepTok?.x]);
    }
    if (validRows.length >= 3) {
      validRows[2] = ensureRowDividersFromLabels(validRows[2], [ufTok?.x, foneTok?.x, ieTok?.x]);

      // Garantia absoluta: Linha 3 do DANFE SEMPRE tem 4 células separadas:
      // 0: MUNICÍPIO | 1: UF | 2: FONE / FAX | 3: INSCRIÇÃO ESTADUAL
      const r3 = validRows[2];
      if (r3.length !== 4 && r3.length > 0) {
        const rLeft = r3[0].x0;
        const rRight = r3[r3.length - 1].x1;
        const rTop = r3[0].y1;
        const rBot = r3[0].y0;
        const span = Math.max(40, rRight - rLeft);

        const d1 =
          ufTok && ufTok.x - 2.2 > rLeft + 20 && ufTok.x - 2.2 < rRight - 40
            ? ufTok.x - 2.2
            : ovUf && ovUf.x - 2.2 > rLeft + 20 && ovUf.x - 2.2 < rRight - 40
              ? ovUf.x - 2.2
              : rLeft + span * 0.565;

        const d2 =
          foneTok && foneTok.x - 2.2 > d1 + 12 && foneTok.x - 2.2 < rRight - 25
            ? foneTok.x - 2.2
            : ovFone && ovFone.x - 2.2 > d1 + 12 && ovFone.x - 2.2 < rRight - 25
              ? ovFone.x - 2.2
              : Math.min(rRight - 30, d1 + Math.max(16, span * 0.048));

        const d3 =
          ieTok && ieTok.x - 2.2 > d2 + 16 && ieTok.x - 2.2 < rRight - 14
            ? ieTok.x - 2.2
            : (d2 + rRight) / 2;

        validRows[2] = [
          { x0: rLeft, y0: rBot, x1: d1, y1: rTop },
          { x0: d1, y0: rBot, x1: d2, y1: rTop },
          { x0: d2, y0: rBot, x1: d3, y1: rTop },
          { x0: d3, y0: rBot, x1: rRight, y1: rTop },
        ];
      }
    }

    const DEFAULT_DANFE_LABELS: string[][] = [
      ['NOME / RAZÃO SOCIAL', 'CNPJ / CPF'],
      ['ENDEREÇO', 'BAIRRO / DISTRITO', 'CEP'],
      ['MUNICÍPIO', 'UF', 'FONE / FAX', 'INSCRIÇÃO ESTADUAL'],
    ];

    validRows.forEach((row) => row.sort((a, b) => a.x0 - b.x0));

    // Calcula limites globais do bloco
    let blockX0 = Infinity;
    let blockY0 = Infinity;
    let blockX1 = -Infinity;
    let blockY1 = -Infinity;
    for (const row of validRows) {
      for (const b of row) {
        if (b.x0 < blockX0) blockX0 = b.x0;
        if (b.y0 < blockY0) blockY0 = b.y0;
        if (b.x1 > blockX1) blockX1 = b.x1;
        if (b.y1 > blockY1) blockY1 = b.y1;
      }
    }

    const rowHeightsPt: number[] = [];
    const rowColPcts: number[][] = [];
    const cellLabels: string[][] = [];
    const origCells: PdfDetectedCell[] = [];

    validRows.forEach((row, rIdx) => {
      const rowHeight =
        Math.round(
          (row.reduce((sum, b) => sum + (b.y1 - b.y0), 0) / row.length) * 10
        ) / 10;
      rowHeightsPt.push(rowHeight);

      const rowSpan = Math.max(1, row[row.length - 1].x1 - row[0].x0);
      const rawPcts = row.map((b) => ((b.x1 - b.x0) / rowSpan) * 100);
      const sumRaw = rawPcts.reduce((s, v) => s + v, 0) || 100;
      const normalizedPcts = rawPcts.map((v) => Math.round((v / sumRaw) * 1000) / 10);
      const diff = Math.round((100 - normalizedPcts.reduce((s, v) => s + v, 0)) * 10) / 10;
      if (normalizedPcts.length > 0) {
        normalizedPcts[normalizedPcts.length - 1] =
          Math.round((normalizedPcts[normalizedPcts.length - 1] + diff) * 10) / 10;
      }
      rowColPcts.push(normalizedPcts);

      const labelsForRow: string[] = [];
      row.forEach((b, cIdx) => {
        const h = b.y1 - b.y0;
        const cellLabelTokens = textTokens
          .filter((t) => {
            const cx = t.x + Math.min(t.width, 12) / 2;
            return (
              t.fontSize <= 9 &&
              cx >= b.x0 - 2 &&
              cx <= b.x1 + 2 &&
              t.y >= b.y0 + h * 0.42 &&
              t.y <= b.y1 + 3 &&
              !/\{\{/.test(t.str)
            );
          })
          .sort((a, c) => a.x - c.x);

        const detectedLabel = cellLabelTokens.map((t) => t.str).join(' ').replace(/\s+/g, ' ').trim();
        const defaultLabel = DEFAULT_DANFE_LABELS[rIdx]?.[cIdx] || '';
        const finalLabel = defaultLabel || detectedLabel;
        const labelFontSize = cellLabelTokens[0]?.fontSize
          ? Math.round(cellLabelTokens[0].fontSize * 10) / 10
          : 5.5;

        const fallbackDisplayName =
          defaultLabel || detectedLabel || `Célula L${rIdx + 1}·C${cIdx + 1}`;

        labelsForRow.push(finalLabel);
        origCells.push({
          id: `r${rIdx}c${cIdx}`,
          rowIndex: rIdx,
          colIndex: cIdx,
          displayName: fallbackDisplayName,
          label: finalLabel,
          labelFontSize,
          origX0: b.x0,
          origY0: b.y0,
          origX1: b.x1,
          origY1: b.y1,
          widthPct: normalizedPcts[cIdx],
          heightPt: rowHeight,
        });
      });

      cellLabels.push(labelsForRow);
    });

    return {
      gridVersion: 8,
      enabled: false,
      page: 1,
      blockX0,
      blockY0,
      blockX1,
      blockY1,
      rowHeightsPt,
      rowColPcts,
      cellLabels,
      origCells,
      cornerRadiusPt: 2.2,
      strokeWidthPt: 0.38,
    };
  } catch (err) {
    console.warn('[counterReceiptPdfTemplate] Falha ao detectar células do Destinatário:', err);
    return null;
  }
}

interface ComputedCellRect {
  id: string;
  rowIndex: number;
  colIndex: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  label: string;
  labelFontSize: number;
  orig: PdfDetectedCell;
}

/**
 * Calcula as novas posições (x0, y0, x1, y1) de cada célula a partir do PdfRecipientGridOverride.
 * Preserva EXATAMENTE o origY0 e origY1 de cada linha original para nunca haver deslocamento vertical nem borda dupla!
 */
function computeNewCellRects(grid: PdfRecipientGridOverride): ComputedCellRect[] {
  const totalW = Math.max(20, grid.blockX1 - grid.blockX0);
  const results: ComputedCellRect[] = [];

  // Constrói fronteiras horizontais contínuas (y0 da linha de cima === y1 da linha de baixo)
  // para que o encontro entre linhas seja 1 único traço limpo com os cantos arredondados `><` do DANFE!
  let prevBotY: number | null = null;
  for (let rIdx = 0; rIdx < grid.rowHeightsPt.length; rIdx++) {
    const origRowCells = grid.origCells.filter((c) => c.rowIndex === rIdx);
    const rowTopY =
      prevBotY !== null
        ? prevBotY
        : origRowCells.length > 0
          ? origRowCells[0].origY1
          : grid.blockY1;
    const rowBotY =
      origRowCells.length > 0
        ? origRowCells[0].origY0
        : rowTopY - Math.max(12, grid.rowHeightsPt[rIdx] || 22);
    const rowH = Math.max(10, rowTopY - rowBotY);
    prevBotY = rowBotY;

    const colPcts = grid.rowColPcts[rIdx] || [];
    const sumPct = colPcts.reduce((s, v) => s + Math.max(2, v), 0) || 100;
    let curX = grid.blockX0;

    for (let cIdx = 0; cIdx < colPcts.length; cIdx++) {
      const pct = Math.max(2, colPcts[cIdx]) / sumPct;
      const cellW = cIdx === colPcts.length - 1 ? grid.blockX1 - curX : totalW * pct;
      const orig =
        origRowCells.find((c) => c.colIndex === cIdx) ||
        ({
          id: `r${rIdx}c${cIdx}`,
          rowIndex: rIdx,
          colIndex: cIdx,
          displayName: `Célula L${rIdx + 1}·C${cIdx + 1}`,
          label: grid.cellLabels?.[rIdx]?.[cIdx] || '',
          labelFontSize: 5.5,
          origX0: curX,
          origY0: rowBotY,
          origX1: curX + cellW,
          origY1: rowTopY,
          widthPct: pct * 100,
          heightPt: rowH,
        } as PdfDetectedCell);

      results.push({
        id: orig.id,
        rowIndex: rIdx,
        colIndex: cIdx,
        x0: curX,
        y0: rowBotY,
        x1: curX + cellW,
        y1: rowTopY,
        label: grid.cellLabels?.[rIdx]?.[cIdx] ?? orig.label ?? '',
        labelFontSize: orig.labelFontSize || 5.5,
        orig,
      });

      curX += cellW;
    }
  }

  return results;
}

/**
 * Verifica quais linhas tiveram alguma largura (%) ou rótulo realmente alterado em relação ao original.
 * Linhas com 0% de alteração permanecem 100% intocadas no PDF original!
 */
function getModifiedRowIndices(grid: PdfRecipientGridOverride): Set<number> {
  const modifiedRows = new Set<number>();
  for (let rIdx = 0; rIdx < grid.rowColPcts.length; rIdx++) {
    const rowPcts = grid.rowColPcts[rIdx] || [];
    const origRowCells = grid.origCells.filter((c) => c.rowIndex === rIdx);
    let changed = false;

    for (let cIdx = 0; cIdx < rowPcts.length; cIdx++) {
      const orig = origRowCells.find((c) => c.colIndex === cIdx);
      if (!orig) continue;
      if (Math.abs((rowPcts[cIdx] ?? orig.widthPct) - orig.widthPct) >= 0.05) {
        changed = true;
        break;
      }
      const curLabel = grid.cellLabels?.[rIdx]?.[cIdx] ?? orig.label ?? '';
      if (curLabel !== (orig.label ?? '')) {
        changed = true;
        break;
      }
    }

    if (changed) modifiedRows.add(rIdx);
  }
  return modifiedRows;
}

/**
 * Aplica fisicamente o redimensionamento/reproporção SOMENTE nas linhas modificadas do bloco Destinatário:
 * Linhas em 0% (padrão) ficam 100% originais sem tocar em nenhum pixel do PDF!
 */
function applyRecipientGridOverrideOnPage(
  pdfDoc: PDFDocument,
  page: ReturnType<PDFDocument['getPages']>[number],
  grid: PdfRecipientGridOverride,
  labelFont: PDFFont
): ComputedCellRect[] {
  const modifiedRows = getModifiedRowIndices(grid);
  if (modifiedRows.size === 0) return [];

  // Quando qualquer célula é modificada, redesenha o bloco inteiro das 3 linhas de forma 100% uniforme:
  // linhas não alteradas mantêm exatamente 0% (largura original), eliminando qualquer linha dupla ou diferença de cor!
  const newRects = computeNewCellRects(grid);
  if (newRects.length === 0) return [];

  try {
    const decoder = new TextDecoder('latin1');
    const encodeLatin1 = (s: string): Uint8Array => {
      const arr = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i) & 0xff;
      return arr;
    };

    const modOrigCells = grid.origCells;
    const modMinY = Math.min(...modOrigCells.map((c) => c.origY0), ...newRects.map((r) => r.y0));
    const modMaxY = Math.max(...modOrigCells.map((c) => c.origY1), ...newRects.map((r) => r.y1));

    const suppressBounds = {
      minX: grid.blockX0 - 3,
      minY: modMinY - 2,
      maxX: grid.blockX1 + 3,
      maxY: modMaxY + 2,
    };

    const allDoCtms = new Map<string, Matrix6>();
    const contentsObj = page.node.lookup(PDFName.of('Contents'));
    let vectorSuppressed = false;

    const processStream = (refOrObj: unknown, replaceFn: (newRef: unknown) => void) => {
      try {
        const looked = pdfDoc.context.lookup(refOrObj as never);
        if (!(looked instanceof PDFRawStream)) return;
        const decodedBytes = decodePDFRawStream(looked).decode();
        const text = decoder.decode(decodedBytes);
        const res = suppressVectorPathsInBoxInStream(text, suppressBounds);
        res.doCtms.forEach((m, name) => allDoCtms.set(name, m));
        if (res.modified) {
          vectorSuppressed = true;
          const newStream = pdfDoc.context.flateStream(encodeLatin1(res.output));
          const newRef = pdfDoc.context.register(newStream);
          replaceFn(newRef);
        }
      } catch {
        // Ignora stream individual com filtro não suportado
      }
    };

    if (contentsObj instanceof PDFArray) {
      const refs = contentsObj.asArray();
      for (let i = 0; i < refs.length; i++) {
        processStream(refs[i], (newRef) => contentsObj.set(i, newRef as never));
      }
    } else if (contentsObj) {
      const rawRef = page.node.get(PDFName.of('Contents'));
      processStream(rawRef, (newRef) => page.node.set(PDFName.of('Contents'), newRef as never));
    }

    // Também suprime dentro de Form XObjects caso as bordas estejam encapsuladas
    const resources = page.node.lookup(PDFName.of('Resources'));
    if (resources instanceof PDFDict) {
      const xObjects = resources.lookup(PDFName.of('XObject'));
      if (xObjects instanceof PDFDict) {
        for (const key of xObjects.keys()) {
          try {
            const xObj = xObjects.lookup(key);
            if (!(xObj instanceof PDFRawStream)) continue;
            if (xObj.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Form')) continue;
            const nameStr = key.decodeText();
            const doCtm = allDoCtms.get(nameStr) || ([1, 0, 0, 1, 0, 0] as Matrix6);
            const decodedBytes = decodePDFRawStream(xObj).decode();
            const text = decoder.decode(decodedBytes);
            const res = suppressVectorPathsInBoxInStream(text, suppressBounds, doCtm);
            if (res.modified) {
              vectorSuppressed = true;
              const newStream = pdfDoc.context.flateStream(encodeLatin1(res.output), xObj.dict);
              const newRef = pdfDoc.context.register(newStream);
              xObjects.set(key, newRef);
            }
          } catch {
            // Ignora XObject individual com filtro não suportado
          }
        }
      }
    }

    // 2. Oculta os rótulos originais apenas das linhas modificadas
    const labelHideRegions: HideRegion[] = modOrigCells.map((c) => {
      const h = c.origY1 - c.origY0;
      return {
        id: `cell-lbl-${c.id}`,
        minX: c.origX0 - 1,
        maxX: c.origX1 + 1,
        minY: c.origY0 + h * 0.48,
        maxY: c.origY1 + 2,
      };
    });
    hideOriginalTextOnPdfPage(pdfDoc, page, labelHideRegions);

    // 3. Limpa o bloco inteiro das 3 linhas parando EXATAMENTE antes da borda esquerda de DATA DA EMISSÃO / SAÍDA!
    page.drawRectangle({
      x: grid.blockX0 - 0.8,
      y: modMinY - 0.8,
      width: Math.max(10, grid.blockX1 - grid.blockX0 + 0.6),
      height: Math.max(10, modMaxY - modMinY + 1.6),
      color: rgb(1, 1, 1),
    });

    // 4. Redesenha todas as 9 células com coordenadas travadas em 0.5pt (pixel exato no render 2x)
    // e fonte de rótulo unificada (mesmo tamanho em todas as células, idêntico a DATA DA EMISSÃO)!
    const snapHalfPt = (v: number) => Math.round(v * 2) / 2;
    const radius = Math.max(0, Math.min(6, grid.cornerRadiusPt ?? 2.4));
    const strokeW = 0.5;
    const borderInk = rgb(0, 0, 0);
    const labelInk = rgb(0, 0, 0);

    // Unifica o tamanho da fonte de rótulo (mediana dos rótulos detectados, evitando uma célula ficar maior que outra)
    const detectedSizes = newRects
      .map((c) => c.labelFontSize)
      .filter((s) => Number.isFinite(s) && s >= 4.5 && s <= 8)
      .sort((a, b) => a - b);
    const unifiedLabelSize =
      detectedSizes.length > 0
        ? detectedSizes[Math.floor(detectedSizes.length / 2)]
        : 5.5;

    for (const cell of newRects) {
      const drawX = snapHalfPt(cell.x0);
      const drawX1 = snapHalfPt(cell.x1);
      const drawTopY = snapHalfPt(cell.y1);
      const drawBotY = snapHalfPt(cell.y0);
      const w = Math.max(6, drawX1 - drawX);
      const h = Math.max(8, drawTopY - drawBotY);
      const r = Math.min(radius, w / 2, h / 2);

      const svgPath = `M ${r} 0 L ${w - r} 0 Q ${w} 0 ${w} ${r} L ${w} ${h - r} Q ${w} ${h} ${w - r} ${h} L ${r} ${h} Q 0 ${h} 0 ${h - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
      page.drawSvgPath(svgPath, {
        x: drawX,
        y: drawTopY,
        borderColor: borderInk,
        borderWidth: strokeW,
      });

      if (cell.label.trim()) {
        const safeLabel = sanitizeForWinAnsi(cell.label.trim());
        page.drawText(safeLabel, {
          x: drawX + 2.2,
          y: drawTopY - unifiedLabelSize - 0.8,
          size: unifiedLabelSize,
          font: labelFont,
          color: labelInk,
        });
      }
    }
  } catch (err) {
    console.warn('[counterReceiptPdfTemplate] Falha ao redesenhar células:', err);
  }

  return newRects;
}

/**
 * Modifica o PDF ORIGINAL diretamente em memória (sem converter):
 * 1) Preenche campos de formulário AcroForm (se o PDF possuir);
 * 2) Aplica campos/variáveis posicionados visualmente e máscaras brancas de edição de texto;
 * 3) Mantém 100% das linhas, bordas, tabelas, logos e fontes originais intactas.
 */
export async function fillPdfTemplate(
  buffer: ArrayBuffer,
  overlays: PdfOverlayField[],
  values: Record<string, string>,
  options?: {
    flattenForm?: boolean;
    defaultFontFamily?: 'auto' | PdfFontFamily;
    defaultFontWeight?: 'auto' | 'normal' | 'bold';
    verticalOffsetPt?: number;
    productLineOffsetPt?: number;
    recipientGrid?: PdfRecipientGridOverride;
    documentTitle?: string;
  }
): Promise<Blob> {
  const pdfDoc = await PDFDocument.load(buffer.slice(0), { ignoreEncryption: true });
  const normalizedValues = buildNormalizedValueMap(values);

  // 1. Preenche campos AcroForm automaticamente se existirem no PDF
  try {
    const form = pdfDoc.getForm();
    const fields = form.getFields();
    if (fields.length > 0) {
      for (const field of fields) {
        const name = field.getName();
        const clean = name.replace(/^\{\{\s*|\s*\}\}$/g, '').trim();
        const val =
          clean in normalizedValues
            ? normalizedValues[clean]
            : clean.toLowerCase() in normalizedValues
              ? normalizedValues[clean.toLowerCase()]
              : undefined;

        if (val !== undefined) {
          try {
            const textField = form.getTextField(name);
            textField.setText(sanitizeForWinAnsi(val));
          } catch {
            // Não é campo de texto (ex: checkbox/assinatura), ignora
          }
        }
      }
      if (options?.flattenForm) {
        try {
          form.flatten();
        } catch {
          // Alguns PDFs não suportam flatten em certos widgets
        }
      }
    }
  } catch {
    // PDF sem AcroForm
  }

  // 2. Desenha overlays / edições diretas sobre as páginas originais
  const hasRecipientGrid = Boolean(options?.recipientGrid?.enabled && options.recipientGrid.origCells?.length);
  if ((overlays && overlays.length > 0) || hasRecipientGrid) {
    const fonts: Record<PdfFontFamily, { regular: PDFFont; bold: PDFFont }> = {
      sans: {
        regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
        bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
      },
      serif: {
        regular: await pdfDoc.embedFont(StandardFonts.TimesRoman),
        bold: await pdfDoc.embedFont(StandardFonts.TimesRomanBold),
      },
      mono: {
        regular: await pdfDoc.embedFont(StandardFonts.Courier),
        bold: await pdfDoc.embedFont(StandardFonts.CourierBold),
      },
    };
    const pages = pdfDoc.getPages();
    const globalFontOverride =
      options?.defaultFontFamily && options.defaultFontFamily !== 'auto'
        ? options.defaultFontFamily
        : null;
    const globalWeightOverride = options?.defaultFontWeight || 'auto';
    const verticalOffsetPt = Number.isFinite(options?.verticalOffsetPt) ? (options?.verticalOffsetPt as number) : 0;

    // Aplica redimensionamento/proporção das células do bloco Destinatário (quando ativado)
    const remappedCellsByPage = new Map<number, ComputedCellRect[]>();
    let pendingEnderecoLabelDraw: (() => void) | null = null;
    if (options?.recipientGrid?.origCells?.length) {
      const grid = options.recipientGrid;
      const gPageIdx = Math.max(0, Math.min(pages.length - 1, (grid.page || 1) - 1));
      const gPage = pages[gPageIdx];
      if (gPage) {
        const labelFontFamily: PdfFontFamily = globalFontOverride || 'serif';
        const labelFont = fonts[labelFontFamily].regular;
        const computed = hasRecipientGrid
          ? applyRecipientGridOverrideOnPage(pdfDoc, gPage, grid, labelFont)
          : [];
        if (computed.length > 0) {
          remappedCellsByPage.set(gPageIdx, computed);
        }

        // Garante que o rótulo "ENDEREÇO" (que veio em branco no PDF original) SEMPRE apareça por cima,
        // mesmo quando a Linha 2 está em 0 (padrão original)!
        const row2WasRedrawn = computed.some((c) => c.rowIndex === 1);
        if (!row2WasRedrawn) {
          const endCell = grid.origCells.find((c) => c.rowIndex === 1 && c.colIndex === 0);
          const endLabel = (grid.cellLabels?.[1]?.[0] ?? endCell?.label ?? 'ENDEREÇO').trim();
          if (endCell && endLabel) {
            const detectedSizes = grid.origCells
              .map((c) => c.labelFontSize || 5.5)
              .filter((s) => Number.isFinite(s) && s >= 4.5 && s <= 8)
              .sort((a, b) => a - b);
            const unifiedSize =
              detectedSizes.length > 0
                ? detectedSizes[Math.floor(detectedSizes.length / 2)]
                : 5.5;
            pendingEnderecoLabelDraw = () => {
              gPage.drawText(sanitizeForWinAnsi(endLabel), {
                x: Math.round(endCell.origX0 * 2) / 2 + 2.2,
                y: Math.round(endCell.origY1 * 2) / 2 - unifiedSize - 0.8,
                size: unifiedSize,
                font: labelFont,
                color: rgb(0, 0, 0),
              });
            };
          }
        }
      }
    }

    // Agrupa regiões de texto original por página para ocultar diretamente no content stream
    // (remove 100% dos caracteres {{...}} sem desenhar retângulo branco sobre linhas/bordas!)
    const hiddenOverlayIds = new Set<string>();
    const regionsByPage = new Map<number, HideRegion[]>();

    for (const ov of overlays) {
      if (!ov.maskBackground) continue;
      const pageIdx = Math.max(0, Math.min(pages.length - 1, (ov.page || 1) - 1));
      const page = pages[pageIdx];
      if (!page) continue;

      const cropBox = page.getCropBox();
      const cropX = cropBox.x || 0;
      const cropY = cropBox.y || 0;
      const pageW = cropBox.width || page.getSize().width;
      const pageH = cropBox.height || page.getSize().height;
      const fontSize = Math.max(6, Math.min(36, ov.fontSize || 10));

      const origBoxX = cropX + (ov.origXPct ?? ov.xPct) * pageW;
      const maskW = Math.max(10, (ov.maskWidthPct ?? ov.widthPct) * pageW);
      const boxH = Math.max(6, ov.heightPct * pageH);
      const origBoxTopFromBottom = cropY + (pageH - (ov.origYPct ?? ov.yPct) * pageH);
      const origBoxBottomY = origBoxTopFromBottom - boxH;
      const origBaselineY = origBoxTopFromBottom - fontSize * 0.84;

      const list = regionsByPage.get(pageIdx) || [];
      list.push({
        id: ov.id,
        minX: origBoxX - 4,
        maxX: origBoxX + maskW + 4,
        minY: Math.min(origBaselineY - fontSize * 0.65, origBoxBottomY - fontSize * 0.25),
        maxY: origBaselineY + fontSize * 0.75,
      });
      regionsByPage.set(pageIdx, list);
    }

    for (const [pageIdx, regions] of regionsByPage.entries()) {
      const page = pages[pageIdx];
      if (!page) continue;
      const matched = hideOriginalTextOnPdfPage(pdfDoc, page, regions);
      matched.forEach((id) => hiddenOverlayIds.add(id));
    }

    // Move dinamicamente a linha tracejada abaixo da descrição do produto mantendo altura fixa após o fim do texto
    const productLineOffsetPt = Number.isFinite(options?.productLineOffsetPt)
      ? (options?.productLineOffsetPt as number)
      : 0;
    const descOverlay =
      overlays.find((o) => /\{\{\s*(descricao_produto|produto_descricao)\s*\}\}/i.test(o.text || '')) ||
      overlays.find((o) => /\{\{\s*codigo\s*\}\}/i.test(o.text || ''));
    if (descOverlay) {
      const pIdx = Math.max(0, Math.min(pages.length - 1, (descOverlay.page || 1) - 1));
      const targetPage = pages[pIdx];
      if (targetPage) {
        const cb = targetPage.getCropBox();
        const cbY = cb.y || 0;
        const pW = cb.width || targetPage.getSize().width;
        const pH = cb.height || targetPage.getSize().height;
        const descFontSize = Math.max(6, Math.min(36, descOverlay.fontSize || 10));
        const refBaselineY = cbY + (pH - (descOverlay.origYPct ?? descOverlay.yPct) * pH) - descFontSize * 0.84;

        let descResolved = sanitizeForWinAnsi(resolvePdfOverlayText(descOverlay.text, values));
        if (descOverlay.textTransform === 'uppercase') descResolved = descResolved.toUpperCase();
        else if (descOverlay.textTransform === 'lowercase') descResolved = descResolved.toLowerCase();

        const descFamily: PdfFontFamily = descOverlay.fontFamily || globalFontOverride || 'serif';
        const descIsBold =
          descOverlay.bold !== undefined
            ? Boolean(descOverlay.bold)
            : globalWeightOverride === 'bold';
        const descFont = descIsBold ? fonts[descFamily].bold : fonts[descFamily].regular;
        const descBoxW = Math.max(16, descOverlay.widthPct * pW);
        const descLineHeightMul =
          Number.isFinite(descOverlay.lineHeight) && (descOverlay.lineHeight as number) > 0.5
            ? (descOverlay.lineHeight as number)
            : 1.18;
        const descLineHeight = descFontSize * descLineHeightMul;
        const descLines = descResolved.trim()
          ? wrapTextToWidth(descResolved, descFont, descFontSize, Math.max(12, descBoxW - 2))
          : [];

        const descStartBaselineY = cbY + (pH - descOverlay.yPct * pH) - descFontSize * 0.84 + verticalOffsetPt;
        const lineCount = Math.max(1, Math.min(descLines.length || 1, 6));
        const descLastBaselineY = descStartBaselineY - (lineCount - 1) * descLineHeight;
        // Mantém 6pt fixos abaixo do fim da descrição (+ ajuste fino manual do usuário)
        const targetLineY = descLastBaselineY - 6 + productLineOffsetPt;

        shiftProductRowLineOnPage(pdfDoc, targetPage, refBaselineY, pW, productLineOffsetPt, targetLineY);
      }
    }

    // Agrupa linhas consecutivas do canhoto superior esquerdo (ex: Linha 2 "ELETRÔNICA... DESTINATÁRIO:..." + Linha 3 "MUNICÍPIO-UF")
    // em um único parágrafo fluindo naturalmente com o MESMO tamanho de fonte original, sem encolher e sem sobrepor!
    const mergedCanhotoChildIds = new Set<string>();
    const canhotoMergedTextById = new Map<string, { combinedText: string; customLineHeightPt?: number }>();
    {
      const canhotoLeftOverlays = overlays
        .filter((o) => (o.page || 1) === 1 && o.yPct < 0.085 && o.xPct < 0.45)
        .sort((a, b) => a.yPct - b.yPct);

      if (canhotoLeftOverlays.length >= 2) {
        const page0 = pages[0];
        const pH0 = page0 ? page0.getCropBox().height || page0.getSize().height : 842;
        // Procura a linha que contém "DESTINAT" ou "{{cliente_nome}}" / "{{endereco}}" seguida por outra linha logo abaixo
        for (let i = 0; i < canhotoLeftOverlays.length - 1; i++) {
          const topOv = canhotoLeftOverlays[i];
          const botOv = canhotoLeftOverlays[i + 1];
          const dyPt = (botOv.yPct - topOv.yPct) * pH0;
          if (dyPt > 3 && dyPt < 20) {
            const topResolved = sanitizeForWinAnsi(resolvePdfOverlayText(topOv.text, values)).trim();
            const botResolved = sanitizeForWinAnsi(resolvePdfOverlayText(botOv.text, values)).trim();
            if (topResolved && botResolved) {
              const sep = /[-,]\s*$/.test(topResolved) ? ' ' : ' - ';
              canhotoMergedTextById.set(topOv.id, {
                combinedText: `${topResolved}${sep}${botResolved}`,
                customLineHeightPt: dyPt,
              });
              mergedCanhotoChildIds.add(botOv.id);
              break;
            }
          }
        }
      }
    }

    for (const ov of overlays) {
      if (mergedCanhotoChildIds.has(ov.id)) continue;
      const pageIdx = Math.max(0, Math.min(pages.length - 1, (ov.page || 1) - 1));
      const page = pages[pageIdx];
      if (!page) continue;

      const cropBox = page.getCropBox();
      const cropX = cropBox.x || 0;
      const cropY = cropBox.y || 0;
      const pageW = cropBox.width || page.getSize().width;
      const pageH = cropBox.height || page.getSize().height;

      let boxX = cropX + ov.xPct * pageW;
      let boxW = Math.max(16, ov.widthPct * pageW);
      const boxH = Math.max(6, ov.heightPct * pageH);
      // PDF usa origem no canto inferior esquerdo
      let boxTopFromBottom = cropY + (pageH - ov.yPct * pageH);
      let boxBottomY = boxTopFromBottom - boxH;
      const fontSize = Math.max(6, Math.min(36, ov.fontSize || 10));

      // Se as células do bloco Destinatário foram redimensionadas, acompanha automaticamente
      // a nova posição (X, Y) e largura da célula correspondente (match estrito para não confundir MUNICÍPIO com UF)!
      const remappedCells = remappedCellsByPage.get(pageIdx);
      if (remappedCells && remappedCells.length > 0) {
        const origRefX = cropX + (ov.origXPct ?? ov.xPct) * pageW;
        const origProbeX = origRefX + Math.min(4, Math.max(1, (ov.widthPct * pageW) * 0.25));
        const origRefTop = cropY + (pageH - (ov.origYPct ?? ov.yPct) * pageH);
        const origRefCenterY = origRefTop - fontSize * 0.5;
        const sameRowCells = remappedCells.filter(
          (c) => origRefCenterY >= c.orig.origY0 - 3 && origRefCenterY <= c.orig.origY1 + 3
        );
        const matchedCell =
          sameRowCells.find((c) => origProbeX >= c.orig.origX0 && origProbeX <= c.orig.origX1) ||
          sameRowCells.find((c) => origRefX >= c.orig.origX0 - 1.5 && origRefX <= c.orig.origX1 + 1.5);
        const isCpfField = /\{\{\s*(cliente_cpf|cpf|cliente_documento)\s*\}\}/i.test(ov.text || '');
        const effectiveAlign = ov.align || (isCpfField ? 'center' : 'left');
        if (matchedCell) {
          const deltaX = matchedCell.x0 - matchedCell.orig.origX0;
          const deltaBottomY = matchedCell.y0 - matchedCell.orig.origY0;
          boxTopFromBottom += deltaBottomY;
          boxBottomY = boxTopFromBottom - boxH;
          if (effectiveAlign === 'center') {
            // Centraliza dentro de toda a célula delimitada (ex.: CNPJ / CPF)
            boxX = matchedCell.x0 + 1.5;
            boxW = Math.max(12, matchedCell.x1 - matchedCell.x0 - 3);
          } else {
            boxX = Math.max(matchedCell.x0 + 1.5, boxX + deltaX);
            boxW = Math.max(12, matchedCell.x1 - boxX - 1.5);
          }
        }
      }

      // Só desenha máscara branca de fallback se o texto não pôde ser ocultado direto no stream
      // (por exemplo, em PDFs escaneados ou dentro de Form XObjects).
      if (ov.maskBackground && !hiddenOverlayIds.has(ov.id)) {
        const maskX = cropX + (ov.origXPct ?? ov.xPct) * pageW;
        const maskW = Math.max(10, (ov.maskWidthPct ?? ov.widthPct) * pageW);
        const maskTop = boxTopFromBottom + 0.2;
        const maskH = Math.min(boxH, fontSize * 0.94);
        const maskBottom = maskTop - maskH;
        page.drawRectangle({
          x: Math.max(cropX, maskX),
          y: Math.max(cropY, maskBottom),
          width: maskW + 0.8,
          height: maskH,
          color: rgb(1, 1, 1),
        });
      }

      const mergedCanhoto = canhotoMergedTextById.get(ov.id);
      let resolved = mergedCanhoto
        ? mergedCanhoto.combinedText
        : sanitizeForWinAnsi(resolvePdfOverlayText(ov.text, values));
      if (!resolved.trim()) continue;
      if (ov.textTransform === 'uppercase') resolved = resolved.toUpperCase();
      else if (ov.textTransform === 'lowercase') resolved = resolved.toLowerCase();

      const family: PdfFontFamily = ov.fontFamily || globalFontOverride || 'serif';
      const isBold =
        ov.bold !== undefined
          ? Boolean(ov.bold)
          : globalWeightOverride === 'bold'
            ? true
            : globalWeightOverride === 'normal'
              ? false
              : false;
      const font = isBold ? fonts[family].bold : fonts[family].regular;
      const { r, g, b } = parseHexColor(ov.color);
      const textColor = rgb(r, g, b);

      // No canhoto superior esquerdo, limita a largura estritamente antes do quadro "NF-e" (~79% da página)
      // e flui o parágrafo naturalmente para a linha de baixo mantendo 100% o tamanho original da letra!
      const isCanhotoTag = /\{\{\s*(canhoto|texto_canhoto|recebemos)\s*\}\}/i.test(ov.text || '');
      const isCanhotoLeftLine =
        isCanhotoTag ||
        (ov.yPct < 0.085 && ov.xPct < 0.45 && (Boolean(mergedCanhoto) || boxW >= 120));
      const canhotoMaxW = isCanhotoLeftLine
        ? Math.max(80, cropX + pageW * 0.792 - boxX - 4)
        : boxW - 2;
      const maxLineW = Math.max(12, isCanhotoLeftLine ? canhotoMaxW : boxW - 2);
      const isCpfOrDocField = /\{\{\s*(cliente_cpf|cpf|cliente_documento)\s*\}\}/i.test(ov.text || '');
      const resolvedAlign = ov.align || (isCpfOrDocField ? 'center' : 'left');
      const letterSpacing = Number.isFinite(ov.letterSpacingPt) ? (ov.letterSpacingPt as number) : 0;
      const lineHeightMul = Number.isFinite(ov.lineHeight) && (ov.lineHeight as number) > 0.5 ? (ov.lineHeight as number) : 1.18;
      const isWrappingField =
        isCanhotoTag ||
        Boolean(mergedCanhoto) ||
        isCanhotoLeftLine ||
        /\{\{\s*(descricao_produto|produto_descricao|observacoes|ibpt|ibpt_simples)\s*\}\}/i.test(ov.text || '');
      const isSingleLineBox = !isWrappingField && !resolved.includes('\n') && boxH < fontSize * 1.9;

      let effectiveFontSize = fontSize;
      const measureAtSize = (txt: string, sz: number): number => {
        const baseW = font.widthOfTextAtSize(txt, sz);
        if (!letterSpacing || txt.length <= 1) return baseW;
        return baseW + letterSpacing * (txt.length - 1);
      };

      // Se for linha única (ex.: CPF/CNPJ) e ultrapassar o espaço marcado, reduz suavemente a fonte para caber centralizado
      if (isSingleLineBox && (resolvedAlign === 'center' || isCpfOrDocField)) {
        const availLineW = Math.max(12, boxW - 2);
        const curW = measureAtSize(resolved, effectiveFontSize);
        if (curW > availLineW && curW > 0) {
          effectiveFontSize = Math.max(5.5, Number(((effectiveFontSize * availLineW) / curW).toFixed(2)));
        }
      }

      const lineHeight = mergedCanhoto?.customLineHeightPt || effectiveFontSize * lineHeightMul;
      const lines = isSingleLineBox
        ? [resolved]
        : wrapTextToWidth(resolved, font, effectiveFontSize, maxLineW);
      // Baseline exata: boxTopFromBottom = baselineY + 0.84 * fontSize => cursorY = baselineY (+ ajuste fino)
      let cursorY = boxTopFromBottom - fontSize * 0.84 + verticalOffsetPt;

      const measureWithSpacing = (txt: string): number => measureAtSize(txt, effectiveFontSize);

      const maxLines = isCanhotoTag ? 4 : isCanhotoLeftLine ? 3 : isWrappingField ? 6 : lines.length;
      for (let li = 0; li < Math.min(lines.length, maxLines); li++) {
        const line = lines[li];
        if (!isWrappingField && cursorY < boxBottomY - effectiveFontSize * 0.5) break;
        const lineW = measureWithSpacing(line);
        let drawX = boxX + 0.5;
        if (resolvedAlign === 'center') {
          drawX = boxX + (boxW - lineW) / 2;
        } else if (resolvedAlign === 'right') {
          drawX = boxX + boxW - lineW - 0.5;
        }

        if (!letterSpacing) {
          page.drawText(line, {
            x: drawX,
            y: cursorY,
            size: effectiveFontSize,
            font,
            color: textColor,
          });
        } else {
          let charX = drawX;
          for (let ci = 0; ci < line.length; ci++) {
            const ch = line[ci];
            page.drawText(ch, {
              x: charX,
              y: cursorY,
              size: effectiveFontSize,
              font,
              color: textColor,
            });
            charX += font.widthOfTextAtSize(ch, effectiveFontSize) + letterSpacing;
          }
        }
        cursorY -= lineHeight;
      }
    }

    if (pendingEnderecoLabelDraw) {
      pendingEnderecoLabelDraw();
    }
  }

  if (options?.documentTitle) {
    pdfDoc.setTitle(options.documentTitle);
  }
  const savedBytes = await pdfDoc.save();
  const safeArray = new Uint8Array(savedBytes.byteLength);
  safeArray.set(savedBytes);
  return new Blob([safeArray], { type: PDF_MIME });
}

export function downloadPdfBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function printPdfBlob(blob: Blob, documentTitle?: string): void {
  const prevTitle = document.title;
  if (documentTitle) {
    document.title = documentTitle;
  }
  const url = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = url;
  document.body.appendChild(iframe);

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    setTimeout(() => {
      if (documentTitle) document.title = prevTitle;
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      URL.revokeObjectURL(url);
    }, 60000);
  };
}
