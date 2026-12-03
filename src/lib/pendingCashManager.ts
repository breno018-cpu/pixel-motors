import { supabase } from '@/integrations/supabase/client';
import type { ConsolidatedSaleItem } from '@/hooks/useConsolidatedSales';
import { getStoreDisplayName } from '@/lib/storeResolution';
import { resolveStoreToKey } from '@/contexts/DealershipScopeContext';

export type PendingCashDirection = 'receber' | 'pagar';

export type PendingCashCategory =
  | 'financiamento'
  | 'cartao'
  | 'consorcio'
  | 'boleto'
  | 'entrada_pendente'
  | 'revendedor'
  | 'retorno_banco'
  | 'bonus_fabrica'
  | 'outros'
  | 'fornecedor_fabrica'
  | 'imposto_guia'
  | 'comissao_folha'
  | 'aluguel_fixo'
  | 'emprestimo_parcela'
  | 'outros_debitos';

export const DEBIT_CATEGORIES: PendingCashCategory[] = [
  'fornecedor_fabrica',
  'imposto_guia',
  'comissao_folha',
  'aluguel_fixo',
  'emprestimo_parcela',
  'outros_debitos',
];

export const RECEIVABLE_CATEGORIES: PendingCashCategory[] = [
  'entrada_pendente',
  'revendedor',
  'boleto',
  'financiamento',
  'cartao',
  'consorcio',
  'retorno_banco',
  'bonus_fabrica',
  'outros',
];

export type PendingCashStatus = 'pendente' | 'parcial' | 'recebido';

export interface SaleReceivableOverride {
  status?: PendingCashStatus;
  receivedAmount?: number;
  expectedDate?: string; // YYYY-MM-DD
  receivedDate?: string; // YYYY-MM-DD
  notes?: string;
  updatedAt: string;
}

export interface ManualPendingCashEntry {
  id: string;
  direction?: PendingCashDirection; // padrão: 'receber'
  title: string; // Cliente / Credor / Descrição
  category: PendingCashCategory;
  storeKey: string;
  storeName: string;
  origin: string; // Banco, fornecedor, operadora, revendedor, cliente...
  chassisOrRef?: string;
  totalAmount: number;
  receivedAmount: number; // ou valor já pago quando direction === 'pagar'
  status: PendingCashStatus;
  saleDate: string; // YYYY-MM-DD
  expectedDate?: string; // YYYY-MM-DD
  receivedDate?: string; // YYYY-MM-DD
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingCashStoreState {
  version: 1;
  updatedAt: string;
  saleOverrides: Record<string, SaleReceivableOverride>;
  manualEntries: ManualPendingCashEntry[];
}

export interface SaleReceiptAuditInfo {
  receiptCount: number;
  provenTotal: number;
  missingTotal: number;
  missingPix: number;
  overallStatus: 'justified' | 'partial' | 'missing' | 'unscanned';
}

export interface UnifiedPendingCashItem {
  id: string;
  direction: PendingCashDirection;
  source: 'sale' | 'manual';
  saleId?: string;
  receiptAudit?: SaleReceiptAuditInfo;
  title: string; // Cliente ou título
  subtitle: string; // Modelo / chassi ou referência
  category: PendingCashCategory;
  categoryLabel: string;
  storeKey: string;
  storeName: string;
  origin: string; // Banco / operadora / origem
  seller?: string;
  saleDate: string; // YYYY-MM-DD
  saleDateDisplay: string; // DD/MM/YYYY
  expectedDate?: string; // YYYY-MM-DD
  receivedDate?: string; // YYYY-MM-DD
  totalAmount: number;
  receivedAmount: number;
  remainingAmount: number;
  status: PendingCashStatus;
  notes?: string;
  isOverdue: boolean;
}

export const PENDING_CASH_STORAGE_KEY = 'dealflow_cockpit_pending_cash_v1';
const CLOUD_BUCKET = 'contract-assets';
const CLOUD_STATE_PATH = 'cockpit/pending-cash-state.json';

export const CATEGORY_LABELS: Record<PendingCashCategory, string> = {
  financiamento: 'Financiamento',
  cartao: 'Cartão',
  consorcio: 'Consórcio / Carta',
  boleto: 'Boleto / Prazo',
  entrada_pendente: 'Saldo de Entrada',
  revendedor: 'Repasse Revendedor',
  retorno_banco: 'Retorno / Plus Banco',
  bonus_fabrica: 'Bônus / Garantia',
  outros: 'Outros a Receber',
  fornecedor_fabrica: 'Fornecedor / Fábrica',
  imposto_guia: 'Impostos / Guias / DAS',
  comissao_folha: 'Comissões / Folha',
  aluguel_fixo: 'Aluguel / Contas Fixas',
  emprestimo_parcela: 'Empréstimo / Financiamento',
  outros_debitos: 'Outros Débitos',
};

export function createEmptyPendingCashState(): PendingCashStoreState {
  return {
    version: 1,
    updatedAt: new Date(0).toISOString(),
    saleOverrides: {},
    manualEntries: [],
  };
}

export function loadLocalPendingCashState(): PendingCashStoreState {
  try {
    const raw = localStorage.getItem(PENDING_CASH_STORAGE_KEY);
    if (!raw) return createEmptyPendingCashState();
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        saleOverrides: parsed.saleOverrides && typeof parsed.saleOverrides === 'object' ? parsed.saleOverrides : {},
        manualEntries: Array.isArray(parsed.manualEntries) ? parsed.manualEntries : [],
      };
    }
  } catch {
    // ignore storage errors
  }
  return createEmptyPendingCashState();
}

