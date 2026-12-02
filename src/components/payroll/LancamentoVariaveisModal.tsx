import React, { useMemo, useState } from 'react';
import {
  Save,
  Bike,
  Wrench,
  Trophy,
  Plus,
  RefreshCw,
  Trash2,
  FileText,
  Clock,
  ChevronDown,
  ChevronUp,
  MinusCircle,
  PlusCircle,
} from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import {
  EmpresaFolhaConfig,
  FaixaComissaoMoto,
  VariaveisFolhaEntrada,
  calcularFolhaFuncionario,
} from '@/lib/folhaCalculos';
import { FuncionarioConcessionaria } from '@/hooks/useFolhaConcessionaria';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface LancamentoVariaveisModalProps {
  funcionario: FuncionarioConcessionaria;
  variaveisIniciais?: VariaveisFolhaEntrada;
  mesReferencia: string;
  regrasComissao?: FaixaComissaoMoto[];
  empresa: EmpresaFolhaConfig;
  vendasSistema?: {
    motosVendidas: number;
    carrosVendidos: number;
    totalContratos: number;
    motosMarketingLoja: number;
    motosMarketingProprio: number;
    valorTotalVendido: number;
    motosLojaGerente: number;
    comissaoRetorno?: number;
    comissaoMotoParceiro?: number;
    motoParceiroQtd?: number;
    comissoesCatalogo?: Array<{
      id: string;
      nome: string;
      tipo: string;
      referencia: string;
      valor: number;
    }>;
    motosMontadas?: number;
    bateuMeta?: boolean;
    bonusMeta?: number;
  };
  onSalvar: (variaveis: VariaveisFolhaEntrada) => Promise<void> | void;
  onSalvarEAbrirHolerite?: (variaveis: VariaveisFolhaEntrada) => Promise<void> | void;
  onClose: () => void;
}

