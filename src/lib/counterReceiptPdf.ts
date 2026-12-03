import { jsPDF } from 'jspdf';

export type PdfFontFamily = 'sans' | 'serif' | 'mono';

export interface PdfOverlayField {
  id: string;
  page: number; // 1-based
  xPct: number; // 0..1 from left
  yPct: number; // 0..1 from top
  widthPct: number; // 0..1
  heightPct: number; // 0..1
  /** Posição X/Y original do texto {{...}} (mantém o identificador oculto mesmo se o usuário arrastar o campo) */
  origXPct?: number;
  origYPct?: number;
  /** Largura da máscara branca (se omitida, usa widthPct). Evita cobrir linhas de tabela adjacentes. */
  maskWidthPct?: number;
  /** Vincula o overlay a um bloco de texto extraído automaticamente do PDF */
  sourceBlockKey?: string;
  text: string;
  fontSize: number;
  fontFamily?: PdfFontFamily;
  bold?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
  /** Espaçamento extra entre letras em pt (ex: 0.5, 1, 2) */
  letterSpacingPt?: number;
  /** Multiplicador de altura de linha (padrão 1.18) */
  lineHeight?: number;
  /** Transformação de caixa do texto */
  textTransform?: 'none' | 'uppercase' | 'lowercase';
  maskBackground?: boolean;
}

export interface PdfDetectedCell {
  id: string;
  rowIndex: number;
  colIndex: number;
  /** Rótulo exibido na interface (ex: 'ENDEREÇO' mesmo se o PDF não tiver rótulo impresso) */
  displayName: string;
  /** Rótulo real impresso no topo da célula no PDF (pode ser vazio) */
  label: string;
  labelFontSize?: number;
  origX0: number;
  origY0: number;
  origX1: number;
  origY1: number;
  widthPct: number;
  heightPt: number;
}

export interface PdfRecipientGridOverride {
  gridVersion?: number;
  enabled: boolean;
  page: number; // 1-based
  blockX0: number;
  blockY0: number;
  blockX1: number;
  blockY1: number;
  /** Altura de cada linha em pt (topo -> base) */
  rowHeightsPt: number[];
  /** Proporção de largura (%) de cada célula por linha (cada linha soma 100%) */
  rowColPcts: number[][];
  /** Rótulo impresso no topo de cada célula (preserva original) */
  cellLabels: string[][];
  /** Células originais detectadas no PDF (usadas para ocultar bordas antigas e realinhar campos) */
  origCells: PdfDetectedCell[];
  cornerRadiusPt?: number;
  strokeWidthPt?: number;
}

export interface CounterReceiptTemplate {
  id: string;
  name: string;
  subtitle: string;
  kind?: 'text' | 'docx' | 'pdf';
  body: string;
  docxFileName?: string;
  docxFileSize?: number;
  pdfFileName?: string;
  pdfFileSize?: number;
  pdfPageCount?: number;
  pdfAcroFields?: string[];
  pdfOverlays?: PdfOverlayField[];
  /** Fonte padrão para substituição no PDF ('auto' usa a detectada em cada bloco) */
  pdfFontFamily?: 'auto' | PdfFontFamily;
  /** Peso da fonte padrão no PDF ('auto' usa o detectado em cada bloco) */
  pdfFontWeight?: 'auto' | 'normal' | 'bold';
  /** Ajuste fino vertical global em pontos (+ sobe o texto, - desce o texto) */
  pdfVerticalOffsetPt?: number;
  /** Deslocamento vertical real (em pt) da linha horizontal abaixo da descrição do produto (+ sobe, - desce) */
  pdfProductLineOffsetPt?: number;
  /** Configuração personalizada de tamanho e proporção das células do bloco Destinatário */
  pdfRecipientGrid?: PdfRecipientGridOverride;
  detectedVariables?: string[];
  updatedAt: string;
}

