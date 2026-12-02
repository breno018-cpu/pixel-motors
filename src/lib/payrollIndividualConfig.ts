import { supabase } from '@/integrations/supabase/client';
import type { FuncionarioConcessionaria } from '@/hooks/useFolhaConcessionaria';
import {
  calcularFolhaFuncionario,
  type EmpresaFolhaConfig,
  type FaixaComissaoMoto,
  type ResultadoFolhaFuncionario,
  type VariaveisFolhaEntrada,
} from '@/lib/folhaCalculos';

export type TipoComissaoIndividual =
  | 'nenhuma'
  | 'por_moto'
  | 'faixa'
  | 'percentual'
  | 'oficina'
  | 'gerencia';

export interface ConfigIndividualColaborador {
  funcionarioId: string;
  nome?: string; // Nome completo editável
  cpf?: string; // CPF editável
  cargo?: string; // Cargo / Função editável diretamente na configuração
  storeId?: string; // Unidade / Loja
  chavePix?: string; // Chave PIX para pagamento
  salarioBase: number;
  ajudaDeCusto: number;
  tipoComissao: TipoComissaoIndividual;
  valorPorMoto: number; // usado quando tipoComissao === 'por_moto'
  temCaptacaoPropria: boolean;
  valorCaptacaoPropria: number; // ex: 500 por moto própria
  percentualVendas: number; // usado quando tipoComissao === 'percentual'
  valorPorMontagem: number; // usado quando tipoComissao === 'oficina'
  valorPorRevisao: number; // usado quando tipoComissao === 'oficina'
  valorPorMotoLoja: number; // usado quando tipoComissao === 'gerencia'
  descontarImpostos: boolean; // true = calcula INSS/IRRF (CLT), false = sem desconto legal (PJ/Livre)
  updatedAt: string;
}

export interface AdicionalOuDescontoManual {
  id: string;
  descricao: string;
  valor: number;
}

export interface PayrollIndividualStoreState {
  version: 1;
  updatedAt: string;
  configs: Record<string, ConfigIndividualColaborador>;
}

export const INDIVIDUAL_CONFIG_STORAGE_KEY = 'dealflow_payroll_individual_configs_v1';
const CLOUD_BUCKET = 'contract-assets';
const CLOUD_CONFIG_PATH = 'payroll/individual-configs.json';

export const FAIXAS_PADRAO_LOJA: FaixaComissaoMoto[] = [
  { de: 1, ate: 5, valorPorMoto: 50 },
  { de: 6, ate: 10, valorPorMoto: 75 },
  { de: 11, ate: 20, valorPorMoto: 100 },
  { de: 21, ate: 60, valorPorMoto: 150 },
  { de: 61, ate: 9999, valorPorMoto: 200 },
];

export function buildDefaultIndividualConfig(
  func: FuncionarioConcessionaria,
  empresa?: EmpresaFolhaConfig
): ConfigIndividualColaborador {
  const cargoLower = (func.cargo || '').toLowerCase();
  const depLower = (func.departamento || '').toLowerCase();
  const regraCargo = empresa?.regrasPorCargo?.[func.cargoId];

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
  const isVendedorPlus =
    func.modeloComissaoVendedor === 'PLUS' ||
    regraCargo?.modeloComissao === 'PLUS' ||
    cargoLower.includes('+') ||
    cargoLower.includes('plus');
  const isVendedor =
    depLower === 'vendas' ||
    isVendedorPlus ||
    cargoLower.includes('vend') ||
    cargoLower.includes('consultor');
  const isPercentual =
    (func.modeloComissaoVendedor === 'PERCENTUAL' || regraCargo?.modeloComissao === 'PERCENTUAL') &&
    Number(func.commissionRate || regraCargo?.aliquotaPercentualVendas) > 0;

  let tipoComissao: TipoComissaoIndividual = 'nenhuma';
  if (isMecanico) tipoComissao = 'oficina';
  else if (isGerencia) tipoComissao = 'gerencia';
  else if (isPercentual) tipoComissao = 'percentual';
  else if (isVendedor) tipoComissao = 'faixa';

  const isPJ = func.tipoContrato === 'PJ' || func.tipoContrato === 'TERCEIRIZADO';

  return {
    funcionarioId: func.id,
    nome: func.nome || '',
    cpf: func.cpf || '',
    cargo: func.cargo || 'Vendedor',
    storeId: func.store_id || undefined,
    chavePix: func.chavePix || '',
    salarioBase: Number(func.salarioBase) || 0,
    ajudaDeCusto: Number(regraCargo?.ajudaDeCustoIsentaPadrao) || 0,
    tipoComissao,
    valorPorMoto: 100,
    temCaptacaoPropria: isVendedorPlus,
    valorCaptacaoPropria: Number(regraCargo?.valorMarketingProprioPorMoto) || 500,
    percentualVendas: Number(func.commissionRate || regraCargo?.aliquotaPercentualVendas) || 0,
    valorPorMontagem: Number(regraCargo?.valorPorMotoMontada) || 40,
    valorPorRevisao: Number(regraCargo?.valorPorRevisaoExecutada) || 25,
    valorPorMotoLoja: Number(regraCargo?.valorPorMotoVendidaLojaGerente) || 20,
    descontarImpostos: !isPJ && Number(func.descontarINSS ?? 1) === 1,
    updatedAt: '',
  };
}

