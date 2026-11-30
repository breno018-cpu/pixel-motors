/**
 * Leitor Automático (OCR + PDF) e Conciliador Financeiro de Comprovantes
 *
 * Lê fotos/prints (PNG/JPG/WEBP) e PDFs de comprovantes bancários brasileiros
 * (PIX, TED, Cartão/Maquininha, Financiamento, Consórcio, Recibo em Dinheiro),
 * detecta automaticamente o valor pago e a forma de pagamento, e confere
 * se os comprovantes anexados justificam o PIX e o restante do valor da venda.
 */

import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export type ReceiptPaymentMethod =
  | 'pix'
  | 'cartao'
  | 'financiamento'
  | 'ted'
  | 'dinheiro'
  | 'consorcio'
  | 'outro';

export const RECEIPT_METHOD_LABELS: Record<ReceiptPaymentMethod, string> = {
  pix: 'PIX',
  cartao: 'Cartão',
  financiamento: 'Financiamento',
  ted: 'TED / Depósito',
  dinheiro: 'Dinheiro',
  consorcio: 'Consórcio',
  outro: 'Outro',
};

export interface ReceiptOcrResult {
  amount: number | null;
  method: ReceiptPaymentMethod;
  confidence: 'high' | 'medium' | 'low';
  allAmounts: number[];
  rawExcerpt: string;
}

export interface SalePaymentBreakdown {
  total: number;
  pix: number;
  dinheiro: number;
  cartao: number;
  financiamento: number;
  carta_credito: number;
  banco?: string | null;
}

export interface ReceiptLikeForReconciliation {
  id: string;
  name: string;
  detected_amount?: number | null;
  detected_method?: ReceiptPaymentMethod;
  ocr_status?: 'pending' | 'reading' | 'done' | 'failed';
}

export interface MethodReconciliationRow {
  key: 'pix' | 'cartao' | 'financiamento' | 'consorcio' | 'dinheiro';
  label: string;
  expected: number;
  proven: number;
  diff: number; // proven - expected
  status: 'ok' | 'missing' | 'excess';
}

export interface SaleReconciliationSummary {
  expectedTotal: number;
  expectedPix: number;
  expectedOthers: number;
  provenTotal: number;
  provenPix: number;
  provenOthers: number;
  missingTotal: number;
  missingPix: number;
  missingOthers: number;
  unscannedCount: number;
  unreadAmountCount: number;
  overallStatus: 'justified' | 'partial' | 'missing' | 'unscanned';
  rows: MethodReconciliationRow[];
}

const TOLERANCE_BRL = 1.0;

/**
 * Converte string monetária brasileira (ex: "1.234,56" ou "2500,00") para número
 */
function parseBrazilianMoney(raw: string): number | null {
  if (!raw) return null;
  // Remove espaços internos comuns de OCR (ex: "1 500,00" -> "1500,00")
  const cleaned = raw
    .replace(/[R$S\s]/gi, '')
    .replace(/[^\d.,]/g, '')
    .trim();

  if (!cleaned) return null;

  // Formato padrão BR com centavos: 1.234,56 ou 1234,56
  if (/^\d{1,3}(\.\d{3})*,\d{2}$/.test(cleaned) || /^\d+,\d{2}$/.test(cleaned)) {
    const num = parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
  }

  // Formato com ponto decimal (alguns apps/OCR trocam vírgula por ponto): 1234.56
  if (/^\d+\.\d{2}$/.test(cleaned)) {
    const num = parseFloat(cleaned);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
  }

  // Formato inteiro com milhar após R$ (ex: R$ 1.500)
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    const num = parseFloat(cleaned.replace(/\./g, ''));
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  return null;
}

/**
 * Detecta a forma de pagamento com base no texto extraído do comprovante
 */