export interface CounterReceiptData {
  receiptNumber: string; // Ex: REC-2026-0001 (controle interno)
  serialNumber9?: string; // Ex: 000.000.001 (9 dígitos)
  issueDate: string; // DD/MM/YYYY
  issueTime?: string; // HH:MM:SS
  random4R?: string; // 4 dígitos aleatórios ({{r}})
  random4One?: string; // 4 dígitos aleatórios ({{1}})
  random4Two?: string; // 4 dígitos aleatórios ({{2}})
  // Loja / Emitente
  storeName: string;
  storeCnpj: string;
  storeAddress: string;
  storeCityUf: string;
  storePhone: string;
  // Cliente
  customerName: string;
  customerDocument: string;
  customerAddress: string;
  customerNeighborhood: string;
  customerCep: string;
  customerCity: string;
  customerUf: string;
  customerPhone: string;
  // Produto / Veículo
  productCode?: string; // Ex: 001 (3 dígitos)
  productDescription: string;
  productColor: string;
  productSerial: string;
  quantity: number;
  unitValue: number;
  totalValue: number;
  ibptFederalPct?: number; // Ex: 13.45 (%)
  ibptStatePct?: number; // Ex: 18.00 (%)
  paymentMethod: string;
  notes: string;
  // Modelo utilizado
  templateName: string;
  renderedBody: string;
}

export function formatNineDigitSerial(seq: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seq) ? seq : 1));
  const padded = String(safe).padStart(9, '0').slice(-9);
  return `${padded.slice(0, 3)}.${padded.slice(3, 6)}.${padded.slice(6, 9)}`;
}

export function formatThreeDigitCode(code?: string): string {
  const clean = (code || '').trim();
  if (!clean) return '000';
  if (/^\d+$/.test(clean)) return clean.padStart(3, '0').slice(-3);
  return clean.slice(0, 3);
}

const USED_RANDOM4_STORAGE_KEY = 'dealflow_counter_receipt_used_random4_v1';

export function getUsedRandom4Codes(extraHistory?: Array<{ random4R?: string; random4One?: string; random4Two?: string }>): Set<string> {
  const used = new Set<string>();
  try {
    const raw = localStorage.getItem(USED_RANDOM4_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const code of parsed) {
          if (typeof code === 'string' && /^\d{4}$/.test(code)) {
            used.add(code);
          }
        }
      }
    }
  } catch {
    // ignore
  }
  if (Array.isArray(extraHistory)) {
    for (const item of extraHistory) {
      if (item?.random4R && /^\d{4}$/.test(item.random4R)) used.add(item.random4R);
      if (item?.random4One && /^\d{4}$/.test(item.random4One)) used.add(item.random4One);
      if (item?.random4Two && /^\d{4}$/.test(item.random4Two)) used.add(item.random4Two);
    }
  }
  return used;
}

export function registerUsedRandom4Codes(codes: Array<string | undefined>): void {
  const used = getUsedRandom4Codes();
  let changed = false;
  for (const c of codes) {
    if (c && /^\d{4}$/.test(c) && !used.has(c)) {
      used.add(c);
      changed = true;
    }
  }
  if (changed) {
    try {
      localStorage.setItem(USED_RANDOM4_STORAGE_KEY, JSON.stringify(Array.from(used)));
    } catch {
      // ignore
    }
  }
}

export function generateRandom4Digits(exclude?: Set<string>): string {
  const getRandInt = (max: number): number => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  };

  if (!exclude || exclude.size === 0) {
    return String(getRandInt(10000)).padStart(4, '0');
  }

  // Se ainda houver códigos disponíveis (0000..9999), garante 100% que NUNCA repete!
  if (exclude.size < 10000) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const candidate = String(getRandInt(10000)).padStart(4, '0');
      if (!exclude.has(candidate)) {
        return candidate;
      }
    }
    // Varredura determinística a partir de um offset aleatório se a tabela estiver quase cheia
    const start = getRandInt(10000);
    for (let i = 0; i < 10000; i++) {
      const candidate = String((start + i) % 10000).padStart(4, '0');
      if (!exclude.has(candidate)) {
        return candidate;
      }
    }
  }

  return String(getRandInt(10000)).padStart(4, '0');
}

