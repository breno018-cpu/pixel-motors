import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  FileCheck2,
  Paperclip,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Eye,
  Calendar,
  Store,
  CreditCard,
  Landmark,
  QrCode,
  RefreshCw,
  Download,
  Users,
  ShieldCheck,
  Filter,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SaleReceiptsModal } from '@/components/sales/SaleReceiptsModal';
import {
  fetchAllCloudReceiptsMap,
  getSaleReceipts,
  type PaymentReceipt,
} from '@/components/sales/ReceiptAttachmentManager';
import { reconcileSaleReceipts } from '@/lib/receiptOcrParser';
import { ConsolidatedSaleItem } from '@/hooks/useConsolidatedSales';
import { formatCurrencyBRL } from '@/lib/dealershipSheetParser';
import { getStoreDisplayName } from '@/lib/storeResolution';
import { getLocalTodayDateString } from '@/lib/fiscalDates';

interface ExecutiveSalesReceiptsAuditorProps {
  sales: ConsolidatedSaleItem[];
}

const MONTHS_LABELS: Record<string, string> = {
  '01': 'Janeiro',
  '02': 'Fevereiro',
  '03': 'Março',
  '04': 'Abril',
  '05': 'Maio',
  '06': 'Junho',
  '07': 'Julho',
  '08': 'Agosto',
  '09': 'Setembro',
  '10': 'Outubro',
  '11': 'Novembro',
  '12': 'Dezembro',
};

type AuditStatusFilter = 'all' | 'justified' | 'partial' | 'missing_receipt';
type PaymentMethodFilter = 'all' | 'pix_dinheiro' | 'financiamento' | 'cartao' | 'consorcio';