function parseNum(raw: string): number {
  const cleaned = String(raw ?? '')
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

export default function LancamentoVariaveisModal(props: LancamentoVariaveisModalProps) {
  if (!props.funcionario) return null;
  return <LancamentoVariaveisModalContent {...props} />;
}

function LancamentoVariaveisModalContent({
  funcionario,
  variaveisIniciais,
  mesReferencia,
  regrasComissao,
  empresa,
  vendasSistema,
  onSalvar,
  onSalvarEAbrirHolerite,
  onClose,
}: LancamentoVariaveisModalProps) {
  const regraDoCargo = empresa?.regrasPorCargo?.[funcionario.cargoId];
  const cargoLower = (funcionario.cargo || '').toLowerCase();
  const depLower = (funcionario.departamento || '').toLowerCase();

  const isVendedorPlus =
    funcionario.modeloComissaoVendedor === 'PLUS' ||
    regraDoCargo?.modeloComissao === 'PLUS' ||
    cargoLower.includes('+') ||
    cargoLower.includes('plus');
  const isPercentual =
    (funcionario.modeloComissaoVendedor === 'PERCENTUAL' ||
      regraDoCargo?.modeloComissao === 'PERCENTUAL') &&
    Number(funcionario.commissionRate || regraDoCargo?.aliquotaPercentualVendas) > 0;
  const isMecanico =
    depLower === 'mecanica' ||
    cargoLower.includes('mecân') ||
    cargoLower.includes('mecan') ||
    cargoLower.includes('oficin');
  const isGerencia =
    depLower === 'gerencia' ||
    cargoLower.includes('gerent') ||
    cargoLower.includes('diret') ||
    cargoLower.includes('superv');
  const isVendedor =
    depLower === 'vendas' ||
    isVendedorPlus ||
    cargoLower.includes('vend') ||
    cargoLower.includes('consultor');

  const valorPadraoMontagem =
    regraDoCargo?.valorPorMotoMontada ??
    empresa?.regrasComissoesCargos?.mecanico?.valorPorMotoMontada ??
    40;
  const valorPadraoRevisao =
    regraDoCargo?.valorPorRevisaoExecutada ??
    empresa?.regrasComissoesCargos?.mecanico?.valorPorRevisao ??
    25;
  const valorPadraoGerentePorMoto =
    regraDoCargo?.valorPorMotoVendidaLojaGerente ??
    empresa?.regrasComissoesCargos?.gerente?.valorPorMotoVendidaLoja ??
    20;
  const valorPadraoMktProprio =
    regraDoCargo?.valorMarketingProprioPorMoto ??
    empresa?.regrasComissoesCargos?.vendedorPlus?.valorMarketingProprio ??
    500;
  const bonusMetaPadraoCargo =
    regraDoCargo?.bonusMetaAtingida ??
    empresa?.regrasComissoesCargos?.gerente?.bonusMetaGlobal ??
    0;

  // Converte quaisquer proventos/descontos legados soltos para listas limpas sem perder dados
  const initialProventosExtras = useMemo(() => {
    const list: Array<{ id: string; nome: string; referencia: string; valorStr: string }> = [];
    (variaveisIniciais?.comissoesDetalhadas || []).forEach((item, idx) => {
      list.push({
        id: item.id || `c-${idx}`,
        nome: item.nome || '',
        referencia: item.referencia || '',
        valorStr: numToStr(item.valor),
      });
    });
    if ((variaveisIniciais?.outrosProventos || 0) > 0) {
      list.push({
        id: 'legacy-outros-prov',
        nome: variaveisIniciais?.outrosProventosDescricao || 'Outro Provento / Adicional',
        referencia: 'Avulso',
        valorStr: numToStr(variaveisIniciais?.outrosProventos),
      });
    }
    if ((variaveisIniciais?.comissaoRetorno || 0) > 0) {
      list.push({
        id: 'legacy-retorno',
        nome: variaveisIniciais?.retornoDescricao || 'Retorno Bancário / F&I',
        referencia: 'F&I',
        valorStr: numToStr(variaveisIniciais?.comissaoRetorno),
      });
    }
    if ((variaveisIniciais?.comissaoMotoParceiro || 0) > 0) {
      list.push({
        id: 'legacy-parceiro',
        nome: variaveisIniciais?.motoParceiroDescricao || 'Comissão Moto Parceiro',
        referencia: variaveisIniciais?.motoParceiroQtd ? `${variaveisIniciais.motoParceiroQtd} un` : 'Parceiro',
        valorStr: numToStr(variaveisIniciais?.comissaoMotoParceiro),
      });
    }
    if ((variaveisIniciais?.reembolsoDespesas || 0) > 0) {
      list.push({
        id: 'legacy-reembolso',
        nome: variaveisIniciais?.reembolsoDespesasDescricao || 'Reembolso de Despesas',
        referencia: 'Reembolso',
        valorStr: numToStr(variaveisIniciais?.reembolsoDespesas),
      });
    }
    if ((variaveisIniciais?.gastosDiversos || 0) > 0) {
      list.push({
        id: 'legacy-gastos',
        nome: variaveisIniciais?.gastosDiversosDescricao || 'Gastos com a Loja',
        referencia: 'Operacional',
        valorStr: numToStr(variaveisIniciais?.gastosDiversos),
      });
    }
    if ((variaveisIniciais?.comissaoServicos || 0) > 0) {
      list.push({
        id: 'legacy-servicos',
        nome: 'Comissão Serviços / Oficina',
        referencia: 'Serviços',
        valorStr: numToStr(variaveisIniciais?.comissaoServicos),
      });
    }
    if ((variaveisIniciais?.comissaoTreinamento || 0) > 0) {
      list.push({
        id: 'legacy-treinamento',
        nome: variaveisIniciais?.comissaoTreinamentoDescricao || 'Treinamento / Capacitação',
        referencia: 'Extra',
        valorStr: numToStr(variaveisIniciais?.comissaoTreinamento),
      });
    }
    if ((variaveisIniciais?.comissaoGeral || 0) > 0 && !isGerencia) {
      list.push({
        id: 'legacy-geral',
        nome: variaveisIniciais?.descricaoComissaoGeral || 'Comissão Extra',
        referencia: 'Comissão',
        valorStr: numToStr(variaveisIniciais?.comissaoGeral),
      });
    }
    return list;
  }, []);

  const initialDescontosExtras = useMemo(() => {
    const list: Array<{ id: string; nome: string; valorStr: string }> = [];
    (variaveisIniciais?.descontosDetalhados || []).forEach((item, idx) => {
      list.push({
        id: item.id || `d-${idx}`,
        nome: item.nome || '',
        valorStr: numToStr(item.valor),
      });
    });
    if ((variaveisIniciais?.outrosDescontos || 0) > 0) {
      list.push({
        id: 'legacy-outros-desc',
        nome: variaveisIniciais?.outrosDescontosDescricao || 'Adiantamento / Desconto',
        valorStr: numToStr(variaveisIniciais?.outrosDescontos),
      });
    }
    return list;
  }, []);

  const [salvando, setSalvando] = useState(false);

  // Campos principais em string para nunca travar no "0" ao apagar
  const [motosLojaStr, setMotosLojaStr] = useState(
    numToStr(variaveisIniciais?.motosMarketingLoja ?? (isVendedorPlus ? 0 : variaveisIniciais?.motosVendidas))
  );
  const [motosProprioStr, setMotosProprioStr] = useState(numToStr(variaveisIniciais?.motosMarketingProprio));
  const [valorMktProprioStr, setValorMktProprioStr] = useState(
    numToStr(variaveisIniciais?.valorMarketingProprio ?? valorPadraoMktProprio)
  );
  const [vendasTotalStr, setVendasTotalStr] = useState(
    numToStr(variaveisIniciais?.vendasTotalReais ?? vendasSistema?.valorTotalVendido)
  );

  // Oficina
  const [motosMontadasStr, setMotosMontadasStr] = useState(numToStr(variaveisIniciais?.motosMontadas));
  const [valorMontagemStr, setValorMontagemStr] = useState(
    numToStr(variaveisIniciais?.valorPorMontagem !== undefined ? variaveisIniciais.valorPorMontagem : valorPadraoMontagem)
  );
  const [revisoesStr, setRevisoesStr] = useState(numToStr(variaveisIniciais?.revisoesExecutadas));
  const [valorRevisaoStr, setValorRevisaoStr] = useState(
    numToStr(variaveisIniciais?.valorPorRevisao !== undefined ? variaveisIniciais.valorPorRevisao : valorPadraoRevisao)
  );

  // Gerência
  const [motosLojaGerenteStr, setMotosLojaGerenteStr] = useState(numToStr(variaveisIniciais?.motosLojaGerente));
  const [valorGerenteMotoStr, setValorGerenteMotoStr] = useState(
    numToStr(variaveisIniciais?.valorComissaoGerentePorMoto ?? valorPadraoGerentePorMoto)
  );

  // Bônus e Ajuda de Custo
  const [bonusMetaStr, setBonusMetaStr] = useState(
    numToStr(
      variaveisIniciais?.bonusMetaBatida ??
        variaveisIniciais?.bonusMetas ??
        (vendasSistema?.bateuMeta ? vendasSistema.bonusMeta || bonusMetaPadraoCargo : 0)
    )
  );
  const [ajudaCustoStr, setAjudaCustoStr] = useState(
    numToStr(
      variaveisIniciais?.ajudaDeCusto !== undefined
        ? variaveisIniciais.ajudaDeCusto
        : (regraDoCargo?.ajudaDeCustoIsentaPadrao ?? 0)
    )
  );

  // Ponto / Extras (recolhido por padrão se tudo for zero)
  const [faltasDiasStr, setFaltasDiasStr] = useState(numToStr(variaveisIniciais?.faltasDias));
  const [atrasosMinStr, setAtrasosMinStr] = useState(numToStr(variaveisIniciais?.atrasosMinutos));
  const [horas50Str, setHoras50Str] = useState(numToStr(variaveisIniciais?.horas50));
  const [horas100Str, setHoras100Str] = useState(numToStr(variaveisIniciais?.horas100));
  const [pensaoStr, setPensaoStr] = useState(numToStr(variaveisIniciais?.pensaoAlimenticia));
  const [showPontoExtras, setShowPontoExtras] = useState(
    Boolean(
      (variaveisIniciais?.faltasDias || 0) > 0 ||
        (variaveisIniciais?.atrasosMinutos || 0) > 0 ||
        (variaveisIniciais?.horas50 || 0) > 0 ||
        (variaveisIniciais?.horas100 || 0) > 0 ||
        (variaveisIniciais?.pensaoAlimenticia || 0) > 0
    )
  );

  // Listas dinâmicas limpas
  const [proventosExtras, setProventosExtras] = useState(initialProventosExtras);
  const [descontosExtras, setDescontosExtras] = useState(initialDescontosExtras);
  const [anotacoes, setAnotacoes] = useState(variaveisIniciais?.cadernoAnotacoes || '');

  const tabelaParaCalculo =
    regraDoCargo?.faixasMotos && regraDoCargo.faixasMotos.length > 0
      ? regraDoCargo.faixasMotos
      : isVendedorPlus && empresa?.regrasComissoesCargos?.vendedorPlus?.faixasMarketingLoja?.length > 0
        ? empresa.regrasComissoesCargos.vendedorPlus.faixasMarketingLoja
        : regrasComissao && regrasComissao.length > 0
          ? regrasComissao
          : [
              { de: 1, ate: 5, valorPorMoto: 50 },
              { de: 6, ate: 10, valorPorMoto: 75 },
              { de: 11, ate: 20, valorPorMoto: 100 },
              { de: 21, ate: 60, valorPorMoto: 150 },
              { de: 61, ate: 9999, valorPorMoto: 200 },
            ];

  const payloadAtual = useMemo<VariaveisFolhaEntrada>(() => {
    const mLoja = Math.floor(parseNum(motosLojaStr));
    const mProp = Math.floor(parseNum(motosProprioStr));
    const mGerente = Math.floor(parseNum(motosLojaGerenteStr));
    const vGerente = parseNum(valorGerenteMotoStr);
    const bonus = parseNum(bonusMetaStr);

    return {
      motosVendidas: isVendedorPlus ? mLoja + mProp : mLoja,
      motosMarketingLoja: isVendedorPlus ? mLoja : 0,
      motosMarketingProprio: isVendedorPlus ? mProp : 0,
      valorMarketingProprio: parseNum(valorMktProprioStr) || valorPadraoMktProprio,
      vendasTotalReais: parseNum(vendasTotalStr),
      motosMontadas: Math.floor(parseNum(motosMontadasStr)),
      valorPorMontagem: parseNum(valorMontagemStr),
      revisoesExecutadas: Math.floor(parseNum(revisoesStr)),
      valorPorRevisao: parseNum(valorRevisaoStr),
      motosLojaGerente: mGerente,
      valorComissaoGerentePorMoto: vGerente,
      comissaoGeral: isGerencia && mGerente > 0 ? +(mGerente * vGerente).toFixed(2) : 0,
      descricaoComissaoGeral: isGerencia && mGerente > 0 ? `Volume Loja (${mGerente} motos x R$ ${vGerente})` : '',
      bonusMetaBatida: bonus,
      bonusMetas: bonus,
      ajudaDeCusto: parseNum(ajudaCustoStr),
      ajudaDeCustoDescricao: '',
      // Zera campos legados que já foram migrados para as listas limpas (evita duplicidade!)
      outrosProventos: 0,
      outrosProventosDescricao: '',
      comissaoRetorno: 0,
      comissaoMotoParceiro: 0,
      reembolsoDespesas: 0,
      gastosDiversos: 0,
      comissaoServicos: 0,
      comissaoTreinamento: 0,
      outrosDescontos: 0,
      outrosDescontosDescricao: '',
      comissoesDetalhadas: proventosExtras
        .filter((i) => parseNum(i.valorStr) > 0)
        .map((i) => ({
          id: i.id,
          nome: i.nome.trim() || 'Provento Extra',
          tipo: 'VALOR_FIXO',
          referencia: i.referencia.trim() || 'Extra',
          valor: parseNum(i.valorStr),
        })),
      descontosDetalhados: descontosExtras
        .filter((i) => parseNum(i.valorStr) > 0)
        .map((i) => ({
          id: i.id,
          nome: i.nome.trim() || 'Desconto / Vale',
          valor: parseNum(i.valorStr),
        })),
      faltasDias: parseNum(faltasDiasStr),
      atrasosMinutos: parseNum(atrasosMinStr),
      horas50: parseNum(horas50Str),
      horas100: parseNum(horas100Str),
      horasNoturnas: 0,
      diasUteis: variaveisIniciais?.diasUteis ?? 25,
      domingosEFeriados: variaveisIniciais?.domingosEFeriados ?? 5,
      pensaoAlimenticia: parseNum(pensaoStr),
      cadernoAnotacoes: anotacoes.trim(),
    };
  }, [
    motosLojaStr,
    motosProprioStr,
    valorMktProprioStr,
    vendasTotalStr,
    motosMontadasStr,
    valorMontagemStr,
    revisoesStr,
    valorRevisaoStr,
    motosLojaGerenteStr,
    valorGerenteMotoStr,
    bonusMetaStr,
    ajudaCustoStr,
    proventosExtras,
    descontosExtras,
    faltasDiasStr,
    atrasosMinStr,
    horas50Str,
    horas100Str,
    pensaoStr,
    anotacoes,
    isVendedorPlus,
    isGerencia,
    valorPadraoMktProprio,
    variaveisIniciais?.diasUteis,
    variaveisIniciais?.domingosEFeriados,
  ]);

  // Prévia 100% idêntica ao cálculo oficial do holerite
  const previewFolha = useMemo(
    () =>
      calcularFolhaFuncionario({
        funcionario: { ...funcionario, regimeEmpresa: empresa?.regimeTributario },
        mesReferencia,
        regrasComissao: tabelaParaCalculo,
        ...payloadAtual,
        optanteVT: Boolean(funcionario.optanteVT),
        custoValeTransporte: Number(funcionario.custoPassagemMensal) || 0,
        descontoValeRefeicao: Number(funcionario.descontoValeRefeicao) || 0,
        descontoPlanoSaude: Number(funcionario.descontoPlanoSaude) || 0,
      }),
    [funcionario, empresa?.regimeTributario, mesReferencia, tabelaParaCalculo, payloadAtual]
  );

  const handlePuxarVendas = () => {
    if (!vendasSistema) return;
    if (isVendedorPlus) {
      setMotosLojaStr(numToStr(vendasSistema.motosMarketingLoja));
      setMotosProprioStr(numToStr(vendasSistema.motosMarketingProprio));
    } else if (isVendedor) {
      setMotosLojaStr(numToStr(vendasSistema.totalContratos || vendasSistema.motosVendidas));
    }
    if (vendasSistema.valorTotalVendido > 0) {
      setVendasTotalStr(numToStr(vendasSistema.valorTotalVendido));
    }
    if (isMecanico && (vendasSistema.motosMontadas || 0) > 0) {
      setMotosMontadasStr(numToStr(vendasSistema.motosMontadas));
    }
    if (isGerencia && (vendasSistema.motosLojaGerente || 0) > 0) {
      setMotosLojaGerenteStr(numToStr(vendasSistema.motosLojaGerente));
    }
    if (vendasSistema.bateuMeta && (vendasSistema.bonusMeta || 0) > 0) {
      setBonusMetaStr(numToStr(vendasSistema.bonusMeta));
    }
  };

  const handleSalvarClick = async (abrirHolerite: boolean) => {
    setSalvando(true);
    try {
      if (abrirHolerite && onSalvarEAbrirHolerite) {
        await onSalvarEAbrirHolerite(payloadAtual);
      } else {
        await onSalvar(payloadAtual);
      }
      onClose();
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-2xl max-h-[92vh] overflow-hidden flex flex-col p-0 gap-0 bg-card border-border/80 rounded-2xl">
        {/* CABEÇALHO + RESUMO AO VIVO */}
        <DialogHeader className="px-5 pt-4 pb-3 border-b border-border/60 shrink-0 space-y-3">
          <div className="flex items-start justify-between gap-3 pr-7">
            <div>
              <DialogTitle className="text-base font-bold text-foreground">
                Montar Contracheque — {funcionario.nome}
              </DialogTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                {funcionario.cargo} • {funcionario.tipoContrato || 'CLT'} • Competência{' '}
                <strong className="font-mono text-foreground">{mesReferencia}</strong>
              </p>
            </div>
            {vendasSistema && (vendasSistema.totalContratos > 0 || (vendasSistema.motosMontadas || 0) > 0 || vendasSistema.motosLojaGerente > 0) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePuxarVendas}
                className="h-7 text-[11px] gap-1.5 rounded-lg shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Puxar Vendas ({vendasSistema.totalContratos || vendasSistema.motosLojaGerente || vendasSistema.motosMontadas})
              </Button>
            )}
          </div>

          {/* Barra Ao Vivo de Totais */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-muted/40 border border-border/60 py-1.5 px-2">
              <span className="block text-[9.5px] uppercase font-bold text-muted-foreground">Salário Base</span>
              <span className="font-mono text-xs font-bold text-foreground">{fmtMoney(previewFolha.salarioBase)}</span>
            </div>
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 py-1.5 px-2">
              <span className="block text-[9.5px] uppercase font-bold text-emerald-700 dark:text-emerald-400">Proventos</span>
              <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                {fmtMoney(previewFolha.totalProventos)}
              </span>
            </div>
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 py-1.5 px-2">
              <span className="block text-[9.5px] uppercase font-bold text-rose-700 dark:text-rose-400">Descontos</span>
              <span className="font-mono text-xs font-bold text-rose-700 dark:text-rose-400">
                - {fmtMoney(previewFolha.totalDescontos)}
              </span>
            </div>
            <div className="rounded-xl bg-primary text-primary-foreground py-1.5 px-2 shadow-xs">
              <span className="block text-[9.5px] uppercase font-bold opacity-85">Líquido</span>
              <span className="font-mono text-xs sm:text-sm font-black">
                {fmtMoney(previewFolha.salarioLiquido)}
              </span>
            </div>
          </div>
        </DialogHeader>

        {/* CORPO SIMPLES EM 3 BLOCOS */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* BLOCO 1: COMISSÃO DO CARGO + BÔNUS + AJUDA DE CUSTO */}
          <div className="rounded-xl border border-border/70 bg-muted/15 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                {isMecanico ? <Wrench className="w-3.5 h-3.5 text-primary" /> : isGerencia ? <Trophy className="w-3.5 h-3.5 text-primary" /> : <Bike className="w-3.5 h-3.5 text-primary" />}
                Produtividade &amp; Fixos Variáveis
              </span>
              <Badge variant="outline" className="text-[10px] font-mono">
                Comissões: {fmtMoney(previewFolha.totalComissoes)}
              </Badge>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {/* Vendas */}
              {isVendedor && !isMecanico && !isGerencia && (
                <>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">
                      {isVendedorPlus ? 'Motos Mkt Loja' : 'Motos Vendidas'}
                    </Label>
                    <Input
                      inputMode="numeric"
                      value={motosLojaStr}
                      onChange={(e) => setMotosLojaStr(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  {isVendedorPlus && (
                    <>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-semibold">Captação Própria</Label>
                        <Input
                          inputMode="numeric"
                          value={motosProprioStr}
                          onChange={(e) => setMotosProprioStr(e.target.value)}
                          placeholder="0"
                          className="h-8 text-xs font-mono bg-background"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-semibold">Valor/Moto Própria</Label>
                        <Input
                          inputMode="decimal"
                          value={valorMktProprioStr}
                          onChange={(e) => setValorMktProprioStr(e.target.value)}
                          placeholder="500"
                          className="h-8 text-xs font-mono bg-background"
                        />
                      </div>
                    </>
                  )}
                  {isPercentual && (
                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold">Total Vendido (R$)</Label>
                      <Input
                        inputMode="decimal"
                        value={vendasTotalStr}
                        onChange={(e) => setVendasTotalStr(e.target.value)}
                        placeholder="0,00"
                        className="h-8 text-xs font-mono bg-background"
                      />
                    </div>
                  )}
                </>
              )}

              {/* Mecânico */}
              {isMecanico && (
                <>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Motos Montadas</Label>
                    <Input
                      inputMode="numeric"
                      value={motosMontadasStr}
                      onChange={(e) => setMotosMontadasStr(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">R$ por Montagem</Label>
                    <Input
                      inputMode="decimal"
                      value={valorMontagemStr}
                      onChange={(e) => setValorMontagemStr(e.target.value)}
                      placeholder="40"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Revisões Feitas</Label>
                    <Input
                      inputMode="numeric"
                      value={revisoesStr}
                      onChange={(e) => setRevisoesStr(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">R$ por Revisão</Label>
                    <Input
                      inputMode="decimal"
                      value={valorRevisaoStr}
                      onChange={(e) => setValorRevisaoStr(e.target.value)}
                      placeholder="25"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                </>
              )}

              {/* Gerência */}
              {isGerencia && (
                <>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Motos da Loja</Label>
                    <Input
                      inputMode="numeric"
                      value={motosLojaGerenteStr}
                      onChange={(e) => setMotosLojaGerenteStr(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">R$ por Moto</Label>
                    <Input
                      inputMode="decimal"
                      value={valorGerenteMotoStr}
                      onChange={(e) => setValorGerenteMotoStr(e.target.value)}
                      placeholder="20"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                </>
              )}

              {/* Sempre disponíveis: Bônus / Meta e Ajuda de Custo */}
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Bônus / Meta (R$)</Label>
                <Input
                  inputMode="decimal"
                  value={bonusMetaStr}
                  onChange={(e) => setBonusMetaStr(e.target.value)}
                  placeholder="0,00"
                  className="h-8 text-xs font-mono bg-background"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold">Ajuda de Custo (R$)</Label>
                <Input
                  inputMode="decimal"
                  value={ajudaCustoStr}
                  onChange={(e) => setAjudaCustoStr(e.target.value)}
                  placeholder="0,00"
                  className="h-8 text-xs font-mono bg-background"
                />
              </div>
            </div>
          </div>

          {/* BLOCO 2: PROVENTOS / COMISSÕES EXTRAS */}
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.03] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <PlusCircle className="w-3.5 h-3.5" />
                Outros Proventos / Comissões Extras
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setProventosExtras((prev) => [
                    ...prev,
                    { id: `p-${Date.now()}`, nome: '', referencia: '', valorStr: '' },
                  ])
                }
                className="h-7 text-[11px] gap-1 rounded-lg border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
              >
                <Plus className="w-3 h-3" /> Adicionar Provento
              </Button>
            </div>

            {proventosExtras.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Nenhum provento extra. Use o botão acima para lançar retorno de banco, reembolso, comissão parceiro ou qualquer ganho adicional.
              </p>
            ) : (
              <div className="space-y-2">
                {proventosExtras.map((item, idx) => (
                  <div key={item.id} className="grid grid-cols-12 gap-2 items-center">
                    <Input
                      value={item.nome}
                      onChange={(e) =>
                        setProventosExtras((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, nome: e.target.value } : x))
                        )
                      }
                      placeholder="Ex: Retorno Banco, Reembolso..."
                      className="col-span-6 h-8 text-xs bg-background"
                    />
                    <Input
                      value={item.referencia}
                      onChange={(e) =>
                        setProventosExtras((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, referencia: e.target.value } : x))
                        )
                      }
                      placeholder="Ref. (opc.)"
                      className="col-span-2 h-8 text-xs bg-background"
                    />
                    <Input
                      inputMode="decimal"
                      value={item.valorStr}
                      onChange={(e) =>
                        setProventosExtras((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, valorStr: e.target.value } : x))
                        )
                      }
                      placeholder="Valor R$"
                      className="col-span-3 h-8 text-xs font-mono bg-background"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setProventosExtras((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 h-8 w-8 text-rose-600 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* BLOCO 3: DESCONTOS & VALES */}
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.03] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                <MinusCircle className="w-3.5 h-3.5" />
                Descontos, Vales &amp; Adiantamentos
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDescontosExtras((prev) => [
                    ...prev,
                    { id: `d-${Date.now()}`, nome: '', valorStr: '' },
                  ])
                }
                className="h-7 text-[11px] gap-1 rounded-lg border-rose-500/40 text-rose-700 dark:text-rose-400 hover:bg-rose-500/10"
              >
                <Plus className="w-3 h-3" /> Adicionar Desconto
              </Button>
            </div>

            {descontosExtras.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Nenhum desconto ou vale manual. INSS/IRRF (quando CLT) são calculados automaticamente.
              </p>
            ) : (
              <div className="space-y-2">
                {descontosExtras.map((item, idx) => (
                  <div key={item.id} className="grid grid-cols-12 gap-2 items-center">
                    <Input
                      value={item.nome}
                      onChange={(e) =>
                        setDescontosExtras((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, nome: e.target.value } : x))
                        )
                      }
                      placeholder="Ex: Adiantamento dia 15, Vale, Desconto loja..."
                      className="col-span-8 h-8 text-xs bg-background"
                    />
                    <Input
                      inputMode="decimal"
                      value={item.valorStr}
                      onChange={(e) =>
                        setDescontosExtras((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, valorStr: e.target.value } : x))
                        )
                      }
                      placeholder="Valor R$"
                      className="col-span-3 h-8 text-xs font-mono bg-background"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setDescontosExtras((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 h-8 w-8 text-rose-600 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {/* Faltas & Horas Extras (Opcional / Recolhível) */}
            <div className="pt-2 border-t border-border/50">
              <button
                type="button"
                onClick={() => setShowPontoExtras((v) => !v)}
                className="text-[11px] font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1"
              >
                <Clock className="w-3 h-3" />
                Faltas, Atrasos, Horas Extras &amp; Pensão (opcional)
                {showPontoExtras ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>

              {showPontoExtras && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2.5">
                  <div className="space-y-1">
                    <Label className="text-[10.5px]">Faltas (dias)</Label>
                    <Input
                      inputMode="decimal"
                      value={faltasDiasStr}
                      onChange={(e) => setFaltasDiasStr(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10.5px]">Atrasos (min)</Label>
                    <Input
                      inputMode="numeric"
                      value={atrasosMinStr}
                      onChange={(e) => setAtrasosMinStr(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10.5px]">H. Extra 50%</Label>
                    <Input
                      inputMode="decimal"
                      value={horas50Str}
                      onChange={(e) => setHoras50Str(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10.5px]">H. Extra 100%</Label>
                    <Input
                      inputMode="decimal"
                      value={horas100Str}
                      onChange={(e) => setHoras100Str(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10.5px]">Pensão (R$)</Label>
                    <Input
                      inputMode="decimal"
                      value={pensaoStr}
                      onChange={(e) => setPensaoStr(e.target.value)}
                      placeholder="0,00"
                      className="h-8 text-xs font-mono bg-background"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* OBSERVAÇÃO OPCIONAL */}
          <div className="space-y-1">
            <Label className="text-[11px] font-semibold text-muted-foreground">
              Observação no Contracheque (opcional)
            </Label>
            <Textarea
              value={anotacoes}
              onChange={(e) => setAnotacoes(e.target.value)}
              placeholder="Ex: Detalhes combinados, datas de pagamento ou observações do mês..."
              className="text-xs min-h-[54px] bg-background"
            />
          </div>
        </div>

        {/* RODAPÉ */}
        <div className="px-5 py-3 border-t border-border/60 bg-muted/30 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={salvando}
              onClick={() => void handleSalvarClick(false)}
              className="gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {salvando ? 'Salvando...' : 'Salvar'}
            </Button>
            {onSalvarEAbrirHolerite && (
              <Button
                type="button"
                size="sm"
                disabled={salvando}
                onClick={() => void handleSalvarClick(true)}
                className="gap-1.5 font-semibold"
              >
                <FileText className="w-3.5 h-3.5" />
                Salvar e Abrir Contracheque
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
