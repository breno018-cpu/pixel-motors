import { useState, useMemo } from 'react';
import {
  Save,
  CheckCircle2,
  Search,
  Sliders,
  Cloud,
  Bike,
  UserCheck,
  ShieldCheck,
  ArrowRight,
  Sparkles,
  UserPlus,
  RefreshCw,
  Briefcase,
  Building2,
  KeyRound,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import type { FuncionarioConcessionaria } from '@/hooks/useFolhaConcessionaria';
import type { EmpresaFolhaConfig } from '@/lib/folhaCalculos';
import { STORE_MONTESCLAROS_UUID, STORE_DIVINOPOLIS_UUID } from '@/lib/storeResolution';
import {
  buildDefaultIndividualConfig,
  type ConfigIndividualColaborador,
  type TipoComissaoIndividual,
} from '@/lib/payrollIndividualConfig';

const CARGOS_PADRAO = [
  'Vendedor',
  'Vendedor +',
  'Vendedor Externo',
  'Terceirizado',
  'Mecânico',
  'Auxiliar de Oficina',
  'Gerente',
  'Diretor Geral',
  'Administrativo',
  'Financeiro / F&I',
  'Logística',
  'Motorista',
  'Atendimento / Recepção',
];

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

function getInitials(name?: string): string {
  const parts = (name || 'C').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getAvatarTone(cargo?: string): string {
  const c = (cargo || '').toLowerCase();
  if (c.includes('gerent') || c.includes('diret')) return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  if (c.includes('mec') || c.includes('oficin')) return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30';
  if (c.includes('vend')) return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  return 'bg-primary/10 text-primary border-primary/25';
}

function formatCpfInput(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

interface DraftRow {
  nome: string;
  cpf: string;
  cargo: string;
  storeId: string;
  chavePix: string;
  salarioBaseStr: string;
  ajudaDeCustoStr: string;
  tipoComissao: TipoComissaoIndividual;
  valorPorMotoStr: string;
  temCaptacaoPropria: boolean;
  valorCaptacaoPropriaStr: string;
  percentualVendasStr: string;
  valorPorMontagemStr: string;
  valorPorRevisaoStr: string;
  valorPorMotoLojaStr: string;
  descontarImpostos: boolean;
}

function configToDraft(c: ConfigIndividualColaborador, func: FuncionarioConcessionaria): DraftRow {
  const n2s = (n?: number) => (Number(n) > 0 ? String(Number(n)).replace('.', ',') : '');
  return {
    nome: c.nome?.trim() || func.nome || '',
    cpf: c.cpf !== undefined ? c.cpf : func.cpf || '',
    cargo: c.cargo || func.cargo || 'Vendedor',
    storeId: c.storeId || func.store_id || STORE_MONTESCLAROS_UUID,
    chavePix: c.chavePix !== undefined ? c.chavePix : func.chavePix || '',
    salarioBaseStr: n2s(c.salarioBase),
    ajudaDeCustoStr: n2s(c.ajudaDeCusto),
    tipoComissao: c.tipoComissao,
    valorPorMotoStr: n2s(c.valorPorMoto),
    temCaptacaoPropria: Boolean(c.temCaptacaoPropria),
    valorCaptacaoPropriaStr: n2s(c.valorCaptacaoPropria || 500),
    percentualVendasStr: n2s(c.percentualVendas),
    valorPorMontagemStr: n2s(c.valorPorMontagem || 40),
    valorPorRevisaoStr: n2s(c.valorPorRevisao || 25),
    valorPorMotoLojaStr: n2s(c.valorPorMotoLoja || 20),
    descontarImpostos: Boolean(c.descontarImpostos),
  };
}

function draftToConfig(funcId: string, d: DraftRow): ConfigIndividualColaborador {
  return {
    funcionarioId: funcId,
    nome: d.nome.trim() || undefined,
    cpf: d.cpf.trim(),
    cargo: d.cargo.trim() || 'Vendedor',
    storeId: d.storeId || undefined,
    chavePix: d.chavePix.trim(),
    salarioBase: parseBRL(d.salarioBaseStr),
    ajudaDeCusto: parseBRL(d.ajudaDeCustoStr),
    tipoComissao: d.tipoComissao,
    valorPorMoto: parseBRL(d.valorPorMotoStr),
    temCaptacaoPropria: d.temCaptacaoPropria,
    valorCaptacaoPropria: parseBRL(d.valorCaptacaoPropriaStr) || 500,
    percentualVendas: parseBRL(d.percentualVendasStr),
    valorPorMontagem: parseBRL(d.valorPorMontagemStr),
    valorPorRevisao: parseBRL(d.valorPorRevisaoStr),
    valorPorMotoLoja: parseBRL(d.valorPorMotoLojaStr),
    descontarImpostos: d.descontarImpostos,
    updatedAt: new Date().toISOString(),
  };
}

function describeFormula(d: DraftRow): string {
  const parts: string[] = [];
  const sal = parseBRL(d.salarioBaseStr);
  const ajuda = parseBRL(d.ajudaDeCustoStr);
  if (sal > 0) parts.push(`Fixo ${fmtMoney(sal)}`);
  if (ajuda > 0) parts.push(`Ajuda ${fmtMoney(ajuda)}`);
  if (d.tipoComissao === 'por_moto') parts.push(`${fmtMoney(parseBRL(d.valorPorMotoStr))}/venda`);
  else if (d.tipoComissao === 'faixa') parts.push('Faixa progressiva');
  else if (d.tipoComissao === 'percentual') parts.push(`${parseBRL(d.percentualVendasStr)}% vendas`);
  else if (d.tipoComissao === 'oficina') parts.push(`Mont. ${fmtMoney(parseBRL(d.valorPorMontagemStr))} / Rev. ${fmtMoney(parseBRL(d.valorPorRevisaoStr))}`);
  else if (d.tipoComissao === 'gerencia') parts.push(`${fmtMoney(parseBRL(d.valorPorMotoLojaStr))}/moto loja`);
  if ((d.tipoComissao === 'por_moto' || d.tipoComissao === 'faixa') && d.temCaptacaoPropria) {
    parts.push(`Própria ${fmtMoney(parseBRL(d.valorCaptacaoPropriaStr) || 500)}`);
  }
  return parts.length > 0 ? parts.join('  •  ') : 'Defina salário ou comissão abaixo';
}

interface ConfigIndividualColaboradoresTabProps {
  funcionarios: FuncionarioConcessionaria[];
  stores: Array<{ id: string; name: string }>;
  empresa: EmpresaFolhaConfig;
  savedConfigs: Record<string, ConfigIndividualColaborador>;
  onSaveConfig: (func: FuncionarioConcessionaria, config: ConfigIndividualColaborador) => Promise<void> | void;
  onSaveAllConfigs: (items: Array<{ func: FuncionarioConcessionaria; config: ConfigIndividualColaborador }>) => Promise<void> | void;
  onCriarColaborador?: (novo: {
    full_name: string;
    position: string;
    store_id: string;
    base_salary: number;
    cpf?: string;
    pix_key?: string;
    phone?: string;
  }) => Promise<void>;
  onSincronizarEquipe?: () => Promise<any>;
  onIrParaFechamento: () => void;
}

export function ConfigIndividualColaboradoresTab({
  funcionarios,
  stores,
  empresa,
  savedConfigs,
  onSaveConfig,
  onSaveAllConfigs,
  onCriarColaborador,
  onSincronizarEquipe,
  onIrParaFechamento,
}: ConfigIndividualColaboradoresTabProps) {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [cargoFilter, setCargoFilter] = useState('all');
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [syncingTeam, setSyncingTeam] = useState(false);

  // Modal + Novo Colaborador
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newNome, setNewNome] = useState('');
  const [newCargo, setNewCargo] = useState('Vendedor');
  const [newStoreId, setNewStoreId] = useState(stores[0]?.id || STORE_MONTESCLAROS_UUID);
  const [newSalarioStr, setNewSalarioStr] = useState('');
  const [newCpf, setNewCpf] = useState('');
  const [newPix, setNewPix] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);

  const getEffectiveDraft = (func: FuncionarioConcessionaria): DraftRow => {
    if (drafts[func.id]) return drafts[func.id];
    const saved = savedConfigs[func.id];
    if (saved) return configToDraft(saved, func);
    return configToDraft(buildDefaultIndividualConfig(func, empresa), func);
  };

  const updateDraft = (func: FuncionarioConcessionaria, patch: Partial<DraftRow>) => {
    setDrafts((prev) => ({
      ...prev,
      [func.id]: {
        ...getEffectiveDraft(func),
        ...patch,
      },
    }));
  };

  const handleCargoChange = (func: FuncionarioConcessionaria, novoCargo: string) => {
    const c = novoCargo.toLowerCase();
    const patch: Partial<DraftRow> = { cargo: novoCargo };
    // Auto-sugere tipo de comissão e vínculo coerentes ao trocar cargo
    if (c.includes('terceirizad')) {
      patch.descontarImpostos = false;
    } else if (c.includes('mec') || c.includes('oficin')) {
      patch.tipoComissao = 'oficina';
    } else if (c.includes('gerent')) {
      patch.tipoComissao = 'gerencia';
    } else if (c.includes('vendedor +') || c.includes('plus')) {
      patch.tipoComissao = 'faixa';
      patch.temCaptacaoPropria = true;
    } else if (c.includes('vend')) {
      patch.tipoComissao = 'faixa';
    }
    updateDraft(func, patch);
  };

  const uniqueCargos = useMemo(() => {
    const set = new Set<string>(CARGOS_PADRAO);
    funcionarios.forEach((f) => {
      const c = savedConfigs[f.id]?.cargo || f.cargo;
      if (c) set.add(c);
    });
    return Array.from(set);
  }, [funcionarios, savedConfigs]);

  const filteredFuncionarios = useMemo(() => {
    const q = search.trim().toLowerCase();
    return funcionarios.filter((f) => {
      const cargoAtual = (drafts[f.id]?.cargo || savedConfigs[f.id]?.cargo || f.cargo || '').toLowerCase();
      if (cargoFilter !== 'all' && cargoAtual !== cargoFilter.toLowerCase()) return false;
      if (!q) return true;
      return (
        (f.nome || '').toLowerCase().includes(q) ||
        cargoAtual.includes(q) ||
        (f.storeName || '').toLowerCase().includes(q) ||
        (f.chavePix || '').toLowerCase().includes(q)
      );
    });
  }, [funcionarios, search, cargoFilter, drafts, savedConfigs]);

  const configuredCount = useMemo(
    () => filteredFuncionarios.filter((f) => Boolean(savedConfigs[f.id]?.updatedAt)).length,
    [filteredFuncionarios, savedConfigs]
  );

  const handleSaveOne = async (func: FuncionarioConcessionaria) => {
    setSavingId(func.id);
    try {
      const cfg = draftToConfig(func.id, getEffectiveDraft(func));
      await onSaveConfig(func, cfg);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[func.id];
        return next;
      });
      toast({
        title: `${func.nome} atualizado!`,
        description: `${cfg.cargo} • Salário ${fmtMoney(cfg.salarioBase)} • Ajuda ${fmtMoney(cfg.ajudaDeCusto)}`,
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAll = async () => {
    setSavingAll(true);
    try {
      const items = filteredFuncionarios.map((func) => ({
        func,
        config: draftToConfig(func.id, getEffectiveDraft(func)),
      }));
      await onSaveAllConfigs(items);
      setDrafts({});
      toast({
        title: 'Todas as configurações salvas!',
        description: `${items.length} colaboradores prontos para o fechamento mensal.`,
      });
    } finally {
      setSavingAll(false);
    }
  };

  const handleCriarNovo = async () => {
    if (!newNome.trim()) {
      toast({ title: 'Informe o nome do colaborador', variant: 'destructive' });
      return;
    }
    if (!onCriarColaborador) return;
    setCreatingNew(true);
    try {
      await onCriarColaborador({
        full_name: newNome.trim(),
        position: newCargo,
        store_id: newStoreId || STORE_MONTESCLAROS_UUID,
        base_salary: parseBRL(newSalarioStr),
        cpf: newCpf.trim() || undefined,
        pix_key: newPix.trim() || undefined,
      });
      toast({
        title: 'Colaborador cadastrado!',
        description: `${newNome.trim()} (${newCargo}) adicionado à equipe.`,
      });
      setNewNome('');
      setNewSalarioStr('');
      setNewCpf('');
      setNewPix('');
      setNewModalOpen(false);
    } catch {
      toast({
        variant: 'destructive',
        title: 'Não foi possível cadastrar agora',
        description: 'Verifique sua sessão de login e tente novamente.',
      });
    } finally {
      setCreatingNew(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* HERO EXECUTIVO UNIFICADO: EQUIPE + CARGOS + REGRAS */}
      <Card className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.07] via-card to-card shadow-sm overflow-hidden">
        <CardHeader className="p-5 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge className="bg-primary/15 text-primary border-primary/30 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 gap-1">
                  <Sparkles className="w-3 h-3" /> Passo 1 de 2
                </Badge>
                <Badge variant="outline" className="text-[10px] font-mono">
                  {funcionarios.length} na equipe • {configuredCount} configurados
                </Badge>
              </div>
              <CardTitle className="text-lg font-black tracking-tight flex items-center gap-2">
                <Sliders className="w-4 h-4 text-primary" />
                Configuração da Equipe, Cargos &amp; Pagamentos
              </CardTitle>
              <CardDescription className="text-xs max-w-2xl">
                Tudo em um só lugar: defina <strong>cargo</strong>, <strong>unidade</strong>, <strong>PIX</strong>, <strong>salário</strong>, <strong>ajuda de custo</strong> e <strong>comissão</strong> de cada pessoa. Depois vá direto para <strong>Fechar Folha</strong>.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onCriarColaborador && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setNewStoreId(
                      stores.find((s) => s.id === STORE_MONTESCLAROS_UUID)?.id ||
                        stores.find((s) => s.id === STORE_DIVINOPOLIS_UUID)?.id ||
                        stores[0]?.id ||
                        STORE_MONTESCLAROS_UUID
                    );
                    setNewModalOpen(true);
                  }}
                  className="h-9 text-xs font-semibold rounded-xl gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5 text-primary" />
                  Novo Colaborador
                </Button>
              )}

              {onSincronizarEquipe && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={syncingTeam}
                  onClick={async () => {
                    setSyncingTeam(true);
                    try {
                      await onSincronizarEquipe();
                    } finally {
                      setSyncingTeam(false);
                    }
                  }}
                  className="h-9 text-xs font-semibold rounded-xl gap-1.5"
                  title="Puxar usuários cadastrados no sistema"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingTeam ? 'animate-spin' : ''}`} />
                  Sincronizar
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onIrParaFechamento}
                className="h-9 text-xs font-semibold rounded-xl gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
              >
                Passo 2: Fechar Folha
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>

              <Button
                type="button"
                size="sm"
                disabled={savingAll}
                onClick={() => void handleSaveAll()}
                className="h-9 text-xs font-semibold rounded-xl gap-1.5 shadow-sm"
              >
                <Cloud className="w-3.5 h-3.5" />
                {savingAll ? 'Salvando...' : 'Salvar Todos'}
              </Button>
            </div>
          </div>

          <div className="pt-3.5 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar nome, cargo, loja ou PIX..."
                className="h-9 pl-9 text-xs bg-background/90 rounded-xl"
              />
            </div>

            <Select value={cargoFilter} onValueChange={setCargoFilter}>
              <SelectTrigger className="h-9 w-48 text-xs bg-background/90 rounded-xl">
                <Briefcase className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
                <SelectValue placeholder="Filtrar por cargo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os cargos</SelectItem>
                {uniqueCargos.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
      </Card>

      {/* GRID DE CARDS POR COLABORADOR */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredFuncionarios.map((func) => {
          const d = getEffectiveDraft(func);
          const isSaved = Boolean(savedConfigs[func.id]?.updatedAt);
          const isDirty = Boolean(drafts[func.id]);

          return (
            <Card
              key={func.id}
              className={`rounded-2xl border shadow-xs hover:shadow-md transition-all overflow-hidden ${
                isDirty
                  ? 'border-amber-500/60 ring-1 ring-amber-500/20 bg-card'
                  : isSaved
                    ? 'border-emerald-500/25 bg-card'
                    : 'border-border/80 bg-card'
              }`}
            >
              <CardContent className="p-4 sm:p-5 space-y-3.5">
                {/* Cabeçalho com Avatar + Nome + Salvar */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl border font-bold text-xs flex items-center justify-center shrink-0 ${getAvatarTone(
                        d.cargo
                      )}`}
                    >
                      {getInitials(func.nome)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm text-foreground truncate">{d.nome || func.nome}</span>
                        {isSaved && !isDirty && (
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 gap-1 py-0 px-1.5"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" /> Salvo
                          </Badge>
                        )}
                        {isDirty && (
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 py-0 px-1.5"
                          >
                            Não salvo
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {d.cargo} • {d.cpf || 'CPF não informado'}
                      </p>
                    </div>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant={isDirty ? 'default' : 'outline'}
                    disabled={savingId === func.id}
                    onClick={() => void handleSaveOne(func)}
                    className="h-8 px-3 text-xs font-semibold gap-1.5 rounded-xl shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingId === func.id ? 'Salvando...' : 'Salvar'}
                  </Button>
                </div>

                {/* Resumo visual da fórmula */}
                <div className="rounded-xl bg-muted/40 border border-border/60 px-3 py-1.5 text-[11px] font-medium text-foreground/85 truncate">
                  {describeFormula(d)}
                </div>

                {/* Nome Completo + CPF */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-7 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">
                      Nome Completo
                    </Label>
                    <Input
                      value={d.nome}
                      onChange={(e) => updateDraft(func, { nome: e.target.value })}
                      placeholder="Nome completo do colaborador"
                      className="h-9 text-xs font-medium bg-background rounded-xl"
                    />
                  </div>
                  <div className="sm:col-span-5 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">
                      CPF
                    </Label>
                    <Input
                      inputMode="numeric"
                      value={d.cpf}
                      onChange={(e) => updateDraft(func, { cpf: formatCpfInput(e.target.value) })}
                      placeholder="000.000.000-00"
                      className="h-9 text-xs font-mono bg-background rounded-xl"
                    />
                  </div>
                </div>

                {/* Cargo + Unidade + Chave PIX */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                      <Briefcase className="w-3 h-3" /> Cargo / Função
                    </Label>
                    <Select
                      value={uniqueCargos.includes(d.cargo) ? d.cargo : CARGOS_PADRAO[0]}
                      onValueChange={(val) => handleCargoChange(func, val)}
                    >
                      <SelectTrigger className="h-9 text-xs bg-background rounded-xl font-medium">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {uniqueCargos.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                      <Building2 className="w-3 h-3" /> Unidade
                    </Label>
                    <Select
                      value={d.storeId}
                      onValueChange={(val) => updateDraft(func, { storeId: val })}
                    >
                      <SelectTrigger className="h-9 text-xs bg-background rounded-xl font-medium">
                        <SelectValue placeholder="Unidade" />
                      </SelectTrigger>
                      <SelectContent>
                        {stores.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                      <KeyRound className="w-3 h-3" /> Chave PIX
                    </Label>
                    <Input
                      value={d.chavePix}
                      onChange={(e) => updateDraft(func, { chavePix: e.target.value })}
                      placeholder="CPF, celular ou e-mail"
                      className="h-9 text-xs font-mono bg-background rounded-xl"
                    />
                  </div>
                </div>

                {/* Salário Base + Ajuda de Custo */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">
                      Salário Base
                    </Label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-muted-foreground">
                        R$
                      </span>
                      <Input
                        inputMode="decimal"
                        value={d.salarioBaseStr}
                        onChange={(e) => updateDraft(func, { salarioBaseStr: e.target.value })}
                        placeholder="0,00"
                        className="h-9 pl-8 text-xs font-mono font-semibold bg-background rounded-xl"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">
                      Ajuda de Custo Fixa
                    </Label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-muted-foreground">
                        R$
                      </span>
                      <Input
                        inputMode="decimal"
                        value={d.ajudaDeCustoStr}
                        onChange={(e) => updateDraft(func, { ajudaDeCustoStr: e.target.value })}
                        placeholder="0,00"
                        className="h-9 pl-8 text-xs font-mono font-semibold bg-background rounded-xl"
                      />
                    </div>
                  </div>
                </div>

                {/* Tipo de Comissão + Valor */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                      <Bike className="w-3 h-3 text-primary" /> Modelo de Comissão
                    </Label>
                    <Select
                      value={d.tipoComissao}
                      onValueChange={(val) =>
                        updateDraft(func, { tipoComissao: val as TipoComissaoIndividual })
                      }
                    >
                      <SelectTrigger className="h-9 text-xs bg-background rounded-xl font-medium">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="nenhuma">Sem comissão (só fixo)</SelectItem>
                        <SelectItem value="por_moto">R$ fixo por venda / moto</SelectItem>
                        <SelectItem value="faixa">Faixa progressiva (por qtd.)</SelectItem>
                        <SelectItem value="percentual">Percentual sobre vendas (%)</SelectItem>
                        <SelectItem value="oficina">Oficina (Montagem + Revisão)</SelectItem>
                        <SelectItem value="gerencia">Gerência (R$ por moto loja)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {d.tipoComissao === 'por_moto' && (
                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold text-muted-foreground">
                        Valor por Venda / Moto
                      </Label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-muted-foreground">
                          R$
                        </span>
                        <Input
                          inputMode="decimal"
                          value={d.valorPorMotoStr}
                          onChange={(e) => updateDraft(func, { valorPorMotoStr: e.target.value })}
                          placeholder="100,00"
                          className="h-9 pl-8 text-xs font-mono font-semibold bg-background rounded-xl"
                        />
                      </div>
                    </div>
                  )}

                  {d.tipoComissao === 'percentual' && (
                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold text-muted-foreground">
                        Alíquota sobre Vendas
                      </Label>
                      <div className="relative">
                        <Input
                          inputMode="decimal"
                          value={d.percentualVendasStr}
                          onChange={(e) => updateDraft(func, { percentualVendasStr: e.target.value })}
                          placeholder="1,5"
                          className="h-9 pr-7 text-xs font-mono font-semibold bg-background rounded-xl"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-muted-foreground">
                          %
                        </span>
                      </div>
                    </div>
                  )}

                  {d.tipoComissao === 'gerencia' && (
                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold text-muted-foreground">
                        Valor por Moto da Loja
                      </Label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-muted-foreground">
                          R$
                        </span>
                        <Input
                          inputMode="decimal"
                          value={d.valorPorMotoLojaStr}
                          onChange={(e) => updateDraft(func, { valorPorMotoLojaStr: e.target.value })}
                          placeholder="20,00"
                          className="h-9 pl-8 text-xs font-mono font-semibold bg-background rounded-xl"
                        />
                      </div>
                    </div>
                  )}

                  {d.tipoComissao === 'oficina' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[10.5px] font-semibold text-muted-foreground">R$/Montagem</Label>
                        <Input
                          inputMode="decimal"
                          value={d.valorPorMontagemStr}
                          onChange={(e) => updateDraft(func, { valorPorMontagemStr: e.target.value })}
                          placeholder="40"
                          className="h-9 text-xs font-mono font-semibold bg-background rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10.5px] font-semibold text-muted-foreground">R$/Revisão</Label>
                        <Input
                          inputMode="decimal"
                          value={d.valorPorRevisaoStr}
                          onChange={(e) => updateDraft(func, { valorPorRevisaoStr: e.target.value })}
                          placeholder="25"
                          className="h-9 text-xs font-mono font-semibold bg-background rounded-xl"
                        />
                      </div>
                    </div>
                  )}

                  {d.tipoComissao === 'faixa' && (
                    <div className="rounded-xl bg-muted/30 border border-border/60 px-2.5 py-2 flex items-center">
                      <span className="text-[10.5px] text-muted-foreground leading-snug">
                        1–5: <strong>R$50</strong> • 6–10: <strong>R$75</strong> • 11–20: <strong>R$100</strong> • 21+: <strong>R$150</strong>
                      </span>
                    </div>
                  )}
                </div>

                {/* Rodapé do Card */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-border/50">
                  {d.tipoComissao === 'por_moto' || d.tipoComissao === 'faixa' ? (
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={`cap-${func.id}`}
                        checked={d.temCaptacaoPropria}
                        onCheckedChange={(checked) =>
                          updateDraft(func, { temCaptacaoPropria: Boolean(checked) })
                        }
                      />
                      <Label htmlFor={`cap-${func.id}`} className="text-[11px] font-medium cursor-pointer">
                        Captação própria
                      </Label>
                      {d.temCaptacaoPropria && (
                        <div className="relative">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-muted-foreground">
                            R$
                          </span>
                          <Input
                            inputMode="decimal"
                            value={d.valorCaptacaoPropriaStr}
                            onChange={(e) =>
                              updateDraft(func, { valorCaptacaoPropriaStr: e.target.value })
                            }
                            placeholder="500"
                            className="h-7 w-24 pl-6 text-[11px] font-mono font-semibold bg-background rounded-lg"
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <UserCheck className="w-3 h-3" /> Regra individual ativa
                    </span>
                  )}

                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`imp-${func.id}`}
                      checked={d.descontarImpostos}
                      onCheckedChange={(checked) =>
                        updateDraft(func, { descontarImpostos: Boolean(checked) })
                      }
                    />
                    <Label
                      htmlFor={`imp-${func.id}`}
                      className="text-[11px] font-medium cursor-pointer flex items-center gap-1"
                      title="Para vendedores CLT fichados, INSS/IRRF/FGTS são cobrados apenas sobre o salário fixo. Desmarque para Terceirizado."
                    >
                      <ShieldCheck className="w-3 h-3 text-muted-foreground" />
                      {d.descontarImpostos ? 'CLT Fichado (s/ Fixo)' : 'Terceirizado (Sem INSS)'}
                    </Label>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* MODAL: NOVO COLABORADOR */}
      <Dialog open={newModalOpen} onOpenChange={setNewModalOpen}>
        <DialogContent className="w-[95vw] sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-primary" />
              Novo Colaborador
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cadastre um novo membro da equipe e defina o cargo, unidade e salário base.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="sm:col-span-2 space-y-1">
              <Label className="text-xs font-semibold">Nome Completo *</Label>
              <Input
                value={newNome}
                onChange={(e) => setNewNome(e.target.value)}
                placeholder="Ex: Carlos Eduardo"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Cargo / Função</Label>
              <Select value={newCargo} onValueChange={setNewCargo}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CARGOS_PADRAO.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Unidade</Label>
              <Select value={newStoreId} onValueChange={setNewStoreId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stores.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Salário Base (R$)</Label>
              <Input
                inputMode="decimal"
                value={newSalarioStr}
                onChange={(e) => setNewSalarioStr(e.target.value)}
                placeholder="0,00"
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">CPF (opcional)</Label>
              <Input
                value={newCpf}
                onChange={(e) => setNewCpf(e.target.value)}
                placeholder="000.000.000-00"
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <Label className="text-xs font-semibold">Chave PIX (opcional)</Label>
              <Input
                value={newPix}
                onChange={(e) => setNewPix(e.target.value)}
                placeholder="CPF, celular ou e-mail"
                className="h-9 text-xs font-mono"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setNewModalOpen(false)}>
              Cancelar
            </Button>
            <Button size="sm" disabled={creatingNew} onClick={() => void handleCriarNovo()}>
              {creatingNew ? 'Cadastrando...' : 'Cadastrar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