export function ExecutiveSalesReceiptsAuditor({ sales }: ExecutiveSalesReceiptsAuditorProps) {
  const currentMonthKey = getLocalTodayDateString().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [searchTerm, setSearchTerm] = useState('');
  const [storeFilter, setStoreFilter] = useState('all');
  const [receiptFilter, setReceiptFilter] = useState<AuditStatusFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentMethodFilter>('all');
  const [selectedSellerFilter, setSelectedSellerFilter] = useState<string>('all');
  const [selectedSaleForModal, setSelectedSaleForModal] = useState<any | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [cloudReceiptsMap, setCloudReceiptsMap] = useState<Record<string, PaymentReceipt[]>>({});
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);

  const syncCloudReceipts = useCallback(async () => {
    setIsSyncingCloud(true);
    try {
      const map = await fetchAllCloudReceiptsMap();
      setCloudReceiptsMap(map);
    } finally {
      setIsSyncingCloud(false);
    }
  }, []);

  useEffect(() => {
    void syncCloudReceipts();
  }, [syncCloudReceipts]);

  // Lista dinâmica de meses disponíveis (mês atual + últimos 4 meses + meses das vendas)
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    set.add(currentMonthKey);
    const now = new Date();
    for (let i = 1; i <= 4; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    sales.forEach((s) => {
      const d = new Date(s.date);
      if (!isNaN(d.getTime())) {
        set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      }
    });
    return Array.from(set).sort().reverse();
  }, [sales, currentMonthKey]);

  // Mapeia cada venda verificando comprovantes REAIS da nuvem (Supabase DB + Storage) + cache local
  const salesWithReceiptStatus = useMemo(() => {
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

      const reconciliation = reconcileSaleReceipts(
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

      const hasReceipts = realReceipts.length > 0;
      const auditBucket: Exclude<AuditStatusFilter, 'all'> = !hasReceipts
        ? 'missing_receipt'
        : reconciliation.overallStatus === 'justified'
          ? 'justified'
          : 'partial';

      const saleTotal = Number(sale.valor) || 0;
      const provenTotal = hasReceipts ? Math.min(saleTotal, reconciliation.provenTotal || 0) : 0;
      const missingAmount = Math.max(0, saleTotal - provenTotal);

      return {
        ...sale,
        receiptsCount: realReceipts.length,
        hasReceipts,
        auditBucket,
        provenTotal,
        missingAmount,
        reconciliation,
      };
    });
  }, [sales, cloudReceiptsMap]);

  const availableUnits = useMemo(() => {
    const set = new Set<string>();
    salesWithReceiptStatus.forEach((s) => {
      const label = getStoreDisplayName(s);
      if (label) set.add(label);
    });
    return Array.from(set).sort();
  }, [salesWithReceiptStatus]);

  // Base da competência + loja (usada para KPIs, rankings e contadores dos filtros)
  const scopedMonthSales = useMemo(() => {
    return salesWithReceiptStatus.filter((sale) => {
      if (selectedMonth !== 'all') {
        const d = new Date(sale.date);
        const saleMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (saleMonth !== selectedMonth) return false;
      }
      if (storeFilter !== 'all') {
        const unitName = getStoreDisplayName(sale);
        if (unitName !== storeFilter) return false;
      }
      return true;
    });
  }, [salesWithReceiptStatus, selectedMonth, storeFilter]);

  // Estatísticas financeiras e operacionais da auditoria
  const auditStats = useMemo(() => {
    const total = scopedMonthSales.length;
    let justified = 0;
    let partial = 0;
    let missingReceipts = 0;
    let totalValue = 0;
    let provenValue = 0;
    let pendingValue = 0;

    scopedMonthSales.forEach((s) => {
      const val = Number(s.valor) || 0;
      totalValue += val;
      if (s.auditBucket === 'justified') {
        justified++;
        provenValue += val;
      } else if (s.auditBucket === 'partial') {
        partial++;
        provenValue += s.provenTotal;
        pendingValue += s.missingAmount;
      } else {
        missingReceipts++;
        pendingValue += val;
      }
    });

    const withReceipts = justified + partial;
    const complianceRate = total > 0 ? (withReceipts / total) * 100 : 0;
    const financialCoverageRate = totalValue > 0 ? (provenValue / totalValue) * 100 : 0;

    return {
      total,
      justified,
      partial,
      withReceipts,
      missingReceipts,
      complianceRate,
      totalValue,
      provenValue,
      pendingValue,
      financialCoverageRate,
    };
  }, [scopedMonthSales]);

  // Resumo por loja e ranking de pendências por vendedor
  const { storeBreakdown, sellerPendingList } = useMemo(() => {
    const storesMap = new Map<string, { label: string; total: number; ok: number; pending: number; pendingVal: number }>();

    const sellersMap = new Map<string, { name: string; total: number; ok: number; pending: number; pendingVal: number }>();

    scopedMonthSales.forEach((s) => {
      const unitLabel = getStoreDisplayName(s) || 'Concessionária';
      const stPrev = storesMap.get(unitLabel) || { label: unitLabel, total: 0, ok: 0, pending: 0, pendingVal: 0 };
      stPrev.total++;
      if (s.hasReceipts) {
        stPrev.ok++;
      } else {
        stPrev.pending++;
        stPrev.pendingVal += Number(s.valor) || 0;
      }
      storesMap.set(unitLabel, stPrev);

      const sellerName = (s.vendedor || 'Sem Vendedor').trim();
      const prev = sellersMap.get(sellerName) || { name: sellerName, total: 0, ok: 0, pending: 0, pendingVal: 0 };
      prev.total++;
      if (s.auditBucket === 'justified') {
        prev.ok++;
      } else {
        prev.pending++;
        prev.pendingVal += s.auditBucket === 'partial' ? s.missingAmount : Number(s.valor) || 0;
      }
      sellersMap.set(sellerName, prev);
    });

    const sellerRanking = Array.from(sellersMap.values())
      .sort((a, b) => b.pending - a.pending || b.pendingVal - a.pendingVal)
      .slice(0, 6);

    return {
      storeBreakdown: Array.from(storesMap.entries()).map(([key, data]) => ({ key, ...data })),
      sellerPendingList: sellerRanking,
    };
  }, [scopedMonthSales]);

  // Filtros combinados finais da listagem
  const filteredSales = useMemo(() => {
    return scopedMonthSales.filter((sale) => {
      if (receiptFilter !== 'all' && sale.auditBucket !== receiptFilter) return false;

      if (selectedSellerFilter !== 'all') {
        const sellerName = (sale.vendedor || 'Sem Vendedor').trim();
        if (sellerName !== selectedSellerFilter) return false;
      }

      if (paymentFilter !== 'all') {
        if (paymentFilter === 'pix_dinheiro' && (sale.pix || 0) + (sale.dinheiro || 0) <= 0) return false;
        if (paymentFilter === 'financiamento' && (sale.financiamento || 0) <= 0) return false;
        if (paymentFilter === 'cartao' && (sale.cartao || 0) <= 0) return false;
        if (paymentFilter === 'consorcio' && (sale.carta_credito || 0) <= 0) return false;
      }

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const matches =
          (sale.cliente || '').toLowerCase().includes(q) ||
          (sale.chassi || '').toLowerCase().includes(q) ||
          (sale.modelo || '').toLowerCase().includes(q) ||
          (sale.vendedor || '').toLowerCase().includes(q) ||
          (sale.contract_number || '').toLowerCase().includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [scopedMonthSales, receiptFilter, selectedSellerFilter, paymentFilter, searchTerm]);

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

  const selectedMonthLabel = useMemo(() => {
    if (selectedMonth === 'all') return 'Todos os Períodos';
    const [y, m] = selectedMonth.split('-');
    return `${MONTHS_LABELS[m] || m} de ${y}`;
  }, [selectedMonth]);

  const handleExportCsv = () => {
    const header = ['Data', 'Contrato', 'Cliente', 'Modelo', 'Chassi', 'Loja', 'Vendedor', 'Valor Venda', 'Anexos', 'Status Auditoria'];
    const rows = filteredSales.map((s) => [
      s.dateStr || new Date(s.date).toLocaleDateString('pt-BR'),
      s.contract_number || '',
      s.cliente || '',
      s.modelo || '',
      s.chassi || '',
      getStoreDisplayName(s),
      s.vendedor || '',
      String(Number(s.valor || 0).toFixed(2)).replace('.', ','),
      String(s.receiptsCount),
      s.auditBucket === 'justified'
        ? '100% Conferido'
        : s.auditBucket === 'partial'
          ? `Parcial (Falta R$ ${s.missingAmount.toFixed(2)})`
          : 'Pendente',
    ]);
    const csv = [header, ...rows]
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';'))
      .join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `auditoria-comprovantes-${selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* 1. CABEÇALHO EXECUTIVO + 4 CARDS DE AUDITORIA FINANCEIRA */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-2xl border shadow-xs bg-gradient-to-br from-primary/[0.06] via-card to-card">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wide">
                Vendas • {selectedMonthLabel}
              </p>
              <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <FileCheck2 className="w-4 h-4" />
              </div>
            </div>
            <div>
              <h3 className="text-2xl font-black text-foreground">{auditStats.total} vendas</h3>
              <p className="text-xs font-semibold text-muted-foreground mt-0.5">
                Volume: <span className="text-foreground font-bold">{formatCurrencyBRL(auditStats.totalValue)}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border border-emerald-500/25 shadow-xs bg-emerald-500/[0.04]">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide">
                100% Conferidos / Anexados
              </p>
              <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div>
              <h3 className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                {auditStats.withReceipts} {auditStats.withReceipts === 1 ? 'venda' : 'vendas'}
              </h3>
              <p className="text-xs font-semibold text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">
                {auditStats.justified} conferidas 100% • <span className="font-bold">{formatCurrencyBRL(auditStats.provenValue)}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border border-rose-500/25 shadow-xs bg-rose-500/[0.04]">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wide">
                Pendência de Comprovante
              </p>
              <div className="w-8 h-8 rounded-lg bg-rose-500/15 text-rose-600 flex items-center justify-center">
                <AlertCircle className="w-4 h-4" />
              </div>
            </div>
            <div>
              <h3 className="text-2xl font-black text-rose-600 dark:text-rose-400">
                {auditStats.missingReceipts} sem anexo
                {auditStats.partial > 0 && (
                  <span className="text-xs font-bold text-amber-600 dark:text-amber-400 ml-1.5">
                    + {auditStats.partial} parciais
                  </span>
                )}
              </h3>
              <p className="text-xs font-semibold text-rose-700/80 dark:text-rose-300/80 mt-0.5">
                Sem lastro: <span className="font-bold">{formatCurrencyBRL(auditStats.pendingValue)}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border shadow-xs bg-card">
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wide">
                Conformidade Documental
              </p>
              <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
            </div>
            <div>
              <div className="flex items-baseline justify-between">
                <h3 className="text-2xl font-black text-primary">{auditStats.complianceRate.toFixed(1)}%</h3>
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {auditStats.financialCoverageRate.toFixed(0)}% em R$
                </span>
              </div>
              <Progress value={auditStats.complianceRate} className="h-1.5 mt-1.5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 2. PAINEL DE VISÃO POR LOJA & PENDÊNCIAS POR VENDEDOR */}
      {scopedMonthSales.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          <Card className="lg:col-span-5 rounded-2xl border shadow-xs">
            <CardHeader className="p-3.5 pb-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-primary" />
                Auditoria por Unidade
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3.5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {storeBreakdown.map((st) => {
                const pct = st.total > 0 ? Math.round((st.ok / st.total) * 100) : 0;
                const active = storeFilter === st.key;
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => setStoreFilter(active ? 'all' : st.key)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      active
                        ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                        : 'border-border bg-muted/20 hover:bg-muted/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground">{st.label}</span>
                      <Badge variant="outline" className="text-[10px] font-mono px-1.5 py-0">
                        {pct}%
                      </Badge>
                    </div>
                    <Progress value={pct} className="h-1.5 my-2" />
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>{st.ok}/{st.total} anexadas</span>
                      {st.pending > 0 ? (
                        <span className="font-bold text-rose-600 dark:text-rose-400">{st.pending} pend.</span>
                      ) : (
                        <span className="font-bold text-emerald-600">Em dia</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <Card className="lg:col-span-7 rounded-2xl border shadow-xs">
            <CardHeader className="p-3.5 pb-2 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-primary" />
                Pendências por Vendedor (clique para filtrar)
              </CardTitle>
              {selectedSellerFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedSellerFilter('all')}
                  className="text-[11px] font-semibold text-primary hover:underline"
                >
                  Limpar vendedor
                </button>
              )}
            </CardHeader>
            <CardContent className="p-3.5 pt-1 flex flex-wrap gap-2">
              {sellerPendingList.map((seller) => {
                const isSelected = selectedSellerFilter === seller.name;
                return (
                  <button
                    key={seller.name}
                    type="button"
                    onClick={() => setSelectedSellerFilter(isSelected ? 'all' : seller.name)}
                    className={`px-3 py-2 rounded-xl border text-left transition-all flex items-center gap-2.5 ${
                      isSelected
                        ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                        : 'border-border bg-muted/20 hover:bg-muted/50'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-foreground leading-tight">{seller.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {seller.ok}/{seller.total} OK
                      </div>
                    </div>
                    {seller.pending > 0 ? (
                      <Badge className="bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20 text-[10px] font-bold">
                        {seller.pending} pend.
                      </Badge>
                    ) : (
                      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-bold">
                        100%
                      </Badge>
                    )}
                  </button>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 3. TABELA DE VENDAS, PILLS DE SITUAÇÃO E CONCILIAÇÃO */}
      <Card className="rounded-2xl border shadow-xs overflow-hidden">
        <CardHeader className="p-4 sm:p-5 border-b bg-muted/30 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <Paperclip className="w-4 h-4 text-primary" />
                Auditoria Executiva de Comprovantes • {selectedMonthLabel}
              </CardTitle>
              <CardDescription className="text-xs">
                Conferência em 1 clique dos recibos reais de PIX, depósitos, cartão e faturamento por venda.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                  <SelectTrigger className="h-8 text-xs w-44 rounded-xl font-bold bg-background">
                    <SelectValue placeholder="Mês" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os Meses</SelectItem>
                    {availableMonths.map((mKey) => {
                      const [y, m] = mKey.split('-');
                      return (
                        <SelectItem key={mKey} value={mKey}>
                          {MONTHS_LABELS[m] || m} de {y}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <Select value={storeFilter} onValueChange={setStoreFilter}>
                <SelectTrigger className="h-8 text-xs w-36 rounded-xl bg-background">
                  <SelectValue placeholder="Loja" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as Lojas</SelectItem>
                  {availableUnits.map((unit) => (
                    <SelectItem key={unit} value={unit}>
                      {unit}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={paymentFilter} onValueChange={(v: PaymentMethodFilter) => setPaymentFilter(v)}>
                <SelectTrigger className="h-8 text-xs w-40 rounded-xl bg-background">
                  <SelectValue placeholder="Pagamento" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos Pagamentos</SelectItem>
                  <SelectItem value="pix_dinheiro">PIX / Dinheiro</SelectItem>
                  <SelectItem value="financiamento">Financiamento</SelectItem>
                  <SelectItem value="cartao">Cartão</SelectItem>
                  <SelectItem value="consorcio">Consórcio</SelectItem>
                </SelectContent>
              </Select>

              <div className="relative w-44">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="h-8 pl-8 text-xs rounded-xl bg-background"
                  placeholder="Cliente, chassi..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleExportCsv}
                disabled={filteredSales.length === 0}
                className="h-8 px-2.5 text-xs rounded-xl gap-1.5 bg-background font-semibold"
                title="Exportar lista filtrada para CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">CSV</span>
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void syncCloudReceipts()}
                disabled={isSyncingCloud}
                className="h-8 px-2.5 text-xs rounded-xl gap-1.5 bg-background font-semibold"
                title="Atualizar comprovantes salvos na nuvem"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? 'animate-spin text-primary' : ''}`} />
                <span className="hidden sm:inline">{isSyncingCloud ? 'Sincronizando...' : 'Sincronizar'}</span>
              </Button>
            </div>
          </div>

          {/* Pills rápidos de situação */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1 mr-1">
              <Filter className="w-3 h-3" /> Situação:
            </span>
            {[
              { key: 'all' as const, label: 'Todas', count: auditStats.total, cls: '' },
              { key: 'justified' as const, label: '100% Conferido', count: auditStats.justified, cls: 'text-emerald-700 dark:text-emerald-400' },
              { key: 'partial' as const, label: 'Parcial / Divergente', count: auditStats.partial, cls: 'text-amber-700 dark:text-amber-400' },
              { key: 'missing_receipt' as const, label: 'Sem Comprovante', count: auditStats.missingReceipts, cls: 'text-rose-700 dark:text-rose-400' },
            ].map((pill) => {
              const active = receiptFilter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setReceiptFilter(pill.key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all flex items-center gap-1.5 ${
                    active
                      ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                      : `bg-background hover:bg-muted border-border ${pill.cls}`
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`px-1.5 py-0 rounded-full text-[10px] font-mono font-bold ${
                      active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Data</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Motocicleta &amp; Chassi</TableHead>
                  <TableHead>Loja / Vendedor</TableHead>
                  <TableHead className="text-right">Valor da Venda</TableHead>
                  <TableHead>Forma de Pagamento</TableHead>
                  <TableHead className="text-center">Conciliação</TableHead>
                  <TableHead className="w-24 text-right">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSales.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-10 text-muted-foreground text-xs">
                      Nenhuma venda encontrada para {selectedMonthLabel} com os filtros selecionados.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredSales.map((sale) => (
                    <TableRow key={sale.id} className="hover:bg-muted/30 transition-colors">
                      <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {sale.dateStr || new Date(sale.date).toLocaleDateString('pt-BR')}
                      </TableCell>

                      <TableCell>
                        <div className="font-bold text-xs text-foreground">{sale.cliente}</div>
                        {sale.contract_number && (
                          <div className="text-[10px] text-muted-foreground font-mono">{sale.contract_number}</div>
                        )}
                      </TableCell>

                      <TableCell>
                        <div className="font-medium text-xs text-foreground">{sale.modelo}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">
                          {sale.chassi ? `Chassi: ${sale.chassi}` : 'Chassi não informado'}
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="text-xs font-semibold text-foreground">{getStoreDisplayName(sale)}</div>
                        <div className="text-[11px] text-muted-foreground">Vend.: {sale.vendedor || '—'}</div>
                      </TableCell>

                      <TableCell className="text-right font-bold text-xs text-primary whitespace-nowrap">
                        {formatCurrencyBRL(sale.valor)}
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {(sale.dinheiro > 0 || sale.pix > 0) && (
                            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 gap-1 px-1.5 py-0">
                              <QrCode className="w-2.5 h-2.5" />
                              PIX/Dinheiro: {formatCurrencyBRL(sale.dinheiro + sale.pix)}
                            </Badge>
                          )}
                          {sale.financiamento > 0 && (
                            <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30 gap-1 px-1.5 py-0">
                              <Landmark className="w-2.5 h-2.5" />
                              {sale.banco || 'Financ.'}: {formatCurrencyBRL(sale.financiamento)}
                            </Badge>
                          )}
                          {sale.cartao > 0 && (
                            <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 gap-1 px-1.5 py-0">
                              <CreditCard className="w-2.5 h-2.5" />
                              Cartão: {formatCurrencyBRL(sale.cartao)}
                            </Badge>
                          )}
                          {sale.carta_credito > 0 && (
                            <Badge variant="outline" className="bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/30 gap-1 px-1.5 py-0">
                              Consórcio: {formatCurrencyBRL(sale.carta_credito)}
                            </Badge>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="text-center">
                        {sale.hasReceipts ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <Badge
                              className={`text-[10px] font-bold gap-1 px-2 py-0.5 ${
                                sale.auditBucket === 'justified'
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-amber-500 hover:bg-amber-600 text-white'
                              }`}
                            >
                              {sale.auditBucket === 'justified' ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <AlertTriangle className="w-3 h-3" />
                              )}
                              {sale.auditBucket === 'justified'
                                ? '100% Conferido'
                                : `${sale.receiptsCount} ${sale.receiptsCount === 1 ? 'anexo' : 'anexos'}`}
                            </Badge>
                            {sale.auditBucket === 'partial' && sale.missingAmount > 0 && (
                              <span className="text-[9.5px] font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                                Falta {formatCurrencyBRL(sale.missingAmount)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <Badge variant="outline" className="text-rose-600 border-rose-300 bg-rose-50 dark:bg-rose-950/40 text-[10px] font-bold gap-1 px-2 py-0.5">
                            <AlertCircle className="w-3 h-3" />
                            Pendente
                          </Badge>
                        )}
                      </TableCell>

                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant={sale.hasReceipts ? 'default' : 'outline'}
                          className="h-7 text-[11px] font-semibold gap-1 px-2.5 rounded-lg"
                          onClick={() => handleOpenReceiptModal(sale)}
                        >
                          <Eye className="w-3 h-3" />
                          <span>{sale.hasReceipts ? 'Ver' : 'Anexar'}</span>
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

      {/* Modal de Comprovantes */}
      {selectedSaleForModal && (
        <SaleReceiptsModal
          open={modalOpen}
          onOpenChange={(open) => {
            setModalOpen(open);
            if (!open) {
              void syncCloudReceipts();
            }
          }}
          sale={selectedSaleForModal}
          vehicleName={selectedSaleForModal.external_data?.vehicle_model_custom}
        />
      )}
    </div>
  );
}
