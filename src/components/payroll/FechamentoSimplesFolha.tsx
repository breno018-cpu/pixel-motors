import { useState, useMemo, useEffect } from 'react';
import {
  Save,
  FileText,
  Plus,
  Trash2,
  RefreshCw,
  Search,
  Sliders,
  CheckCircle2,
  PlusCircle,
  MinusCircle,
  DollarSign,
  Sparkles,
  Bike,
  ChevronLeft,
  ChevronRight,
  Eye,
  Building2,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import type {
  FuncionarioConcessionaria,
  FolhaMensalItem,
} from '@/hooks/useFolhaConcessionaria';
import type {
  EmpresaFolhaConfig,
  ResultadoFolhaFuncionario,
  VariaveisFolhaEntrada,
} from '@/lib/folhaCalculos';
import { resolveSaleStore } from '@/lib/storeResolution';
import { sanitizarTextoHolerite } from '@/components/payroll/HoleriteModal';
import {
  buildDefaultIndividualConfig,
  calcularFolhaComConfigIndividual,
  type AdicionalOuDescontoManual,
  type ConfigIndividualColaborador,
} from '@/lib/payrollIndividualConfig';

function parseBRL(raw: string): number {
  const cleaned = String(raw || '')
    .replace(/[R$\s]/g, '')
    .replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function fmtMoney(v?: number): string {
  return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function numToStr(v?: number): string {
  const n = Number(v) || 0;
  return n > 0 ? String(n).replace('.', ',') : '';
}

function getInitials(name?: string): string {
  const parts = (name || 'C').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getAvatarTone(dept?: string): string {
  const d = (dept || '').toUpperCase();
  if (d === 'GERENCIA') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  if (d === 'MECANICA') return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30';
  if (d === 'VENDAS') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  return 'bg-primary/10 text-primary border-primary/25';
}

interface MesRowDraft {
  qtdVendasStr: string;
  qtdCaptacaoStr: string;
  valorVendidoStr: string;
  qtdMontagensStr: string;
  qtdRevisoesStr: string;
  qtdMotosLojaStr: string;
  adicionais: Array<{ id: string; descricao: string; valorStr: string }>;
  descontos: Array<{ id: string; descricao: string; valorStr: string }>;
  observacao: string;
}

interface FechamentoSimplesFolhaProps {
  funcionarios: FuncionarioConcessionaria[];
  folhas: FolhaMensalItem[];
  empresa: EmpresaFolhaConfig;
  obterConfigParaLoja: (storeId?: string | null) => EmpresaFolhaConfig;
  obterVendasSistemaColaborador?: (func: FuncionarioConcessionaria) => any;
  savedConfigs: Record<string, ConfigIndividualColaborador>;
  mesReferencia: string;
  onSalvarFolha: (func: FuncionarioConcessionaria, vars: VariaveisFolhaEntrada) => Promise<any>;
  onAbrirHolerite: (item: {
    empresa: EmpresaFolhaConfig;
    funcionario: FuncionarioConcessionaria;
    folha: ResultadoFolhaFuncionario;
    variaveis?: VariaveisFolhaEntrada;
    rawPayslip?: any;
  }) => void;
  onIrParaConfigIndividual: () => void;
}

export function FechamentoSimplesFolha({
  funcionarios,
  folhas,
  empresa,
  obterConfigParaLoja,
  obterVendasSistemaColaborador,
  savedConfigs,
  mesReferencia,
  onSalvarFolha,
  onAbrirHolerite,
  onIrParaConfigIndividual,
}: FechamentoSimplesFolhaProps) {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, MesRowDraft>>({});
  const [selectedFuncId, setSelectedFuncId] = useState<string>('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  useEffect(() => {
    setDrafts({});
  }, [mesReferencia]);

  const getConfig = (func: FuncionarioConcessionaria): ConfigIndividualColaborador => {
    return savedConfigs[func.id] || buildDefaultIndividualConfig(func, empresa);
  };

  const buildInitialRow = (func: FuncionarioConcessionaria): MesRowDraft => {
    const folhaExistente = folhas.find((f) => f.funcionarioId === func.id);
    const vars = folhaExistente?.variaveisEntrada;
    const cfg = getConfig(func);

    if (vars) {
      const adicionais: Array<{ id: string; descricao: string; valorStr: string }> = (
        vars.comissoesDetalhadas || []
      ).map((c, i) => ({
        id: c.id || `add-${i}`,
        descricao: c.nome || '',
        valorStr: numToStr(c.valor),
      }));
      if ((vars.outrosProventos || 0) > 0) {
        adicionais.push({
          id: 'legacy-outros',
          descricao: vars.outrosProventosDescricao || 'Adicional',
          valorStr: numToStr(vars.outrosProventos),
        });
      }
      if ((vars.bonusMetaBatida || vars.bonusMetas || 0) > 0) {
        adicionais.push({
          id: 'legacy-bonus',
          descricao: 'Bônus / Meta',
          valorStr: numToStr(vars.bonusMetaBatida || vars.bonusMetas),
        });
      }

      const descontos: Array<{ id: string; descricao: string; valorStr: string }> = (
        vars.descontosDetalhados || []
      ).map((d, i) => ({
        id: d.id || `desc-${i}`,
        descricao: d.nome || '',
        valorStr: numToStr(d.valor),
      }));
      if ((vars.outrosDescontos || 0) > 0) {
        descontos.push({
          id: 'legacy-desc',
          descricao: vars.outrosDescontosDescricao || 'Desconto / Vale',
          valorStr: numToStr(vars.outrosDescontos),
        });
      }

      return {
        qtdVendasStr: numToStr(
          cfg.temCaptacaoPropria ? vars.motosMarketingLoja : vars.motosVendidas
        ),
        qtdCaptacaoStr: numToStr(vars.motosMarketingProprio),
        valorVendidoStr: numToStr(vars.vendasTotalReais),
        qtdMontagensStr: numToStr(vars.motosMontadas),
        qtdRevisoesStr: numToStr(vars.revisoesExecutadas),
        qtdMotosLojaStr: numToStr(vars.motosLojaGerente),
        adicionais,
        descontos,
        observacao: vars.cadernoAnotacoes || '',
      };
    }

    const vendasAuto = obterVendasSistemaColaborador ? obterVendasSistemaColaborador(func) : null;
    return {
      qtdVendasStr: numToStr(
        cfg.tipoComissao === 'por_moto' || cfg.tipoComissao === 'faixa'
          ? cfg.temCaptacaoPropria
            ? vendasAuto?.motosMarketingLoja
            : vendasAuto?.totalContratos || vendasAuto?.motosVendidas
          : 0
      ),
      qtdCaptacaoStr: numToStr(cfg.temCaptacaoPropria ? vendasAuto?.motosMarketingProprio : 0),
      valorVendidoStr: numToStr(
        cfg.tipoComissao === 'percentual' ? vendasAuto?.valorTotalVendido : 0
      ),
      qtdMontagensStr: numToStr(cfg.tipoComissao === 'oficina' ? vendasAuto?.motosMontadas : 0),
      qtdRevisoesStr: '',
      qtdMotosLojaStr: numToStr(cfg.tipoComissao === 'gerencia' ? vendasAuto?.motosLojaGerente : 0),
      adicionais: [],
      descontos: [],
      observacao: '',
    };
  };

  const getRow = (func: FuncionarioConcessionaria): MesRowDraft => {
    return drafts[func.id] || buildInitialRow(func);
  };

  const updateRow = (func: FuncionarioConcessionaria, updater: (cur: MesRowDraft) => MesRowDraft) => {
    setDrafts((prev) => ({
      ...prev,
      [func.id]: updater(prev[func.id] || buildInitialRow(func)),
    }));
  };

  const filteredFuncionarios = useMemo(() => {
    const q = search.trim().toLowerCase();
    return funcionarios.filter((f) => {
      if (!q) return true;
      return (
        (f.nome || '').toLowerCase().includes(q) ||
        (f.cargo || '').toLowerCase().includes(q) ||
        (f.storeName || '').toLowerCase().includes(q)
      );
    });
  }, [funcionarios, search]);

  const computedRows = useMemo(() => {
    return filteredFuncionarios.map((func) => {
      const cfg = getConfig(func);
      const row = getRow(func);
      const storeId = func.store_id || resolveSaleStore({ vendedor: func.nome }).storeId;
      const cfgLoja = obterConfigParaLoja(storeId);
      const adicionais: AdicionalOuDescontoManual[] = row.adicionais.map((a) => ({
        id: a.id,
        descricao: a.descricao,
        valor: parseBRL(a.valorStr),
      }));
      const descontos: AdicionalOuDescontoManual[] = row.descontos.map((d) => ({
        id: d.id,
        descricao: d.descricao,
        valor: parseBRL(d.valorStr),
      }));

      const calc = calcularFolhaComConfigIndividual({
        func,
        config: cfg,
        mesReferencia,
        empresa: cfgLoja,
        qtdVendas: parseBRL(row.qtdVendasStr),
        qtdCaptacaoPropria: parseBRL(row.qtdCaptacaoStr),
        valorTotalVendido: parseBRL(row.valorVendidoStr),
        qtdMontagens: parseBRL(row.qtdMontagensStr),
        qtdRevisoes: parseBRL(row.qtdRevisoesStr),
        qtdMotosLoja: parseBRL(row.qtdMotosLojaStr),
        adicionais,
        descontos,
        observacao: row.observacao,
      });

      const folhaExistente = folhas.find((f) => f.funcionarioId === func.id) || null;
      return { func, cfg, row, cfgLoja, storeId, calc, folhaExistente };
    });
  }, [filteredFuncionarios, drafts, savedConfigs, folhas, mesReferencia, empresa, obterConfigParaLoja]);

  // Mantém sempre um colaborador selecionado
  const activeIndex = useMemo(() => {
    if (computedRows.length === 0) return -1;
    const idx = computedRows.findIndex((r) => r.func.id === selectedFuncId);
    return idx >= 0 ? idx : 0;
  }, [computedRows, selectedFuncId]);

  const activeItem = activeIndex >= 0 ? computedRows[activeIndex] : null;

  const totals = useMemo(() => {
    return computedRows.reduce(
      (acc, r) => {
        acc.bruto += Number(r.calc.resultado.totalProventos) || 0;
        acc.comissoes += Number(r.calc.resultado.totalComissoes) || 0;
        acc.descontos += Number(r.calc.resultado.totalDescontos) || 0;
        acc.liquido += Number(r.calc.resultado.salarioLiquido) || 0;
        return acc;
      },
      { bruto: 0, comissoes: 0, descontos: 0, liquido: 0 }
    );
  }, [computedRows]);

  const handlePuxarVendasUm = (func: FuncionarioConcessionaria) => {
    if (!obterVendasSistemaColaborador) return;
    const vendas = obterVendasSistemaColaborador(func);
    const cfg = getConfig(func);
    updateRow(func, (cur) => ({
      ...cur,
      qtdVendasStr: numToStr(
        cfg.temCaptacaoPropria
          ? vendas?.motosMarketingLoja
          : vendas?.totalContratos || vendas?.motosVendidas
      ),
      qtdCaptacaoStr: numToStr(cfg.temCaptacaoPropria ? vendas?.motosMarketingProprio : 0),
      valorVendidoStr: numToStr(vendas?.valorTotalVendido),
      qtdMontagensStr: numToStr(vendas?.motosMontadas),
      qtdMotosLojaStr: numToStr(vendas?.motosLojaGerente),
    }));
    toast({
      title: `Vendas sincronizadas (${func.nome})`,
      description: `${vendas?.totalContratos || vendas?.motosVendidas || 0} venda(s) puxadas do sistema.`,
    });
  };

  const handleSalvarUm = async (
    item: (typeof computedRows)[number],
    abrirContracheque: boolean
  ) => {
    setSavingId(item.func.id);
    let saved: any = null;
    try {
      saved = await onSalvarFolha(item.calc.funcionarioEfetivo, item.calc.variaveis);
      toast({
        title: `Folha de ${item.func.nome} salva!`,
        description: `Líquido: ${fmtMoney(item.calc.resultado.salarioLiquido)}`,
      });
    } catch {
      toast({
        variant: 'destructive',
        title: 'Não foi possível gravar na nuvem agora',
        description: abrirContracheque
          ? 'Abrindo o contracheque com os valores calculados.'
          : 'Verifique sua sessão de login e tente novamente.',
      });
    } finally {
      setSavingId(null);
    }

    if (abrirContracheque) {
      onAbrirHolerite({
        empresa: item.cfgLoja,
        funcionario: { ...item.calc.funcionarioEfetivo, store_id: item.storeId },
        folha: item.calc.resultado,
        variaveis: item.calc.variaveis,
        rawPayslip: saved?.rawPayslip || item.folhaExistente?.rawPayslip || null,
      });
    }
  };

  const handleSalvarTodos = async () => {
    setSavingAll(true);
    let okCount = 0;
    try {
      for (const item of computedRows) {
        try {
          await onSalvarFolha(item.calc.funcionarioEfetivo, item.calc.variaveis);
          okCount += 1;
        } catch {
          // continua tentando os demais
        }
      }
      if (okCount > 0) {
        toast({
          title: 'Folha do mês finalizada!',
          description: `${okCount} contracheques salvos • Total líquido ${fmtMoney(totals.liquido)}.`,
        });
      } else {
        toast({
          variant: 'destructive',
          title: 'Sessão desconectada',
          description: 'Faça login novamente para salvar a folha na nuvem.',
        });
      }
    } finally {
      setSavingAll(false);
    }
  };

  const goPrev = () => {
    if (computedRows.length === 0) return;
    const prevIdx = activeIndex > 0 ? activeIndex - 1 : computedRows.length - 1;
    setSelectedFuncId(computedRows[prevIdx].func.id);
  };

  const goNext = () => {
    if (computedRows.length === 0) return;
    const nextIdx = activeIndex < computedRows.length - 1 ? activeIndex + 1 : 0;
    setSelectedFuncId(computedRows[nextIdx].func.id);
  };

  return (
    <div className="space-y-4">
      {/* 1. CABEÇALHO COMPACTO + 4 KPIs AO VIVO */}
      <Card className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.07] via-card to-card shadow-sm overflow-hidden">
        <CardHeader className="p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 gap-1">
                  <Sparkles className="w-3 h-3" /> Passo 2 de 2
                </Badge>
                <Badge variant="outline" className="text-[10px] font-mono">
                  Competência {mesReferencia}
                </Badge>
              </div>
              <CardTitle className="text-base sm:text-lg font-black tracking-tight flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-600" />
                Finalização da Folha com Prévia do Contracheque
              </CardTitle>
              <CardDescription className="text-xs">
                Selecione a pessoa, preencha vendas / adicionais / descontos à esquerda e confira o contracheque pronto ao vivo à direita.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onIrParaConfigIndividual}
                className="h-9 text-xs font-semibold gap-1.5 rounded-xl"
              >
                <Sliders className="w-3.5 h-3.5" />
                Configuração
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingAll || computedRows.length === 0}
                onClick={() => void handleSalvarTodos()}
                className="h-9 text-xs gap-1.5 rounded-xl font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
              >
                <Save className="w-3.5 h-3.5" />
                {savingAll ? 'Salvando...' : `Salvar Toda a Folha (${computedRows.length})`}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-background/80 border border-border/60 p-3 min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground truncate">
                Total Bruto
              </span>
              <span className="font-mono text-sm sm:text-base font-black text-foreground tabular-nums whitespace-nowrap block mt-0.5">
                {fmtMoney(totals.bruto)}
              </span>
            </div>
            <div className="rounded-xl bg-background/80 border border-emerald-500/20 p-3 min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 truncate">
                Comissões &amp; Extras
              </span>
              <span className="font-mono text-sm sm:text-base font-black text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap block mt-0.5">
                {fmtMoney(totals.comissoes)}
              </span>
            </div>
            <div className="rounded-xl bg-background/80 border border-rose-500/20 p-3 min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 truncate">
                Descontos
              </span>
              <span className="font-mono text-sm sm:text-base font-black text-rose-600 dark:text-rose-400 tabular-nums whitespace-nowrap block mt-0.5">
                - {fmtMoney(totals.descontos)}
              </span>
            </div>
            <div className="rounded-xl bg-slate-900 dark:bg-emerald-600 text-white p-3 shadow-sm min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-white/75 truncate">
                Total Líquido a Pagar
              </span>
              <span className="font-mono text-sm sm:text-base font-black tabular-nums whitespace-nowrap block mt-0.5">
                {fmtMoney(totals.liquido)}
              </span>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* 2. SELETOR RÁPIDO DE COLABORADORES (PÍLULAS HORIZONTAIS + BUSCA) */}
      <Card className="rounded-2xl border border-border/80 bg-card shadow-xs">
        <CardContent className="p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar colaborador..."
                className="h-8 pl-8 text-xs bg-background rounded-lg"
              />
            </div>

            {activeItem && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground font-mono mr-1">
                  {activeIndex + 1} / {computedRows.length}
                </span>
                <Button type="button" variant="outline" size="sm" onClick={goPrev} className="h-8 px-2.5 text-xs rounded-lg gap-1">
                  <ChevronLeft className="w-3.5 h-3.5" /> Anterior
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={goNext} className="h-8 px-2.5 text-xs rounded-lg gap-1">
                  Próximo <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {computedRows.map((item) => {
              const isSelected = activeItem?.func.id === item.func.id;
              const isPago = item.folhaExistente?.rawStatus === 'pago';
              const isSalvo = Boolean(item.folhaExistente);
              return (
                <button
                  key={item.func.id}
                  type="button"
                  onClick={() => setSelectedFuncId(item.func.id)}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-left transition-all ${
                    isSelected
                      ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                      : 'bg-muted/30 hover:bg-muted/60 border-border/70 text-foreground'
                  }`}
                >
                  <span className="text-xs font-semibold truncate max-w-[140px]">
                    {item.func.nome}
                  </span>
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      isSelected ? 'text-primary-foreground/90' : 'text-muted-foreground'
                    }`}
                  >
                    {fmtMoney(item.calc.resultado.salarioLiquido)}
                  </span>
                  {isPago ? (
                    <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-white' : 'text-emerald-600'}`} />
                  ) : isSalvo ? (
                    <span className={`w-2 h-2 rounded-full shrink-0 ${isSelected ? 'bg-amber-200' : 'bg-amber-500'}`} />
                  ) : null}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 3. WORKSPACE SPLIT-SCREEN: ESQUERDA = EDIÇÃO LIMPA | DIREITA = PRÉVIA AO VIVO DO CONTRACHEQUE */}
      {activeItem && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* COLUNA ESQUERDA: LANÇAMENTOS DO MÊS (5 colunas) */}
          <Card className="xl:col-span-5 rounded-2xl border border-border/80 bg-card shadow-sm overflow-hidden">
            <CardHeader className="p-4 pb-3 border-b border-border/60 bg-muted/20">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl border font-bold text-xs flex items-center justify-center shrink-0 ${getAvatarTone(
                      activeItem.func.departamento
                    )}`}
                  >
                    {getInitials(activeItem.func.nome)}
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="text-sm font-bold truncate">
                      {activeItem.func.nome}
                    </CardTitle>
                    <CardDescription className="text-[11px] truncate">
                      {activeItem.func.cargo} • {activeItem.cfgLoja.razaoSocial}
                    </CardDescription>
                  </div>
                </div>

                {obterVendasSistemaColaborador && activeItem.cfg.tipoComissao !== 'nenhuma' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handlePuxarVendasUm(activeItem.func)}
                    className="h-8 text-[11px] gap-1 rounded-lg shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" /> Puxar Vendas
                  </Button>
                )}
              </div>

              {/* Resumo fixo configurado */}
              <div className="flex flex-wrap items-center gap-1.5 pt-2.5 text-[11px]">
                <Badge variant="secondary" className="font-mono text-[10.5px]">
                  Base: {fmtMoney(activeItem.cfg.salarioBase)}
                </Badge>
                {activeItem.cfg.ajudaDeCusto > 0 && (
                  <Badge variant="secondary" className="font-mono text-[10.5px]">
                    Ajuda: {fmtMoney(activeItem.cfg.ajudaDeCusto)}
                  </Badge>
                )}
                <Badge variant="outline" className="text-[10.5px]">
                  {activeItem.cfg.descontarImpostos && !(activeItem.cfg.cargo || '').toLowerCase().includes('terceirizad')
                    ? 'CLT Fichado (INSS s/ Fixo)'
                    : 'Terceirizado (Sem INSS)'}
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              {/* Bloco Produção / Vendas */}
              {activeItem.cfg.tipoComissao !== 'nenhuma' && (
                <div className="rounded-xl bg-muted/30 border border-border/70 p-3.5 space-y-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                    <Bike className="w-3.5 h-3.5 text-primary" /> Produção / Vendas do Mês
                  </span>

                  {(activeItem.cfg.tipoComissao === 'por_moto' ||
                    activeItem.cfg.tipoComissao === 'faixa') && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className={activeItem.cfg.temCaptacaoPropria ? '' : 'col-span-2'}>
                        <Label className="text-[11px] font-semibold">
                          {activeItem.cfg.temCaptacaoPropria ? 'Vendas (Mkt Loja)' : 'Quantidade de Vendas'}
                        </Label>
                        <Input
                          inputMode="numeric"
                          value={activeItem.row.qtdVendasStr}
                          onChange={(e) =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              qtdVendasStr: e.target.value,
                            }))
                          }
                          placeholder="0"
                          className="h-9 text-sm font-mono font-bold bg-background rounded-xl mt-1"
                        />
                      </div>
                      {activeItem.cfg.temCaptacaoPropria && (
                        <div>
                          <Label className="text-[11px] font-semibold">
                            Captação Própria ({fmtMoney(activeItem.cfg.valorCaptacaoPropria)}/un)
                          </Label>
                          <Input
                            inputMode="numeric"
                            value={activeItem.row.qtdCaptacaoStr}
                            onChange={(e) =>
                              updateRow(activeItem.func, (c) => ({
                                ...c,
                                qtdCaptacaoStr: e.target.value,
                              }))
                            }
                            placeholder="0"
                            className="h-9 text-sm font-mono font-bold bg-background rounded-xl mt-1"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {activeItem.cfg.tipoComissao === 'percentual' && (
                    <div>
                      <Label className="text-[11px] font-semibold">
                        Total Vendido no Mês ({activeItem.cfg.percentualVendas}%)
                      </Label>
                      <div className="relative mt-1">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-muted-foreground">
                          R$
                        </span>
                        <Input
                          inputMode="decimal"
                          value={activeItem.row.valorVendidoStr}
                          onChange={(e) =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              valorVendidoStr: e.target.value,
                            }))
                          }
                          placeholder="0,00"
                          className="h-9 pl-9 text-sm font-mono font-bold bg-background rounded-xl"
                        />
                      </div>
                    </div>
                  )}

                  {activeItem.cfg.tipoComissao === 'oficina' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label className="text-[11px] font-semibold">
                          Montagens ({fmtMoney(activeItem.cfg.valorPorMontagem)}/un)
                        </Label>
                        <Input
                          inputMode="numeric"
                          value={activeItem.row.qtdMontagensStr}
                          onChange={(e) =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              qtdMontagensStr: e.target.value,
                            }))
                          }
                          placeholder="0"
                          className="h-9 text-sm font-mono font-bold bg-background rounded-xl mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px] font-semibold">
                          Revisões ({fmtMoney(activeItem.cfg.valorPorRevisao)}/un)
                        </Label>
                        <Input
                          inputMode="numeric"
                          value={activeItem.row.qtdRevisoesStr}
                          onChange={(e) =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              qtdRevisoesStr: e.target.value,
                            }))
                          }
                          placeholder="0"
                          className="h-9 text-sm font-mono font-bold bg-background rounded-xl mt-1"
                        />
                      </div>
                    </div>
                  )}

                  {activeItem.cfg.tipoComissao === 'gerencia' && (
                    <div>
                      <Label className="text-[11px] font-semibold">
                        Motos Vendidas na Loja ({fmtMoney(activeItem.cfg.valorPorMotoLoja)}/un)
                      </Label>
                      <Input
                        inputMode="numeric"
                        value={activeItem.row.qtdMotosLojaStr}
                        onChange={(e) =>
                          updateRow(activeItem.func, (c) => ({
                            ...c,
                            qtdMotosLojaStr: e.target.value,
                          }))
                        }
                        placeholder="0"
                        className="h-9 text-sm font-mono font-bold bg-background rounded-xl mt-1"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Bloco Adicionais */}
              <div className="rounded-xl bg-emerald-500/[0.05] border border-emerald-500/25 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <PlusCircle className="w-3.5 h-3.5" /> Adicionais (Na Hora)
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      updateRow(activeItem.func, (c) => ({
                        ...c,
                        adicionais: [
                          ...c.adicionais,
                          { id: `add-${Date.now()}`, descricao: '', valorStr: '' },
                        ],
                      }))
                    }
                    className="h-7 px-2.5 text-[11px] font-semibold rounded-lg border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 gap-1"
                  >
                    <Plus className="w-3 h-3" /> Adicionar
                  </Button>
                </div>

                {activeItem.row.adicionais.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    Nenhum adicional extra. Clique em <strong>+ Adicionar</strong> para lançar bônus, retorno de banco ou reembolso.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeItem.row.adicionais.map((add, idx) => (
                      <div key={add.id} className="flex items-center gap-2">
                        <Input
                          value={add.descricao}
                          onChange={(e) =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              adicionais: c.adicionais.map((x, i) =>
                                i === idx ? { ...x, descricao: e.target.value } : x
                              ),
                            }))
                          }
                          placeholder="Descrição do adicional..."
                          className="h-8 text-xs bg-background rounded-lg flex-1 min-w-0"
                        />
                        <div className="relative w-28 shrink-0">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-muted-foreground">
                            R$
                          </span>
                          <Input
                            inputMode="decimal"
                            value={add.valorStr}
                            onChange={(e) =>
                              updateRow(activeItem.func, (c) => ({
                                ...c,
                                adicionais: c.adicionais.map((x, i) =>
                                  i === idx ? { ...x, valorStr: e.target.value } : x
                                ),
                              }))
                            }
                            placeholder="0,00"
                            className="h-8 pl-7 text-xs font-mono font-semibold bg-background rounded-lg"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              adicionais: c.adicionais.filter((_, i) => i !== idx),
                            }))
                          }
                          className="h-8 w-8 text-rose-600 hover:bg-rose-500/10 shrink-0 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bloco Descontos / Vales */}
              <div className="rounded-xl bg-rose-500/[0.05] border border-rose-500/25 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                    <MinusCircle className="w-3.5 h-3.5" /> Descontos / Vales
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      updateRow(activeItem.func, (c) => ({
                        ...c,
                        descontos: [
                          ...c.descontos,
                          { id: `desc-${Date.now()}`, descricao: '', valorStr: '' },
                        ],
                      }))
                    }
                    className="h-7 px-2.5 text-[11px] font-semibold rounded-lg border-rose-500/40 text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 gap-1"
                  >
                    <Plus className="w-3 h-3" /> Desconto
                  </Button>
                </div>

                {activeItem.row.descontos.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    Nenhum desconto manual. Use <strong>+ Desconto</strong> para vales ou adiantamentos.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeItem.row.descontos.map((desc, idx) => (
                      <div key={desc.id} className="flex items-center gap-2">
                        <Input
                          value={desc.descricao}
                          onChange={(e) =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              descontos: c.descontos.map((x, i) =>
                                i === idx ? { ...x, descricao: e.target.value } : x
                              ),
                            }))
                          }
                          placeholder="Ex: Vale dia 15, Adiantamento..."
                          className="h-8 text-xs bg-background rounded-lg flex-1 min-w-0"
                        />
                        <div className="relative w-28 shrink-0">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-muted-foreground">
                            R$
                          </span>
                          <Input
                            inputMode="decimal"
                            value={desc.valorStr}
                            onChange={(e) =>
                              updateRow(activeItem.func, (c) => ({
                                ...c,
                                descontos: c.descontos.map((x, i) =>
                                  i === idx ? { ...x, valorStr: e.target.value } : x
                                ),
                              }))
                            }
                            placeholder="0,00"
                            className="h-8 pl-7 text-xs font-mono font-semibold bg-background rounded-lg"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            updateRow(activeItem.func, (c) => ({
                              ...c,
                              descontos: c.descontos.filter((_, i) => i !== idx),
                            }))
                          }
                          className="h-8 w-8 text-rose-600 hover:bg-rose-500/10 shrink-0 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Observação */}
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-muted-foreground">
                  Observação no Contracheque (opcional)
                </Label>
                <Textarea
                  value={activeItem.row.observacao}
                  onChange={(e) =>
                    updateRow(activeItem.func, (c) => ({ ...c, observacao: e.target.value }))
                  }
                  placeholder="Ex: Referente às vendas fechadas até dia 30..."
                  className="text-xs min-h-[54px] bg-background rounded-xl"
                />
              </div>

              {/* Ações do Colaborador */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border/60">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={savingId === activeItem.func.id}
                  onClick={() => void handleSalvarUm(activeItem, false)}
                  className="h-9 text-xs gap-1.5 rounded-xl"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingId === activeItem.func.id ? 'Salvando...' : 'Salvar'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={savingId === activeItem.func.id}
                  onClick={() => void handleSalvarUm(activeItem, true)}
                  className="h-9 text-xs gap-1.5 rounded-xl font-semibold shadow-sm"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Salvar &amp; Emitir PDF / WhatsApp
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* COLUNA DIREITA: PRÉVIA AO VIVO DO CONTRACHEQUE (7 colunas) */}
          <Card className="xl:col-span-7 rounded-2xl border border-border/80 bg-muted/25 shadow-sm overflow-hidden">
            <CardHeader className="px-4 py-3 border-b border-border/60 bg-card flex flex-row flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-primary" />
                <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Prévia Ao Vivo do Contracheque
                </span>
                <Badge variant="outline" className="text-[10px] font-mono">
                  Atualiza em tempo real
                </Badge>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleSalvarUm(activeItem, true)}
                className="h-7 px-2.5 text-[11px] font-semibold gap-1 rounded-lg"
              >
                <FileText className="w-3 h-3 text-primary" />
                Abrir Completo / PDF
              </Button>
            </CardHeader>

            <CardContent className="p-4 sm:p-5">
              {/* DOCUMENTO VISUAL FIEL DO CONTRACHEQUE */}
              <div className="bg-white text-slate-900 border border-slate-300 border-t-[6px] border-t-slate-900 rounded-sm shadow-lg p-5 sm:p-6 space-y-3.5 text-xs">
                {/* Cabeçalho da Loja + Competência */}
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b-2 border-slate-900">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded bg-slate-900 text-white font-black flex items-center justify-center text-sm shrink-0">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-xs sm:text-sm font-black uppercase text-slate-900 leading-tight truncate">
                          {activeItem.cfgLoja.razaoSocial}
                        </h3>
                        <p className="text-[10.5px] text-slate-600 font-medium">
                          CNPJ: {activeItem.cfgLoja.cnpj || '—'}
                          {activeItem.cfgLoja.cidade ? ` • ${activeItem.cfgLoja.cidade}/${activeItem.cfgLoja.uf || 'MG'}` : ''}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-900 text-center shrink-0 min-w-[155px]">
                    <div className="bg-slate-900 text-white text-[9px] font-black uppercase tracking-wider py-1 px-2.5">
                      {activeItem.cfg.descontarImpostos ? 'RECIBO DE PAGAMENTO' : 'DEMONSTRATIVO DE SERVIÇOS'}
                    </div>
                    <div className="bg-slate-50 py-1 px-2">
                      <span className="block text-[8.5px] uppercase font-bold text-slate-500">Competência</span>
                      <span className="font-mono text-xs font-black text-slate-900">{mesReferencia}</span>
                    </div>
                  </div>
                </div>

                {/* Identificação do Colaborador */}
                <div className="grid grid-cols-12 border border-slate-300 bg-slate-50/70 divide-x divide-slate-300 text-[10.5px]">
                  <div className="col-span-6 p-2">
                    <span className="block text-[8.5px] uppercase font-bold text-slate-500">Colaborador</span>
                    <span className="font-black text-slate-900 text-xs block truncate">
                      {activeItem.func.nome}
                    </span>
                  </div>
                  <div className="col-span-3 p-2">
                    <span className="block text-[8.5px] uppercase font-bold text-slate-500">Cargo</span>
                    <span className="font-bold text-slate-800 block truncate">{activeItem.func.cargo}</span>
                  </div>
                  <div className="col-span-3 p-2">
                    <span className="block text-[8.5px] uppercase font-bold text-slate-500">CPF</span>
                    <span className="font-mono font-bold text-slate-800 block truncate">
                      {activeItem.func.cpf || '—'}
                    </span>
                  </div>
                </div>

                {/* Tabela Ao Vivo de Proventos & Descontos */}
                <div className="border border-slate-800 overflow-hidden">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-800 text-[9.5px] font-black uppercase text-slate-900">
                        <th className="py-2 px-2.5 border-r border-slate-300">Descrição</th>
                        <th className="py-2 px-2 text-center border-r border-slate-300 w-24">Ref.</th>
                        <th className="py-2 px-2.5 text-right border-r border-slate-300 w-28">Proventos</th>
                        <th className="py-2 px-2.5 text-right w-28">Descontos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {activeItem.calc.resultado.proventos.map((p, idx) => (
                        <tr key={`p-${idx}`} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900 border-r border-slate-200">
                            {sanitizarTextoHolerite(p.rubrica)}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono text-[10px] text-slate-500 border-r border-slate-200">
                            {sanitizarTextoHolerite(p.referencia || '—') || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold text-emerald-800 border-r border-slate-200 tabular-nums">
                            {fmtMoney(p.valor)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-slate-400">—</td>
                        </tr>
                      ))}
                      {activeItem.calc.resultado.descontos.map((d, idx) => (
                        <tr
                          key={`d-${idx}`}
                          className={
                            (activeItem.calc.resultado.proventos.length + idx) % 2 === 1
                              ? 'bg-slate-50/70'
                              : 'bg-white'
                          }
                        >
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900 border-r border-slate-200">
                            {sanitizarTextoHolerite(d.rubrica)}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono text-[10px] text-slate-500 border-r border-slate-200">
                            {d.aliquota ? `${d.aliquota}%` : d.aliquotaEfetiva ? `${d.aliquotaEfetiva}%` : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-slate-400 border-r border-slate-200">
                            —
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold text-rose-700 tabular-nums">
                            {fmtMoney(d.valor)}
                          </td>
                        </tr>
                      ))}
                      {activeItem.calc.resultado.proventos.length === 0 &&
                        activeItem.calc.resultado.descontos.length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-6 text-center text-slate-400 italic text-[11px]">
                              Preencha os valores à esquerda para montar os itens deste contracheque.
                            </td>
                          </tr>
                        )}
                    </tbody>
                  </table>
                </div>

                {/* Quadro de Totais + Valor Líquido */}
                <div className="grid grid-cols-3 border border-slate-900 rounded-xs overflow-hidden">
                  <div className="p-2.5 border-r border-slate-300 text-right bg-emerald-50/50">
                    <span className="block text-[9px] font-black uppercase text-emerald-800">
                      Total Proventos
                    </span>
                    <span className="font-mono text-sm font-black text-emerald-900 tabular-nums">
                      {fmtMoney(activeItem.calc.resultado.totalProventos)}
                    </span>
                  </div>
                  <div className="p-2.5 border-r border-slate-300 text-right bg-rose-50/50">
                    <span className="block text-[9px] font-black uppercase text-rose-800">
                      Total Descontos
                    </span>
                    <span className="font-mono text-sm font-black text-rose-800 tabular-nums">
                      {fmtMoney(activeItem.calc.resultado.totalDescontos)}
                    </span>
                  </div>
                  <div className="p-2.5 bg-slate-900 text-white text-center flex flex-col justify-center">
                    <span className="block text-[8.5px] font-black uppercase tracking-wider text-slate-300">
                      Líquido a Receber
                    </span>
                    <span className="font-mono text-base sm:text-lg font-black tabular-nums">
                      {fmtMoney(activeItem.calc.resultado.salarioLiquido)}
                    </span>
                  </div>
                </div>

                {/* PIX + Observação (se houver) */}
                {(activeItem.func.chavePix || activeItem.row.observacao.trim()) && (
                  <div className="border border-slate-200 bg-slate-50/80 p-2.5 text-[10.5px] space-y-1">
                    {activeItem.func.chavePix && (
                      <div className="font-mono text-slate-700">
                        <strong>Chave PIX:</strong> {activeItem.func.chavePix}
                      </div>
                    )}
                    {activeItem.row.observacao.trim() && (
                      <div className="text-slate-600 whitespace-pre-wrap">
                        <strong>Obs.:</strong> {activeItem.row.observacao.trim()}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