export function saveLocalPendingCashState(state: PendingCashStoreState): void {
  try {
    localStorage.setItem(PENDING_CASH_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent('dealflow:pending-cash-updated'));
  } catch {
    // ignore quota errors
  }
}

export async function fetchCloudPendingCashState(): Promise<PendingCashStoreState | null> {
  try {
    const { data, error } = await supabase.storage
      .from(CLOUD_BUCKET)
      .download(`${CLOUD_STATE_PATH}?t=${Date.now()}`);
    if (error || !data) return null;
    const text = await data.text();
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(0).toISOString(),
      saleOverrides: parsed.saleOverrides && typeof parsed.saleOverrides === 'object' ? parsed.saleOverrides : {},
      manualEntries: Array.isArray(parsed.manualEntries) ? parsed.manualEntries : [],
    };
  } catch {
    return null;
  }
}

export async function pushCloudPendingCashState(state: PendingCashStoreState): Promise<boolean> {
  try {
    const blob = new Blob([JSON.stringify(state)], { type: 'application/json' });
    const { error } = await supabase.storage
      .from(CLOUD_BUCKET)
      .upload(CLOUD_STATE_PATH, blob, {
        upsert: true,
        contentType: 'application/json',
        cacheControl: '0',
      });
    return !error;
  } catch {
    return false;
  }
}

export function mergePendingCashStates(
  local: PendingCashStoreState,
  cloud: PendingCashStoreState | null
): PendingCashStoreState {
  if (!cloud) return local;

  const mergedOverrides: Record<string, SaleReceivableOverride> = { ...local.saleOverrides };
  Object.entries(cloud.saleOverrides).forEach(([key, cloudOv]) => {
    const localOv = mergedOverrides[key];
    if (!localOv || (cloudOv.updatedAt || '') > (localOv.updatedAt || '')) {
      mergedOverrides[key] = cloudOv;
    }
  });

  const manualMap = new Map<string, ManualPendingCashEntry>();
  local.manualEntries.forEach((entry) => manualMap.set(entry.id, entry));
  cloud.manualEntries.forEach((cloudEntry) => {
    const existing = manualMap.get(cloudEntry.id);
    if (!existing || (cloudEntry.updatedAt || '') > (existing.updatedAt || '')) {
      manualMap.set(cloudEntry.id, cloudEntry);
    }
  });

  // Se o estado mais recente removeu uma entrada manual, respeita o estado com updatedAt mais novo
  const latestState = (cloud.updatedAt || '') > (local.updatedAt || '') ? cloud : local;
  const latestManualIds = new Set(latestState.manualEntries.map((e) => e.id));
  const finalManuals = Array.from(manualMap.values()).filter((e) => {
    if (latestManualIds.has(e.id)) return true;
    // Mantém entradas criadas depois do updatedAt do estado mais antigo
    return (e.updatedAt || '') >= (latestState.updatedAt || '');
  });

  return {
    version: 1,
    updatedAt: (cloud.updatedAt || '') > (local.updatedAt || '') ? cloud.updatedAt : local.updatedAt,
    saleOverrides: mergedOverrides,
    manualEntries: finalManuals.sort((a, b) => (b.saleDate || '').localeCompare(a.saleDate || '')),
  };
}