function detectPaymentMethodFromText(text: string): ReceiptPaymentMethod {
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // PIX tem sinais muito claros (E2E, chave pix, comprovante pix, bacen)
  if (
    /\bpix\b/.test(lower) ||
    /chave\s+pix/.test(lower) ||
    /id\s+da\s+transacao/.test(lower) ||
    /\be\d{8}\d{12}[a-z0-9]{11}\b/i.test(lower) ||
    /transferencia\s+enviada\s+pelo\s+pix/.test(lower)
  ) {
    return 'pix';
  }

  // Cartão / Maquininha
  if (
    /\b(credito|debito|maquininha|mastercard|visa|elo|amex|hipercard|cielo|stone|pagbank|pagseguro|getnet|rede|sumup|infinitepay|ton|nsu|cv|parcela(?:s|do)?|a\s+vista\s+no\s+cartao)\b/.test(
      lower
    )
  ) {
    return 'cartao';
  }

  // Financiamento bancário
  if (
    /\b(financiamento|financiado|alienacao|fiduciaria|ccb|cedula\s+de\s+credito|bv\s+financeira|banco\s+pan|omni|santander\s+financiamentos|bradesco\s+financiamentos|itau\s+veiculos|safra\s+financeira|contrato\s+de\s+credito)\b/.test(
      lower
    )
  ) {
    return 'financiamento';
  }

  // Consórcio / Carta de crédito
  if (/\b(consorcio|carta\s+de\s+credito|contemplad[ao]|administradora\s+de\s+consorcio)\b/.test(lower)) {
    return 'consorcio';
  }

  // TED / DOC / Depósito
  if (/\b(ted|doc|deposito|transferencia\s+entre\s+contas|transferencia\s+bancaria|boleto)\b/.test(lower)) {
    return 'ted';
  }

  // Dinheiro / Recibo em espécie
  if (/\b(dinheiro|especie|recibo\s+de\s+caixa|pagamento\s+em\s+especie)\b/.test(lower)) {
    return 'dinheiro';
  }

  return 'outro';
}

/**
 * Normaliza espaçamento quebrado comum em PDFs bancários (ex: "1 . 500 , 00" -> "1.500,00", "R $ 500,00" -> "R$ 500,00")
 */
function normalizePdfAndOcrText(rawText: string): string {
  return (rawText || '')
    .replace(/\r/g, '\n')
    .replace(/R\s+\$/gi, 'R$')
    // Junta dígitos separados apenas por espaço ao redor de ponto/vírgula decimal: "1 . 500 , 00" -> "1.500,00"
    .replace(/(\d)\s*,\s*(\d{2})\b/g, '$1,$2')
    .replace(/(\d)\s*\.\s*(\d{3})\b/g, '$1.$2')
    // Junta "R$\n1.500,00" na mesma linha
    .replace(/(R\s?[$S5]|BRL)\s*\n+\s*([\d])/gi, '$1 $2');
}

/**
 * Analisa texto extraído de um comprovante brasileiro e encontra o valor principal e forma de pagamento
 */