export function generateUniqueRandom4Triple(
  extraHistory?: Array<{ random4R?: string; random4One?: string; random4Two?: string }>
): [string, string, string] {
  const used = getUsedRandom4Codes(extraHistory);
  const r = generateRandom4Digits(used);
  used.add(r);
  const one = generateRandom4Digits(used);
  used.add(one);
  const two = generateRandom4Digits(used);
  return [r, one, two];
}

export function formatCpfCnpj(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 14);
  if (!digits) return '';
  if (digits.length <= 11) {
    return digits
      .replace(/^(\d{3})(\d)/, '$1.$2')
      .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/^(\d{3})\.(\d{3})\.(\d{3})(\d{1,2})/, '$1.$2.$3-$4');
  }
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3/$4')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})(\d{1,2})/, '$1.$2.$3/$4-$5');
}

export function formatCep(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 8);
  if (!digits) return '';
  return digits.replace(/^(\d{5})(\d{1,3})/, '$1-$2');
}

export function formatPhoneBr(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 11);
  if (!digits) return '';
  if (digits.length <= 10) {
    return digits
      .replace(/^(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{4})(\d{1,4})$/, '$1-$2');
  }
  return digits
    .replace(/^(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d{1,4})$/, '$1-$2');
}

export function formatNineDigitSerialInput(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 9);
  if (!digits) return '';
  return digits
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3');
}

export function formatNineDigitSerialPadded(raw?: string, fallbackSeq = 1): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return formatNineDigitSerial(fallbackSeq);
  const padded = digits.padStart(9, '0').slice(-9);
  return `${padded.slice(0, 3)}.${padded.slice(3, 6)}.${padded.slice(6, 9)}`;
}

export function formatDateBrInput(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 8);
  if (!digits) return '';
  return digits
    .replace(/^(\d{2})(\d)/, '$1/$2')
    .replace(/^(\d{2})\/(\d{2})(\d)/, '$1/$2/$3');
}

export function formatTimeBrInput(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 6);
  if (!digits) return '';
  return digits
    .replace(/^(\d{2})(\d)/, '$1:$2')
    .replace(/^(\d{2}):(\d{2})(\d)/, '$1:$2:$3');
}

export const COUNTER_RECEIPT_VARIABLES: Array<{ token: string; label: string }> = [
  { token: '{{numero}}', label: 'Nº Série (000.000.001)' },
  { token: '{{emissao}}', label: 'Data Emissão' },
  { token: '{{emi_h}}', label: 'Horário Emissão' },
  { token: '{{cliente_nome}}', label: 'Nome do Cliente' },
  { token: '{{cliente_cpf}}', label: 'CPF / CNPJ' },
  { token: '{{endereco}}', label: 'Endereço' },
  { token: '{{bairro}}', label: 'Bairro' },
  { token: '{{cep}}', label: 'CEP' },
  { token: '{{municipio}}', label: 'Município' },
  { token: '{uf}', label: 'UF ({uf})' },
  { token: '{{cliente_telefone}}', label: 'Telefone Cliente' },
  { token: '{{codigo}}', label: 'Cód. Produto (000)' },
  { token: '{{descricao_produto}}', label: 'Descrição Produto' },
  { token: '{{produto_cor}}', label: 'Cor' },
  { token: '{{produto_motor_chassi}}', label: 'Nº Motor / Chassi' },
  { token: '{{q}}', label: 'Qtd ({{q}})' },
  { token: '{{valor_un}}', label: 'Valor Unitário' },
  { token: '{{v}}', label: 'Valor Total (R$)' },
  { token: '{{vp}}', label: 'Valor Total (sem R$)' },
  { token: '{{ibpt}}', label: 'Tributos IBPT (Completo)' },
  { token: '{{ibpt_simples}}', label: 'Tributos IBPT (Simples)' },
  { token: '{{tributos}}', label: 'Valor Tributos (R$)' },
  { token: '{{tributos_pct}}', label: '% Tributos' },
  { token: '{{r}}', label: 'Aleatório 4d ({{r}})' },
  { token: '{{1}}', label: 'Aleatório 4d ({{1}})' },
  { token: '{{2}}', label: 'Aleatório 4d ({{2}})' },
  { token: '{{forma_pagamento}}', label: 'Forma de Pagamento' },
  { token: '{{observacoes}}', label: 'Observações' },
  { token: '{{numero_recibo}}', label: 'Nº Recibo' },
  { token: '{{loja_nome}}', label: 'Nome da Loja' },
  { token: '{{loja_cnpj}}', label: 'CNPJ da Loja' },
  { token: '{{loja_endereco}}', label: 'Endereço da Loja' },
  { token: '{{canhoto}}', label: 'Texto Completo do Canhoto' },
];