function toIsoDate(d: Date): string {
  if (isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatIsoToBR(iso?: string): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function computeStatusAndRemaining(
  totalAmount: number,
  overrideStatus?: PendingCashStatus,
  overrideReceived?: number
): { status: PendingCashStatus; receivedAmount: number; remainingAmount: number } {
  const safeTotal = Math.max(0, Number(totalAmount) || 0);

  if (overrideStatus === 'recebido') {
    return { status: 'recebido', receivedAmount: safeTotal, remainingAmount: 0 };
  }

  const received = Math.max(0, Math.min(safeTotal, Number(overrideReceived) || 0));
  const remaining = Math.max(0, Number((safeTotal - received).toFixed(2)));

  if (remaining <= 0.01 && safeTotal > 0) {
    return { status: 'recebido', receivedAmount: safeTotal, remainingAmount: 0 };
  }
  if (received > 0.01) {
    return { status: 'parcial', receivedAmount: received, remainingAmount: remaining };
  }
  return { status: 'pendente', receivedAmount: 0, remainingAmount: safeTotal };
}

export function buildUnifiedPendingCashItems(
  sales: ConsolidatedSaleItem[],
  state: PendingCashStoreState,
  activeScopeKey: string,
  searchQuery: string,
  receiptAuditBySaleId: Record<string, SaleReceiptAuditInfo> = {}
): UnifiedPendingCashItem[] {
  const todayIso = toIsoDate(new Date());
  const items: UnifiedPendingCashItem[] = [];
  const seenIds = new Set<string>();

  // 1. Recebíveis automáticos derivados das vendas filtradas (Financiamento, Cartão, Consórcio, Boleto)
  sales.forEach((sale) => {
    const storeKey = resolveStoreToKey(
      (sale as any).loja_slug || sale.store_id || (sale as any).loja_cidade || (sale as any).loja_nome || sale.store_name
    );
    const storeName = getStoreDisplayName(sale);
    const saleIso = toIsoDate(new Date(sale.date));
    const saleDisplay = sale.dateStr || formatIsoToBR(saleIso);
    const subtitle = [sale.modelo, sale.chassi ? `Chassi ${sale.chassi}` : ''].filter(Boolean).join(' • ');

    const receiptAudit = receiptAuditBySaleId[sale.id];
    const pixCashAmount = (Number(sale.pix) || 0) + (Number(sale.dinheiro) || 0);
    const nonPixTotal =
      (Number(sale.financiamento) || 0) +
      (Number(sale.carta_credito) || 0) +
      (Number(sale.cartao) || 0) +
      (Number(sale.boleto) || 0);
    // Se houver valor em PIX/Dinheiro (ou venda sem forma detalhada) sem comprovante real validado, mapeia o que falta comprovar/pagar
    const unverifiedPixOrSaldo =
      receiptAudit && pixCashAmount > 0.01
        ? Math.min(pixCashAmount, Math.max(0, receiptAudit.missingPix))
        : !receiptAudit && nonPixTotal <= 0.01 && (Number(sale.valor) || 0) > 0.01
          ? Number(sale.valor) || 0
          : 0;

    const components: Array<{
      keySuffix: string;
      category: PendingCashCategory;
      amount: number;
      origin: string;
    }> = [
      {
        keySuffix: 'fin',
        category: 'financiamento',
        amount: Number(sale.financiamento) || 0,
        origin: sale.banco?.trim() ? sale.banco.trim().toUpperCase() : 'BANCO FINANCIADOR',
      },
      {
        keySuffix: 'cons',
        category: 'consorcio',
        amount: Number(sale.carta_credito) || 0,
        origin: 'ADMINISTRADORA / CARTA',
      },
      {
        keySuffix: 'card',
        category: 'cartao',
        amount: Number(sale.cartao) || 0,
        origin: 'OPERADORA DE CARTÃO',
      },
      {
        keySuffix: 'bol',
        category: 'boleto',
        amount: Number(sale.boleto) || 0,
        origin: 'BOLETO / PRAZO',
      },
      {
        keySuffix: 'pix_sem_comp',
        category: 'entrada_pendente',
        amount: unverifiedPixOrSaldo,
        origin: receiptAudit && receiptAudit.receiptCount > 0 ? 'PIX / Saldo Parcial (Sem Comprovante)' : 'PIX / Dinheiro Sem Comprovante',
      },
    ];

    components.forEach((comp) => {
      if (comp.amount <= 0.01) return;
      const itemId = `sale:${sale.id}:${comp.keySuffix}`;
      if (seenIds.has(itemId)) return;
      seenIds.add(itemId);
      const ov = state.saleOverrides[itemId];
      const { status, receivedAmount, remainingAmount } = computeStatusAndRemaining(
        comp.amount,
        ov?.status,
        ov?.receivedAmount
      );
      const isOverdue = Boolean(
        status !== 'recebido' && ov?.expectedDate && ov.expectedDate < todayIso
      );

      items.push({
        id: itemId,
        direction: 'receber',
        source: 'sale',
        saleId: sale.id,
        receiptAudit,
        title: sale.cliente?.trim() || 'Cliente Não Informado',
        subtitle: subtitle || 'Venda registrada',
        category: comp.category,
        categoryLabel: CATEGORY_LABELS[comp.category],
        storeKey,
        storeName,
        origin: comp.origin,
        seller: sale.vendedor,
        saleDate: saleIso,
        saleDateDisplay: saleDisplay,
        expectedDate: ov?.expectedDate,
        receivedDate: ov?.receivedDate,
        totalAmount: comp.amount,
        receivedAmount,
        remainingAmount,
        status,
        notes: ov?.notes,
        isOverdue,
      });
    });
  });

  // 2. Lançamentos manuais / avulsos (respeitando escopo global de unidade e busca)
  const q = searchQuery.trim().toLowerCase();
  state.manualEntries.forEach((entry) => {
    if (activeScopeKey !== 'all' && entry.storeKey !== 'all') {
      const normalized = resolveStoreToKey(entry.storeKey || entry.storeName);
      if (normalized !== activeScopeKey) return;
    }

    if (q) {
      const hay = `${entry.title} ${entry.origin} ${entry.chassisOrRef || ''} ${entry.notes || ''} ${entry.storeName}`.toLowerCase();
      if (!hay.includes(q)) return;
    }

    const { status, receivedAmount, remainingAmount } = computeStatusAndRemaining(
      entry.totalAmount,
      entry.status,
      entry.receivedAmount
    );
    const isOverdue = Boolean(
      status !== 'recebido' && entry.expectedDate && entry.expectedDate < todayIso
    );

    const resolvedDirection: PendingCashDirection =
      entry.direction === 'pagar' || DEBIT_CATEGORIES.includes(entry.category) ? 'pagar' : 'receber';

    items.push({
      id: entry.id,
      direction: resolvedDirection,
      source: 'manual',
      title: entry.title,
      subtitle: entry.chassisOrRef?.trim() || (resolvedDirection === 'pagar' ? 'Débito / Conta a Pagar' : 'Lançamento manual no Cockpit'),
      category: entry.category,
      categoryLabel: CATEGORY_LABELS[entry.category] || (resolvedDirection === 'pagar' ? 'Outros Débitos' : 'Outros a Receber'),
      storeKey: entry.storeKey,
      storeName: entry.storeName,
      origin: entry.origin || 'Avulso',
      saleDate: entry.saleDate,
      saleDateDisplay: formatIsoToBR(entry.saleDate),
      expectedDate: entry.expectedDate,
      receivedDate: entry.receivedDate,
      totalAmount: entry.totalAmount,
      receivedAmount,
      remainingAmount,
      status,
      notes: entry.notes,
      isOverdue,
    });
  });

  // Ordena: atrasados primeiro, depois pendentes/parciais por data mais recente, depois recebidos
  const statusWeight: Record<PendingCashStatus, number> = {
    pendente: 0,
    parcial: 1,
    recebido: 2,
  };

  return items.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    if (statusWeight[a.status] !== statusWeight[b.status]) {
      return statusWeight[a.status] - statusWeight[b.status];
    }
    return (b.saleDate || '').localeCompare(a.saleDate || '');
  });
}