export function parseBrazilianReceiptText(rawText: string): ReceiptOcrResult {
  const text = normalizePdfAndOcrText(rawText);
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const method = detectPaymentMethodFromText(text);

  const positiveLabels =
    /(valor\s*(?:pago|total|da\s*transfer[eê]ncia|do\s*pix|transferido|enviado|recebido|l[ií]quido|da\s*compra|da\s*venda|financiado|da\s*opera[cç][aã]o)?|total\s*(?:pago|geral|a\s*pagar)|quantia|voc[eê]\s*(?:enviou|pagou|transferiu))/i;
  const negativeLabels =
    /(saldo|limite|tarifa|taxa|juros|multa|desconto|troco|iof|cet|parcela\s+de|mensal|anual)/i;

  // Regex que captura valores BRL (com ou sem R$, tolerando RS / R5 de OCR)
  const moneyWithCurrencyRe = /(?:R\s?[$S5]|BRL)\s*([\d]{1,3}(?:[.\s]\d{3})*,\d{2}|\d+,\d{2}|\d{1,3}(?:\.\d{3})+)/gi;
  const plainMoneyRe = /\b(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})\b/g;

  interface Candidate {
    value: number;
    score: number;
  }

  const candidates: Candidate[] = [];
  const allAmountsSet = new Set<number>();

  lines.forEach((line, idx) => {
    const prevLine = idx > 0 ? lines[idx - 1] : '';
    const context = `${prevLine} ${line}`;
    const hasPositive = positiveLabels.test(context);
    const hasNegative = negativeLabels.test(line);

    // 1. Valores com "R$"
    let match: RegExpExecArray | null;
    moneyWithCurrencyRe.lastIndex = 0;
    while ((match = moneyWithCurrencyRe.exec(line)) !== null) {
      const val = parseBrazilianMoney(match[1]);
      if (val !== null && val >= 1 && val <= 500000) {
        allAmountsSet.add(val);
        let score = 40;
        if (hasPositive) score += 45;
        if (hasNegative) score -= 35;
        // Comprovantes costumam mostrar o valor principal no topo/meio
        if (idx < Math.max(12, Math.floor(lines.length * 0.55))) score += 10;
        // Valores de motos/entradas geralmente >= R$ 50
        if (val >= 50) score += 8;
        candidates.push({ value: val, score });
      }
    }

    // 2. Valores sem "R$", mas com vírgula decimal (ex: "2.500,00")
    plainMoneyRe.lastIndex = 0;
    while ((match = plainMoneyRe.exec(line)) !== null) {
      const val = parseBrazilianMoney(match[1]);
      if (val !== null && val >= 10 && val <= 500000) {
        allAmountsSet.add(val);
        let score = 18;
        if (hasPositive) score += 45;
        if (hasNegative) score -= 35;
        if (idx < Math.max(10, Math.floor(lines.length * 0.45))) score += 6;
        if (val >= 50) score += 6;
        candidates.push({ value: val, score });
      }
    }
  });

  // Ordena por maior pontuação; em caso de empate, prefere o maior valor
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.value - a.value;
  });

  const best = candidates[0];
  const allAmounts = Array.from(allAmountsSet).sort((a, b) => b - a);

  let confidence: 'high' | 'medium' | 'low' = 'low';
  if (best) {
    if (best.score >= 75) confidence = 'high';
    else if (best.score >= 40) confidence = 'medium';
    else confidence = 'low';
  }

  return {
    amount: best ? best.value : null,
    method,
    confidence,
    allAmounts,
    rawExcerpt: lines.slice(0, 8).join(' • ').slice(0, 220),
  };
}

/**
 * Pré-processa imagem para melhorar drasticamente o OCR em prints de celular
 * (inclusive prints em modo escuro do Nubank, Inter, Itaú, Bradesco, Santander)
 */