export const DEFAULT_COUNTER_TEMPLATES: CounterReceiptTemplate[] = [
  {
    id: 'tpl-eletrica-padrao',
    name: 'Recibo de Balcão — Moto Elétrica',
    subtitle: 'Comprovante interno de venda e entrega de bicicleta/moto elétrica',
    updatedAt: new Date().toISOString(),
    body: `Pelo presente COMPROVANTE INTERNO DE VENDA DE BALCÃO nº {{numero_recibo}}, emitido em {{data_emissao}}, a empresa {{loja_nome}}, inscrita no CNPJ {{loja_cnpj}}, sediada em {{loja_endereco}}, declara ter recebido de {{cliente_nome}}, inscrito(a) no CPF/CNPJ {{cliente_documento}}, residente em {{cliente_endereco}} — {{cliente_cidade_uf}}, a importância total de R$ {{valor_total}} ({{forma_pagamento}}), referente à aquisição do bem abaixo descrito:

ITEM: {{produto_descricao}}
COR: {{produto_cor}} | Nº MOTOR / CHASSI: {{produto_motor_chassi}} | QTD: {{quantidade}}

CONDIÇÕES DE ENTREGA E GARANTIA:
1. O comprador declara ter conferido o veículo, carregador, bateria e acessórios no ato da retirada/entrega, recebendo-os em perfeito estado de funcionamento.
2. Observações adicionais: {{observacoes}}
3. Este documento tem finalidade exclusivamente administrativa e de comprovação interna de pagamento e entrega, não substituindo Nota Fiscal Eletrônica (NF-e).`,
  },
  {
    id: 'tpl-balcao-geral',
    name: 'Recibo de Balcão — Venda Geral',
    subtitle: 'Modelo administrativo editável para vendas de balcão e acessórios',
    updatedAt: new Date().toISOString(),
    body: `Recebemos de {{cliente_nome}} (CPF/CNPJ {{cliente_documento}}), telefone {{cliente_telefone}}, residente em {{cliente_endereco}} — {{cliente_cidade_uf}}, a quantia de R$ {{valor_total}} via {{forma_pagamento}}, referente a:

{{produto_descricao}} (Qtd: {{quantidade}} • Valor Unitário: R$ {{valor_unitario}}).
Identificação / Série: {{produto_motor_chassi}} | Cor: {{produto_cor}}.

Observações: {{observacoes}}

Emitido por {{loja_nome}} (CNPJ {{loja_cnpj}}) em {{data_emissao}}. Documento de controle interno de balcão (sem valor fiscal).`,
  },
];

