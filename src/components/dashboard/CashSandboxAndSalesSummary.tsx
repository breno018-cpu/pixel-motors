import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Plus,
  Trash2,
  Paperclip,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  FlaskConical,
  RotateCcw,
  ArrowDownCircle,
  ArrowUpCircle,
  Wallet,
  Search,
  Download,
  Eye,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { SaleReceiptsModal } from '@/components/sales/SaleReceiptsModal';
import {
  fetchAllCloudReceiptsMap,
  getSaleReceipts,
  type PaymentReceipt,
} from '@/components/sales/ReceiptAttachmentManager';
import { reconcileSaleReceipts } from '@/lib/receiptOcrParser';
import type { ConsolidatedSaleItem } from '@/hooks/useConsolidatedSales';
import { formatCurrencyBRL } from '@/lib/dealershipSheetParser';
import { getStoreDisplayName } from '@/lib/storeResolution';
import { useToast } from '@/hooks/use-toast';

const SANDBOX_STORAGE_KEY = 'dealflow_cockpit_cash_sandbox_v1';

export interface CashSandboxItem {
  id: string;
  kind: 'in' | 'out';
  label: string;
  tag: string;
  amount: number;
  enabled: boolean;
  createdAt: string;
}

function parseBRL(raw: string): number {
  const cleaned = String(raw || '')
    .replace(/[R$\s]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

interface CashSandboxAndSalesSummaryProps {
  sales: ConsolidatedSaleItem[];
}

export function CashSandboxAndSalesSummary({ sales }: CashSandboxAndSalesSummaryProps) {
  const { toast } = useToast();

  const [cloudReceiptsMap, setCloudReceiptsMap] = useState<Record<string, PaymentReceipt[]>>({});
  const [salesSearch, setSalesSearch] = useState('');
  const [receiptFilter, setReceiptFilter] = useState<'all' | 'ok' | 'pending'>('all');
  const [excludedSaleIds, setExcludedSaleIds] = useState<Record<string, boolean>>({});
  const [countMode, setCountMode] = useState<'caixa_imediato' | 'total_venda' | 'comprovado'>('caixa_imediato');

  const [selectedSaleForModal, setSelectedSaleForModal] = useState<any | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Sandbox livre de adições
  const [sandboxItems, setSandboxItems] = useState<CashSandboxItem[]>(() => {
    try {
      const saved = localStorage.getItem(SANDBOX_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [newKind, setNewKind] = useState<'in' | 'out'>('in');
  const [newLabel, setNewLabel] = useState('');
  const [newTag, setNewTag] = useState('Caixa Loja');
  const [newAmountStr, setNewAmountStr] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(sandboxItems));
    } catch {
      // ignore
    }
  }, [sandboxItems]);

  const syncReceipts = useCallback(async () => {
    try {
      const map = await fetchAllCloudReceiptsMap();
      setCloudReceiptsMap(map);
    } catch {
      // fallback local
    }
  }, []);

  useEffect(() => {
    void syncReceipts();
  }, [syncReceipts]);

  const salesWithReceipts = useMemo(() => {
    return sales.map((sale) => {
      const cloudList = cloudReceiptsMap[sale.id] || [];
      const localList = getSaleReceipts(sale.id);
      const rawReceipts = cloudList.length > 0 ? cloudList : localList;
      const realReceipts = rawReceipts.filter(
        (r) =>
          r &&
          r.url &&
          (r.url.startsWith('data:') ||
            r.url.startsWith('http') ||
            r.url.startsWith('blob:') ||
            r.url.startsWith('/'))
      );
      const rec = reconcileSaleReceipts(
        {
          total: Number(sale.valor) || 0,
          pix: Number(sale.pix) || 0,
          dinheiro: Number(sale.dinheiro) || 0,
          cartao: Number(sale.cartao) || 0,
          financiamento: Number(sale.financiamento) || 0,
          carta_credito: Number(sale.carta_credito) || 0,
          banco: sale.banco,
        },
        realReceipts
      );

      const pixCash = (Number(sale.pix) || 0) + (Number(sale.dinheiro) || 0);
      const totalVal = Number(sale.valor) || 0;
      const provenVal = realReceipts.length > 0 ? Math.min(totalVal, rec.provenTotal || 0) : 0;

      return {
        ...sale,
        receiptsCount: realReceipts.length,
        hasReceipts: realReceipts.length > 0,
        reconciliation: rec,
        pixCash,
        provenVal,
        includedInSandbox: !excludedSaleIds[sale.id],
      };
    });
  }, [sales, cloudReceiptsMap, excludedSaleIds]);

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return salesWithReceipts.filter((s) => {
      if (receiptFilter === 'ok' && !s.hasReceipts) return false;
      if (receiptFilter === 'pending' && s.hasReceipts) return false;
      if (q) {
        const hay = `${s.cliente} ${s.modelo} ${s.chassi} ${s.vendedor} ${s.contract_number || ''} ${getStoreDisplayName(s)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [salesWithReceipts, salesSearch, receiptFilter]);

  const totals = useMemo(() => {
    let salesBase = 0;
    let totalProven = 0;
    let totalAllSales = 0;
    let includedCount = 0;
    let receiptsOkCount = 0;

    salesWithReceipts.forEach((s) => {
      totalAllSales += Number(s.valor) || 0;
      if (s.hasReceipts) receiptsOkCount++;
      totalProven += s.provenVal;
      if (!s.includedInSandbox) return;
      includedCount++;
      if (countMode === 'caixa_imediato') salesBase += s.pixCash;
      else if (countMode === 'comprovado') salesBase += s.provenVal;
      else salesBase += Number(s.valor) || 0;
    });

    let sandboxIn = 0;
    let sandboxOut = 0;
    sandboxItems.forEach((item) => {
      if (!item.enabled) return;
      if (item.kind === 'in') sandboxIn += item.amount;
      else sandboxOut += item.amount;
    });

    const finalSimulated = salesBase + sandboxIn - sandboxOut;

    return {
      salesBase,
      totalProven,
      totalAllSales,
      includedCount,
      receiptsOkCount,
      sandboxIn,
      sandboxOut,
      finalSimulated,
    };
  }, [salesWithReceipts, sandboxItems, countMode]);

  const handleAddSandboxItem = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseBRL(newAmountStr);
    if (!newLabel.trim()) {
      toast({ title: 'Informe uma descrição para o lançamento', variant: 'destructive' });
      return;
    }
    if (amount <= 0) {
      toast({ title: 'Informe um valor maior que zero', variant: 'destructive' });
      return;
    }

    const item: CashSandboxItem = {
      id: `sbx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: newKind,
      label: newLabel.trim(),
      tag: newTag.trim() || (newKind === 'in' ? 'Entrada Extra' : 'Saída / Custo'),
      amount,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    setSandboxItems((prev) => [item, ...prev]);
    setNewLabel('');
    setNewAmountStr('');
    toast({
      title: newKind === 'in' ? 'Entrada adicionada ao Sandbox' : 'Saída adicionada ao Sandbox',
      description: `${item.label} (${formatCurrencyBRL(amount)})`,
    });
  };

  const handleOpenReceiptModal = (sale: any) => {
    setSelectedSaleForModal({
      id: sale.id,
      contract_number: sale.contract_number,
      buyer_name: sale.cliente,
      buyer_cpf: sale.lead_mapping || '',
      sale_price: sale.valor,
      status: sale.is_permitted ? 'concluido' : 'pendente',
      down_payment_pix: sale.pix || 0,
      down_payment_cash: sale.dinheiro || 0,
      down_payment_card: sale.cartao || 0,
      financing_bank: sale.banco || null,
      vehicle: {
        brand: 'SHINERAY',
        model: sale.modelo,
        year: 2026,
        chassis: sale.chassi,
      },
      external_data: {
        vehicle_model_custom: sale.modelo,
        pix: sale.pix || 0,
        dinheiro: sale.dinheiro || 0,
        cartao: sale.cartao || 0,
        financiamento: sale.financiamento || 0,
        carta_credito: sale.carta_credito || 0,
        banco: sale.banco || null,
      },
    });
    setModalOpen(true);
  };

  const handleExportSummary = () => {
    const lines = [
      ['Tipo', 'Data/Tag', 'Descrição/Cliente', 'Moto/Comprovante', 'Valor (R$)', 'Ativo no Cálculo'],
      ...filteredSales.map((s) => [
        'VENDA',
        s.dateStr || new Date(s.date).toLocaleDateString('pt-BR'),
        s.cliente,
        `${s.modelo} (${s.hasReceipts ? `${s.receiptsCount} anexo(s) - R$ ${s.provenVal.toFixed(2)}` : 'Sem comprovante'})`,
        String((Number(s.valor) || 0).toFixed(2)).replace('.', ','),
        s.includedInSandbox ? 'SIM' : 'NÃO',
      ]),
      ...sandboxItems.map((it) => [
        it.kind === 'in' ? 'SANDBOX ENTRADA' : 'SANDBOX SAÍDA',
        it.tag,
        it.label,
        'Adição livre no Sandbox',
        `${it.kind === 'out' ? '-' : ''}${it.amount.toFixed(2).replace('.', ',')}`,
        it.enabled ? 'SIM' : 'DESATIVADO',
      ]),
    ];
    const csv = lines.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'resumo-caixa-sandbox.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* 1. SANDBOX DE CAIXA INTERATIVO (SIMULADOR + ADIÇÕES LIVRES) */}
      <Card className="rounded-2xl border border-primary/25 shadow-xs bg-gradient-to-br from-primary/[0.04] via-card to-card overflow-hidden">
        <CardHeader className="p-4 sm:p-5 pb-3 border-b border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm sm:text-base font-bold flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-primary" />
                Sandbox de Caixa (Simulador Livre + Vendas)
              </CardTitle>
              <CardDescription className="text-xs">
                Adicione entradas extras, retiradas, custos ou desmarque vendas abaixo para simular o caixa real sem alterar os registros oficiais.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-xl bg-muted border border-border/60">
                {(
                  [
                    { key: 'caixa_imediato', label: 'Base: PIX/Dinheiro' },
                    { key: 'comprovado', label: 'Base: Comprovado' },
                    { key: 'total_venda', label: 'Base: Total Vendas' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setCountMode(m.key)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                      countMode === m.key
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleExportSummary}
                className="h-8 text-xs gap-1.5 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* Placar em tempo real do Sandbox */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl border bg-background/80 space-y-1">
              <div className="text-[10.5px] font-bold uppercase text-muted-foreground">
                Base das Vendas ({totals.includedCount}/{salesWithReceipts.length})
              </div>
              <div className="text-lg font-black font-mono text-foreground">
                {formatCurrencyBRL(totals.salesBase)}
              </div>
              <div className="text-[10px] text-muted-foreground">
                Comprovado real: {formatCurrencyBRL(totals.totalProven)}
              </div>
            </div>

            <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] space-y-1">
              <div className="text-[10.5px] font-bold uppercase text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <ArrowUpCircle className="w-3.5 h-3.5" /> Adições (+)
              </div>
              <div className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-400">
                +{formatCurrencyBRL(totals.sandboxIn)}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {sandboxItems.filter((i) => i.kind === 'in' && i.enabled).length} lançamento(s) ativo(s)
              </div>
            </div>

            <div className="p-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.04] space-y-1">
              <div className="text-[10.5px] font-bold uppercase text-rose-700 dark:text-rose-400 flex items-center gap-1">
                <ArrowDownCircle className="w-3.5 h-3.5" /> Saídas / Custos (−)
              </div>
              <div className="text-lg font-black font-mono text-rose-600 dark:text-rose-400">
                -{formatCurrencyBRL(totals.sandboxOut)}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {sandboxItems.filter((i) => i.kind === 'out' && i.enabled).length} lançamento(s) ativo(s)
              </div>
            </div>

            <div
              className={`p-3 rounded-xl border space-y-1 ${
                totals.finalSimulated >= 0
                  ? 'border-primary/40 bg-primary/10'
                  : 'border-rose-500/40 bg-rose-500/10'
              }`}
            >
              <div className="text-[10.5px] font-bold uppercase text-primary flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5" /> Saldo Simulado
              </div>
              <div
                className={`text-xl font-black font-mono ${
                  totals.finalSimulated >= 0
                    ? 'text-primary'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatCurrencyBRL(totals.finalSimulated)}
              </div>
              <div className="text-[10px] text-muted-foreground">Vendas marcadas + Sandbox</div>
            </div>
          </div>

          {/* Barra rápida para adicionar quantas entradas/saídas quiser */}
          <form
            onSubmit={handleAddSandboxItem}
            className="p-3 rounded-xl border bg-muted/25 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
          >
            <div className="sm:col-span-3 space-y-1">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Tipo</span>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-background border">
                <button
                  type="button"
                  onClick={() => setNewKind('in')}
                  className={`py-1.5 rounded-md text-[11px] font-bold transition-all ${
                    newKind === 'in' ? 'bg-emerald-600 text-white' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  + Entrada
                </button>
                <button
                  type="button"
                  onClick={() => setNewKind('out')}
                  className={`py-1.5 rounded-md text-[11px] font-bold transition-all ${
                    newKind === 'out' ? 'bg-rose-600 text-white' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  − Saída
                </button>
              </div>
            </div>

            <div className="sm:col-span-4 space-y-1">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Descrição Livre</span>
              <Input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder={newKind === 'in' ? 'Ex: Repasse banco / PIX extra...' : 'Ex: Pagamento fábrica / Despesa...'}
                className="h-8 text-xs bg-background"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Etiqueta</span>
              <Input
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                placeholder="Tag"
                className="h-8 text-xs bg-background"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Valor (R$)</span>
              <Input
                value={newAmountStr}
                onChange={(e) => setNewAmountStr(e.target.value)}
                placeholder="0,00"
                className="h-8 text-xs font-mono bg-background"
              />
            </div>

            <div className="sm:col-span-1">
              <Button
                type="submit"
                size="sm"
                className={`w-full h-8 text-xs font-bold ${
                  newKind === 'in' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                } text-white`}
                title="Adicionar ao Sandbox"
              >
                <Plus className="w-4 h-4" />
              </Button>
            </div>
          </form>

          {/* Lista de lançamentos do Sandbox (ligar/desligar com 1 clique) */}
          {sandboxItems.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Adições no Sandbox ({sandboxItems.length})
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-[11px] text-muted-foreground hover:text-destructive gap-1"
                  onClick={() => {
                    setSandboxItems([]);
                    setExcludedSaleIds({});
                    toast({ title: 'Sandbox zerado' });
                  }}
                >
                  <RotateCcw className="w-3 h-3" />
                  Limpar Sandbox
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {sandboxItems.map((it) => (
                  <div
                    key={it.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs transition-all ${
                      !it.enabled
                        ? 'opacity-50 bg-muted/30 border-border'
                        : it.kind === 'in'
                          ? 'bg-emerald-500/[0.04] border-emerald-500/25'
                          : 'bg-rose-500/[0.04] border-rose-500/25'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Checkbox
                        checked={it.enabled}
                        onCheckedChange={(checked) =>
                          setSandboxItems((prev) =>
                            prev.map((x) => (x.id === it.id ? { ...x, enabled: Boolean(checked) } : x))
                          )
                        }
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground truncate">{it.label}</div>
                        <div className="text-[10px] text-muted-foreground">{it.tag}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-mono font-bold ${
                          it.kind === 'in' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {it.kind === 'in' ? '+' : '-'}
                        {formatCurrencyBRL(it.amount)}
                      </span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6 text-destructive hover:text-destructive"
                        onClick={() => setSandboxItems((prev) => prev.filter((x) => x.id !== it.id))}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. RESUMO DAS VENDAS COM SEUS COMPROVANTES */}
      <Card className="rounded-2xl border shadow-xs overflow-hidden">
        <CardHeader className="p-4 sm:p-5 pb-3 border-b bg-muted/20">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-sm sm:text-base font-bold flex items-center gap-2">
                <Paperclip className="w-4 h-4 text-primary" />
                Resumo de Vendas &amp; Comprovantes ({filteredSales.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Visão compacta de cada venda, forma de pagamento, comprovante anexado e seleção para o cálculo do Sandbox.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-xl bg-muted border border-border/60">
                {(
                  [
                    { key: 'all', label: `Todas (${salesWithReceipts.length})` },
                    { key: 'ok', label: `Com Comprovante (${totals.receiptsOkCount})` },
                    { key: 'pending', label: `Sem Comprovante (${salesWithReceipts.length - totals.receiptsOkCount})` },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setReceiptFilter(pill.key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                      receiptFilter === pill.key
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={salesSearch}
                  onChange={(e) => setSalesSearch(e.target.value)}
                  placeholder="Cliente, moto, loja..."
                  className="h-8 pl-8 text-xs rounded-lg bg-background"
                />
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/35">
                <TableRow>
                  <TableHead className="w-10 text-center text-[10.5px] font-bold uppercase">Sim.</TableHead>
                  <TableHead className="text-[10.5px] font-bold uppercase">Data</TableHead>
                  <TableHead className="text-[10.5px] font-bold uppercase">Cliente / Moto</TableHead>
                  <TableHead className="text-[10.5px] font-bold uppercase">Pagamento</TableHead>
                  <TableHead className="text-right text-[10.5px] font-bold uppercase">Valor Venda</TableHead>
                  <TableHead className="text-center text-[10.5px] font-bold uppercase">Comprovante</TableHead>
                  <TableHead className="text-right text-[10.5px] font-bold uppercase">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSales.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-8 text-xs text-muted-foreground">
                      Nenhuma venda encontrada neste período/filtro.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredSales.map((s, idx) => (
                    <TableRow key={`${s.id}-${idx}`} className={!s.includedInSandbox ? 'opacity-50 bg-muted/20' : 'hover:bg-muted/25'}>
                      <TableCell className="text-center">
                        <Checkbox
                          checked={s.includedInSandbox}
                          onCheckedChange={(checked) =>
                            setExcludedSaleIds((prev) => ({ ...prev, [s.id]: !checked }))
                          }
                          title="Incluir ou excluir esta venda do cálculo do Sandbox"
                        />
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {s.dateStr || new Date(s.date).toLocaleDateString('pt-BR')}
                      </TableCell>
                      <TableCell>
                        <div className="font-bold text-xs text-foreground">{s.cliente}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {s.modelo} • {getStoreDisplayName(s)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {s.pixCash > 0 && (
                            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 px-1.5 py-0">
                              PIX/Din: {formatCurrencyBRL(s.pixCash)}
                            </Badge>
                          )}
                          {s.financiamento > 0 && (
                            <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30 px-1.5 py-0">
                              {s.banco || 'Financ.'}: {formatCurrencyBRL(s.financiamento)}
                            </Badge>
                          )}
                          {s.cartao > 0 && (
                            <Badge variant="outline" className="bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/30 px-1.5 py-0">
                              Cartão: {formatCurrencyBRL(s.cartao)}
                            </Badge>
                          )}
                          {s.carta_credito > 0 && (
                            <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 px-1.5 py-0">
                              Consórcio: {formatCurrencyBRL(s.carta_credito)}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono font-bold text-xs text-primary whitespace-nowrap">
                        {formatCurrencyBRL(s.valor)}
                      </TableCell>
                      <TableCell className="text-center">
                        {s.hasReceipts ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <Badge
                              className={`text-[10px] font-bold gap-1 px-2 py-0.5 ${
                                s.reconciliation.overallStatus === 'justified'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-amber-500 text-white'
                              }`}
                            >
                              {s.reconciliation.overallStatus === 'justified' ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <AlertTriangle className="w-3 h-3" />
                              )}
                              {s.reconciliation.overallStatus === 'justified'
                                ? `100% (${s.receiptsCount})`
                                : `${s.receiptsCount} anexo(s)`}
                            </Badge>
                            {s.reconciliation.overallStatus === 'partial' && s.reconciliation.missingTotal > 0 && (
                              <span className="text-[9.5px] font-semibold text-amber-700 dark:text-amber-400">
                                Falta {formatCurrencyBRL(s.reconciliation.missingTotal)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <Badge variant="outline" className="text-rose-600 border-rose-300 bg-rose-50 dark:bg-rose-950/40 text-[10px] font-bold gap-1 px-2 py-0.5">
                            <AlertCircle className="w-3 h-3" />
                            Sem anexo
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button
                          size="sm"
                          variant={s.hasReceipts ? 'default' : 'outline'}
                          className="h-7 px-2.5 text-[11px] font-semibold gap-1 rounded-lg"
                          onClick={() => handleOpenReceiptModal(s)}
                        >
                          <Eye className="w-3 h-3" />
                          <span>{s.hasReceipts ? 'Ver' : 'Anexar'}</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {selectedSaleForModal && (
        <SaleReceiptsModal
          open={modalOpen}
          onOpenChange={(open) => {
            setModalOpen(open);
            if (!open) {
              void syncReceipts();
            }
          }}
          sale={selectedSaleForModal}
          vehicleName={selectedSaleForModal.external_data?.vehicle_model_custom}
        />
      )}
    </div>
  );
}