async function preprocessImageForOcr(blob: Blob): Promise<Blob | HTMLCanvasElement> {
  if (typeof document === 'undefined') return blob;

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objectUrl;
    });

    // Redimensiona mantendo boa nitidez (largura mínima 1000px para prints pequenos, máxima 1800px)
    const maxDim = 1800;
    const minDim = 1000;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    } else if (width < minDim && height < minDim) {
      const ratio = Math.min(2, minDim / Math.max(width, 1));
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;

    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    // Calcula luminância média para detectar print em modo escuro (dark mode)
    let lumSum = 0;
    let sampleCount = 0;
    for (let i = 0; i < data.length; i += 16) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      lumSum += lum;
      sampleCount++;
    }
    const avgLum = sampleCount > 0 ? lumSum / sampleCount : 200;
    const isDarkMode = avgLum < 115;

    // Converte para escala de cinza com aumento de contraste (e inverte se for dark mode)
    for (let i = 0; i < data.length; i += 4) {
      let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (isDarkMode) gray = 255 - gray;
      // Contraste suave para destacar números
      const contrasted = Math.min(255, Math.max(0, (gray - 128) * 1.35 + 128));
      data[i] = contrasted;
      data[i + 1] = contrasted;
      data[i + 2] = contrasted;
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  } catch {
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Extrai texto de um PDF de comprovante preservando ordem visual (Y decrescente, X crescente)
 * e com fallback automático para OCR (Tesseract.js) caso a camada de texto não traga valor monetário.
 */
async function extractReceiptDataFromPdfBuffer(arrayBuffer: ArrayBuffer): Promise<ReceiptOcrResult> {
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  try {
    const pdf = await loadingTask.promise;
    const pageTexts: string[] = [];
    const maxPages = Math.min(pdf.numPages, 3);

    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();

      type PdfTextItem = { str: string; x: number; y: number; width: number };
      const entries: PdfTextItem[] = [];

      for (const rawItem of textContent.items as Array<{
        str?: string;
        transform?: number[];
        width?: number;
      }>) {
        const str = typeof rawItem?.str === 'string' ? rawItem.str : '';
        if (!str.trim()) continue;
        const t = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
        entries.push({
          str,
          x: Number(t[4]) || 0,
          y: Number(t[5]) || 0,
          width: Number(rawItem.width) || 0,
        });
      }

      // Ordena visualmente: de cima para baixo (Y decrescente) e esquerda para direita (X crescente)
      entries.sort((a, b) => b.y - a.y || a.x - b.x);

      const groupedLines: PdfTextItem[][] = [];
      for (const entry of entries) {
        const lastLine = groupedLines[groupedLines.length - 1];
        if (lastLine && Math.abs(lastLine[0].y - entry.y) <= 4.5) {
          lastLine.push(entry);
        } else {
          groupedLines.push([entry]);
        }
      }

      const formattedLines = groupedLines.map((line) => {
        line.sort((a, b) => a.x - b.x);
        let out = '';
        for (let i = 0; i < line.length; i++) {
          const cur = line[i];
          if (i === 0) {
            out = cur.str;
          } else {
            const prev = line[i - 1];
            const gap = cur.x - (prev.x + prev.width);
            // Só insere espaço se houver folga real entre os blocos de texto
            out += gap > 1.5 ? ` ${cur.str}` : cur.str;
          }
        }
        return out.replace(/\s+/g, ' ').trim();
      });

      pageTexts.push(formattedLines.join('\n'));
    }

    const nativeText = pageTexts.join('\n').trim();
    const nativeParsed = parseBrazilianReceiptText(nativeText);

    // Se já encontramos o valor pela camada de texto nativa, retorna imediatamente!
    if (nativeParsed.amount !== null) {
      return nativeParsed;
    }

    // Fallback OCR: muitos PDFs de bancos (Nubank, Inter, Caixa, Itaú) renderizam valores como vetor/imagem
    if (typeof document !== 'undefined' && pdf.numPages >= 1) {
      const ocrPagesText: string[] = [];
      const ocrMaxPages = Math.min(pdf.numPages, 2);
      const { recognize } = await import('tesseract.js');

      for (let p = 1; p <= ocrMaxPages; p++) {
        const page = await pdf.getPage(p);
        const viewport = page.getViewport({ scale: 2.4 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        // Fundo branco sólido (evita transparência virar preto no OCR)
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport, canvas } as never).promise;
        const ocrRes = await recognize(canvas, 'por');
        const pageOcrText = (ocrRes?.data?.text || '').trim();
        if (pageOcrText) {
          ocrPagesText.push(pageOcrText);
          const partialParsed = parseBrazilianReceiptText(`${nativeText}\n${ocrPagesText.join('\n')}`);
          if (partialParsed.amount !== null) {
            return partialParsed;
          }
        }
      }

      if (ocrPagesText.length > 0) {
        return parseBrazilianReceiptText(`${nativeText}\n${ocrPagesText.join('\n')}`);
      }
    }

    return nativeParsed;
  } finally {
    await loadingTask.destroy?.().catch(() => {});
  }
}

/**
 * Detecta se um ArrayBuffer começa com a assinatura mágica "%PDF-"
 */
function hasPdfMagicHeader(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 5) return false;
  const bytes = new Uint8Array(buffer, 0, 5);
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d    // -
  );
}