export function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function buildCounterReceiptVariableMap(
  data: Omit<CounterReceiptData, 'renderedBody'>,
  customValues?: Record<string, string>
): Record<string, string> {
  const formattedCpfCnpj = formatCpfCnpj(data.customerDocument);
  const formattedCep = formatCep(data.customerCep);
  const formattedPhone = formatPhoneBr(data.customerPhone);
  const formattedUf = (data.customerUf || '').replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 2);
  const fullCustomerAddress = [data.customerAddress, data.customerNeighborhood, formattedCep ? `CEP ${formattedCep}` : '']
    .filter(Boolean)
    .join(' - ');
  const cityUf = [data.customerCity, formattedUf].filter(Boolean).join('/');

  const serial9 = formatNineDigitSerialPadded(data.serialNumber9, 1);
  const prodCode = formatThreeDigitCode(data.productCode);
  const unitValStr = formatBRL(data.unitValue || 0);
  const totalValStr = formatBRL(data.totalValue || 0);
  const fedPct = Number.isFinite(data.ibptFederalPct) ? Math.max(0, data.ibptFederalPct as number) : 13.45;
  const statePct = Number.isFinite(data.ibptStatePct) ? Math.max(0, data.ibptStatePct as number) : 18.0;
  const totalTaxPct = fedPct + statePct;
  const fedVal = (data.totalValue || 0) * (fedPct / 100);
  const stateVal = (data.totalValue || 0) * (statePct / 100);
  const totalTaxVal = fedVal + stateVal;
  const fedPctStr = `${formatBRL(fedPct)}%`;
  const statePctStr = `${formatBRL(statePct)}%`;
  const totalTaxPctStr = `${formatBRL(totalTaxPct)}%`;
  const fedValStr = formatBRL(fedVal);
  const stateValStr = formatBRL(stateVal);
  const totalTaxValStr = formatBRL(totalTaxVal);
  const ibptFullText = `Valor Aproximado dos Tributos: R$ ${totalTaxValStr} (${totalTaxPctStr}) - Federal: R$ ${fedValStr} (${fedPctStr}) | Estadual: R$ ${stateValStr} (${statePctStr}) - Fonte: IBPT`;
  const ibptSimpleText = `Valor Aproximado dos Tributos: R$ ${totalTaxValStr} (${totalTaxPctStr}) - Fonte: IBPT`;
  const qtyStr = String(data.quantity || 1);
  const issueTimeStr =
    data.issueTime?.trim() ||
    new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const canhotoAddressParts = [
    data.customerAddress?.trim(),
    data.customerNeighborhood?.trim(),
    [data.customerCity?.trim(), formattedUf].filter(Boolean).join('-'),
  ].filter(Boolean);
  const canhotoRecipient = [
    (data.customerName || '').trim().toUpperCase(),
    canhotoAddressParts.join(', ').toUpperCase(),
  ]
    .filter(Boolean)
    .join(' - ');
  const canhotoFullText = `RECEBEMOS DE ${(data.storeName || 'LIMA MOTORS SHINERAY MONTES CLAROS LTDA').toUpperCase()} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA ABAIXO. EMISSÃO: ${data.issueDate} VALOR TOTAL: R$ ${totalValStr} DESTINATÁRIO: ${canhotoRecipient || '—'}`;

  return {
    ...(customValues || {}),
    '{{canhoto}}': canhotoFullText,
    '{{texto_canhoto}}': canhotoFullText,
    '{{recebemos}}': canhotoFullText,
    '{{numero_recibo}}': data.receiptNumber,
    '{{numero}}': serial9,
    '{{data_emissao}}': data.issueDate,
    '{{emissao}}': data.issueDate,
    '{{emi_h}}': issueTimeStr,
    '{{r}}': data.random4R || generateRandom4Digits(),
    '{{1}}': data.random4One || generateRandom4Digits(),
    '{{2}}': data.random4Two || generateRandom4Digits(),
    '{{loja_nome}}': data.storeName,
    '{{loja_cnpj}}': data.storeCnpj,
    '{{loja_endereco}}': `${data.storeAddress} - ${data.storeCityUf}`,
    '{{loja_telefone}}': data.storePhone || '—',
    '{{cliente_nome}}': data.customerName || '—',
    '{{cliente_cpf}}': formattedCpfCnpj || '—',
    '{{cpf}}': formattedCpfCnpj || '—',
    '{{cliente_documento}}': formattedCpfCnpj || '—',
    '{{cliente_endereco}}': fullCustomerAddress || '—',
    '{{endereco}}': data.customerAddress || '—',
    '{{cliente_logradouro}}': data.customerAddress || '—',
    '{{bairro}}': data.customerNeighborhood || '—',
    '{{cliente_bairro}}': data.customerNeighborhood || '—',
    '{{cep}}': formattedCep || '—',
    '{cep}': formattedCep || '—',
    '{{cliente_cep}}': formattedCep || '—',
    '{{municipio}}': data.customerCity || '—',
    '{{cliente_cidade}}': data.customerCity || '—',
    '{uf}': formattedUf,
    '{{uf}}': formattedUf,
    '{{cliente_uf}}': formattedUf || '—',
    '{{cliente_cidade_uf}}': cityUf || '—',
    '{{cliente_telefone}}': formattedPhone || '—',
    '{{codigo}}': prodCode,
    '{{descricao_produto}}': data.productDescription || '—',
    '{{produto_descricao}}': data.productDescription || '—',
    '{{produto_cor}}': data.productColor || '—',
    '{{produto_motor_chassi}}': data.productSerial || '—',
    '{{q}}': qtyStr,
    '{{quantidade}}': qtyStr,
    '{{valor_un}}': unitValStr,
    '{vu}': unitValStr,
    '{{valor_unitario}}': unitValStr,
    '{{v}}': `R$ ${totalValStr}`,
    '{{vp}}': totalValStr,
    '{{vr}}': totalValStr,
    '{{valor}}': totalValStr,
    '{vl}': totalValStr,
    '{{valor_total}}': totalValStr,
    '{{ibpt}}': ibptFullText,
    '{{ibpt_simples}}': ibptSimpleText,
    '{{tributos}}': `R$ ${totalTaxValStr}`,
    '{{valor_tributos}}': `R$ ${totalTaxValStr}`,
    '{{tributos_valor}}': totalTaxValStr,
    '{{tributos_pct}}': totalTaxPctStr,
    '{{tributos_federal}}': `R$ ${fedValStr}`,
    '{{tributos_estadual}}': `R$ ${stateValStr}`,
    '{{forma_pagamento}}': data.paymentMethod || '—',
    '{{observacoes}}': data.notes?.trim() || 'Sem observações adicionais.',
  };
}

