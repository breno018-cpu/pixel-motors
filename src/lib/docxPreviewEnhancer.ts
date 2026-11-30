import JSZip from 'jszip';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const V_NS = 'urn:schemas-microsoft-com:vml';

const CONTENT_XML_REGEX = /^word\/(document|header\d+|footer\d+)\.xml$/i;

export interface PageBorderStyle {
  top?: string;
  bottom?: string;
  left?: string;
  right?: string;
  offsetPt?: number;
}

export interface NormalizedDocxPreviewResult {
  blob: Blob;
  pageBorders: PageBorderStyle | null;
}

interface BorderDef {
  val: string;
  sz?: string;
  color?: string;
  themeColor?: string;
  space?: string;
}

interface TableBorderSet {
  top?: BorderDef;
  bottom?: BorderDef;
  left?: BorderDef;
  right?: BorderDef;
  insideH?: BorderDef;
  insideV?: BorderDef;
}

function localNameOf(node: Element): string {
  return node.localName || node.nodeName.split(':').pop() || '';
}

function directChildren(parent: Element, name?: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (!name || localNameOf(child) === name) {
      out.push(child);
    }
  }
  return out;
}

function firstDirectChild(parent: Element, name: string): Element | null {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (localNameOf(child) === name) return child;
  }
  return null;
}

function getAttr(el: Element, localName: string): string | null {
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    const name = attr.localName || attr.name.split(':').pop();
    if (name === localName) return attr.value;
  }
  return null;
}

function isNoneBorder(val: string | null | undefined): boolean {
  if (!val) return true;
  const v = val.toLowerCase();
  return v === 'none' || v === 'nil';
}