/**
 * Lê automaticamente um arquivo (File) de comprovante (Imagem ou PDF)
 */
export async function extractReceiptDataFromFile(file: File): Promise<ReceiptOcrResult> {
  const fileName = (file.name || '').toLowerCase();
  const fileType = (file.type || '').toLowerCase();

  try {
    const buffer = await file.arrayBuffer();
    const isPdf =
      fileType.includes('pdf') ||
      fileName.endsWith('.pdf') ||
      hasPdfMagicHeader(buffer);

    if (isPdf) {
      return await extractReceiptDataFromPdfBuffer(buffer);
    }

    if (fileType.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(fileName) || !fileType) {
      const processed = await preprocessImageForOcr(file);
      const { recognize } = await import('tesseract.js');
      const ocrRes = await recognize(processed, 'por');
      const text = (ocrRes?.data?.text || '').trim();
      return parseBrazilianReceiptText(text);
    }
  } catch (err) {
    console.warn('[receiptOcrParser] Falha ao ler comprovante:', err);
  }

  return {
    amount: null,
    method: 'outro',
    confidence: 'low',
    allAmounts: [],
    rawExcerpt: '',
  };
}

/**
 * Lê automaticamente um comprovante já salvo por URL pública ou base64 (data URL)
 */
export async function extractReceiptDataFromUrl(
  url: string,
  fileName = 'comprovante',
  mimeType = ''
): Promise<ReceiptOcrResult> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const resolvedType = mimeType || blob.type || '';
    const file = new File([blob], fileName, { type: resolvedType });
    return await extractReceiptDataFromFile(file);
  } catch (err) {
    console.warn('[receiptOcrParser] Falha ao baixar/ler comprovante da URL:', err);
    return {
      amount: null,
      method: 'outro',
      confidence: 'low',
      allAmounts: [],
      rawExcerpt: '',
    };
  }
}

/**
 * Confere se os comprovantes anexados justificam o valor de PIX e todo o restante da venda
 */
