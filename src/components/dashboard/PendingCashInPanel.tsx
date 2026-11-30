import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Clock,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Search,
  Landmark,
  CreditCard,
  Wallet,
  Calendar,
  Download,
  RefreshCw,
  Trash2,
  Pencil,
  RotateCcw,
  Cloud,
  Banknote,
  FileSpreadsheet,
  Filter,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { formatCurrencyBRL } from '@/lib/dealershipSheetParser';
import { exportToXLSX } from '@/lib/export';
import { formatStoreShortName } from '@/lib/storeResolution';
import { resolveStoreToKey } from '@/contexts/DealershipScopeContext';
import type { ConsolidatedSaleItem } from '@/hooks/useConsolidatedSales';
import {
  CATEGORY_LABELS,
  buildUnifiedPendingCashItems,
  fetchCloudPendingCashState,
  formatIsoToBR,
  loadLocalPendingCashState,
  mergePendingCashStates,
  pushCloudPendingCashState,
  saveLocalPendingCashState,
  type ManualPendingCashEntry,
  type PendingCashCategory,
  type PendingCashStatus,
  type PendingCashStoreState,
  type UnifiedPendingCashItem,
} from '@/lib/pendingCashManager';

function parseBRLInput(raw: string): number {
  const cleaned = String(raw || '')
    .replace(/[R$\s]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function usePendingCashControl(
  filteredSales: ConsolidatedSaleItem[],
  activeScopeKey: string,
  searchQuery: string
) {
  const [state, setState] = useState<PendingCashStoreState>(() => loadLocalPendingCashState());
  const [isSyncing, setIsSyncing] = useState(false);

  const syncFromCloud = useCallback(async () => {
    setIsSyncing(true);
    try {
      const local = loadLocalPendingCashState();
      const cloud = await fetchCloudPendingCashState();
      if (cloud) {
        const merged = mergePendingCashStates(local, cloud);
        saveLocalPendingCashState(merged);
        setState(merged);
      } else {
        setState(local);
      }
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    void syncFromCloud();
  }, [syncFromCloud]);

  const commitState = useCallback((updater: (prev: PendingCashStoreState) => PendingCashStoreState) => {
    setState((prev) => {
      const next = {
        ...updater(prev),
        version: 1 as const,
        updatedAt: new Date().toISOString(),
      };
      saveLocalPendingCashState(next);
      void pushCloudPendingCashState(next);
      return next;
    });
  }, []);

  const markReceived = useCallback(
    (item: UnifiedPendingCashItem) => {
      const todayIso = getTodayIso();
      if (item.source === 'sale') {
        commitState((prev) => ({
          ...prev,
          saleOverrides: {
            ...prev.saleOverrides,
            [item.id]: {
              ...prev.saleOverrides[item.id],
              status: 'recebido',
              receivedAmount: item.totalAmount,
              receivedDate: todayIso,
              updatedAt: new Date().toISOString(),
            },
          },
        }));
      } else {
        commitState((prev) => ({
          ...prev,
          manualEntries: prev.manualEntries.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  status: 'recebido',
                  receivedAmount: entry.totalAmount,
                  receivedDate: todayIso,
                  updatedAt: new Date().toISOString(),
                }
              : entry
          ),
        }));
      }
    },
    [commitState]
  );

  const reopenItem = useCallback(
    (item: UnifiedPendingCashItem) => {
      if (item.source === 'sale') {
        commitState((prev) => ({
          ...prev,
          saleOverrides: {
            ...prev.saleOverrides,
            [item.id]: {
              ...prev.saleOverrides[item.id],
              status: 'pendente',
              receivedAmount: 0,
              receivedDate: undefined,
              updatedAt: new Date().toISOString(),
            },
          },
        }));
      } else {
        commitState((prev) => ({
          ...prev,
          manualEntries: prev.manualEntries.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  status: 'pendente',
                  receivedAmount: 0,
                  receivedDate: undefined,
                  updatedAt: new Date().toISOString(),
                }
              : entry
          ),
        }));
      }
    },
    [commitState]
  );

  const updateItemDetails = useCallback(
    (
      item: UnifiedPendingCashItem,
      patch: {
        receivedAmount: number;
        expectedDate?: string;
        receivedDate?: string;
        notes?: string;
        status?: PendingCashStatus;
      }
    ) => {
      const safeRec = Math.max(0, Math.min(item.totalAmount, patch.receivedAmount));
      const computedStatus: PendingCashStatus =
        patch.status ||
        (safeRec >= item.totalAmount - 0.01 && item.totalAmount > 0
          ? 'recebido'
          : safeRec > 0.01
            ? 'parcial'
            : 'pendente');

      const resolvedReceivedDate =
        computedStatus === 'recebido' ? patch.receivedDate || getTodayIso() : patch.receivedDate || undefined;

      if (item.source === 'sale') {
        commitState((prev) => ({
          ...prev,
          saleOverrides: {
            ...prev.saleOverrides,
            [item.id]: {
              ...prev.saleOverrides[item.id],
              status: computedStatus,
              receivedAmount: computedStatus === 'recebido' ? item.totalAmount : safeRec,
              expectedDate: patch.expectedDate || undefined,
              receivedDate: resolvedReceivedDate,
              notes: patch.notes?.trim() || undefined,
              updatedAt: new Date().toISOString(),
            },
          },
        }));
      } else {
        commitState((prev) => ({
          ...prev,
          manualEntries: prev.manualEntries.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  status: computedStatus,
                  receivedAmount: computedStatus === 'recebido' ? entry.totalAmount : safeRec,
                  expectedDate: patch.expectedDate || undefined,
                  receivedDate: resolvedReceivedDate,
                  notes: patch.notes?.trim() || undefined,
                  updatedAt: new Date().toISOString(),
                }
              : entry
          ),
        }));
      }
    },
    [commitState]
  );

  const addManualEntry = useCallback(
    (entry: Omit<ManualPendingCashEntry, 'id' | 'createdAt' | 'updatedAt'>) => {
      const nowIso = new Date().toISOString();
      const newEntry: ManualPendingCashEntry = {
        ...entry,
        id: `manual:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      commitState((prev) => ({
        ...prev,
        manualEntries: [newEntry, ...prev.manualEntries],
      }));
    },
    [commitState]
  );

  const deleteManualEntry = useCallback(
    (id: string) => {
      commitState((prev) => ({
        ...prev,
        manualEntries: prev.manualEntries.filter((e) => e.id !== id),
      }));
    },
    [commitState]
  );

  const items = useMemo(
    () => buildUnifiedPendingCashItems(filteredSales, state, activeScopeKey, searchQuery),
    [filteredSales, state, activeScopeKey, searchQuery]
  );

  const summary = useMemo(() => {
    let totalPendingAmount = 0;
    let totalReceivedAmount = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    let financingPending = 0;
    let cardConsortiumBoletoPending = 0;
    let manualPending = 0;

    items.forEach((item) => {
      totalReceivedAmount += item.receivedAmount;
      if (item.status !== 'recebido' && item.remainingAmount > 0.01) {
        totalPendingAmount += item.remainingAmount;
        pendingCount += 1;

        if (item.isOverdue) {
          overdueCount += 1;
          overdueAmount += item.remainingAmount;
        }

        if (item.source === 'manual') {
          manualPending += item.remainingAmount;
        } else if (item.category === 'financiamento') {
          financingPending += item.remainingAmount;
        } else {
          cardConsortiumBoletoPending += item.remainingAmount;
        }
      }
    });

    const totalTracked = totalPendingAmount + totalReceivedAmount;
    const receivedPercent = totalTracked > 0 ? (totalReceivedAmount / totalTracked) * 100 : 0;

    return {
      totalPendingAmount,
      totalReceivedAmount,
      pendingCount,
      overdueCount,
      overdueAmount,
      financingPending,
      cardConsortiumBoletoPending,
      manualPending,
      totalTracked,
      receivedPercent,
    };
  }, [items]);

  return {
    items,
    summary,
    isSyncing,
    syncFromCloud,
    markReceived,
    reopenItem,
    updateItemDetails,
    addManualEntry,
    deleteManualEntry,
  };
}

interface PendingCashInPanelProps {
  items: UnifiedPendingCashItem[];
  summary: ReturnType<typeof usePendingCashControl>['summary'];
  stores: Array<{ id: string; name: string; slug?: string; is_active?: boolean }>;
  activeScopeKey: string;
  isSyncing: boolean;
  onSyncCloud: () => Promise<void>;
  onMarkReceived: (item: UnifiedPendingCashItem) => void;
  onReopenItem: (item: UnifiedPendingCashItem) => void;
  onUpdateDetails: (
    item: UnifiedPendingCashItem,
    patch: {
      receivedAmount: number;
      expectedDate?: string;
      receivedDate?: string;
      notes?: string;
      status?: PendingCashStatus;
    }
  ) => void;
  onAddManualEntry: (entry: Omit<ManualPendingCashEntry, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onDeleteManualEntry: (id: string) => void;
}

const CATEGORY_BADGE_STYLES: Record<PendingCashCategory, string> = {
  financiamento: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30',
  cartao: 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/30',
  consorcio: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
  boleto: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-500/30',
  entrada_pendente: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30',
  revendedor: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-500/30',
  retorno_banco: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  bonus_fabrica: 'bg-teal-500/10 text-teal-700 dark:text-teal-400 border-teal-500/30',
  outros: 'bg-muted text-muted-foreground border-border',
};

export function PendingCashInPanel({
  items,
  summary,
  stores,
  activeScopeKey,
  isSyncing,
  onSyncCloud,
  onMarkReceived,
  onReopenItem,
  onUpdateDetails,
  onAddManualEntry,
  onDeleteManualEntry,
}: PendingCashInPanelProps) {
  const { toast } = useToast();

  const [statusFilter, setStatusFilter] = useState<'pendentes' | 'parcial' | 'recebido' | 'all'>('pendentes');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [localSearch, setLocalSearch] = useState('');

  // Modal Novo A Receber (Manual)
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<PendingCashCategory>('entrada_pendente');
  const [newStoreKey, setNewStoreKey] = useState<string>(() => (activeScopeKey !== 'all' ? activeScopeKey : 'montes-claros'));
  const [newOrigin, setNewOrigin] = useState('');
  const [newRef, setNewRef] = useState('');
  const [newTotal, setNewTotal] = useState('');
  const [newReceived, setNewReceived] = useState('');
  const [newExpectedDate, setNewExpectedDate] = useState('');
  const [newNotes, setNewNotes] = useState('');

  // Modal Baixa Parcial / Previsão / Observação
  const [editingItem, setEditingItem] = useState<UnifiedPendingCashItem | null>(null);
  const [editReceivedStr, setEditReceivedStr] = useState('');
  const [editExpectedDate, setEditExpectedDate] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const activeStores = useMemo(
    () => stores.filter((s) => s.is_active !== false),
    [stores]
  );

  const visibleItems = useMemo(() => {
    const q = localSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'pendentes' && item.status === 'recebido') return false;
      if (statusFilter === 'parcial' && item.status !== 'parcial') return false;
      if (statusFilter === 'recebido' && item.status !== 'recebido') return false;

      if (categoryFilter === 'manual_only' && item.source !== 'manual') return false;
      if (categoryFilter !== 'all' && categoryFilter !== 'manual_only' && item.category !== categoryFilter) {
        return false;
      }

      if (q) {
        const hay = `${item.title} ${item.subtitle} ${item.origin} ${item.storeName} ${item.notes || ''} ${item.seller || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, categoryFilter, localSearch]);

  const visibleRemainingTotal = useMemo(
    () => visibleItems.reduce((acc, item) => acc + item.remainingAmount, 0),
    [visibleItems]
  );

  const openEditModal = (item: UnifiedPendingCashItem) => {
    setEditingItem(item);
    setEditReceivedStr(item.receivedAmount > 0 ? String(item.receivedAmount).replace('.', ',') : '');
    setEditExpectedDate(item.expectedDate || '');
    setEditNotes(item.notes || '');
  };

  const handleSaveEdit = () => {
    if (!editingItem) return;
    const recVal = parseBRLInput(editReceivedStr);
    onUpdateDetails(editingItem, {
      receivedAmount: recVal,
      expectedDate: editExpectedDate || undefined,
      notes: editNotes,
    });
    toast({
      title: 'Pendência atualizada',
      description: `${editingItem.title} atualizado no controle de caixa.`,
    });
    setEditingItem(null);
  };

  const handleOpenNewModal = () => {
    setNewTitle('');
    setNewCategory('entrada_pendente');
    setNewStoreKey(activeScopeKey !== 'all' ? activeScopeKey : activeStores[0] ? resolveStoreToKey(activeStores[0].id || activeStores[0].slug || activeStores[0].name) : 'all');
    setNewOrigin('');
    setNewRef('');
    setNewTotal('');
    setNewReceived('');
    setNewExpectedDate('');
    setNewNotes('');
    setNewModalOpen(true);
  };

  const handleCreateManual = () => {
    const totalAmount = parseBRLInput(newTotal);
    if (!newTitle.trim()) {
      toast({ title: 'Informe o cliente ou descrição', variant: 'destructive' });
      return;
    }
    if (totalAmount <= 0) {
      toast({ title: 'Informe um valor maior que zero', variant: 'destructive' });
      return;
    }

    const receivedAmount = Math.min(totalAmount, parseBRLInput(newReceived));
    const status: PendingCashStatus =
      receivedAmount >= totalAmount - 0.01
        ? 'recebido'
        : receivedAmount > 0.01
          ? 'parcial'
          : 'pendente';

    const matchedStore = activeStores.find(
      (s) => resolveStoreToKey(s.id || s.slug || s.name) === newStoreKey
    );
    const storeName = matchedStore ? formatStoreShortName(matchedStore.name) : newStoreKey === 'all' ? 'Grupo / Geral' : newStoreKey;

    onAddManualEntry({
      title: newTitle.trim(),
      category: newCategory,
      storeKey: newStoreKey,
      storeName,
      origin: newOrigin.trim() || CATEGORY_LABELS[newCategory],
      chassisOrRef: newRef.trim() || undefined,
      totalAmount,
      receivedAmount,
      status,
      saleDate: getTodayIso(),
      expectedDate: newExpectedDate || undefined,
      receivedDate: status === 'recebido' ? getTodayIso() : undefined,
      notes: newNotes.trim() || undefined,
    });

    toast({
      title: 'Lançamento adicionado',
      description: `${formatCurrencyBRL(totalAmount - receivedAmount)} adicionado ao controle do que ainda não entrou em caixa.`,
    });
    setNewModalOpen(false);
  };

  const handleExportXLSX = () => {
    exportToXLSX({
      filename: `cockpit-a-receber-${getTodayIso()}`,
      title: 'Cockpit da Diretoria — Controle do que Ainda Não Entrou em Caixa',
      headers: [
        'Data',
        'Origem',
        'Cliente / Descrição',
        'Referência / Moto',
        'Unidade',
        'Categoria',
        'Banco / Operadora',
        'Valor Total (R$)',
        'Já Entrou (R$)',
        'Falta Entrar (R$)',
        'Previsão',
        'Status',
        'Observação',
      ],
      rows: visibleItems.map((i) => [
        i.saleDateDisplay,
        i.source === 'sale' ? 'Venda Automática' : 'Lançamento Manual',
        i.title,
        i.subtitle,
        i.storeName,
        i.categoryLabel,
        i.origin,
        i.totalAmount,
        i.receivedAmount,
        i.remainingAmount,
        formatIsoToBR(i.expectedDate),
        i.status === 'recebido' ? 'EM CAIXA' : i.status === 'parcial' ? 'PARCIAL' : i.isOverdue ? 'ATRASADO' : 'PENDENTE',
        i.notes || '',
      ]),
    });
  };

  return (
    <div className="space-y-5">
      {/* 1. CARDS EXECUTIVOS (KPIs) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {/* Card Principal: Total Ainda Fora do Caixa */}
        <Card className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-500/[0.09] via-card to-card shadow-xs sm:col-span-2 lg:col-span-1">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                Fora do Caixa
              </span>
              <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-black font-mono tabular-nums text-foreground leading-none">
              {formatCurrencyBRL(summary.totalPendingAmount)}
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{summary.pendingCount} {summary.pendingCount === 1 ? 'pendência' : 'pendências'}</span>
              {summary.overdueCount > 0 && (
                <Badge variant="outline" className="text-[10px] font-bold bg-rose-500/10 text-rose-600 border-rose-500/30 px-1.5 py-0">
                  {summary.overdueCount} atrasada{summary.overdueCount > 1 ? 's' : ''}
                </Badge>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Financiamentos a Cair */}
        <Card className="rounded-2xl border border-blue-500/20 bg-card shadow-xs">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                Financiamentos
              </span>
              <div className="w-7 h-7 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Landmark className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl font-black font-mono tabular-nums text-foreground leading-none">
              {formatCurrencyBRL(summary.financingPending)}
            </div>
            <p className="text-[11px] text-muted-foreground">Repasses bancários pendentes</p>
          </CardContent>
        </Card>

        {/* Card 3: Cartão / Consórcio / Boleto */}
        <Card className="rounded-2xl border border-purple-500/20 bg-card shadow-xs">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                Cartão / Consórcio
              </span>
              <div className="w-7 h-7 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                <CreditCard className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl font-black font-mono tabular-nums text-foreground leading-none">
              {formatCurrencyBRL(summary.cardConsortiumBoletoPending)}
            </div>
            <p className="text-[11px] text-muted-foreground">Operadoras, cartas e boletos</p>
          </CardContent>
        </Card>

        {/* Card 4: Avulsos & Saldos */}
        <Card className="rounded-2xl border border-rose-500/20 bg-card shadow-xs">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                Saldos &amp; Avulsos
              </span>
              <div className="w-7 h-7 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <Banknote className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl font-black font-mono tabular-nums text-foreground leading-none">
              {formatCurrencyBRL(summary.manualPending)}
            </div>
            <p className="text-[11px] text-muted-foreground">Entradas, revendedores e plus</p>
          </CardContent>
        </Card>

        {/* Card 5: Já Confirmado no Caixa */}
        <Card className="rounded-2xl border border-emerald-500/25 bg-card shadow-xs">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Já Entrou no Caixa
              </span>
              <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400 leading-none">
              {formatCurrencyBRL(summary.totalReceivedAmount)}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {summary.receivedPercent.toFixed(1)}% baixado no período
            </p>
          </CardContent>
        </Card>
      </div>

      {/* 2. PAINEL PRINCIPAL DE CONTROLE */}
      <Card className="rounded-2xl border shadow-xs bg-card overflow-hidden">
        <CardHeader className="p-4 sm:p-5 pb-3 border-b border-border/60 bg-muted/15">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm sm:text-base font-bold flex items-center gap-2">
                <Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                Controle do que Ainda Não Entrou em Caixa
              </CardTitle>
              <CardDescription className="text-xs">
                Financiamentos, cartões, consórcios e boletos das vendas + saldos manuais pendentes. Dê baixa com 1 clique assim que o dinheiro cair na conta.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void onSyncCloud()}
                disabled={isSyncing}
                className="h-8 text-xs gap-1.5 rounded-lg"
                title="Sincronizar baixas com a nuvem"
              >
                <Cloud className={`w-3.5 h-3.5 text-primary ${isSyncing ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">{isSyncing ? 'Sincronizando...' : 'Sincronizar'}</span>
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={handleExportXLSX}
                className="h-8 text-xs gap-1.5 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Exportar</span>
              </Button>

              <Button
                size="sm"
                onClick={handleOpenNewModal}
                className="h-8 text-xs gap-1.5 rounded-lg font-semibold bg-amber-600 hover:bg-amber-700 text-white shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo A Receber
              </Button>
            </div>
          </div>

          {/* Barra de Filtros */}
          <div className="pt-3 flex flex-wrap items-center gap-2">
            {/* Pílulas de Status */}
            <div className="inline-flex items-center p-0.5 rounded-xl bg-muted border border-border/60">
              {(
                [
                  { key: 'pendentes', label: `Fora do Caixa (${summary.pendingCount})` },
                  { key: 'parcial', label: 'Parciais' },
                  { key: 'recebido', label: 'Já Entrou' },
                  { key: 'all', label: 'Todos' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setStatusFilter(opt.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                    statusFilter === opt.key
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Filtro por Categoria */}
            <div className="flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-muted-foreground" />
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-8 text-xs w-44 rounded-lg bg-background">
                  <SelectValue placeholder="Categoria" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as Categorias</SelectItem>
                  <SelectItem value="financiamento">Financiamento</SelectItem>
                  <SelectItem value="cartao">Cartão</SelectItem>
                  <SelectItem value="consorcio">Consórcio / Carta</SelectItem>
                  <SelectItem value="boleto">Boleto / Prazo</SelectItem>
                  <SelectItem value="manual_only">Somente Lançamentos Manuais</SelectItem>
                  <SelectItem value="entrada_pendente">Saldo de Entrada</SelectItem>
                  <SelectItem value="revendedor">Repasse Revendedor</SelectItem>
                  <SelectItem value="retorno_banco">Retorno / Plus Banco</SelectItem>
                  <SelectItem value="bonus_fabrica">Bônus / Garantia</SelectItem>
                  <SelectItem value="outros">Outros</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Busca Local */}
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Filtrar banco, cliente, chassi..."
                className="h-8 pl-8 text-xs rounded-lg bg-background"
              />
            </div>

            <div className="ml-auto text-xs text-muted-foreground hidden md:flex items-center gap-1.5">
              <span>Falta entrar na visão atual:</span>
              <span className="font-mono font-black text-amber-700 dark:text-amber-400">
                {formatCurrencyBRL(visibleRemainingTotal)}
              </span>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-[10.5px] font-bold uppercase tracking-wider">Data / Previsão</TableHead>
                  <TableHead className="text-[10.5px] font-bold uppercase tracking-wider">Cliente / Descrição</TableHead>
                  <TableHead className="text-[10.5px] font-bold uppercase tracking-wider">Categoria / Origem</TableHead>
                  <TableHead className="text-[10.5px] font-bold uppercase tracking-wider">Unidade</TableHead>
                  <TableHead className="text-right text-[10.5px] font-bold uppercase tracking-wider">Total</TableHead>
                  <TableHead className="text-right text-[10.5px] font-bold uppercase tracking-wider">Falta Entrar</TableHead>
                  <TableHead className="text-center text-[10.5px] font-bold uppercase tracking-wider">Status</TableHead>
                  <TableHead className="text-right text-[10.5px] font-bold uppercase tracking-wider">Ações</TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {visibleItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="h-32 text-center">
                      <div className="flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
                        <CheckCircle2 className="w-7 h-7 text-emerald-500/70" />
                        <p className="text-xs font-semibold text-foreground">
                          {statusFilter === 'pendentes'
                            ? 'Nenhum valor pendente fora do caixa neste filtro!'
                            : 'Nenhum lançamento encontrado para este filtro.'}
                        </p>
                        <p className="text-[11px]">
                          Use <strong>+ Novo A Receber</strong> para registrar entradas pendentes, retornos de banco ou repasses avulsos.
                        </p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleItems.map((item) => (
                    <TableRow
                      key={item.id}
                      className={`text-xs border-b border-border/40 hover:bg-muted/20 ${
                        item.isOverdue ? 'bg-rose-500/[0.03]' : ''
                      }`}
                    >
                      {/* Data / Previsão */}
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-[11px] font-semibold text-foreground">
                          {item.saleDateDisplay}
                        </div>
                        {item.expectedDate ? (
                          <div
                            className={`text-[10px] flex items-center gap-1 mt-0.5 ${
                              item.isOverdue
                                ? 'text-rose-600 dark:text-rose-400 font-bold'
                                : 'text-muted-foreground'
                            }`}
                          >
                            <Calendar className="w-2.5 h-2.5" />
                            Prev: {formatIsoToBR(item.expectedDate)}
                          </div>
                        ) : item.receivedDate ? (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                            Caiu: {formatIsoToBR(item.receivedDate)}
                          </div>
                        ) : null}
                      </TableCell>

                      {/* Cliente / Descrição */}
                      <TableCell className="max-w-[240px]">
                        <div className="font-semibold text-foreground truncate" title={item.title}>
                          {item.title}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate" title={item.subtitle}>
                          {item.subtitle}
                        </div>
                        {item.notes && (
                          <div className="text-[10px] text-amber-700 dark:text-amber-400 italic truncate mt-0.5" title={item.notes}>
                            Obs: {item.notes}
                          </div>
                        )}
                      </TableCell>

                      {/* Categoria / Origem */}
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-bold px-2 py-0 ${CATEGORY_BADGE_STYLES[item.category]}`}
                          >
                            {item.categoryLabel}
                          </Badge>
                          <span className="text-[10.5px] font-medium text-muted-foreground truncate max-w-[160px]" title={item.origin}>
                            {item.origin}
                          </span>
                        </div>
                      </TableCell>

                      {/* Unidade */}
                      <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground font-medium">
                        {item.storeName}
                      </TableCell>

                      {/* Total */}
                      <TableCell className="text-right font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        <div>{formatCurrencyBRL(item.totalAmount)}</div>
                        {item.receivedAmount > 0 && item.status === 'parcial' && (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            Já caiu: {formatCurrencyBRL(item.receivedAmount)}
                          </div>
                        )}
                      </TableCell>

                      {/* Falta Entrar */}
                      <TableCell className="text-right font-mono font-black whitespace-nowrap">
                        {item.status === 'recebido' ? (
                          <span className="text-emerald-600 dark:text-emerald-400 text-[11px]">R$ 0,00</span>
                        ) : (
                          <span className={item.isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}>
                            {formatCurrencyBRL(item.remainingAmount)}
                          </span>
                        )}
                      </TableCell>

                      {/* Status */}
                      <TableCell className="text-center whitespace-nowrap">
                        {item.status === 'recebido' ? (
                          <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 text-[10px] font-bold">
                            Em Caixa
                          </Badge>
                        ) : item.isOverdue ? (
                          <Badge variant="outline" className="bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30 text-[10px] font-bold gap-1">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            Atrasado
                          </Badge>
                        ) : item.status === 'parcial' ? (
                          <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30 text-[10px] font-bold">
                            Parcial
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 text-[10px] font-bold">
                            Pendente
                          </Badge>
                        )}
                      </TableCell>

                      {/* Ações */}
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          {item.status !== 'recebido' ? (
                            <Button
                              size="sm"
                              onClick={() => {
                                onMarkReceived(item);
                                toast({
                                  title: 'Entrada confirmada no caixa!',
                                  description: `${item.title} (${formatCurrencyBRL(item.remainingAmount)}) marcado como recebido.`,
                                });
                              }}
                              className="h-7 px-2.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg gap-1"
                              title="Confirmar que o valor já entrou em caixa"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Entrou
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                onReopenItem(item);
                                toast({
                                  title: 'Pendência reaberta',
                                  description: `${item.title} voltou para a fila de pendentes.`,
                                });
                              }}
                              className="h-7 px-2 text-[11px] rounded-lg gap-1 text-muted-foreground"
                              title="Voltar para Pendente"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Reabrir
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditModal(item)}
                            className="h-7 w-7 p-0 rounded-lg"
                            title="Baixa parcial, data prevista e observação"
                          >
                            <Pencil className="w-3 h-3" />
                          </Button>

                          {item.source === 'manual' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                onDeleteManualEntry(item.id);
                                toast({ title: 'Lançamento manual removido' });
                              }}
                              className="h-7 w-7 p-0 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                              title="Excluir lançamento manual"
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* MODAL: NOVO A RECEBER MANUAL */}
      <Dialog open={newModalOpen} onOpenChange={setNewModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Plus className="w-4 h-4 text-amber-600" />
              Novo Valor Ainda Fora do Caixa
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cadastre saldos de entrada pendentes, repasses de revendedores, retornos/plus de banco, bônus de fábrica ou qualquer valor a receber.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="sm:col-span-2 space-y-1">
              <Label className="text-xs font-semibold">Cliente / Descrição *</Label>
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ex: João Silva — Restante de entrada Jet 125"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Categoria</Label>
              <Select value={newCategory} onValueChange={(v) => setNewCategory(v as PendingCashCategory)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="entrada_pendente">Saldo de Entrada</SelectItem>
                  <SelectItem value="financiamento">Financiamento</SelectItem>
                  <SelectItem value="revendedor">Repasse Revendedor</SelectItem>
                  <SelectItem value="retorno_banco">Retorno / Plus Banco</SelectItem>
                  <SelectItem value="cartao">Cartão</SelectItem>
                  <SelectItem value="consorcio">Consórcio / Carta</SelectItem>
                  <SelectItem value="boleto">Boleto / Prazo</SelectItem>
                  <SelectItem value="bonus_fabrica">Bônus / Garantia</SelectItem>
                  <SelectItem value="outros">Outros a Receber</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Unidade</Label>
              <Select value={newStoreKey} onValueChange={setNewStoreKey}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Grupo / Geral</SelectItem>
                  {activeStores.map((s) => {
                    const key = resolveStoreToKey(s.id || s.slug || s.name);
                    return (
                      <SelectItem key={s.id} value={key}>
                        {formatStoreShortName(s.name)}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Valor Total a Receber (R$) *</Label>
              <Input
                value={newTotal}
                onChange={(e) => setNewTotal(e.target.value)}
                placeholder="Ex: 2500,00"
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Já Recebido (opcional)</Label>
              <Input
                value={newReceived}
                onChange={(e) => setNewReceived(e.target.value)}
                placeholder="0,00"
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Banco / Origem</Label>
              <Input
                value={newOrigin}
                onChange={(e) => setNewOrigin(e.target.value)}
                placeholder="Ex: Santander, PIX Cliente, Revendedor"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Previsão de Entrada</Label>
              <Input
                type="date"
                value={newExpectedDate}
                onChange={(e) => setNewExpectedDate(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <Label className="text-xs font-semibold">Chassi / Referência (opcional)</Label>
              <Input
                value={newRef}
                onChange={(e) => setNewRef(e.target.value)}
                placeholder="Ex: SHI 175 • Chassi 99H..."
                className="h-9 text-xs"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <Label className="text-xs font-semibold">Observação</Label>
              <Textarea
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Detalhes combinados, data de pagamento, telefone..."
                className="text-xs min-h-[64px]"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button size="sm" onClick={handleCreateManual} className="bg-amber-600 hover:bg-amber-700 text-white">
              Salvar Pendência
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL: EDITAR BAIXA PARCIAL / PREVISÃO / OBS */}
      <Dialog open={!!editingItem} onOpenChange={(open) => !open && setEditingItem(null)}>
        <DialogContent className="w-[95vw] sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Pencil className="w-4 h-4 text-primary" />
              Baixa Parcial &amp; Previsão
            </DialogTitle>
            <DialogDescription className="text-xs">
              {editingItem?.title} — Total de{' '}
              <strong className="font-mono text-foreground">
                {formatCurrencyBRL(editingItem?.totalAmount || 0)}
              </strong>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Quanto já entrou em caixa (R$)</Label>
              <Input
                value={editReceivedStr}
                onChange={(e) => setEditReceivedStr(e.target.value)}
                placeholder="0,00"
                className="h-9 text-xs font-mono"
              />
              {editingItem && (
                <p className="text-[11px] text-muted-foreground">
                  Faltará entrar:{' '}
                  <strong className="font-mono text-amber-700 dark:text-amber-400">
                    {formatCurrencyBRL(
                      Math.max(0, editingItem.totalAmount - parseBRLInput(editReceivedStr))
                    )}
                  </strong>
                </p>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Data Prevista para Cair na Conta</Label>
              <Input
                type="date"
                value={editExpectedDate}
                onChange={(e) => setEditExpectedDate(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Observação</Label>
              <Textarea
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Ex: Aguardando assinatura da gravame / Banco prometeu liberar sexta..."
                className="text-xs min-h-[70px]"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditingItem(null)}>
              Cancelar
            </Button>
            <Button size="sm" onClick={handleSaveEdit}>
              Salvar Alterações
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