function normalizeColorHex(raw: string | null | undefined, fallback = '#000000'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (lower === 'auto' || lower === 'windowtext') return '#000000';
  if (lower === 'none' || lower === 'transparent') return 'none';
  if (/^[0-9a-f]{6}$/i.test(trimmed)) return `#${trimmed}`;
  if (/^#[0-9a-f]{3,6}$/i.test(trimmed)) return trimmed;
  const token = trimmed.split(/\s+/)[0];
  if (/^[0-9a-f]{6}$/i.test(token)) return `#${token}`;
  return token || fallback;
}

function normalizeVmlLengthToPt(raw: string | null | undefined, fallbackPt = 1): number {
  if (!raw) return fallbackPt;
  const s = raw.trim().toLowerCase();
  const num = parseFloat(s);
  if (!Number.isFinite(num)) return fallbackPt;
  if (s.endsWith('pt')) return num;
  if (s.endsWith('px')) return num * 0.75;
  if (s.endsWith('in')) return num * 72;
  if (s.endsWith('cm')) return (num / 2.54) * 72;
  if (s.endsWith('mm')) return (num / 25.4) * 72;
  if (s.endsWith('emu')) return num / 12700;
  if (num > 50) return num / 12700;
  return num;
}

function parseBorderElement(el: Element): BorderDef | null {
  const val = getAttr(el, 'val');
  if (!val) return null;
  return {
    val,
    sz: getAttr(el, 'sz') ?? undefined,
    color: getAttr(el, 'color') ?? undefined,
    themeColor: getAttr(el, 'themeColor') ?? undefined,
    space: getAttr(el, 'space') ?? undefined,
  };
}

function parseBordersContainer(container: Element | null): TableBorderSet {
  const result: TableBorderSet = {};
  if (!container) return result;
  for (const child of directChildren(container)) {
    const def = parseBorderElement(child);
    if (!def) continue;
    switch (localNameOf(child)) {
      case 'top':
        result.top = def;
        break;
      case 'bottom':
        result.bottom = def;
        break;
      case 'left':
      case 'start':
        result.left = def;
        break;
      case 'right':
      case 'end':
        result.right = def;
        break;
      case 'insideH':
        result.insideH = def;
        break;
      case 'insideV':
        result.insideV = def;
        break;
    }
  }
  return result;
}

function mergeBorderSets(base: TableBorderSet, override: TableBorderSet): TableBorderSet {
  return {
    top: override.top ?? base.top,
    bottom: override.bottom ?? base.bottom,
    left: override.left ?? base.left,
    right: override.right ?? base.right,
    insideH: override.insideH ?? base.insideH,
    insideV: override.insideV ?? base.insideV,
  };
}

/**
 * Só corrige atributos ausentes (que gerariam "null" no CSS do docx-preview).
 * Retorna true se o elemento foi modificado.
 */
function sanitizeBorderElement(el: Element): boolean {
  const val = getAttr(el, 'val');
  if (isNoneBorder(val)) return false;

  let changed = false;
  const color = getAttr(el, 'color');
  const themeColor = getAttr(el, 'themeColor');
  if (!color && !themeColor) {
    el.setAttributeNS(W_NS, 'w:color', '000000');
    changed = true;
  }

  const sz = getAttr(el, 'sz');
  const szNum = sz ? parseInt(sz, 10) : NaN;
  if (!Number.isFinite(szNum) || szNum <= 0) {
    el.setAttributeNS(W_NS, 'w:sz', '4');
    changed = true;
  }

  return changed;
}

function createBorderElement(xmlDoc: Document, side: 'top' | 'bottom' | 'left' | 'right', def: BorderDef): Element {
  const el = xmlDoc.createElementNS(W_NS, `w:${side}`);
  el.setAttributeNS(W_NS, 'w:val', def.val);
  const szNum = def.sz ? parseInt(def.sz, 10) : NaN;
  el.setAttributeNS(W_NS, 'w:sz', Number.isFinite(szNum) && szNum > 0 ? String(szNum) : '4');
  if (def.color && def.color.toLowerCase() !== 'auto') {
    el.setAttributeNS(W_NS, 'w:color', def.color);
  } else if (def.themeColor) {
    el.setAttributeNS(W_NS, 'w:themeColor', def.themeColor);
  } else {
    el.setAttributeNS(W_NS, 'w:color', '000000');
  }
  if (def.space) {
    el.setAttributeNS(W_NS, 'w:space', def.space);
  }
  return el;
}

function borderDefToCss(def: BorderDef | undefined): string | undefined {
  if (!def || isNoneBorder(def.val)) return undefined;
  const szNum = def.sz ? parseInt(def.sz, 10) : 4;
  const pt = Math.max(0.75, Math.min(12, (Number.isFinite(szNum) && szNum > 0 ? szNum : 4) * 0.125));
  let cssType = 'solid';
  switch (def.val) {
    case 'dashed':
    case 'dashSmallGap':
      cssType = 'dashed';
      break;
    case 'dotted':
    case 'dotDash':
    case 'dotDotDash':
      cssType = 'dotted';
      break;
    case 'double':
    case 'doubleWave':
    case 'triple':
      cssType = 'double';
      break;
    case 'inset':
      cssType = 'inset';
      break;
    case 'outset':
      cssType = 'outset';
      break;
  }
  const color = def.color ? normalizeColorHex(def.color, '#000000') : '#000000';
  return `${pt.toFixed(2)}pt ${cssType} ${color}`;
}

/**
 * Lê word/styles.xml (somente leitura) para resolver insideH/insideV de estilos de tabela.
 */
function buildTableStyleBordersMap(stylesDoc: Document | null): Map<string, TableBorderSet> {
  const rawStyles = new Map<string, { basedOn?: string; borders: TableBorderSet }>();
  if (!stylesDoc) return new Map();

  const all = Array.from(stylesDoc.getElementsByTagName('*'));
  for (const el of all) {
    if (localNameOf(el) !== 'style') continue;
    if (getAttr(el, 'type') !== 'table') continue;
    const styleId = getAttr(el, 'styleId');
    if (!styleId) continue;

    const basedOnEl = firstDirectChild(el, 'basedOn');
    const basedOn = basedOnEl ? getAttr(basedOnEl, 'val') ?? undefined : undefined;
    const tblPr = firstDirectChild(el, 'tblPr');
    const tblBorders = tblPr ? firstDirectChild(tblPr, 'tblBorders') : null;
    rawStyles.set(styleId, {
      basedOn,
      borders: parseBordersContainer(tblBorders),
    });
  }

  const resolved = new Map<string, TableBorderSet>();
  const resolveStyle = (id: string, visited = new Set<string>()): TableBorderSet => {
    if (resolved.has(id)) return resolved.get(id)!;
    if (visited.has(id)) return {};
    visited.add(id);
    const entry = rawStyles.get(id);
    if (!entry) return {};
    const parentBorders = entry.basedOn ? resolveStyle(entry.basedOn, visited) : {};
    const merged = mergeBorderSets(parentBorders, entry.borders);
    resolved.set(id, merged);
    return merged;
  };

  for (const id of rawStyles.keys()) {
    resolveStyle(id);
  }
  return resolved;
}

/**
 * Injeta APENAS bordas internas visíveis (insideH / insideV) nas arestas internas das células
 * onde a própria célula não definiu borda explícita, sem sobrescrever bordas externas nem estilos.
 */
function resolveTableInnerBorders(
  xmlDoc: Document,
  tbl: Element,
  styleBordersMap: Map<string, TableBorderSet>
): boolean {
  const tblPr = firstDirectChild(tbl, 'tblPr');
  const tblStyleEl = tblPr ? firstDirectChild(tblPr, 'tblStyle') : null;
  const styleId = tblStyleEl ? getAttr(tblStyleEl, 'val') : null;
  const styleBorders = styleId ? styleBordersMap.get(styleId) ?? {} : {};
  const directTblBorders = tblPr ? parseBordersContainer(firstDirectChild(tblPr, 'tblBorders')) : {};
  const effective = mergeBorderSets(styleBorders, directTblBorders);

  const visibleInsideH = effective.insideH && !isNoneBorder(effective.insideH.val) ? effective.insideH : undefined;
  const visibleInsideV = effective.insideV && !isNoneBorder(effective.insideV.val) ? effective.insideV : undefined;

  if (!visibleInsideH && !visibleInsideV) return false;

  const rows = directChildren(tbl, 'tr');
  if (rows.length === 0) return false;

  interface CellPlacement {
    tc: Element;
    rowStart: number;
    rowSpan: number;
    colStart: number;
    colSpan: number;
  }

  const placements: CellPlacement[] = [];
  const activeVMerge = new Map<number, CellPlacement>();
  let totalCols = 0;

  rows.forEach((tr, rowIdx) => {
    const trPr = firstDirectChild(tr, 'trPr');
    const gridBeforeEl = trPr ? firstDirectChild(trPr, 'gridBefore') : null;
    let colIdx = gridBeforeEl ? parseInt(getAttr(gridBeforeEl, 'val') || '0', 10) || 0 : 0;

    const cells = directChildren(tr, 'tc');
    for (const tc of cells) {
      const tcPr = firstDirectChild(tc, 'tcPr');
      const gridSpanEl = tcPr ? firstDirectChild(tcPr, 'gridSpan') : null;
      const colSpan = Math.max(1, gridSpanEl ? parseInt(getAttr(gridSpanEl, 'val') || '1', 10) || 1 : 1);
      const vMergeEl = tcPr ? firstDirectChild(tcPr, 'vMerge') : null;

      if (vMergeEl) {
        const vMergeVal = getAttr(vMergeEl, 'val');
        if (vMergeVal === 'restart') {
          const p: CellPlacement = { tc, rowStart: rowIdx, rowSpan: 1, colStart: colIdx, colSpan };
          placements.push(p);
          for (let c = colIdx; c < colIdx + colSpan; c++) {
            activeVMerge.set(c, p);
          }
        } else {
          const owner = activeVMerge.get(colIdx);
          if (owner) {
            owner.rowSpan = Math.max(owner.rowSpan, rowIdx - owner.rowStart + 1);
          } else {
            placements.push({ tc, rowStart: rowIdx, rowSpan: 1, colStart: colIdx, colSpan });
          }
        }
      } else {
        for (let c = colIdx; c < colIdx + colSpan; c++) {
          activeVMerge.delete(c);
        }
        placements.push({ tc, rowStart: rowIdx, rowSpan: 1, colStart: colIdx, colSpan });
      }

      colIdx += colSpan;
    }

    const gridAfterEl = trPr ? firstDirectChild(trPr, 'gridAfter') : null;
    const gridAfter = gridAfterEl ? parseInt(getAttr(gridAfterEl, 'val') || '0', 10) || 0 : 0;
    totalCols = Math.max(totalCols, colIdx + gridAfter);
  });

  const totalRows = rows.length;
  let modified = false;

  for (const p of placements) {
    let tcPr = firstDirectChild(p.tc, 'tcPr');
    let tcBorders = tcPr ? firstDirectChild(tcPr, 'tcBorders') : null;

    const existingSides = new Set<string>();
    if (tcBorders) {
      for (const sideEl of directChildren(tcBorders)) {
        const ln = localNameOf(sideEl);
        if (ln === 'start') existingSides.add('left');
        else if (ln === 'end') existingSides.add('right');
        else existingSides.add(ln);
      }
    }

    const sidesToAdd: Array<['top' | 'bottom' | 'left' | 'right', BorderDef]> = [];
    if (visibleInsideH && p.rowStart > 0 && !existingSides.has('top')) {
      sidesToAdd.push(['top', visibleInsideH]);
    }
    if (visibleInsideH && p.rowStart + p.rowSpan < totalRows && !existingSides.has('bottom')) {
      sidesToAdd.push(['bottom', visibleInsideH]);
    }
    if (visibleInsideV && p.colStart > 0 && !existingSides.has('left')) {
      sidesToAdd.push(['left', visibleInsideV]);
    }
    if (visibleInsideV && p.colStart + p.colSpan < totalCols && !existingSides.has('right')) {
      sidesToAdd.push(['right', visibleInsideV]);
    }

    if (sidesToAdd.length > 0) {
      if (!tcPr) {
        tcPr = xmlDoc.createElementNS(W_NS, 'w:tcPr');
        p.tc.insertBefore(tcPr, p.tc.firstChild);
      }
      if (!tcBorders) {
        tcBorders = xmlDoc.createElementNS(W_NS, 'w:tcBorders');
        tcPr.appendChild(tcBorders);
      }
      for (const [side, def] of sidesToAdd) {
        tcBorders.appendChild(createBorderElement(xmlDoc, side, def));
      }
      modified = true;
    }
  }

  return modified;
}

/**
 * Sanitiza bordas existentes sem cor/espessura para evitar CSS inválido ("null").
 */
function sanitizeDocumentBorders(xmlDoc: Document): boolean {
  let modified = false;
  const all = Array.from(xmlDoc.getElementsByTagName('*'));
  for (const el of all) {
    const ln = localNameOf(el);
    if (ln === 'pBdr' || ln === 'tblBorders' || ln === 'tcBorders') {
      for (const side of directChildren(el)) {
        if (sanitizeBorderElement(side)) modified = true;
      }
    } else if (ln === 'bdr') {
      if (sanitizeBorderElement(el)) modified = true;
    }
  }
  return modified;
}

/**
 * Corrige APENAS <v:line> e linhas horizontais nativas do Word (<v:rect o:hr="t">),
 * sem tocar em imagens, textboxes ou outras formas VML.
 */
function normalizeVmlLinesOnly(xmlDoc: Document): boolean {
  let modified = false;
  const all = Array.from(xmlDoc.getElementsByTagName('*'));

  for (const el of all) {
    const ln = localNameOf(el);

    if (ln === 'rect') {
      const hr = (getAttr(el, 'hr') || '').toLowerCase();
      if (hr === 't' || hr === 'true') {
        const styleAttr = el.getAttribute('style') || '';
        if (/(?:^|;)\s*width\s*:\s*0(?:[a-z%]*)?\s*(?:;|$)/i.test(styleAttr)) {
          const hrpctRaw = parseFloat(getAttr(el, 'hrpct') || '1000');
          const widthPct = Number.isFinite(hrpctRaw) && hrpctRaw > 0 ? Math.min(100, hrpctRaw / 10) : 100;
          const fixedStyle = styleAttr.replace(/width\s*:\s*0(?:[a-z%]*)?/i, `width:${widthPct}%`);
          el.setAttribute('style', fixedStyle);
          if (!getAttr(el, 'fillcolor')) {
            el.setAttribute('fillcolor', '#000000');
          }
          modified = true;
        }
      }
      continue;
    }

    if (ln === 'line') {
      const strokedAttr = (getAttr(el, 'stroked') || '').toLowerCase();
      if (strokedAttr === 'f' || strokedAttr === 'false') continue;

      let strokeEl = firstDirectChild(el, 'stroke');
      const strokeOn = strokeEl ? (getAttr(strokeEl, 'on') || '').toLowerCase() : '';
      if (strokeOn === 'f' || strokeOn === 'false') continue;

      const rawColor =
        (strokeEl ? getAttr(strokeEl, 'color') : null) ||
        getAttr(el, 'strokecolor') ||
        '#000000';
      const rawWeight =
        (strokeEl ? getAttr(strokeEl, 'weight') : null) ||
        getAttr(el, 'strokeweight') ||
        '1pt';

      const color = normalizeColorHex(rawColor, '#000000');
      const weightPt = Math.max(0.75, normalizeVmlLengthToPt(rawWeight, 1));

      if (!strokeEl) {
        strokeEl = xmlDoc.createElementNS(V_NS, 'v:stroke');
        el.appendChild(strokeEl);
      }
      strokeEl.setAttribute('color', color === 'none' ? '#000000' : color);
      strokeEl.setAttribute('weight', `${weightPt.toFixed(2)}pt`);
      modified = true;
    }
  }

  return modified;
}

function extractPageBorders(xmlDoc: Document): PageBorderStyle | null {
  const all = Array.from(xmlDoc.getElementsByTagName('*'));
  const pgBorders = all.find((el) => localNameOf(el) === 'pgBorders');
  if (!pgBorders) return null;

  const parsed = parseBordersContainer(pgBorders);
  const top = borderDefToCss(parsed.top);
  const bottom = borderDefToCss(parsed.bottom);
  const left = borderDefToCss(parsed.left);
  const right = borderDefToCss(parsed.right);

  if (!top && !bottom && !left && !right) return null;

  const spaceVals = [parsed.top?.space, parsed.bottom?.space, parsed.left?.space, parsed.right?.space]
    .map((s) => (s ? parseInt(s, 10) : NaN))
    .filter((n) => Number.isFinite(n) && n > 0);
  const offsetPt = spaceVals.length > 0 ? Math.min(...spaceVals) : 24;

  return { top, bottom, left, right, offsetPt };
}

/**
 * Pré-processamento cirúrgico para pré-visualização no navegador:
 * - Não altera word/styles.xml;
 * - Não altera formas flutuantes DrawingML, imagens ou caixas de texto;
 * - Só regrava o XML se houver correção pontual de insideH/insideV, borda sem cor/sz ou <v:line>.
 */
export async function normalizeDocxForPreview(blob: Blob): Promise<NormalizedDocxPreviewResult> {
  try {
    const buffer = await blob.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const parser = new DOMParser();
    const serializer = new XMLSerializer();

    let stylesDoc: Document | null = null;
    const stylesStr = await zip.file('word/styles.xml')?.async('string');
    if (stylesStr) {
      stylesDoc = parser.parseFromString(stylesStr, 'application/xml');
    }

    const tableStyleBordersMap = buildTableStyleBordersMap(stylesDoc);
    let pageBorders: PageBorderStyle | null = null;
    let anyFileModified = false;

    const targetFiles = Object.keys(zip.files).filter((name) => CONTENT_XML_REGEX.test(name));
    for (const xmlPath of targetFiles) {
      const xmlStr = await zip.file(xmlPath)?.async('string');
      if (!xmlStr) continue;

      const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
      if (xmlDoc.getElementsByTagName('parsererror').length > 0) continue;

      let fileModified = false;

      const tables = Array.from(xmlDoc.getElementsByTagName('*')).filter((el) => localNameOf(el) === 'tbl');
      for (const tbl of tables) {
        if (resolveTableInnerBorders(xmlDoc, tbl, tableStyleBordersMap)) {
          fileModified = true;
        }
      }

      if (sanitizeDocumentBorders(xmlDoc)) {
        fileModified = true;
      }

      if (normalizeVmlLinesOnly(xmlDoc)) {
        fileModified = true;
      }

      if (xmlPath.toLowerCase() === 'word/document.xml') {
        pageBorders = extractPageBorders(xmlDoc);
      }

      if (fileModified) {
        zip.file(xmlPath, serializer.serializeToString(xmlDoc));
        anyFileModified = true;
      }
    }

    if (!anyFileModified) {
      return { blob, pageBorders };
    }

    const normalizedBlob = await zip.generateAsync({
      type: 'blob',
      mimeType: blob.type || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    return { blob: normalizedBlob, pageBorders };
  } catch (err) {
    console.warn('[docxPreviewEnhancer] Fallback para blob original:', err);
    return { blob, pageBorders: null };
  }
}

/**
 * Pós-processamento cirúrgico no DOM do iframe:
 * 1) Corrige apenas SVGs de <line> que ficaram com height="0" ou width="0" pelo getBBox();
 * 2) Corrige apenas tab leaders sublinhados/pontilhados (não mexe em tabs normais de espaçamento);
 * 3) Aplica bordas de página (<w:pgBorders>) quando presentes.
 */
export function enhanceRenderedDocxDom(doc: Document, pageBorders: PageBorderStyle | null): void {
  // 1. Corrige SVGs de <line> VML com height=0 ou width=0
  const lineEls = Array.from(doc.querySelectorAll('.docx-wrapper svg line'));
  for (const line of lineEls) {
    const svgEl = line.closest('svg') as SVGSVGElement | null;
    if (!svgEl) continue;

    svgEl.style.overflow = 'visible';

    const stroke = line.getAttribute('stroke');
    if (!stroke || stroke === 'null' || stroke === 'none') {
      line.setAttribute('stroke', '#000000');
    }
    const sw = line.getAttribute('stroke-width');
    if (!sw || sw === 'null') {
      line.setAttribute('stroke-width', '1pt');
    }

    const swNum = Math.max(1, parseFloat(line.getAttribute('stroke-width') || '1') || 1);
    try {
      const bb = (line as SVGLineElement).getBBox();
      const curW = parseFloat(svgEl.getAttribute('width') || '0') || 0;
      const curH = parseFloat(svgEl.getAttribute('height') || '0') || 0;
      const minW = Math.max(Math.ceil(bb.x + bb.width), Math.ceil(swNum + 2));
      const minH = Math.max(Math.ceil(bb.y + bb.height), Math.ceil(swNum + 2));
      if (curW < minW) svgEl.setAttribute('width', `${minW}`);
      if (curH < minH) svgEl.setAttribute('height', `${minH}`);
    } catch {
      // ignore getBBox errors on detached SVG
    }
  }

  // 2. Corrige SOMENTE tab leaders com linha (underline / dotted / dashed)
  const tabSpans = Array.from(doc.querySelectorAll<HTMLElement>('.docx-tab-stop'));
  for (const span of tabSpans) {
    const ownDeco = (span.style.textDecoration || '').toLowerCase();
    if (!ownDeco.includes('underline')) continue;

    const ws = span.style.wordSpacing;
    if (!ws || ws === 'normal') continue;
    const widthVal = parseFloat(ws);
    if (!Number.isFinite(widthVal) || widthVal <= 0) continue;

    const unitMatch = ws.match(/[a-z%]+$/i);
    const unit = unitMatch ? unitMatch[0] : 'pt';
    const ownDecoStyle = (span.style.textDecorationStyle || '').toLowerCase();

    let borderStyle = 'solid';
    if (ownDecoStyle.includes('dotted') || ownDeco.includes('dotted')) {
      borderStyle = 'dotted';
    } else if (ownDecoStyle.includes('dashed') || ownDeco.includes('dashed')) {
      borderStyle = 'dashed';
    }

    span.style.display = 'inline-block';
    span.style.width = `${widthVal}${unit}`;
    span.style.wordSpacing = 'normal';
    span.style.textDecoration = 'none';
    span.style.borderBottom = `0.75pt ${borderStyle} currentColor`;
    span.style.height = '0.85em';
    span.style.verticalAlign = 'baseline';
    span.innerHTML = '&nbsp;';
  }

  // 3. Aplica bordas de página (<w:pgBorders>) quando presentes
  if (pageBorders) {
    const sections = Array.from(doc.querySelectorAll<HTMLElement>('.docx-wrapper > section.docx'));
    const insetPt = Math.max(8, Math.min(48, pageBorders.offsetPt ?? 24));
    for (const sec of sections) {
      if (sec.querySelector('.docx-page-border-overlay')) continue;
      const overlay = doc.createElement('div');
      overlay.className = 'docx-page-border-overlay';
      overlay.style.position = 'absolute';
      overlay.style.pointerEvents = 'none';
      overlay.style.inset = `${insetPt}pt`;
      overlay.style.boxSizing = 'border-box';
      overlay.style.zIndex = '2';
      if (pageBorders.top) overlay.style.borderTop = pageBorders.top;
      if (pageBorders.bottom) overlay.style.borderBottom = pageBorders.bottom;
      if (pageBorders.left) overlay.style.borderLeft = pageBorders.left;
      if (pageBorders.right) overlay.style.borderRight = pageBorders.right;
      sec.appendChild(overlay);
    }
  }
}