export function reconcileSaleReceipts(
  breakdown: SalePaymentBreakdown,
  receipts: ReceiptLikeForReconciliation[]
): SaleReconciliationSummary {
  const expectedPix = Math.max(0, Number(breakdown.pix) || 0);
  const expectedCartao = Math.max(0, Number(breakdown.cartao) || 0);
  const expectedFinanciamento = Math.max(0, Number(breakdown.financiamento) || 0);
  const expectedConsorcio = Math.max(0, Number(breakdown.carta_credito) || 0);
  const expectedDinheiro = Math.max(0, Number(breakdown.dinheiro) || 0);

  const sumMethods =
    expectedPix + expectedCartao + expectedFinanciamento + expectedConsorcio + expectedDinheiro;
  const expectedTotal = Math.max(Number(breakdown.total) || 0, sumMethods);
  const expectedOthers = Math.max(0, expectedTotal - expectedPix);

  let provenPix = 0;
  let provenCartao = 0;
  let provenFinanciamento = 0;
  let provenConsorcio = 0;
  let provenDinheiro = 0;
  let provenOtherUnclassified = 0;

  let unscannedCount = 0;
  let unreadAmountCount = 0;

  for (const r of receipts) {
    if (!r.ocr_status || r.ocr_status === 'pending') {
      if (r.detected_amount === undefined || r.detected_amount === null) {
        unscannedCount++;
        continue;
      }
    }

    const amount = typeof r.detected_amount === 'number' && r.detected_amount > 0 ? r.detected_amount : null;
    if (amount === null) {
      if (r.ocr_status === 'done' || r.ocr_status === 'failed') {
        unreadAmountCount++;
      }
      continue;
    }

    const method = r.detected_method || 'outro';
    if (method === 'pix' || method === 'ted') {
      provenPix += amount;
    } else if (method === 'cartao') {
      provenCartao += amount;
    } else if (method === 'financiamento') {
      provenFinanciamento += amount;
    } else if (method === 'consorcio') {
      provenConsorcio += amount;
    } else if (method === 'dinheiro') {
      provenDinheiro += amount;
    } else {
      // Se a venda só tem PIX e o OCR não identificou a palavra "PIX", conta no total geral
      provenOtherUnclassified += amount;
    }
  }

  // Se não há PIX classificado mas a venda é 100% PIX (ou só falta PIX), ajuda a alocar "outro"
  let effectiveProvenPix = provenPix;
  let remainingUnclassified = provenOtherUnclassified;
  if (expectedPix > 0 && effectiveProvenPix < expectedPix && remainingUnclassified > 0) {
    const needed = expectedPix - effectiveProvenPix;
    const allocated = Math.min(needed, remainingUnclassified);
    effectiveProvenPix += allocated;
    remainingUnclassified -= allocated;
  }

  const provenTotal =
    provenPix +
    provenCartao +
    provenFinanciamento +
    provenConsorcio +
    provenDinheiro +
    provenOtherUnclassified;
  const provenOthers = Math.max(0, provenTotal - effectiveProvenPix);

  const missingPix = Math.max(0, expectedPix - effectiveProvenPix);
  const missingTotal = Math.max(0, expectedTotal - provenTotal);
  const missingOthers = Math.max(0, expectedOthers - provenOthers);

  const buildRow = (
    key: MethodReconciliationRow['key'],
    label: string,
    expected: number,
    proven: number
  ): MethodReconciliationRow => {
    const diff = Math.round((proven - expected) * 100) / 100;
    let status: 'ok' | 'missing' | 'excess' = 'ok';
    if (diff < -TOLERANCE_BRL) status = 'missing';
    else if (diff > TOLERANCE_BRL) status = 'excess';
    return { key, label, expected, proven, diff, status };
  };

  const rows: MethodReconciliationRow[] = [];
  if (expectedPix > 0 || effectiveProvenPix > 0) {
    rows.push(buildRow('pix', 'PIX / Transferência', expectedPix, effectiveProvenPix));
  }
  if (expectedCartao > 0 || provenCartao > 0) {
    rows.push(buildRow('cartao', 'Cartão', expectedCartao, provenCartao));
  }
  if (expectedFinanciamento > 0 || provenFinanciamento > 0) {
    rows.push(
      buildRow(
        'financiamento',
        breakdown.banco ? `Financiamento (${breakdown.banco})` : 'Financiamento',
        expectedFinanciamento,
        provenFinanciamento
      )
    );
  }
  if (expectedConsorcio > 0 || provenConsorcio > 0) {
    rows.push(buildRow('consorcio', 'Consórcio / Carta', expectedConsorcio, provenConsorcio));
  }
  if (expectedDinheiro > 0 || provenDinheiro > 0) {
    rows.push(buildRow('dinheiro', 'Dinheiro / Caixa', expectedDinheiro, provenDinheiro));
  }

  let overallStatus: SaleReconciliationSummary['overallStatus'] = 'missing';
  if (receipts.length === 0) {
    overallStatus = 'missing';
  } else if (provenTotal === 0 && unscannedCount > 0) {
    overallStatus = 'unscanned';
  } else if (missingTotal <= TOLERANCE_BRL && missingPix <= TOLERANCE_BRL && expectedTotal > 0) {
    overallStatus = 'justified';
  } else {
    overallStatus = 'partial';
  }

  return {
    expectedTotal,
    expectedPix,
    expectedOthers,
    provenTotal: Math.round(provenTotal * 100) / 100,
    provenPix: Math.round(effectiveProvenPix * 100) / 100,
    provenOthers: Math.round(provenOthers * 100) / 100,
    missingTotal: Math.round(missingTotal * 100) / 100,
    missingPix: Math.round(missingPix * 100) / 100,
    missingOthers: Math.round(missingOthers * 100) / 100,
    unscannedCount,
    unreadAmountCount,
    overallStatus,
    rows,
  };
}