export function resolveCounterReceiptBody(
  templateBody: string,
  data: Omit<CounterReceiptData, 'renderedBody'>
): string {
  const map = buildCounterReceiptVariableMap(data);
  let out = templateBody;
  for (const [token, val] of Object.entries(map)) {
    out = out.split(token).join(val);
  }
  return out;
}

export function buildNfeDocumentName(customerName?: string | null): string {
  const rawFirst = (customerName || 'Cliente').trim().split(/\s+/)[0] || 'Cliente';
  const cleanFirst = rawFirst
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return `NFe ${cleanFirst || 'Cliente'}`;
}

export function generateCounterReceiptPdf(data: CounterReceiptData): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const m = 14;
  const W = pageW - m * 2;
  let y = 14;

  // Cabeçalho
  doc.setFillColor(24, 24, 27);
  doc.roundedRect(m, y, W, 24, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('RECIBO / COMPROVANTE DE BALCÃO', m + 5, y + 8.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(data.storeName, m + 5, y + 14.5);
  doc.setFontSize(7.5);
  doc.setTextColor(212, 212, 216);
  doc.text(`CNPJ: ${data.storeCnpj}  •  ${data.storeAddress} — ${data.storeCityUf}`, m + 5, y + 19.5);

  // Badge número do recibo
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(pageW - m - 48, y + 4, 44, 16, 1.5, 1.5, 'F');
  doc.setTextColor(24, 24, 27);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('PROTOCOLO INTERNO', pageW - m - 26, y + 9, { align: 'center' });
  doc.setFontSize(10.5);
  doc.text(data.receiptNumber, pageW - m - 26, y + 14.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text(`Emissão: ${data.issueDate}`, pageW - m - 26, y + 18.5, { align: 'center' });

  y += 28;

  // Aviso claro não fiscal
  doc.setFillColor(254, 243, 199);
  doc.setDrawColor(217, 119, 6);
  doc.setLineWidth(0.3);
  doc.roundedRect(m, y, W, 7, 1.2, 1.2, 'FD');
  doc.setTextColor(146, 64, 14);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text(
    'COMPROVANTE ADMINISTRATIVO DE BALCÃO — SEM VALOR FISCAL (NÃO SUBSTITUI NF-e)',
    pageW / 2,
    y + 4.6,
    { align: 'center' }
  );
  y += 11;

  // Bloco Cliente
  doc.setDrawColor(212, 212, 216);
  doc.setFillColor(250, 250, 250);
  doc.roundedRect(m, y, W, 28, 1.5, 1.5, 'FD');
  doc.setTextColor(82, 82, 91);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('DADOS DO CLIENTE', m + 4, y + 5.5);

  doc.setTextColor(24, 24, 27);
  doc.setFontSize(9);
  doc.text(`Nome: ${data.customerName || '—'}`, m + 4, y + 11.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`CPF / CNPJ: ${data.customerDocument || '—'}`, m + 4, y + 17);
  doc.text(`Telefone: ${data.customerPhone || '—'}`, m + 95, y + 17);
  const fullAddr = [data.customerAddress, data.customerNeighborhood, data.customerCity, data.customerUf, data.customerCep]
    .filter(Boolean)
    .join(' - ');
  doc.text(`Endereço: ${fullAddr || '—'}`, m + 4, y + 22.5, { maxWidth: W - 8 });
  y += 33;

  // Bloco Item / Pagamento
  doc.setFillColor(250, 250, 250);
  doc.roundedRect(m, y, W, 30, 1.5, 1.5, 'FD');
  doc.setTextColor(82, 82, 91);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('ITEM E CONDIÇÕES DE PAGAMENTO', m + 4, y + 5.5);

  doc.setTextColor(24, 24, 27);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(data.productDescription || '—', m + 4, y + 11.5, { maxWidth: W - 8 });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Cor: ${data.productColor || '—'}`, m + 4, y + 17.5);
  doc.text(`Nº Motor / Chassi: ${data.productSerial || '—'}`, m + 65, y + 17.5);
  doc.text(`Qtd: ${data.quantity}`, m + 150, y + 17.5);

  doc.text(`Pagamento: ${data.paymentMethod || '—'}`, m + 4, y + 24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`TOTAL: R$ ${formatBRL(data.totalValue)}`, pageW - m - 4, y + 24, { align: 'right' });
  y += 36;

  // Corpo do Modelo Editável
  doc.setTextColor(82, 82, 91);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text(`DECLARAÇÃO E TERMOS (${data.templateName.toUpperCase()})`, m, y);
  y += 5;

  doc.setTextColor(24, 24, 27);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const bodyLines = doc.splitTextToSize(data.renderedBody, W);
  const maxBodyY = pageH - 52;
  for (const line of bodyLines) {
    if (y > maxBodyY) break;
    doc.text(line, m, y);
    y += 4.8;
  }

  // Assinaturas
  const sigY = pageH - 34;
  doc.setDrawColor(63, 63, 70);
  doc.setLineWidth(0.35);
  doc.line(m + 4, sigY, m + 78, sigY);
  doc.line(pageW - m - 78, sigY, pageW - m - 4, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(24, 24, 27);
  doc.text(data.storeName, m + 41, sigY + 4.5, { align: 'center', maxWidth: 74 });
  doc.text(data.customerName || 'Cliente / Comprador', pageW - m - 41, sigY + 4.5, { align: 'center', maxWidth: 74 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(113, 113, 122);
  doc.text(`CNPJ: ${data.storeCnpj}`, m + 41, sigY + 9, { align: 'center' });
  doc.text(`CPF/CNPJ: ${data.customerDocument || '—'}`, pageW - m - 41, sigY + 9, { align: 'center' });

  // Rodapé
  doc.setFontSize(7);
  doc.setTextColor(113, 113, 122);
  doc.text(
    `Impresso em ${new Date().toLocaleString('pt-BR')} • Controle Interno ${data.receiptNumber} • Documento Administrativo Sem Valor Fiscal`,
    pageW / 2,
    pageH - 10,
    { align: 'center' }
  );

  const nfeDocName = buildNfeDocumentName(data.customerName);
  doc.setProperties({ title: nfeDocName });
  doc.save(`${nfeDocName}.pdf`);
}