export function loadLocalIndividualConfigs(): PayrollIndividualStoreState {
  try {
    const raw = localStorage.getItem(INDIVIDUAL_CONFIG_STORAGE_KEY);
    if (!raw) return { version: 1, updatedAt: new Date(0).toISOString(), configs: {} };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.configs) {
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        configs: parsed.configs,
      };
    }
  } catch {
    // ignore
  }
  return { version: 1, updatedAt: new Date(0).toISOString(), configs: {} };
}

export function saveLocalIndividualConfigs(state: PayrollIndividualStoreState): void {
  try {
    localStorage.setItem(INDIVIDUAL_CONFIG_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent('dealflow:payroll-individual-config-updated'));
  } catch {
    // ignore
  }
}

export async function fetchCloudIndividualConfigs(): Promise<PayrollIndividualStoreState | null> {
  try {
    const { data, error } = await supabase.storage
      .from(CLOUD_BUCKET)
      .download(`${CLOUD_CONFIG_PATH}?t=${Date.now()}`);
    if (error || !data) return null;
    const text = await data.text();
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && parsed.configs) {
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(0).toISOString(),
        configs: parsed.configs,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function pushCloudIndividualConfigs(state: PayrollIndividualStoreState): Promise<boolean> {
  try {
    const blob = new Blob([JSON.stringify(state)], { type: 'application/json' });
    const { error } = await supabase.storage
      .from(CLOUD_BUCKET)
      .upload(CLOUD_CONFIG_PATH, blob, {
        upsert: true,
        contentType: 'application/json',
        cacheControl: '0',
      });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Calcula a folha de um colaborador combinando:
 * 1) A configuração fixa individual (salário base, ajuda de custo, regra de comissão, impostos)
 * 2) Os números do mês (qtd vendas, captação própria, montagens, revisões, motos loja)
 * 3) Adicionais e descontos lançados na hora com descrição e valor
 */
export function calcularFolhaComConfigIndividual(params: {
  func: FuncionarioConcessionaria;
  config: ConfigIndividualColaborador;
  mesReferencia: string;
  empresa: EmpresaFolhaConfig;
  qtdVendas: number;
  qtdCaptacaoPropria: number;
  valorTotalVendido?: number;
  qtdMontagens?: number;
  qtdRevisoes?: number;
  qtdMotosLoja?: number;
  adicionais: AdicionalOuDescontoManual[];
  descontos: AdicionalOuDescontoManual[];
  observacao?: string;
}): {
  funcionarioEfetivo: FuncionarioConcessionaria;
  variaveis: VariaveisFolhaEntrada;
  resultado: ResultadoFolhaFuncionario;
} {
  const {
    func,
    config,
    mesReferencia,
    empresa,
    qtdVendas,
    qtdCaptacaoPropria,
    valorTotalVendido = 0,
    qtdMontagens = 0,
    qtdRevisoes = 0,
    qtdMotosLoja = 0,
    adicionais,
    descontos,
    observacao = '',
  } = params;

  const regrasFaixaLoja: FaixaComissaoMoto[] =
    config.tipoComissao === 'por_moto'
      ? [{ de: 1, ate: 9999, valorPorMoto: Number(config.valorPorMoto) || 0 }]
      : empresa?.regrasComissao && empresa.regrasComissao.length > 0
        ? empresa.regrasComissao
        : FAIXAS_PADRAO_LOJA;

  const isTerceirizadoCfg =
    !config.descontarImpostos ||
    (config.cargo || '').toLowerCase().includes('terceirizad');

  const funcionarioEfetivo: FuncionarioConcessionaria = {
    ...func,
    nome: config.nome?.trim() || func.nome,
    cpf: config.cpf !== undefined ? config.cpf : func.cpf,
    cargo: config.cargo?.trim() || func.cargo,
    store_id: config.storeId || func.store_id,
    chavePix: config.chavePix !== undefined ? config.chavePix : func.chavePix,
    salarioBase: Number(config.salarioBase) || 0,
    tipoContrato: isTerceirizadoCfg ? 'TERCEIRIZADO' : 'CLT',
    descontarINSS: isTerceirizadoCfg ? 0 : 1,
    descontarIRRF: isTerceirizadoCfg ? 0 : 1,
    calcularFGTS: isTerceirizadoCfg ? 0 : 1,
    pagarDSRComissao: isTerceirizadoCfg ? 0 : Number(func.pagarDSRComissao ?? 0),
    modeloComissaoVendedor:
      config.tipoComissao === 'percentual'
        ? 'PERCENTUAL'
        : config.temCaptacaoPropria
          ? 'PLUS'
          : 'PADRAO',
    commissionRate: config.tipoComissao === 'percentual' ? Number(config.percentualVendas) || 0 : 0,
  };

  const usaMotos = config.tipoComissao === 'por_moto' || config.tipoComissao === 'faixa';
  const usaPercentual = config.tipoComissao === 'percentual';
  const usaOficina = config.tipoComissao === 'oficina';
  const usaGerencia = config.tipoComissao === 'gerencia';

  const motosLoja = usaMotos ? Math.max(0, Math.floor(Number(qtdVendas) || 0)) : 0;
  const motosProp =
    usaMotos && config.temCaptacaoPropria
      ? Math.max(0, Math.floor(Number(qtdCaptacaoPropria) || 0))
      : 0;
  const mGerente = usaGerencia ? Math.max(0, Math.floor(Number(qtdMotosLoja) || 0)) : 0;
  const vGerente = usaGerencia ? Number(config.valorPorMotoLoja) || 0 : 0;

  const variaveis: VariaveisFolhaEntrada = {
    motosVendidas: usaMotos ? motosLoja + motosProp : 0,
    motosMarketingLoja: config.temCaptacaoPropria ? motosLoja : 0,
    motosMarketingProprio: motosProp,
    valorMarketingProprio: Number(config.valorCaptacaoPropria) || 500,
    vendasTotalReais: usaPercentual ? Number(valorTotalVendido) || 0 : 0,
    motosMontadas: usaOficina ? Math.max(0, Math.floor(Number(qtdMontagens) || 0)) : 0,
    valorPorMontagem: usaOficina ? Number(config.valorPorMontagem) || 0 : 0,
    revisoesExecutadas: usaOficina ? Math.max(0, Math.floor(Number(qtdRevisoes) || 0)) : 0,
    valorPorRevisao: usaOficina ? Number(config.valorPorRevisao) || 0 : 0,
    motosLojaGerente: mGerente,
    valorComissaoGerentePorMoto: vGerente,
    comissaoGeral: usaGerencia && mGerente > 0 ? +(mGerente * vGerente).toFixed(2) : 0,
    descricaoComissaoGeral:
      usaGerencia && mGerente > 0 ? `Comissão Volume Loja (${mGerente} motos x R$ ${vGerente})` : '',
    ajudaDeCusto: Number(config.ajudaDeCusto) || 0,
    ajudaDeCustoDescricao: '',
    comissoesDetalhadas: adicionais
      .filter((a) => Number(a.valor) > 0)
      .map((a) => ({
        id: a.id,
        nome: a.descricao.trim() || 'Adicional',
        tipo: 'VALOR_FIXO',
        referencia: 'Adicional',
        valor: Number(a.valor) || 0,
      })),
    descontosDetalhados: descontos
      .filter((d) => Number(d.valor) > 0)
      .map((d) => ({
        id: d.id,
        nome: d.descricao.trim() || 'Desconto / Vale',
        valor: Number(d.valor) || 0,
      })),
    outrosProventos: 0,
    outrosDescontos: 0,
    bonusMetaBatida: 0,
    bonusMetas: 0,
    cadernoAnotacoes: observacao.trim(),
  };

  const resultado = calcularFolhaFuncionario({
    funcionario: { ...funcionarioEfetivo, regimeEmpresa: empresa?.regimeTributario },
    mesReferencia,
    regrasComissao: regrasFaixaLoja,
    ...variaveis,
    optanteVT: Boolean(func.optanteVT),
    custoValeTransporte: Number(func.custoPassagemMensal) || 0,
    descontoValeRefeicao: Number(func.descontoValeRefeicao) || 0,
    descontoPlanoSaude: Number(func.descontoPlanoSaude) || 0,
  });

  return { funcionarioEfetivo, variaveis, resultado };
}
