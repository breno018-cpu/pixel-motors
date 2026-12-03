import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { DocxLivePreviewFrame } from '@/components/documents/DocxLivePreviewFrame';
import { PdfLivePreviewFrame } from '@/components/documents/PdfLivePreviewFrame';
import {
  FileText,
  Download,
  Plus,
  Copy,
  Trash2,
  RotateCcw,
  CheckCircle2,
  History,
  Edit3,
  Search,
  ShieldCheck,
  Upload,
  FileUp,
  Printer,
  Sparkles,
  MousePointerClick,
  Bold,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Eraser,
  LayoutGrid,
  Cloud,
  Link2,
  RefreshCw,
  Inbox,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import {
  buildCounterReceiptVariableMap,
  COUNTER_RECEIPT_VARIABLES,
  CounterReceiptData,
  CounterReceiptTemplate,
  DEFAULT_COUNTER_TEMPLATES,
  formatBRL,
  formatCep,
  formatCpfCnpj,
  formatDateBrInput,
  formatNineDigitSerial,
  formatNineDigitSerialInput,
  formatPhoneBr,
  formatTimeBrInput,
  generateCounterReceiptPdf,
  buildNfeDocumentName,
  generateRandom4Digits,
  generateUniqueRandom4Triple,
  getUsedRandom4Codes,
  registerUsedRandom4Codes,
  PdfOverlayField,
  PdfRecipientGridOverride,
  resolveCounterReceiptBody,
} from '@/lib/counterReceiptPdf';
import {
  applyDocxTextBlockEdits,
  deleteDocxTemplateBlob,
  DocxTextBlock,
  downloadDocxBlob,
  extractDocxTextBlocks,
  fillDocxTemplate,
  getDocxTemplateBlob,
  inspectDocxPlaceholders,
  saveDocxTemplateBlob,
} from '@/lib/counterReceiptDocx';
import {
  buildAutoPlaceholderPdfOverlays,
  deletePdfTemplateBlob,
  detectPdfRecipientCells,
  downloadPdfBlob,
  extractPdfTextBlocks,
  extractPdfTemplateVariables,
  fillPdfTemplate,
  getPdfTemplateBlob,
  inspectPdfTemplate,
  PdfTextBlock,
  printPdfBlob,
  savePdfTemplateBlob,
} from '@/lib/counterReceiptPdfTemplate';
import {
  pullCounterReceiptCloudBackup,
  pushCounterReceiptCloudBackup,
} from '@/lib/counterReceiptCloudSync';

const TEMPLATES_STORAGE_KEY = 'dealflow_counter_receipt_templates_v1';
const HISTORY_STORAGE_KEY = 'dealflow_counter_receipt_history_v1';
const SEQUENCE_STORAGE_KEY = 'dealflow_counter_receipt_nf_seq_v3';
const CATALOG_STORAGE_KEY = 'dealflow_counter_receipt_catalog_v1';

interface CounterReceiptCatalogItem {
  id: string;
  code: string;
  description: string;
  color: string;
  unitValue: number;
  ibptFederalPct: number;
  ibptStatePct: number;
  updatedAt: string;
}

const DEFAULT_CATALOG_ITEMS: CounterReceiptCatalogItem[] = [
  {
    id: 'cat-default-001',
    code: '001',
    description: 'MOTO ELÉTRICA QUATRO E 500W — BATERIA DE LÍTIO',
    color: 'BRANCA',
    unitValue: 4500,
    ibptFederalPct: 13.45,
    ibptStatePct: 18.0,
    updatedAt: new Date().toISOString(),
  },
];

interface StorePreset {
  id: string;
  label: string;
  name: string;
  cnpj: string;
  address: string;
  cityUf: string;
  phone: string;
}

const STORE_PRESETS: StorePreset[] = [
  {
    id: 'moc',
    label: 'Shineray Montes Claros',
    name: 'LIMA MOTORS SHINERAY MONTES CLAROS LTDA',
    cnpj: '53.197.043/0001-75',
    address: 'Avenida João XXIII, 990 - Loja 5A - Edgar Pereira',
    cityUf: 'MONTES CLAROS - MG',
    phone: '(38) 99938-1522',
  },
  {
    id: 'div',
    label: 'Shineray Divinópolis',
    name: 'LIMA MOTORS SHINERAY DIVINÓPOLIS LTDA',
    cnpj: '53.197.043/0001-75',
    address: 'Av. Primeiro de Junho - Centro',
    cityUf: 'DIVINÓPOLIS - MG',
    phone: '(37) 99999-0000',
  },
  {
    id: 'mlt',
    label: 'L1MA Motors Multimarcas',
    name: 'L1MA MOTORS MULTIMARCAS LTDA',
    cnpj: '53.197.043/0001-75',
    address: 'Avenida João XXIII, 990 - Edgar Pereira',
    cityUf: 'MONTES CLAROS - MG',
    phone: '(38) 99938-1522',
  },
];

const STANDARD_TOKEN_KEYS = new Set([
  'numero_recibo',
  'numero',
  'data_emissao',
  'emissao',
  'emi_h',
  'r',
  '1',
  '2',
  'loja_nome',
  'loja_cnpj',
  'loja_endereco',
  'loja_telefone',
  'cliente_nome',
  'cliente_cpf',
  'cpf',
  'cliente_documento',
  'cliente_endereco',
  'endereco',
  'cliente_logradouro',
  'bairro',
  'cliente_bairro',
  'cep',
  'cliente_cep',
  'municipio',
  'cliente_cidade',
  'uf',
  'cliente_uf',
  'cliente_cidade_uf',
  'cliente_telefone',
  'codigo',
  'descricao_produto',
  'produto_descricao',
  'produto_cor',
  'produto_motor_chassi',
  'q',
  'quantidade',
  'valor_un',
  'vu',
  'valor_unitario',
  'v',
  'vp',
  'vr',
  'valor',
  'vl',
  'valor_total',
  'ibpt',
  'ibpt_simples',
  'tributos',
  'valor_tributos',
  'tributos_valor',
  'tributos_pct',
  'tributos_federal',
  'tributos_estadual',
  'forma_pagamento',
  'observacoes',
  'canhoto',
  'texto_canhoto',
  'recebemos',
]);

function getNextReceiptNumber(seq: number): string {
  const year = new Date().getFullYear();
  return `REC-${year}-${String(seq).padStart(4, '0')}`;
}

function getTodayBr(): string {
  return new Date().toLocaleDateString('pt-BR');
}

function getNowTimeBr(): string {
  return new Date().toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function CounterReceipts() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }
  return <CounterReceiptsContent />;
}

function CounterReceiptsContent() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'emitir' | 'solicitacoes' | 'modelos' | 'historico'>('emitir');
  const docxUploadInputRef = useRef<HTMLInputElement | null>(null);
  const docxReplaceInputRef = useRef<HTMLInputElement | null>(null);
  const pdfUploadInputRef = useRef<HTMLInputElement | null>(null);
  const pdfReplaceInputRef = useRef<HTMLInputElement | null>(null);
  const pdfLayoutImportInputRef = useRef<HTMLInputElement | null>(null);
  const emitPreviewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [emitDocxBlob, setEmitDocxBlob] = useState<Blob | null>(null);
  const [editorDocxBlob, setEditorDocxBlob] = useState<Blob | null>(null);
  const [docxRevision, setDocxRevision] = useState(0);
  const [docxBlocks, setDocxBlocks] = useState<DocxTextBlock[]>([]);
  const [docxBlockEdits, setDocxBlockEdits] = useState<Record<string, string>>({});
  const [docxBlockSearch, setDocxBlockSearch] = useState('');
  const [focusedDocxBlockKey, setFocusedDocxBlockKey] = useState<string | null>(null);
  const [isRenderingEditorDocx, setIsRenderingEditorDocx] = useState(false);
  const [editorDocxMissing, setEditorDocxMissing] = useState(false);

  // Estado para modelos PDF diretos (sem conversão)
  const [emitPdfBlob, setEmitPdfBlob] = useState<Blob | null>(null);
  const [isRenderingPdf, setIsRenderingPdf] = useState(false);
  const [editorPdfBlob, setEditorPdfBlob] = useState<Blob | null>(null);
  const [editorPdfOriginalBlob, setEditorPdfOriginalBlob] = useState<Blob | null>(null);
  const [isRenderingEditorPdf, setIsRenderingEditorPdf] = useState(false);
  const [editorPdfMissing, setEditorPdfMissing] = useState(false);
  const [pdfRevision, setPdfRevision] = useState(0);
  const [pdfEditorMode, setPdfEditorMode] = useState<'blocks' | 'overlays' | 'cells'>('overlays');
  const [pdfEditorShowFilled, setPdfEditorShowFilled] = useState(true);
  const [pdfBlocks, setPdfBlocks] = useState<PdfTextBlock[]>([]);
  const [pdfBlockEdits, setPdfBlockEdits] = useState<Record<string, string>>({});
  const [pdfBlockSearch, setPdfBlockSearch] = useState('');
  const [focusedPdfBlockKey, setFocusedPdfBlockKey] = useState<string | null>(null);
  const [selectedPdfOverlayId, setSelectedPdfOverlayId] = useState<string | null>(null);
  const [pdfInsertMode, setPdfInsertMode] = useState(false);
  const [pendingPdfInsertText, setPendingPdfInsertText] = useState<string>('{{cliente_nome}}');
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [isDetectingCells, setIsDetectingCells] = useState(false);

  // Modelos editáveis (texto + Word .docx)
  const [templates, setTemplates] = useState<CounterReceiptTemplate[]>(() => {
    try {
      const saved = localStorage.getItem(TEMPLATES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Descarta qualquer grade de células antiga (versão < 5 ou Linha 3 sem 4 células)
          return parsed.map((tpl: CounterReceiptTemplate) => {
            if (tpl?.pdfRecipientGrid) {
              const r3Count = tpl.pdfRecipientGrid.origCells?.filter((c) => c.rowIndex === 2).length ?? 0;
              if (tpl.pdfRecipientGrid.gridVersion !== 8 || r3Count !== 4) {
                return { ...tpl, pdfRecipientGrid: undefined };
              }
            }
            return tpl;
          });
        }
      }
    } catch {
      // fallback default
    }
    return DEFAULT_COUNTER_TEMPLATES;
  });

  // Histórico de recibos emitidos
  const [history, setHistory] = useState<CounterReceiptData[]>(() => {
    try {
      const saved = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // fallback empty
    }
    return [];
  });

  // Sequencial oficial de 9 dígitos da NF (começa em 000.000.012 e avança +1 a cada emissão/impressão)
  const [sequence, setSequence] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SEQUENCE_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 999999999) {
        return Math.floor(saved);
      }
    } catch {
      // ignore
    }
    return 12;
  });

  useEffect(() => {
    try {
      localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
    } catch {
      // ignore
    }
  }, [templates]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // ignore
    }
  }, [history]);

  // Corrige automaticamente se o estado em memória (HMR) ainda estiver preso no número antigo 190.820.051
  useEffect(() => {
    if (sequence >= 1000000) {
      setSequence(12);
      try {
        localStorage.setItem(SEQUENCE_STORAGE_KEY, '12');
      } catch {
        // ignore
      }
      return;
    }
    try {
      localStorage.setItem(SEQUENCE_STORAGE_KEY, String(sequence));
    } catch {
      // ignore
    }
  }, [sequence]);

  // Catálogo persistente de itens/produtos cadastrados (para preencher em 1 clique)
  const [catalogItems, setCatalogItems] = useState<CounterReceiptCatalogItem[]>(() => {
    try {
      const saved = localStorage.getItem(CATALOG_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // fallback default
    }
    return DEFAULT_CATALOG_ITEMS;
  });
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>('');
  const [showCatalogManager, setShowCatalogManager] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(catalogItems));
    } catch {
      // ignore
    }
  }, [catalogItems]);

  // Sincronização em nuvem (Supabase Storage) dos modelos PDF/DOCX, layout, células, catálogo e sequência
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const hasAutoSyncedRef = useRef(false);

  const handleSyncToCloud = async (silent = false) => {
    setIsCloudSyncing(true);
    try {
      const res = await pushCounterReceiptCloudBackup({
        templates,
        catalogItems,
        sequence,
        history,
        usedRandom4: Array.from(getUsedRandom4Codes()),
      });
      if (!silent) {
        if (res.ok) {
          toast({
            title: 'Contrato e modelos salvos na nuvem!',
            description: `Backup sincronizado (${res.uploadedBlobs} arquivo(s) PDF/Word + layout + catálogo + numeração).`,
          });
        } else {
          toast({
            title: 'Não foi possível enviar para a nuvem',
            description: 'Verifique sua conexão e tente novamente.',
            variant: 'destructive',
          });
        }
      }
    } finally {
      setIsCloudSyncing(false);
    }
  };

  useEffect(() => {
    if (hasAutoSyncedRef.current) return;
    hasAutoSyncedRef.current = true;

    void (async () => {
      // Verifica se os binários .pdf/.docx realmente existem no IndexedDB deste navegador
      const customTemplates = templates.filter((t) => t.kind === 'pdf' || t.kind === 'docx' || Boolean(t.pdfStorageKey || t.docxStorageKey));
      let allBlobsPresentLocally = customTemplates.length > 0;
      for (const tpl of customTemplates) {
        if (tpl.kind === 'pdf' || tpl.pdfStorageKey) {
          const b = await getPdfTemplateBlob(tpl.id);
          if (!b || b.byteLength === 0) {
            allBlobsPresentLocally = false;
            break;
          }
        }
      }

      if (allBlobsPresentLocally) {
        // Navegador já tem os binários no IndexedDB: garante cópia atualizada na nuvem
        void pushCounterReceiptCloudBackup({
          templates,
          catalogItems,
          sequence,
          history,
          usedRandom4: Array.from(getUsedRandom4Codes()),
          exclusiveAccessToken,
        });
      } else {
        // Navegador novo ou IndexedDB vazio: baixa da nuvem e restaura os binários no IndexedDB
        setIsCloudSyncing(true);
        try {
          const cloud = await pullCounterReceiptCloudBackup();
          if (cloud && Array.isArray(cloud.templates) && cloud.templates.length > 0) {
            setTemplates(cloud.templates);
            const preferred = cloud.templates.find((t) => t.kind === 'pdf' || t.pdfStorageKey || t.docxStorageKey) || cloud.templates[0];
            if (preferred?.id) setSelectedTemplateId(preferred.id);
            if (Array.isArray(cloud.catalogItems) && cloud.catalogItems.length > 0) {
              setCatalogItems(cloud.catalogItems);
            }
            if (typeof cloud.sequence === 'number' && cloud.sequence >= 1 && cloud.sequence < 1000000) {
              setSequence(cloud.sequence);
            }
            if (Array.isArray(cloud.history) && cloud.history.length > 0) {
              setHistory(cloud.history);
            }
            if (Array.isArray(cloud.usedRandom4) && cloud.usedRandom4.length > 0) {
              registerUsedRandom4Codes(cloud.usedRandom4);
            }
            if (cloud.exclusiveAccessToken && cloud.exclusiveAccessToken.length >= 8) {
              setExclusiveAccessToken(cloud.exclusiveAccessToken);
            }
            setPdfRevision((r) => r + 1);
            setDocxRevision((r) => r + 1);
          }
        } finally {
          setIsCloudSyncing(false);
        }
      }
    })();
  }, []);

  // Estado do formulário de emissão
  const [selectedStoreId, setSelectedStoreId] = useState<string>('moc');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(templates[0]?.id || '');
  const [issueDate, setIssueDate] = useState<string>(getTodayBr());
  const [issueTime, setIssueTime] = useState<string>(getNowTimeBr());
  const initialRandomTriple = useMemo(() => generateUniqueRandom4Triple(history), []);
  const [random4R, setRandom4R] = useState<string>(initialRandomTriple[0]);
  const [random4One, setRandom4One] = useState<string>(initialRandomTriple[1]);
  const [random4Two, setRandom4Two] = useState<string>(initialRandomTriple[2]);

  const commitAndRollRandomCodes = () => {
    // Registra permanentemente os 3 códigos usados nesta emissão para NUNCA repetirem
    registerUsedRandom4Codes([random4R, random4One, random4Two]);
    const [nextR, nextOne, nextTwo] = generateUniqueRandom4Triple(history);
    setRandom4R(nextR);
    setRandom4One(nextOne);
    setRandom4Two(nextTwo);
  };

  const initialStore = STORE_PRESETS[0];
  const [storeName, setStoreName] = useState(initialStore.name);
  const [storeCnpj, setStoreCnpj] = useState(initialStore.cnpj);
  const [storeAddress, setStoreAddress] = useState(initialStore.address);
  const [storeCityUf, setStoreCityUf] = useState(initialStore.cityUf);
  const [storePhone, setStorePhone] = useState(initialStore.phone);

  const [customerName, setCustomerName] = useState('');
  const [customerDocument, setCustomerDocument] = useState('');
  const [isLookingUpCnpj, setIsLookingUpCnpj] = useState(false);
  const lastLookedUpCnpjRef = useRef<string>('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerNeighborhood, setCustomerNeighborhood] = useState('');
  const [customerCep, setCustomerCep] = useState('');
  const [isLookingUpCep, setIsLookingUpCep] = useState(false);
  const lastLookedUpCepRef = useRef<string>('');
  const [customerCity, setCustomerCity] = useState('MONTES CLAROS');
  const [customerUf, setCustomerUf] = useState('MG');

  const [productCode, setProductCode] = useState('001');
  const [productDescription, setProductDescription] = useState('MOTO ELÉTRICA QUATRO E 500W — BATERIA DE LÍTIO');
  const [productColor, setProductColor] = useState('BRANCA');
  const [productSerial, setProductSerial] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [unitValue, setUnitValue] = useState<number>(4500);
  const [ibptFederalPct, setIbptFederalPct] = useState<number>(13.45);
  const [ibptStatePct, setIbptStatePct] = useState<number>(18.0);
  const [paymentMethod, setPaymentMethod] = useState('À Vista - Dinheiro / PIX');
  const [notes, setNotes] = useState('VEÍCULO ENTREGUE E QUITADO NO ATO.');

  // Campos personalizados detectados em modelos .docx (ex: {{vendedor}}, {{garantia}})
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [isRenderingDocx, setIsRenderingDocx] = useState(false);

  // Estado do editor de modelos
  const [editingTemplateId, setEditingTemplateId] = useState<string>(templates[0]?.id || '');
  const editingTemplate = useMemo(
    () => templates.find((t) => t.id === editingTemplateId) || templates[0],
    [templates, editingTemplateId]
  );

  // Filtro do histórico
  const [historySearch, setHistorySearch] = useState('');

  // Fila de pré-notas recebidas via link público (/solicitar-nota-balcao)
  interface PublicCounterReceiptRequest {
    id: string;
    created_at: string;
    status: 'pendente' | 'em_revisao' | 'emitida' | 'cancelada';
    requester_name: string | null;
    store_id: string | null;
    store_name: string | null;
    customer_name: string;
    customer_document: string | null;
    customer_phone: string | null;
    customer_address: string | null;
    customer_neighborhood: string | null;
    customer_cep: string | null;
    customer_city: string | null;
    customer_uf: string | null;
    product_code: string | null;
    product_description: string;
    product_color: string | null;
    product_serial: string | null;
    quantity: number;
    unit_value: number;
    payment_method: string | null;
    notes: string | null;
    emitted_receipt_number: string | null;
  }
  const [publicRequests, setPublicRequests] = useState<PublicCounterReceiptRequest[]>([]);
  const [isLoadingRequests, setIsLoadingRequests] = useState(false);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);

  const generateRandomAccessToken = () =>
    `fatura-${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 6)}`;

  const [exclusiveAccessToken, setExclusiveAccessToken] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('dealflow_exclusive_faturamento_token_v1');
      if (saved && saved.length >= 8) return saved;
    } catch {
      // ignore
    }
    const fresh = `fatura-${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 6)}`;
    try {
      localStorage.setItem('dealflow_exclusive_faturamento_token_v1', fresh);
    } catch {
      // ignore
    }
    return fresh;
  });

  useEffect(() => {
    try {
      localStorage.setItem('dealflow_exclusive_faturamento_token_v1', exclusiveAccessToken);
    } catch {
      // ignore
    }
  }, [exclusiveAccessToken]);

  const handleCopyExclusiveLink = () => {
    const exclusiveUrl = `${window.location.origin}/faturamento/${exclusiveAccessToken}`;
    navigator.clipboard?.writeText(exclusiveUrl).catch(() => {});
    void pushCounterReceiptCloudBackup({
      templates,
      catalogItems,
      sequence,
      history,
      usedRandom4: Array.from(getUsedRandom4Codes()),
      exclusiveAccessToken,
    });
    toast({
      title: 'Link exclusivo copiado!',
      description: `${exclusiveUrl} — apenas quem tiver esta chave consegue preencher e enviar.`,
    });
  };

  const handleRotateExclusiveToken = () => {
    const nextToken = generateRandomAccessToken();
    setExclusiveAccessToken(nextToken);
    void pushCounterReceiptCloudBackup({
      templates,
      catalogItems,
      sequence,
      history,
      usedRandom4: Array.from(getUsedRandom4Codes()),
      exclusiveAccessToken: nextToken,
    });
    const exclusiveUrl = `${window.location.origin}/faturamento/${nextToken}`;
    navigator.clipboard?.writeText(exclusiveUrl).catch(() => {});
    toast({
      title: 'Nova chave exclusiva gerada e copiada!',
      description: 'O link anterior foi invalidado automaticamente.',
    });
  };

  const fetchPublicRequests = async () => {
    setIsLoadingRequests(true);
    try {
      const { data, error } = await (supabase as any)
        .from('counter_receipt_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(80);
      if (!error && Array.isArray(data)) {
        setPublicRequests(data as PublicCounterReceiptRequest[]);
      }
    } catch {
      // ignora se a tabela ainda não foi criada
    } finally {
      setIsLoadingRequests(false);
    }
  };

  useEffect(() => {
    void fetchPublicRequests();
  }, []);

  const pendingRequestsCount = useMemo(
    () => publicRequests.filter((r) => r.status === 'pendente' || r.status === 'em_revisao').length,
    [publicRequests]
  );

  const handleLoadPublicRequest = async (req: PublicCounterReceiptRequest) => {
    if (req.store_id) {
      const matched = STORE_PRESETS.find((s) => s.id === req.store_id || s.name === req.store_name);
      if (matched) handleSelectStore(matched.id);
    }
    setCustomerName(req.customer_name || '');
    setCustomerDocument(req.customer_document || '');
    setCustomerPhone(req.customer_phone || '');
    setCustomerAddress(req.customer_address || '');
    setCustomerNeighborhood(req.customer_neighborhood || '');
    setCustomerCep(req.customer_cep || '');
    setCustomerCity(req.customer_city || 'MONTES CLAROS');
    setCustomerUf(req.customer_uf || 'MG');

    setProductCode(req.product_code || '001');
    setProductDescription(req.product_description || '');
    setProductColor(req.product_color || '');
    setProductSerial(req.product_serial || '');
    setQuantity(Number(req.quantity) || 1);
    setUnitValue(Number(req.unit_value) || 0);
    setPaymentMethod(req.payment_method || 'À Vista - Dinheiro / PIX');
    setNotes(req.notes || '');

    setIssueDate(getTodayBr());
    setIssueTime(getNowTimeBr());
    const [nextR, nextOne, nextTwo] = generateUniqueRandom4Triple(history);
    setRandom4R(nextR);
    setRandom4One(nextOne);
    setRandom4Two(nextTwo);

    setActiveRequestId(req.id);
    setActiveTab('emitir');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (req.status === 'pendente') {
      await (supabase as any)
        .from('counter_receipt_requests')
        .update({ status: 'em_revisao', reviewed_at: new Date().toISOString() })
        .eq('id', req.id);
      void fetchPublicRequests();
    }

        toast({
          title: `Ficha de ${req.customer_name} carregada!`,
          description: 'Revise os dados e finalize a emissão do documento.',
        });
  };

  const handleDeletePublicRequest = async (id: string) => {
    const { error } = await (supabase as any).from('counter_receipt_requests').delete().eq('id', id);
    if (!error) {
      setPublicRequests((prev) => prev.filter((r) => r.id !== id));
      if (activeRequestId === id) setActiveRequestId(null);
      toast({ title: 'Solicitação removida da fila' });
    }
  };

  const markActiveRequestEmitted = async (receiptNumber: string) => {
    if (!activeRequestId) return;
    const reqId = activeRequestId;
    setActiveRequestId(null);
    try {
      await (supabase as any)
        .from('counter_receipt_requests')
        .update({
          status: 'emitida',
          emitted_receipt_number: receiptNumber,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', reqId);
      void fetchPublicRequests();
    } catch {
      // ignore
    }
  };

  const handleCustomerDocumentChange = (raw: string) => {
    const formatted = formatCpfCnpj(raw);
    setCustomerDocument(formatted);

    const digits = formatted.replace(/\D/g, '');
    if (digits.length !== 14) {
      if (digits.length < 14) lastLookedUpCnpjRef.current = '';
      return;
    }
    if (digits === lastLookedUpCnpjRef.current) return;
    lastLookedUpCnpjRef.current = digits;

    setIsLookingUpCnpj(true);
    fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            razao_social?: string;
            nome_fantasia?: string;
            descricao_tipo_de_logradouro?: string;
            logradouro?: string;
            numero?: string;
            complemento?: string;
            bairro?: string;
            cep?: string;
            municipio?: string;
            uf?: string;
            ddd_telefone_1?: string;
          } | null
        ) => {
          if (!data || !data.razao_social) {
            toast({
              title: 'CNPJ não encontrado',
              description: 'Verifique os 14 dígitos ou preencha a Razão Social e o endereço manualmente.',
              variant: 'destructive',
            });
            return;
          }

          const companyName = (data.razao_social || data.nome_fantasia || '').trim().toUpperCase();
          if (companyName) setCustomerName(companyName);

          const streetPrefix = (data.descricao_tipo_de_logradouro || '').trim();
          const streetBody = (data.logradouro || '').trim();
          const fullStreet = [streetPrefix, streetBody].filter(Boolean).join(' ').trim();
          const numPart = (data.numero || '').trim();
          const compPart = (data.complemento || '').trim();
          const fullAddress = [fullStreet, numPart, compPart].filter(Boolean).join(', ').toUpperCase();
          if (fullAddress) setCustomerAddress(fullAddress);

          if (data.bairro) setCustomerNeighborhood(data.bairro.trim().toUpperCase());
          if (data.municipio) setCustomerCity(data.municipio.trim().toUpperCase());
          if (data.uf) setCustomerUf(data.uf.trim().toUpperCase().slice(0, 2));

          const cepDigits = (data.cep || '').replace(/\D/g, '');
          if (cepDigits.length === 8) {
            setCustomerCep(`${cepDigits.slice(0, 5)}-${cepDigits.slice(5)}`);
            lastLookedUpCepRef.current = cepDigits;
          }

          if (data.ddd_telefone_1 && !customerPhone.trim()) {
            setCustomerPhone(formatPhoneBr(data.ddd_telefone_1));
          }

          toast({
            title: 'CNPJ encontrado!',
            description: `${companyName} • ${data.municipio || ''}/${data.uf || ''} preenchidos automaticamente.`,
          });
        }
      )
      .catch(() => {
        // fallback silencioso se sem internet ou indisponibilidade da API
      })
      .finally(() => {
        setIsLookingUpCnpj(false);
      });
  };

  const handleCustomerCepChange = (raw: string) => {
    const formatted = formatCep(raw);
    setCustomerCep(formatted);

    const digits = formatted.replace(/\D/g, '');
    if (digits.length < 8) {
      lastLookedUpCepRef.current = '';
      return;
    }
    if (digits === lastLookedUpCepRef.current) return;
    lastLookedUpCepRef.current = digits;

    setIsLookingUpCep(true);
    fetch(`https://viacep.com.br/ws/${digits}/json/`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string } | null) => {
        if (!data || data.erro) {
          toast({
            title: 'CEP não encontrado',
            description: 'Verifique os 8 dígitos ou preencha bairro, município e UF manualmente.',
            variant: 'destructive',
          });
          return;
        }
        if (data.logradouro) {
          setCustomerAddress((prev) => (prev.trim() ? prev : data.logradouro!.toUpperCase()));
        }
        if (data.bairro) setCustomerNeighborhood(data.bairro.toUpperCase());
        if (data.localidade) setCustomerCity(data.localidade.toUpperCase());
        if (data.uf) setCustomerUf(data.uf.toUpperCase().slice(0, 2));

        toast({
          title: 'CEP encontrado!',
          description: `${data.bairro || 'Bairro'} • ${data.localidade || ''}/${data.uf || ''} preenchidos automaticamente.`,
        });
      })
      .catch(() => {
        // fallback silencioso se sem internet
      })
      .finally(() => {
        setIsLookingUpCep(false);
      });
  };

  const handleSelectStore = (id: string) => {
    setSelectedStoreId(id);
    const preset = STORE_PRESETS.find((s) => s.id === id);
    if (preset) {
      setStoreName(preset.name);
      setStoreCnpj(preset.cnpj);
      setStoreAddress(preset.address);
      setStoreCityUf(preset.cityUf);
      setStorePhone(preset.phone);
    }
  };

  const handleSelectCatalogItem = (id: string) => {
    setSelectedCatalogId(id);
    const item = catalogItems.find((c) => c.id === id);
    if (!item) return;
    setProductCode(item.code);
    setProductDescription(item.description);
    setProductColor(item.color || '');
    setUnitValue(item.unitValue);
    setIbptFederalPct(item.ibptFederalPct);
    setIbptStatePct(item.ibptStatePct);
  };

  const paddedCurrentCode = (productCode.trim() || '001').padStart(3, '0').slice(-3);
  const matchingCatalogByCode = useMemo(
    () => catalogItems.find((c) => c.code === paddedCurrentCode) || null,
    [catalogItems, paddedCurrentCode]
  );

  const handleSaveCurrentItemToCatalog = () => {
    const cleanDesc = productDescription.trim();
    if (!cleanDesc) {
      toast({
        title: 'Informe a descrição do item',
        description: 'Preencha a descrição do produto antes de salvar no cadastro.',
        variant: 'destructive',
      });
      return;
    }
    const paddedCode = (productCode.trim() || '001').padStart(3, '0').slice(-3);
    const nowIso = new Date().toISOString();

    let createdId: string | null = null;
    let nextCatalog: CounterReceiptCatalogItem[] = [];
    setCatalogItems((prev) => {
      // Só atualiza se o CÓDIGO já existir; se for um código novo, cria um novo item sem sobrescrever outro
      const existingIdx = prev.findIndex((c) => c.code === paddedCode);
      if (existingIdx >= 0) {
        const updatedItem: CounterReceiptCatalogItem = {
          ...prev[existingIdx],
          code: paddedCode,
          description: cleanDesc,
          color: productColor.trim(),
          unitValue: Math.max(0, Number(unitValue) || 0),
          ibptFederalPct: Math.max(0, Number(ibptFederalPct) || 0),
          ibptStatePct: Math.max(0, Number(ibptStatePct) || 0),
          updatedAt: nowIso,
        };
        createdId = updatedItem.id;
        nextCatalog = prev.map((c, idx) => (idx === existingIdx ? updatedItem : c));
        return nextCatalog;
      }
      const newItem: CounterReceiptCatalogItem = {
        id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code: paddedCode,
        description: cleanDesc,
        color: productColor.trim(),
        unitValue: Math.max(0, Number(unitValue) || 0),
        ibptFederalPct: Math.max(0, Number(ibptFederalPct) || 0),
        ibptStatePct: Math.max(0, Number(ibptStatePct) || 0),
        updatedAt: nowIso,
      };
      createdId = newItem.id;
      nextCatalog = [...prev, newItem];
      return nextCatalog;
    });

    if (createdId) setSelectedCatalogId(createdId);
    setProductCode(paddedCode);
    void pushCounterReceiptCloudBackup({
      templates,
      catalogItems: nextCatalog,
      sequence,
      history,
      usedRandom4: Array.from(getUsedRandom4Codes()),
    });
    toast({
      title: matchingCatalogByCode
        ? `Item ${paddedCode} atualizado no cadastro!`
        : `Novo item ${paddedCode} salvo no cadastro!`,
      description: `${cleanDesc} — R$ ${formatBRL(unitValue)} disponível para seleção em 1 clique.`,
    });
  };

  const handlePrepareNewCatalogItem = () => {
    const maxCode = catalogItems.reduce((acc, item) => {
      const n = parseInt(item.code.replace(/\D/g, ''), 10);
      return Number.isFinite(n) && n > acc ? n : acc;
    }, 0);
    const nextCode = String(maxCode + 1).padStart(3, '0').slice(-3);
    setSelectedCatalogId('');
    setProductCode(nextCode);
    setProductDescription('');
    setProductColor('');
    setUnitValue(0);
    toast({
      title: `Pronto para cadastrar item ${nextCode}`,
      description: 'Preencha descrição, cor e valor unitário e clique em "Salvar Item".',
    });
  };

  const handleDeleteCatalogItem = (id: string) => {
    let nextCatalog: CounterReceiptCatalogItem[] = [];
    setCatalogItems((prev) => {
      nextCatalog = prev.filter((c) => c.id !== id);
      return nextCatalog;
    });
    if (selectedCatalogId === id) setSelectedCatalogId('');
    void pushCounterReceiptCloudBackup({
      templates,
      catalogItems: nextCatalog,
      sequence,
      history,
      usedRandom4: Array.from(getUsedRandom4Codes()),
    });
    toast({ title: 'Item removido do cadastro' });
  };

  const handleCloneHistoryToEdit = (item: CounterReceiptData) => {
    const matchedStore = STORE_PRESETS.find(
      (s) => s.cnpj === item.storeCnpj || s.name === item.storeName
    );
    if (matchedStore) {
      setSelectedStoreId(matchedStore.id);
    }
    setStoreName(item.storeName || initialStore.name);
    setStoreCnpj(item.storeCnpj || initialStore.cnpj);
    setStoreAddress(item.storeAddress || initialStore.address);
    setStoreCityUf(item.storeCityUf || initialStore.cityUf);
    setStorePhone(item.storePhone || initialStore.phone);

    setCustomerName(item.customerName || '');
    setCustomerDocument(item.customerDocument || '');
    setCustomerPhone(item.customerPhone || '');
    setCustomerAddress(item.customerAddress || '');
    setCustomerNeighborhood(item.customerNeighborhood || '');
    setCustomerCep(item.customerCep || '');
    setCustomerCity(item.customerCity || 'MONTES CLAROS');
    setCustomerUf(item.customerUf || 'MG');

    setProductCode(item.productCode || '001');
    setProductDescription(item.productDescription || '');
    setProductColor(item.productColor || '');
    setProductSerial(item.productSerial || '');
    setQuantity(Number(item.quantity) || 1);
    setUnitValue(Number(item.unitValue) || 0);
    setIbptFederalPct(Number(item.ibptFederalPct) || 0);
    setIbptStatePct(Number(item.ibptStatePct) || 0);
    setPaymentMethod(item.paymentMethod || 'À Vista - Dinheiro / PIX');
    setNotes(item.notes || '');
    setCustomFieldValues(item.customFields || {});

    // Garante data/hora atuais e códigos novos para não repetir a nota anterior
    setIssueDate(getTodayBr());
    setIssueTime(getNowTimeBr());
    const [nextR, nextOne, nextTwo] = generateUniqueRandom4Triple(history);
    setRandom4R(nextR);
    setRandom4One(nextOne);
    setRandom4Two(nextTwo);

    setActiveTab('emitir');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast({
      title: `Nota ${item.receiptNumber} carregada para edição`,
      description: `Um novo número (#${String(sequence).padStart(6, '0')}) e novos códigos (${nextR}, ${nextOne}, ${nextTwo}) serão gerados ao emitir.`,
    });
  };

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );
  const isActiveDocx = activeTemplate?.kind === 'docx';
  const isActivePdf = activeTemplate?.kind === 'pdf';

  // Variáveis customizadas (além das padrões) encontradas no .docx ou .pdf selecionado
  const extraDocxTokens = useMemo(() => {
    if ((!isActiveDocx && !isActivePdf) || !activeTemplate?.detectedVariables) return [];
    return activeTemplate.detectedVariables.filter((token) => {
      const clean = token.replace(/^\{\{?\s*|\s*\}?\}$/g, '').trim().toLowerCase();
      return !STANDARD_TOKEN_KEYS.has(clean);
    });
  }, [isActiveDocx, isActivePdf, activeTemplate]);

  const totalValue = useMemo(() => Math.max(0, (quantity || 1) * (unitValue || 0)), [quantity, unitValue]);
  const currentReceiptNumber = useMemo(() => getNextReceiptNumber(sequence), [sequence]);
  const currentSerialNumber9 = useMemo(() => formatNineDigitSerial(sequence), [sequence]);

  const handleManualSerialNumber9Change = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(-9);
    const parsed = digits ? parseInt(digits, 10) : 1;
    if (Number.isFinite(parsed) && parsed >= 1) {
      setSequence(parsed);
    }
  };

  const draftDataWithoutBody = useMemo(
    () => ({
      receiptNumber: currentReceiptNumber,
      serialNumber9: currentSerialNumber9,
      issueDate,
      issueTime,
      random4R,
      random4One,
      random4Two,
      storeName,
      storeCnpj,
      storeAddress,
      storeCityUf,
      storePhone,
      customerName,
      customerDocument,
      customerAddress,
      customerNeighborhood,
      customerCep,
      customerCity,
      customerUf,
      customerPhone,
      productCode,
      productDescription,
      productColor,
      productSerial,
      quantity: quantity || 1,
      unitValue: unitValue || 0,
      totalValue,
      ibptFederalPct,
      ibptStatePct,
      paymentMethod,
      notes,
      templateName: activeTemplate?.name || 'Recibo de Balcão',
    }),
    [
      currentReceiptNumber,
      currentSerialNumber9,
      issueDate,
      issueTime,
      random4R,
      random4One,
      random4Two,
      storeName,
      storeCnpj,
      storeAddress,
      storeCityUf,
      storePhone,
      customerName,
      customerDocument,
      customerAddress,
      customerNeighborhood,
      customerCep,
      customerCity,
      customerUf,
      customerPhone,
      productCode,
      productDescription,
      productColor,
      productSerial,
      quantity,
      unitValue,
      totalValue,
      ibptFederalPct,
      ibptStatePct,
      paymentMethod,
      notes,
      activeTemplate,
    ]
  );

  const variableMap = useMemo(
    () => buildCounterReceiptVariableMap(draftDataWithoutBody, customFieldValues),
    [draftDataWithoutBody, customFieldValues]
  );

  const renderedPreview = useMemo(() => {
    if (!activeTemplate || isActiveDocx || isActivePdf) return '';
    return resolveCounterReceiptBody(activeTemplate.body, draftDataWithoutBody);
  }, [activeTemplate, isActiveDocx, isActivePdf, draftDataWithoutBody]);

  // Gera o Blob PDF preenchido diretamente (sem conversão) em tempo real para a aba Emitir
  useEffect(() => {
    if (activeTab !== 'emitir' || !isActivePdf || !activeTemplate) {
      setEmitPdfBlob(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsRenderingPdf(true);
      try {
        const buffer = await getPdfTemplateBlob(activeTemplate.id);
        if (!buffer || cancelled) {
          if (!cancelled) setEmitPdfBlob(null);
          return;
        }
        const filledBlob = await fillPdfTemplate(
          buffer,
          activeTemplate.pdfOverlays || [],
          variableMap,
          {
            flattenForm: false,
            defaultFontFamily: activeTemplate.pdfFontFamily || 'serif',
            defaultFontWeight: activeTemplate.pdfFontWeight || 'normal',
            verticalOffsetPt: activeTemplate.pdfVerticalOffsetPt ?? 0,
            productLineOffsetPt: activeTemplate.pdfProductLineOffsetPt ?? 0,
            recipientGrid: activeTemplate.pdfRecipientGrid,
          }
        );
        if (!cancelled) setEmitPdfBlob(filledBlob);
      } catch {
        if (!cancelled) setEmitPdfBlob(null);
      } finally {
        if (!cancelled) setIsRenderingPdf(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab, isActivePdf, activeTemplate, variableMap, pdfRevision]);

  // Carrega blocos de texto editáveis e o PDF original na aba Modelos
  useEffect(() => {
    if (activeTab !== 'modelos' || editingTemplate?.kind !== 'pdf') {
      setEditorPdfBlob(null);
      setEditorPdfOriginalBlob(null);
      return;
    }
    let cancelled = false;
    setEditorPdfMissing(false);
    setSelectedPdfOverlayId(null);
    setPdfInsertMode(false);
    setPdfBlockSearch('');
    setFocusedPdfBlockKey(null);

    (async () => {
      const buffer = await getPdfTemplateBlob(editingTemplate.id);
      if (cancelled) return;
      if (!buffer) {
        setPdfBlocks([]);
        setPdfBlockEdits({});
        setEditorPdfBlob(null);
        setEditorPdfOriginalBlob(null);
        setEditorPdfMissing(true);
        return;
      }

      const originalBlob = new Blob([buffer.slice(0)], { type: 'application/pdf' });
      setEditorPdfOriginalBlob(originalBlob);

      try {
        const blocks = await extractPdfTextBlocks(buffer);
        if (cancelled) return;
        setPdfBlocks(blocks);

        const existingByBlock = new Map<string, PdfOverlayField>();
        for (const ov of editingTemplate.pdfOverlays || []) {
          if (ov.sourceBlockKey) existingByBlock.set(ov.sourceBlockKey, ov);
        }

        const initialEdits: Record<string, string> = {};
        blocks.forEach((b) => {
          const saved = existingByBlock.get(b.blockKey);
          initialEdits[b.blockKey] = saved ? saved.text : b.text;
        });
        setPdfBlockEdits(initialEdits);
      } catch {
        if (!cancelled) {
          setPdfBlocks([]);
          setPdfBlockEdits({});
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeTab, editingTemplate?.id, editingTemplate?.kind, pdfRevision]);

  // Renderiza o PDF modificado em tempo real na aba Modelos (mostrando edições de blocos e campos)
  useEffect(() => {
    if (activeTab !== 'modelos' || editingTemplate?.kind !== 'pdf' || !editingTemplate) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsRenderingEditorPdf(true);
      try {
        const buffer = await getPdfTemplateBlob(editingTemplate.id);
        if (!buffer || cancelled) return;
        const overlays = editingTemplate.pdfOverlays || [];
        const hasGridEdit = Boolean(editingTemplate.pdfRecipientGrid?.enabled);
        if (overlays.length === 0 && !hasGridEdit) {
          setEditorPdfBlob(new Blob([buffer.slice(0)], { type: 'application/pdf' }));
          return;
        }
        const previewBlob = await fillPdfTemplate(buffer, overlays, variableMap, {
          flattenForm: false,
          defaultFontFamily: editingTemplate.pdfFontFamily || 'serif',
          defaultFontWeight: editingTemplate.pdfFontWeight || 'normal',
          verticalOffsetPt: editingTemplate.pdfVerticalOffsetPt ?? 0,
          productLineOffsetPt: editingTemplate.pdfProductLineOffsetPt ?? 0,
          recipientGrid: editingTemplate.pdfRecipientGrid,
        });
        if (!cancelled) setEditorPdfBlob(previewBlob);
      } catch {
        // mantém prévia anterior
      } finally {
        if (!cancelled) setIsRenderingEditorPdf(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    activeTab,
    editingTemplate?.id,
    editingTemplate?.kind,
    editingTemplate?.pdfOverlays,
    editingTemplate?.pdfFontFamily,
    editingTemplate?.pdfFontWeight,
    editingTemplate?.pdfVerticalOffsetPt,
    editingTemplate?.pdfProductLineOffsetPt,
    editingTemplate?.pdfRecipientGrid,
    variableMap,
    pdfRevision,
  ]);

  // Gera o Blob .docx preenchido em tempo real para o iframe isolado da aba Emitir
  useEffect(() => {
    if (activeTab !== 'emitir' || !isActiveDocx || !activeTemplate) {
      setEmitDocxBlob(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsRenderingDocx(true);
      try {
        const buffer = await getDocxTemplateBlob(activeTemplate.id);
        if (!buffer || cancelled) {
          if (!cancelled) setEmitDocxBlob(null);
          return;
        }
        const filledBlob = await fillDocxTemplate(buffer, variableMap);
        if (!cancelled) setEmitDocxBlob(filledBlob);
      } catch {
        if (!cancelled) setEmitDocxBlob(null);
      } finally {
        if (!cancelled) setIsRenderingDocx(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab, isActiveDocx, activeTemplate, variableMap, docxRevision]);

  // Carrega blocos editáveis e Blob do .docx na aba Modelos
  useEffect(() => {
    if (activeTab !== 'modelos' || editingTemplate?.kind !== 'docx') {
      setEditorDocxBlob(null);
      return;
    }
    let cancelled = false;
    setEditorDocxMissing(false);
    setDocxBlockSearch('');
    setFocusedDocxBlockKey(null);

    (async () => {
      const buffer = await getDocxTemplateBlob(editingTemplate.id);
      if (cancelled) return;
      if (!buffer) {
        setDocxBlocks([]);
        setDocxBlockEdits({});
        setEditorDocxBlob(null);
        setEditorDocxMissing(true);
        return;
      }
      const blocks = await extractDocxTextBlocks(buffer);
      if (cancelled) return;
      setDocxBlocks(blocks);
      const initialEdits: Record<string, string> = {};
      blocks.forEach((b) => {
        initialEdits[b.blockKey] = b.text;
      });
      setDocxBlockEdits(initialEdits);
      setEditorDocxBlob(
        new Blob([buffer.slice(0)], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        })
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [activeTab, editingTemplate?.id, editingTemplate?.kind, docxRevision]);

  // Aplica edições feitas nos blocos do .docx em tempo real, salva e atualiza o iframe isolado
  const applyLiveDocxEdits = async (nextEdits: Record<string, string>) => {
    if (!editingTemplate || editingTemplate.kind !== 'docx') return;
    const buffer = await getDocxTemplateBlob(editingTemplate.id);
    if (!buffer) return;
    setIsRenderingEditorDocx(true);
    try {
      const updatedBuf = await applyDocxTextBlockEdits(buffer, nextEdits);
      await saveDocxTemplateBlob(editingTemplate.id, updatedBuf);
      const detectedVariables = await inspectDocxPlaceholders(updatedBuf);
      setTemplates((prev) =>
        prev.map((t) =>
          t.id === editingTemplate.id
            ? {
                ...t,
                detectedVariables,
                docxFileSize: updatedBuf.byteLength,
                subtitle: `Modelo Word (.docx) • ${detectedVariables.length} variável(is) detectada(s)`,
                updatedAt: new Date().toISOString(),
              }
            : t
        )
      );
      setEditorDocxBlob(
        new Blob([updatedBuf.slice(0)], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        })
      );
    } finally {
      setIsRenderingEditorDocx(false);
    }
  };

  const editDebounceRef = useRef<number | null>(null);
  const handleEditDocxBlock = (blockKey: string, value: string) => {
    const nextEdits = { ...docxBlockEdits, [blockKey]: value };
    setDocxBlockEdits(nextEdits);
    if (editDebounceRef.current) window.clearTimeout(editDebounceRef.current);
    editDebounceRef.current = window.setTimeout(() => {
      void applyLiveDocxEdits(nextEdits);
    }, 260);
  };

  const handleGenerateOutput = async () => {
    if (!customerName.trim()) {
      toast({
        title: 'Informe o nome do cliente',
        description: 'Preencha ao menos o nome do cliente antes de gerar o documento.',
        variant: 'destructive',
      });
      return;
    }

    if (isActivePdf && activeTemplate) {
      const buffer = await getPdfTemplateBlob(activeTemplate.id);
      if (!buffer) {
        toast({
          title: 'Arquivo PDF não encontrado',
          description: 'Reimporte o arquivo .pdf na aba Modelos e tente novamente.',
          variant: 'destructive',
        });
        return;
      }
      const filledBlob = await fillPdfTemplate(
        buffer,
        activeTemplate.pdfOverlays || [],
        variableMap,
        {
          flattenForm: true,
          defaultFontFamily: activeTemplate.pdfFontFamily || 'serif',
          defaultFontWeight: activeTemplate.pdfFontWeight || 'normal',
          verticalOffsetPt: activeTemplate.pdfVerticalOffsetPt ?? 0,
          productLineOffsetPt: activeTemplate.pdfProductLineOffsetPt ?? 0,
          recipientGrid: activeTemplate.pdfRecipientGrid,
          documentTitle: buildNfeDocumentName(customerName),
        }
      );
      const nfeDocName = buildNfeDocumentName(customerName);
      downloadPdfBlob(filledBlob, `${nfeDocName}.pdf`);

      const finalDoc: CounterReceiptData = {
        ...draftDataWithoutBody,
        renderedBody: `[Modelo PDF Direto: ${activeTemplate.pdfFileName || activeTemplate.name}]`,
      };
      const nextHistory = [finalDoc, ...history];
      const nextSeq = sequence + 1;
      setHistory(nextHistory);
      setSequence(nextSeq);
      setIssueTime(getNowTimeBr());
      commitAndRollRandomCodes();
      void pushCounterReceiptCloudBackup({
        templates,
        catalogItems,
        sequence: nextSeq,
        history: nextHistory,
        usedRandom4: Array.from(getUsedRandom4Codes()),
      });

      toast({
        title: `PDF ${finalDoc.receiptNumber} gerado`,
        description: 'Arquivo PDF original preenchido e baixado com 100% da formatação preservada.',
      });
      void markActiveRequestEmitted(finalDoc.receiptNumber);
      return;
    }

    if (isActiveDocx && activeTemplate) {
      const buffer = await getDocxTemplateBlob(activeTemplate.id);
      if (!buffer) {
        toast({
          title: 'Arquivo Word não encontrado',
          description: 'Reimporte o arquivo .docx na aba Modelos e tente novamente.',
          variant: 'destructive',
        });
        return;
      }
      const filledBlob = await fillDocxTemplate(buffer, variableMap);
      const nfeDocName = buildNfeDocumentName(customerName);
      downloadDocxBlob(filledBlob, `${nfeDocName}.docx`);

      const finalDoc: CounterReceiptData = {
        ...draftDataWithoutBody,
        renderedBody: `[Modelo Word: ${activeTemplate.docxFileName || activeTemplate.name}]`,
      };
      const nextHistory = [finalDoc, ...history];
      const nextSeq = sequence + 1;
      setHistory(nextHistory);
      setSequence(nextSeq);
      setIssueTime(getNowTimeBr());
      commitAndRollRandomCodes();
      void pushCounterReceiptCloudBackup({
        templates,
        catalogItems,
        sequence: nextSeq,
        history: nextHistory,
        usedRandom4: Array.from(getUsedRandom4Codes()),
      });

      toast({
        title: `Word ${finalDoc.receiptNumber} gerado`,
        description: 'Arquivo .docx preenchido baixado com a formatação original preservada.',
      });
      void markActiveRequestEmitted(finalDoc.receiptNumber);
      return;
    }

    const finalDoc: CounterReceiptData = {
      ...draftDataWithoutBody,
      renderedBody: renderedPreview,
    };

    const nextHistory = [finalDoc, ...history];
    const nextSeq = sequence + 1;
    generateCounterReceiptPdf(finalDoc);
    setHistory(nextHistory);
    setSequence(nextSeq);
    commitAndRollRandomCodes();
    void pushCounterReceiptCloudBackup({
      templates,
      catalogItems,
      sequence: nextSeq,
      history: nextHistory,
      usedRandom4: Array.from(getUsedRandom4Codes()),
    });

    toast({
      title: `Recibo ${finalDoc.receiptNumber} gerado`,
      description: 'PDF baixado e salvo automaticamente no histórico.',
    });
  };

  const handlePrintDocxPreview = () => {
    const iframe = emitPreviewIframeRef.current;
    if (!iframe?.contentWindow || !emitDocxBlob) {
      toast({
        title: 'Prévia ainda carregando',
        description: 'Aguarde o modelo Word terminar de renderizar para imprimir/salvar em PDF.',
      });
      return;
    }
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
  };

  const handlePrintPdfPreview = () => {
    if (!emitPdfBlob) {
      toast({
        title: 'Prévia ainda carregando',
        description: 'Aguarde o PDF terminar de renderizar para imprimir.',
      });
      return;
    }
    printPdfBlob(emitPdfBlob, buildNfeDocumentName(customerName));
    // Registra a emissão impressa e avança automaticamente o sequencial de 9 dígitos (ex: 011 -> 012)
    if (isActivePdf && activeTemplate) {
      const printedDoc: CounterReceiptData = {
        ...draftDataWithoutBody,
        renderedBody: `[Modelo PDF Direto (Impresso): ${activeTemplate.pdfFileName || activeTemplate.name}]`,
      };
      setHistory((prev) => [printedDoc, ...prev]);
      setSequence((prev) => prev + 1);
      setIssueTime(getNowTimeBr());
      commitAndRollRandomCodes();
      toast({
        title: `NF ${currentSerialNumber9} enviada para impressão`,
        description: `Próximo número sequencial atualizado para ${formatNineDigitSerial(sequence + 1)}.`,
      });
    }
  };

  const isPdfFile = (file: File) =>
    file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';

  // Lógica compartilhada de importação de novo PDF (.pdf)
  const importNewPdfFile = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const inspection = await inspectPdfTemplate(buffer);
      let extractedBlocks: PdfTextBlock[] = [];
      try {
        extractedBlocks = await extractPdfTextBlocks(buffer);
      } catch {
        extractedBlocks = [];
      }
      const autoOverlays = buildAutoPlaceholderPdfOverlays(extractedBlocks);
      const id = `pdf-${Date.now()}`;
      await savePdfTemplateBlob(id, buffer);

      const detectedVariables = extractPdfTemplateVariables(autoOverlays, inspection.acroFields);
      const cleanName = file.name.replace(/\.pdf$/i, '');
      const newTpl: CounterReceiptTemplate = {
        id,
        name: cleanName,
        subtitle: `Modelo PDF Direto • ${inspection.pageCount} pág.${detectedVariables.length > 0 ? ` • ${detectedVariables.length} variável(is) detectada(s)` : ''}`,
        kind: 'pdf',
        body: '',
        pdfFileName: file.name,
        pdfFileSize: file.size,
        pdfPageCount: inspection.pageCount,
        pdfAcroFields: inspection.acroFields,
        pdfOverlays: autoOverlays,
        detectedVariables,
        updatedAt: new Date().toISOString(),
      };

      setTemplates((prev) => [newTpl, ...prev]);
      setEditingTemplateId(id);
      setSelectedTemplateId(id);
      setPdfEditorMode('overlays');
      setPdfRevision((r) => r + 1);
      setActiveTab('modelos');

      toast({
        title: 'PDF importado com fidelidade 100%!',
        description:
          detectedVariables.length > 0
            ? `${detectedVariables.length} identificador(es) {{...}} detectado(s) e mapeado(s) automaticamente! Já pode ir direto para Emitir Recibo.`
            : 'Os textos do PDF foram extraídos para edição ao vivo, mantendo 100% das linhas e bordas intactas.',
      });
    } catch (err) {
      toast({
        title: 'Erro ao importar PDF',
        description: err instanceof Error ? err.message : 'Verifique se o arquivo .pdf não está corrompido.',
        variant: 'destructive',
      });
    }
  };

  // Lógica compartilhada de substituição de modelo atual por PDF (.pdf)
  const replaceWithPdfFile = async (file: File) => {
    if (!editingTemplate) return;
    try {
      const buffer = await file.arrayBuffer();
      const inspection = await inspectPdfTemplate(buffer);
      let extractedBlocks: PdfTextBlock[] = [];
      try {
        extractedBlocks = await extractPdfTextBlocks(buffer);
      } catch {
        extractedBlocks = [];
      }
      const autoOverlays = buildAutoPlaceholderPdfOverlays(extractedBlocks);
      await savePdfTemplateBlob(editingTemplate.id, buffer);

      // Preserva campos manuais anteriores + adiciona novos identificadores {{...}} detectados no PDF
      const manualPrev =
        editingTemplate.kind === 'pdf'
          ? (editingTemplate.pdfOverlays || []).filter((o) => !o.sourceBlockKey)
          : [];
      const mergedOverlays = [...autoOverlays, ...manualPrev];
      const detectedVariables = extractPdfTemplateVariables(mergedOverlays, inspection.acroFields);

      const updatedTplPatch: Partial<CounterReceiptTemplate> = {
        kind: 'pdf',
        pdfStorageKey: editingTemplate.id,
        pdfFileName: file.name,
        pdfFileSize: file.size,
        pdfPageCount: inspection.pageCount,
        pdfAcroFields: inspection.acroFields,
        pdfOverlays: mergedOverlays,
        detectedVariables,
        subtitle: `Modelo PDF Direto • ${inspection.pageCount} pág.${detectedVariables.length > 0 ? ` • ${detectedVariables.length} variável(is) detectada(s)` : ''}`,
      };
      handleUpdateEditingTemplate(updatedTplPatch);
      const nextTemplates = templates.map((t) =>
        t.id === editingTemplate.id ? { ...t, ...updatedTplPatch } : t
      );
      void pushCounterReceiptCloudBackup({
        templates: nextTemplates,
        catalogItems,
        sequence,
        history,
        usedRandom4: Array.from(getUsedRandom4Codes()),
        exclusiveAccessToken,
      });
      setPdfEditorMode('overlays');
      setPdfRevision((r) => r + 1);
      toast({
        title: 'Arquivo PDF anexado ao modelo!',
        description:
          detectedVariables.length > 0
            ? `${detectedVariables.length} identificador(es) {{...}} detectado(s) automaticamente para substituição!`
            : `${inspection.pageCount} página(s) carregada(s) sem conversão.`,
      });
    } catch (err) {
      toast({
        title: 'Erro ao atualizar PDF',
        description: err instanceof Error ? err.message : 'Arquivo inválido.',
        variant: 'destructive',
      });
    }
  };

  // Upload de novo modelo PDF (.pdf) sem conversão
  const handleUploadNewPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isPdfFile(file)) {
      toast({
        title: 'Formato inválido',
        description: 'Selecione um arquivo PDF (.pdf).',
        variant: 'destructive',
      });
      return;
    }
    await importNewPdfFile(file);
  };

  // Substituir o arquivo .pdf de um modelo existente (mantendo os campos já posicionados!)
  const handleReplacePdfFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingTemplate) return;
    if (!isPdfFile(file)) {
      toast({
        title: 'Formato inválido',
        description: 'Selecione um arquivo .pdf.',
        variant: 'destructive',
      });
      return;
    }
    await replaceWithPdfFile(file);
  };

  const handleReprocessPdfFields = async (tpl: CounterReceiptTemplate) => {
    const buffer = await getPdfTemplateBlob(tpl.id);
    if (!buffer) {
      toast({
        title: 'Arquivo não encontrado',
        description: 'Clique em Substituir .pdf para recarregar o arquivo.',
        variant: 'destructive',
      });
      return;
    }
    try {
      const inspection = await inspectPdfTemplate(buffer);
      const extractedBlocks = await extractPdfTextBlocks(buffer);
      const autoOverlays = buildAutoPlaceholderPdfOverlays(extractedBlocks);
      const manualPrev = (tpl.pdfOverlays || []).filter((o) => !o.sourceBlockKey);
      const mergedOverlays = [...autoOverlays, ...manualPrev];
      const detectedVariables = extractPdfTemplateVariables(mergedOverlays, inspection.acroFields);

      handleUpdateEditingTemplate({
        pdfPageCount: inspection.pageCount,
        pdfAcroFields: inspection.acroFields,
        pdfOverlays: mergedOverlays,
        detectedVariables,
        subtitle: `Modelo PDF Direto • ${inspection.pageCount} pág.${detectedVariables.length > 0 ? ` • ${detectedVariables.length} variável(is) detectada(s)` : ''}`,
      });
      setPdfRevision((r) => r + 1);
      toast({
        title: 'Campos do PDF reprocessados!',
        description: `${detectedVariables.length} identificador(es) mapeado(s) respeitando todas as bordas verticais.`,
      });
    } catch (err) {
      toast({
        title: 'Erro ao reprocessar PDF',
        description: err instanceof Error ? err.message : 'Falha ao ler o arquivo.',
        variant: 'destructive',
      });
    }
  };

  const handleSavePdfCalibration = () => {
    try {
      localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
      toast({
        title: 'Ajustes salvos permanentemente!',
        description: 'Todas as posições, tamanhos, fontes e espaçamentos foram gravados neste modelo.',
      });
    } catch {
      toast({
        title: 'Erro ao salvar no navegador',
        description: 'Use "Exportar Layout" para guardar uma cópia segura.',
        variant: 'destructive',
      });
    }
  };

  const handleExportPdfLayout = (tpl: CounterReceiptTemplate) => {
    const payload = {
      version: 1,
      templateName: tpl.name,
      pdfFontFamily: tpl.pdfFontFamily || 'serif',
      pdfFontWeight: tpl.pdfFontWeight || 'normal',
      pdfVerticalOffsetPt: tpl.pdfVerticalOffsetPt ?? 0,
      pdfProductLineOffsetPt: tpl.pdfProductLineOffsetPt ?? 0,
      pdfRecipientGrid: tpl.pdfRecipientGrid,
      pdfOverlays: tpl.pdfOverlays || [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `layout_${tpl.name.replace(/[^a-zA-Z0-9]+/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast({
      title: 'Layout exportado (.json)',
      description: 'Você pode importar este arquivo em qualquer computador para restaurar todos os ajustes.',
    });
  };

  const handleImportPdfLayout = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingTemplate || editingTemplate.kind !== 'pdf') return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed.pdfOverlays)) {
        throw new Error('Arquivo de layout inválido.');
      }
      const detectedVariables = extractPdfTemplateVariables(
        parsed.pdfOverlays,
        editingTemplate.pdfAcroFields || []
      );
      handleUpdateEditingTemplate({
        pdfFontFamily: parsed.pdfFontFamily || editingTemplate.pdfFontFamily || 'serif',
        pdfFontWeight: parsed.pdfFontWeight || editingTemplate.pdfFontWeight || 'bold',
        pdfVerticalOffsetPt:
          typeof parsed.pdfVerticalOffsetPt === 'number'
            ? parsed.pdfVerticalOffsetPt
            : editingTemplate.pdfVerticalOffsetPt ?? 0,
        pdfProductLineOffsetPt:
          typeof parsed.pdfProductLineOffsetPt === 'number'
            ? parsed.pdfProductLineOffsetPt
            : editingTemplate.pdfProductLineOffsetPt ?? 0,
        pdfRecipientGrid: parsed.pdfRecipientGrid || editingTemplate.pdfRecipientGrid,
        pdfOverlays: parsed.pdfOverlays,
        detectedVariables,
      });
      setPdfRevision((r) => r + 1);
      toast({
        title: 'Layout importado com sucesso!',
        description: `${parsed.pdfOverlays.length} campo(s) calibrado(s) restaurado(s).`,
      });
    } catch (err) {
      toast({
        title: 'Erro ao importar layout',
        description: err instanceof Error ? err.message : 'Selecione um arquivo .json válido.',
        variant: 'destructive',
      });
    }
  };

  const handleDownloadOriginalPdf = async (tpl: CounterReceiptTemplate) => {
    const buffer = await getPdfTemplateBlob(tpl.id);
    if (!buffer) {
      toast({
        title: 'Arquivo não encontrado',
        description: 'Reimporte o .pdf para poder baixá-lo novamente.',
        variant: 'destructive',
      });
      return;
    }
    downloadPdfBlob(new Blob([buffer], { type: 'application/pdf' }), tpl.pdfFileName || `${tpl.name}.pdf`);
  };

  const updateEditingPdfOverlays = (nextOverlays: PdfOverlayField[]) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    const detectedVariables = extractPdfTemplateVariables(nextOverlays, editingTemplate.pdfAcroFields || []);
    handleUpdateEditingTemplate({
      pdfOverlays: nextOverlays,
      detectedVariables,
    });
  };

  const handleAddPdfOverlayAt = (page: number, xPct: number, yPct: number, customText?: string) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    const newField: PdfOverlayField = {
      id: `ov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      page,
      xPct,
      yPct,
      widthPct: 0.32,
      heightPct: 0.032,
      text: customText ?? pendingPdfInsertText ?? '{{cliente_nome}}',
      fontSize: 10,
      bold: false,
      color: '#000000',
      align: 'left',
      maskBackground: false,
    };
    const next = [...(editingTemplate.pdfOverlays || []), newField];
    updateEditingPdfOverlays(next);
    setSelectedPdfOverlayId(newField.id);
    setPdfInsertMode(false);
  };

  const handleUpdatePdfOverlay = (id: string, patch: Partial<PdfOverlayField>) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    const next = (editingTemplate.pdfOverlays || []).map((ov) =>
      ov.id === id ? { ...ov, ...patch } : ov
    );
    updateEditingPdfOverlays(next);
  };

  const handleDeletePdfOverlay = (id: string) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    const next = (editingTemplate.pdfOverlays || []).filter((ov) => ov.id !== id);
    updateEditingPdfOverlays(next);
    if (selectedPdfOverlayId === id) setSelectedPdfOverlayId(null);
  };

  // Detecta e abre a aba dedicada de Alterar Tamanhos das Células do bloco Destinatário no PDF
  const handleDetectRecipientCells = async (forceRedetect = false) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    setPdfEditorMode('cells');
    setPdfInsertMode(false);
    // Se o cache salvo for de uma versão anterior ou tiver Linha 3 com menos de 4 células, re-detecta automaticamente!
    const existingGrid = editingTemplate.pdfRecipientGrid;
    const row3Count = existingGrid?.origCells?.filter((c) => c.rowIndex === 2).length ?? 0;
    if (!forceRedetect && existingGrid?.gridVersion === 8 && existingGrid?.origCells?.length && row3Count === 4) {
      if (!selectedCellId) {
        setSelectedCellId(existingGrid.origCells[0]?.id || null);
      }
      return;
    }
    setIsDetectingCells(true);
    try {
      const buffer = await getPdfTemplateBlob(editingTemplate.id);
      if (!buffer) {
        toast({
          title: 'PDF não carregado',
          description: 'Reimporte o arquivo .pdf para detectar as células.',
          variant: 'destructive',
        });
        return;
      }
      const detected = await detectPdfRecipientCells(buffer, editingTemplate.pdfOverlays || []);
      if (!detected || detected.origCells.length === 0) {
        toast({
          title: 'Células não encontradas automaticamente',
          description: 'Não foi possível localizar o bloco Destinatário / Remetente neste PDF.',
          variant: 'destructive',
        });
        return;
      }
      // Mantém enabled: false (0 = padrão original do PDF, sem alterar nada ao detectar!)
      handleUpdateEditingTemplate({
        pdfRecipientGrid: { ...detected, enabled: false },
      });
      setSelectedCellId(detected.origCells[0]?.id || null);
      toast({
        title: `${detected.origCells.length} células mapeadas (0 = padrão original)`,
        description: 'O PDF original permanece intocado até você ajustar a largura de alguma célula.',
      });
    } finally {
      setIsDetectingCells(false);
    }
  };

  const handleUpdateCellWidthPct = (rowIdx: number, colIdx: number, nextPctRaw: number) => {
    if (!editingTemplate?.pdfRecipientGrid) return;
    const grid = editingTemplate.pdfRecipientGrid;
    const row = [...(grid.rowColPcts[rowIdx] || [])];
    if (row.length < 2 || colIdx < 0 || colIdx >= row.length) return;

    // Ajusta a célula alvo e compensa na célula vizinha (mantendo a soma exata em 100%)
    const neighborIdx = colIdx < row.length - 1 ? colIdx + 1 : colIdx - 1;
    const pairSum = row[colIdx] + row[neighborIdx];
    const minCell = 3;
    const clamped = Math.max(minCell, Math.min(pairSum - minCell, Number(nextPctRaw.toFixed(1))));
    const neighborVal = Math.max(minCell, Number((pairSum - clamped).toFixed(1)));

    row[colIdx] = clamped;
    row[neighborIdx] = neighborVal;

    const nextRowColPcts = grid.rowColPcts.map((r, i) => (i === rowIdx ? row : r));
    const hasAnyDiff = nextRowColPcts.some((rPcts, rI) =>
      rPcts.some((val, cI) => {
        const orig = grid.origCells.find((c) => c.rowIndex === rI && c.colIndex === cI);
        return orig ? Math.abs(val - orig.widthPct) >= 0.05 : false;
      })
    );
    handleUpdateEditingTemplate({
      pdfRecipientGrid: {
        ...grid,
        enabled: hasAnyDiff,
        rowColPcts: nextRowColPcts,
      },
    });
  };

  const handleUpdateRowHeightPt = (rowIdx: number, nextHeightRaw: number) => {
    if (!editingTemplate?.pdfRecipientGrid) return;
    const grid = editingTemplate.pdfRecipientGrid;
    const clamped = Math.max(13, Math.min(50, Number(nextHeightRaw.toFixed(1))));
    const nextHeights = grid.rowHeightsPt.map((h, i) => (i === rowIdx ? clamped : h));
    handleUpdateEditingTemplate({
      pdfRecipientGrid: {
        ...grid,
        enabled: true,
        rowHeightsPt: nextHeights,
      },
    });
  };

  const handleUpdateCellLabel = (rowIdx: number, colIdx: number, nextLabel: string) => {
    if (!editingTemplate?.pdfRecipientGrid) return;
    const grid = editingTemplate.pdfRecipientGrid;
    const nextLabels = grid.cellLabels.map((row, r) =>
      r === rowIdx ? row.map((lbl, c) => (c === colIdx ? nextLabel : lbl)) : row
    );
    handleUpdateEditingTemplate({
      pdfRecipientGrid: {
        ...grid,
        enabled: true,
        cellLabels: nextLabels,
      },
    });
  };

  const handleResetRecipientCells = async () => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    const buffer = await getPdfTemplateBlob(editingTemplate.id);
    if (!buffer) return;
    const detected = await detectPdfRecipientCells(buffer, editingTemplate.pdfOverlays || []);
    handleUpdateEditingTemplate({
      pdfRecipientGrid: detected ? { ...detected, enabled: false } : undefined,
    });
    toast({
      title: 'Células restauradas',
      description: 'As proporções e alturas originais do PDF foram restauradas.',
    });
  };

  // Auto-detecta a grade do Destinatário assim que um modelo PDF for aberto (garante ENDEREÇO e 0 = padrão original)
  useEffect(() => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf' || isDetectingCells) {
      return;
    }
    const g = editingTemplate.pdfRecipientGrid;
    const r3Count = g?.origCells?.filter((c) => c.rowIndex === 2).length ?? 0;
    if (!g || g.gridVersion !== 8 || r3Count !== 4) {
      void (async () => {
        const buffer = await getPdfTemplateBlob(editingTemplate.id);
        if (!buffer) return;
        const detected = await detectPdfRecipientCells(buffer, editingTemplate.pdfOverlays || []);
        if (detected && detected.origCells.length > 0) {
          handleUpdateEditingTemplate({
            pdfRecipientGrid: { ...detected, enabled: false },
          });
        }
      })();
    }
  }, [editingTemplate?.id, editingTemplate?.kind, editingTemplate?.pdfRecipientGrid?.gridVersion]);

  const handleDuplicatePdfOverlay = (ov: PdfOverlayField) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    const copy: PdfOverlayField = {
      ...ov,
      id: `ov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceBlockKey: undefined,
      yPct: Math.min(0.95, ov.yPct + 0.035),
    };
    const next = [...(editingTemplate.pdfOverlays || []), copy];
    updateEditingPdfOverlays(next);
    setSelectedPdfOverlayId(copy.id);
  };

  // Edita diretamente um bloco de texto extraído do PDF (igual ao editor do Word .docx)
  const handleEditPdfBlock = (block: PdfTextBlock, newText: string) => {
    if (!editingTemplate || editingTemplate.kind !== 'pdf') return;
    setPdfBlockEdits((prev) => ({ ...prev, [block.blockKey]: newText }));

    const currentOverlays = editingTemplate.pdfOverlays || [];
    const existingIdx = currentOverlays.findIndex((o) => o.sourceBlockKey === block.blockKey);

    // Se o usuário voltou ao texto original do PDF, remove a sobreposição para manter o texto nativo
    if (newText === block.text) {
      if (existingIdx !== -1) {
        const next = currentOverlays.filter((o) => o.sourceBlockKey !== block.blockKey);
        updateEditingPdfOverlays(next);
      }
      return;
    }

    if (existingIdx !== -1) {
      const next = currentOverlays.map((o, idx) =>
        idx === existingIdx ? { ...o, text: newText } : o
      );
      updateEditingPdfOverlays(next);
    } else {
      const newOverlay: PdfOverlayField = {
        id: `ov-blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sourceBlockKey: block.blockKey,
        page: block.page,
        xPct: block.xPct,
        origXPct: block.origXPct,
        yPct: block.yPct,
        origYPct: block.yPct,
        widthPct: block.availableWidthPct,
        maskWidthPct: block.origWidthPct,
        heightPct: block.heightPct,
        text: newText,
        fontSize: block.fontSize,
        color: '#000000',
        align: block.align,
        maskBackground: true,
      };
      updateEditingPdfOverlays([...currentOverlays, newOverlay]);
    }
  };

  // Upload de novo modelo Word (.docx) — também aceita .pdf automaticamente
  const handleUploadNewDocx = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (isPdfFile(file)) {
      await importNewPdfFile(file);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.docx')) {
      toast({
        title: 'Formato inválido',
        description: 'Selecione um arquivo do Microsoft Word no formato .docx.',
        variant: 'destructive',
      });
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const detectedVariables = await inspectDocxPlaceholders(buffer);
      const id = `docx-${Date.now()}`;
      await saveDocxTemplateBlob(id, buffer);

      const cleanName = file.name.replace(/\.docx$/i, '');
      const newTpl: CounterReceiptTemplate = {
        id,
        name: cleanName,
        subtitle: `Modelo Word (.docx) • ${detectedVariables.length} variável(is) detectada(s)`,
        kind: 'docx',
        body: '',
        docxFileName: file.name,
        docxFileSize: file.size,
        detectedVariables,
        updatedAt: new Date().toISOString(),
      };

      setTemplates((prev) => [newTpl, ...prev]);
      setEditingTemplateId(id);
      setSelectedTemplateId(id);
      setDocxRevision((r) => r + 1);
      setActiveTab('modelos');

      toast({
        title: 'Modelo Word importado com sucesso!',
        description:
          detectedVariables.length > 0
            ? `${detectedVariables.length} variável(is) encontrada(s). Você pode editar qualquer campo ao vivo agora.`
            : 'Arquivo carregado com formatação original. Edite qualquer texto diretamente no painel e veja a prévia em tempo real.',
      });
    } catch (err) {
      toast({
        title: 'Erro ao importar arquivo Word',
        description: err instanceof Error ? err.message : 'Verifique se o arquivo .docx não está corrompido.',
        variant: 'destructive',
      });
    }
  };

  // Substituir o arquivo .docx de um modelo existente — também aceita trocar por .pdf
  const handleReplaceDocxFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingTemplate) return;
    if (isPdfFile(file)) {
      await replaceWithPdfFile(file);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.docx')) {
      toast({
        title: 'Formato inválido',
        description: 'Selecione um arquivo .docx.',
        variant: 'destructive',
      });
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const detectedVariables = await inspectDocxPlaceholders(buffer);
      await saveDocxTemplateBlob(editingTemplate.id, buffer);
      handleUpdateEditingTemplate({
        kind: 'docx',
        docxFileName: file.name,
        docxFileSize: file.size,
        detectedVariables,
        subtitle: `Modelo Word (.docx) • ${detectedVariables.length} variável(is) detectada(s)`,
      });
      setDocxRevision((r) => r + 1);
      toast({
        title: 'Arquivo Word atualizado',
        description: `${detectedVariables.length} variável(is) detectada(s). Prévia ao vivo atualizada.`,
      });
    } catch (err) {
      toast({
        title: 'Erro ao atualizar .docx',
        description: err instanceof Error ? err.message : 'Arquivo inválido.',
        variant: 'destructive',
      });
    }
  };

  const handleDownloadOriginalDocx = async (tpl: CounterReceiptTemplate) => {
    const buffer = await getDocxTemplateBlob(tpl.id);
    if (!buffer) {
      toast({
        title: 'Arquivo não encontrado',
        description: 'Reimporte o .docx para poder baixá-lo novamente.',
        variant: 'destructive',
      });
      return;
    }
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    downloadDocxBlob(blob, tpl.docxFileName || `${tpl.name}.docx`);
  };

  // Ações de modelos
  const handleUpdateEditingTemplate = (patch: Partial<CounterReceiptTemplate>) => {
    if (!editingTemplate) return;
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === editingTemplate.id
          ? { ...t, ...patch, updatedAt: new Date().toISOString() }
          : t
      )
    );
  };

  const handleCreateTemplate = () => {
    const newTpl: CounterReceiptTemplate = {
      id: `tpl-${Date.now()}`,
      name: `Novo Modelo (${templates.length + 1})`,
      subtitle: 'Modelo personalizado de recibo interno de balcão',
      kind: 'text',
      body: DEFAULT_COUNTER_TEMPLATES[1].body,
      updatedAt: new Date().toISOString(),
    };
    setTemplates((prev) => [...prev, newTpl]);
    setEditingTemplateId(newTpl.id);
    toast({ title: 'Novo modelo criado', description: 'Personalize o texto e as variáveis livremente.' });
  };

  const handleDuplicateTemplate = async (tpl: CounterReceiptTemplate) => {
    const prefix = tpl.kind === 'docx' ? 'docx' : tpl.kind === 'pdf' ? 'pdf' : 'tpl';
    const newId = `${prefix}-${Date.now()}`;
    if (tpl.kind === 'docx') {
      const buf = await getDocxTemplateBlob(tpl.id);
      if (buf) await saveDocxTemplateBlob(newId, buf);
    } else if (tpl.kind === 'pdf') {
      const buf = await getPdfTemplateBlob(tpl.id);
      if (buf) await savePdfTemplateBlob(newId, buf);
    }
    const copy: CounterReceiptTemplate = {
      ...tpl,
      id: newId,
      name: `${tpl.name} (Cópia)`,
      pdfOverlays: tpl.pdfOverlays ? tpl.pdfOverlays.map((o) => ({ ...o })) : undefined,
      updatedAt: new Date().toISOString(),
    };
    setTemplates((prev) => [...prev, copy]);
    setEditingTemplateId(copy.id);
    toast({ title: 'Modelo duplicado' });
  };

  const handleDeleteTemplate = async (id: string) => {
    if (templates.length <= 1) {
      toast({
        title: 'Ação bloqueada',
        description: 'É necessário manter pelo menos um modelo ativo.',
        variant: 'destructive',
      });
      return;
    }
    const target = templates.find((t) => t.id === id);
    if (target?.kind === 'docx') {
      await deleteDocxTemplateBlob(id).catch(() => {});
    } else if (target?.kind === 'pdf') {
      await deletePdfTemplateBlob(id).catch(() => {});
    }
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    if (editingTemplateId === id) setEditingTemplateId(next[0].id);
    if (selectedTemplateId === id) setSelectedTemplateId(next[0].id);
    toast({ title: 'Modelo removido' });
  };

  const handleResetDefaultTemplates = () => {
    setTemplates(DEFAULT_COUNTER_TEMPLATES);
    setEditingTemplateId(DEFAULT_COUNTER_TEMPLATES[0].id);
    setSelectedTemplateId(DEFAULT_COUNTER_TEMPLATES[0].id);
    toast({ title: 'Modelos padrão restaurados' });
  };

  const handleInsertVariable = (token: string) => {
    if (!editingTemplate) return;
    if (editingTemplate.kind === 'pdf') {
      if (pdfEditorMode === 'blocks') {
        const focusedBlock = pdfBlocks.find((b) => b.blockKey === focusedPdfBlockKey);
        if (focusedBlock) {
          const current = pdfBlockEdits[focusedBlock.blockKey] ?? focusedBlock.text;
          const nextVal = current ? `${current}${current.endsWith(' ') ? '' : ' '}${token}` : token;
          handleEditPdfBlock(focusedBlock, nextVal);
          toast({
            title: `Variável inserida no PDF: ${token}`,
            description: 'Prévia do PDF atualizada em tempo real.',
          });
          return;
        }
        toast({
          title: 'Selecione um bloco de texto do PDF primeiro',
          description: `Clique em qualquer bloco da lista abaixo e depois clique em ${token} para inserir direto.`,
        });
        return;
      }

      const selected = (editingTemplate.pdfOverlays || []).find((o) => o.id === selectedPdfOverlayId);
      if (selected) {
        const nextText = selected.text
          ? `${selected.text}${selected.text.endsWith(' ') ? '' : ' '}${token}`
          : token;
        handleUpdatePdfOverlay(selected.id, { text: nextText });
        toast({
          title: `Variável inserida no campo: ${token}`,
          description: 'Arraste ou ajuste o tamanho diretamente sobre o PDF.',
        });
        return;
      }
      setPendingPdfInsertText(token);
      setPdfInsertMode(true);
      toast({
        title: `Clique no PDF para posicionar ${token}`,
        description: 'Clique no local exato da página onde este dado deve aparecer.',
      });
      return;
    }
    if (editingTemplate.kind === 'docx') {
      if (focusedDocxBlockKey && focusedDocxBlockKey in docxBlockEdits) {
        const current = docxBlockEdits[focusedDocxBlockKey] || '';
        const nextVal = current ? `${current}${current.endsWith(' ') ? '' : ' '}${token}` : token;
        handleEditDocxBlock(focusedDocxBlockKey, nextVal);
        toast({
          title: `Variável inserida: ${token}`,
          description: 'Documento Word re-renderizado em tempo real.',
        });
        return;
      }
      navigator.clipboard?.writeText(token).catch(() => {});
      toast({
        title: `Copiado: ${token}`,
        description: 'Clique em qualquer campo do editor Word abaixo para inserir direto, ou cole onde preferir.',
      });
      return;
    }
    handleUpdateEditingTemplate({
      body: `${editingTemplate.body}${editingTemplate.body.endsWith(' ') ? '' : ' '}${token}`,
    });
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (item) =>
        item.receiptNumber.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.customerDocument.toLowerCase().includes(q) ||
        item.productDescription.toLowerCase().includes(q)
    );
  }, [history, historySearch]);

  return (
    <div className="space-y-6 pb-10">
      {/* Inputs ocultos de upload .docx e .pdf */}
      <input
        ref={docxUploadInputRef}
        type="file"
        accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={handleUploadNewDocx}
      />
      <input
        ref={docxReplaceInputRef}
        type="file"
        accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={handleReplaceDocxFile}
      />
      <input
        ref={pdfUploadInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={handleUploadNewPdf}
      />
      <input
        ref={pdfReplaceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={handleReplacePdfFile}
      />
      <input
        ref={pdfLayoutImportInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportPdfLayout}
      />

      <PageHeader
        title="Recibo de Balcão"
        description="Módulo exclusivo do Administrador com suporte a modelos PDF diretos (sem conversão, 100% fiel), Word (.docx), catálogo de itens e sincronização em nuvem."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
              onClick={handleCopyExclusiveLink}
              title="Copia o link exclusivo com chave secreta para envio de fichas de faturamento"
            >
              <Link2 className="w-4 h-4" />
              Copiar Link Exclusivo
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={isCloudSyncing}
              className="gap-1.5 border-blue-500/40 text-blue-700 dark:text-blue-400 hover:bg-blue-500/10"
              onClick={() => void handleSyncToCloud(false)}
              title="Salva o contrato PDF, posições, células, catálogo e numeração na nuvem para qualquer navegador/produção"
            >
              <Cloud className={`w-4 h-4 ${isCloudSyncing ? 'animate-pulse' : ''}`} />
              {isCloudSyncing ? 'Sincronizando...' : 'Salvar na Nuvem'}
            </Button>
            <Button
              size="sm"
              className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => pdfUploadInputRef.current?.click()}
            >
              <FileUp className="w-4 h-4" />
              Importar PDF Direto (.pdf)
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => docxUploadInputRef.current?.click()}
            >
              <FileUp className="w-4 h-4" />
              Importar Word (.docx)
            </Button>
            <Badge variant="outline" className="gap-1.5 px-3 py-1 text-xs border-amber-500/40 text-amber-600 dark:text-amber-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              Acesso Restrito: Dono / Gerente / Admin
            </Badge>
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="space-y-4">
        <TabsList className="grid w-full max-w-2xl grid-cols-4">
          <TabsTrigger value="emitir" className="gap-1.5">
            <FileText className="w-4 h-4" />
            Emitir Recibo
          </TabsTrigger>
          <TabsTrigger value="solicitacoes" className="gap-1.5">
            <Inbox className="w-4 h-4" />
            Solicitações
            {pendingRequestsCount > 0 && (
              <Badge className="ml-1 h-4 px-1.5 text-[10px] bg-amber-500 text-white hover:bg-amber-500">
                {pendingRequestsCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="modelos" className="gap-1.5">
            <Edit3 className="w-4 h-4" />
            Modelos ({templates.length})
          </TabsTrigger>
          <TabsTrigger value="historico" className="gap-1.5">
            <History className="w-4 h-4" />
            Histórico ({history.length})
          </TabsTrigger>
        </TabsList>

        {/* =============================================================== */}
        {/* ABA 1: EMITIR RECIBO + PRÉVIA AO VIVO (TEXTO OU WORD .DOCX)     */}
        {/* =============================================================== */}
        <TabsContent value="emitir" className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Formulário */}
            <Card className="xl:col-span-6">
              <CardHeader className="pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">Dados do Recibo de Balcão</CardTitle>
                    <CardDescription>
                      Preencha os campos abaixo; o modelo escolhido (Texto ou Word .docx) é preenchido automaticamente.
                    </CardDescription>
                  </div>
                  <Badge variant="secondary" className="font-mono text-xs">
                    Próximo Nº NF: {currentSerialNumber9}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                {/* Seleção de Loja, Modelo, Data e Número de Série */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Loja / Emitente</Label>
                    <Select value={selectedStoreId} onValueChange={handleSelectStore}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STORE_PRESETS.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Modelo Utilizado</Label>
                    <Select value={selectedTemplateId} onValueChange={setSelectedTemplateId}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {templates.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.kind === 'pdf'
                              ? `[PDF] ${t.name}`
                              : t.kind === 'docx'
                                ? `[WORD] ${t.name}`
                                : t.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Data de Emissão</Label>
                    <Input
                      value={issueDate}
                      onChange={(e) => setIssueDate(formatDateBrInput(e.target.value))}
                      placeholder="DD/MM/AAAA"
                      maxLength={10}
                      className="font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Horário de Emissão</Label>
                    <Input
                      value={issueTime}
                      onChange={(e) => setIssueTime(formatTimeBrInput(e.target.value))}
                      placeholder="HH:MM:SS"
                      maxLength={8}
                      className="font-mono"
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-4">
                    <Label className="text-xs">
                      Nº NF Sequencial (9 dígitos — {'{{numero}}'}) • avança automaticamente a cada emissão/impressão
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 px-2.5 font-mono text-xs"
                        onClick={() => setSequence((s) => Math.max(1, s - 1))}
                        title="Voltar 1 número"
                      >
                        -1
                      </Button>
                      <Input
                        type="text"
                        inputMode="numeric"
                        value={currentSerialNumber9}
                        onChange={(e) => handleManualSerialNumber9Change(e.target.value)}
                        placeholder="000.000.012"
                        maxLength={11}
                        className="font-mono font-bold tracking-wider text-center"
                        title="Número sequencial de 9 dígitos (ex: 000.000.012)"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 px-2.5 font-mono text-xs"
                        onClick={() => setSequence((s) => s + 1)}
                        title="Avançar 1 número"
                      >
                        +1
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Dados do Cliente */}
                <div className="space-y-3 pt-2 border-t">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    1. Dados do Cliente
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs">Nome Completo / Razão Social *</Label>
                      <Input
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Ex: Maria Silva Santos"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs flex items-center justify-between">
                        <span>CPF / CNPJ</span>
                        {isLookingUpCnpj && (
                          <span className="text-[10px] text-primary font-normal">Consultando CNPJ...</span>
                        )}
                      </Label>
                      <Input
                        value={customerDocument}
                        onChange={(e) => handleCustomerDocumentChange(e.target.value)}
                        placeholder="000.000.000-00 ou 00.000.000/0000-00"
                        maxLength={18}
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Telefone / WhatsApp</Label>
                      <Input
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(formatPhoneBr(e.target.value))}
                        placeholder="(38) 99999-0000"
                        maxLength={15}
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs">Endereço (Rua, Nº)</Label>
                      <Input
                        value={customerAddress}
                        onChange={(e) => setCustomerAddress(e.target.value)}
                        placeholder="Rua Exemplo, 100"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Bairro</Label>
                      <Input
                        value={customerNeighborhood}
                        onChange={(e) => setCustomerNeighborhood(e.target.value)}
                        placeholder="Centro"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs flex items-center justify-between">
                        <span>CEP</span>
                        {isLookingUpCep && (
                          <span className="text-[10px] text-primary font-normal">Buscando...</span>
                        )}
                      </Label>
                      <Input
                        value={customerCep}
                        onChange={(e) => handleCustomerCepChange(e.target.value)}
                        placeholder="39400-000"
                        maxLength={9}
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Cidade</Label>
                      <Input value={customerCity} onChange={(e) => setCustomerCity(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">UF</Label>
                      <Input
                        value={customerUf}
                        onChange={(e) => setCustomerUf(e.target.value.toUpperCase().slice(0, 2))}
                        maxLength={2}
                      />
                    </div>
                  </div>
                </div>

                {/* Dados do Item / Pagamento */}
                <div className="space-y-3 pt-2 border-t">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      2. Item / Veículo e Pagamento
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px] gap-1"
                        onClick={handlePrepareNewCatalogItem}
                        title="Limpar campos e gerar próximo código de 3 dígitos"
                      >
                        <Plus className="w-3 h-3" />
                        Novo Item
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={handleSaveCurrentItemToCatalog}
                        title="Salvar ou atualizar este item no cadastro rápido pelo código"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {matchingCatalogByCode ? `Atualizar (${paddedCurrentCode})` : `Salvar Novo (${paddedCurrentCode})`}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={showCatalogManager ? 'secondary' : 'ghost'}
                        className="h-7 px-2 text-[11px]"
                        onClick={() => setShowCatalogManager((v) => !v)}
                      >
                        Cadastrados ({catalogItems.length})
                      </Button>
                    </div>
                  </div>

                  {/* Seletor rápido de item cadastrado */}
                  <div className="rounded-xl border border-border/80 bg-muted/25 p-3 space-y-2">
                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                        Selecionar Item Cadastrado ({catalogItems.length})
                      </Label>
                      <Select value={selectedCatalogId} onValueChange={handleSelectCatalogItem}>
                        <SelectTrigger className="h-9 w-full text-xs bg-background rounded-lg">
                          <SelectValue placeholder="Escolha um item salvo para preencher código, descrição e valor..." />
                        </SelectTrigger>
                        <SelectContent className="max-h-64">
                          {catalogItems.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-muted-foreground">
                              Nenhum item salvo ainda.
                            </div>
                          ) : (
                            catalogItems.map((item) => (
                              <SelectItem key={item.id} value={item.id} className="text-xs">
                                {`[${item.code}] ${item.description}${item.color ? ` (${item.color})` : ''} — R$ ${formatBRL(item.unitValue)}`}
                              </SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    {showCatalogManager && (
                      <div className="space-y-1.5 pt-2 border-t max-h-48 overflow-y-auto">
                        {catalogItems.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground italic text-center py-2">
                            Nenhum item cadastrado ainda. Preencha os dados abaixo e clique em "Salvar Item".
                          </p>
                        ) : (
                          catalogItems.map((item) => (
                            <div
                              key={item.id}
                              className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                                selectedCatalogId === item.id
                                  ? 'border-primary bg-primary/5'
                                  : 'bg-background hover:bg-muted/40'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleSelectCatalogItem(item.id)}
                                className="flex-1 text-left min-w-0"
                              >
                                <div className="font-semibold text-foreground truncate">
                                  <span className="font-mono text-primary mr-1.5">{item.code}</span>
                                  {item.description}
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  {item.color ? `Cor: ${item.color} • ` : ''}
                                  R$ {formatBRL(item.unitValue)} • IBPT {item.ibptFederalPct}% / {item.ibptStatePct}%
                                </div>
                              </button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-6 w-6 text-destructive hover:text-destructive shrink-0"
                                onClick={() => handleDeleteCatalogItem(item.id)}
                                title="Excluir item do cadastro"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Código Produto (3 dígitos)</Label>
                      <Input
                        value={productCode}
                        maxLength={3}
                        onChange={(e) => setProductCode(e.target.value.replace(/[^0-9a-zA-Z]/g, '').slice(0, 3))}
                        placeholder="000"
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs">Descrição do Produto / Moto</Label>
                      <Input
                        value={productDescription}
                        onChange={(e) => setProductDescription(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Cor</Label>
                      <Input value={productColor} onChange={(e) => setProductColor(e.target.value)} />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs">Nº Motor / Chassi / Série</Label>
                      <Input
                        value={productSerial}
                        onChange={(e) => setProductSerial(e.target.value)}
                        placeholder="Ex: FV1582026BR"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Quantidade</Label>
                      <Input
                        type="number"
                        min={1}
                        value={quantity}
                        onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Valor Unitário (R$)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min={0}
                        value={unitValue}
                        onChange={(e) => setUnitValue(Math.max(0, Number(e.target.value) || 0))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Valor Total</Label>
                      <Input readOnly value={`R$ ${formatBRL(totalValue)}`} className="font-semibold bg-muted/50" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">IBPT Federal (%)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={ibptFederalPct}
                        onChange={(e) => setIbptFederalPct(Math.max(0, Number(e.target.value) || 0))}
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">IBPT Estadual (%)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={ibptStatePct}
                        onChange={(e) => setIbptStatePct(Math.max(0, Number(e.target.value) || 0))}
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Tributos Aprox. (IBPT)</Label>
                      <Input
                        readOnly
                        value={`R$ ${formatBRL(totalValue * ((ibptFederalPct + ibptStatePct) / 100))} (${formatBRL(ibptFederalPct + ibptStatePct)}%)`}
                        className="text-xs font-mono bg-muted/50"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-3">
                      <Label className="text-xs">Forma de Pagamento</Label>
                      <Input value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} />
                    </div>
                    <div className="space-y-1.5 sm:col-span-3">
                      <Label className="text-xs">Observações</Label>
                      <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
                    </div>
                  </div>
                </div>

                {/* Campos personalizados extras encontrados no .docx ou .pdf */}
                {extraDocxTokens.length > 0 && (
                  <div className="space-y-3 pt-2 border-t">
                    <p className="text-xs font-semibold uppercase tracking-wider text-primary flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      3. Campos Personalizados do seu Modelo {isActivePdf ? 'PDF' : 'Word'}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {extraDocxTokens.map((token) => (
                        <div key={token} className="space-y-1.5">
                          <Label className="text-xs font-mono">{token}</Label>
                          <Input
                            value={customFieldValues[token] || ''}
                            onChange={(e) =>
                              setCustomFieldValues((prev) => ({
                                ...prev,
                                [token]: e.target.value,
                              }))
                            }
                            placeholder={`Valor para ${token}`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  {isActivePdf && (
                    <Button variant="outline" onClick={handlePrintPdfPreview} className="gap-2">
                      <Printer className="w-4 h-4" />
                      Imprimir PDF
                    </Button>
                  )}
                  {isActiveDocx && (
                    <Button variant="outline" onClick={handlePrintDocxPreview} className="gap-2">
                      <Printer className="w-4 h-4" />
                      Imprimir / Salvar PDF
                    </Button>
                  )}
                  <Button onClick={handleGenerateOutput} className="gap-2">
                    <Download className="w-4 h-4" />
                    {isActivePdf
                      ? `Baixar PDF Preenchido (${currentReceiptNumber})`
                      : isActiveDocx
                        ? `Baixar Word Preenchido (.docx)`
                        : `Gerar e Baixar PDF (${currentReceiptNumber})`}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Pré-visualização ao vivo */}
            <Card className="xl:col-span-6 flex flex-col">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      {isActivePdf
                        ? 'Prévia Fiel do PDF Direto (.pdf)'
                        : isActiveDocx
                          ? 'Prévia Fiel do Modelo Word (.docx)'
                          : 'Prévia do Documento'}
                    </CardTitle>
                    <CardDescription>
                      {isActivePdf
                        ? 'Renderização nativa do PDF original preenchido — 100% das linhas, bordas e layout intactos.'
                        : isActiveDocx
                          ? 'Visualização real do seu arquivo Word mantendo tabelas, logos, fontes e bordas.'
                          : 'Visualização em tempo real do texto preenchido antes de exportar o PDF.'}
                    </CardDescription>
                  </div>
                  {isActivePdf && (
                    <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 text-[10px]">
                      PDF DIRETO
                    </Badge>
                  )}
                  {isActiveDocx && (
                    <Badge className="bg-blue-600 text-white hover:bg-blue-600 text-[10px]">
                      WORD .DOCX
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="flex-1 flex flex-col gap-3">
                {isActivePdf ? (
                  <PdfLivePreviewFrame
                    blob={emitPdfBlob}
                    loading={isRenderingPdf}
                    emptyMessage="Arquivo PDF não encontrado neste navegador. Reimporte o arquivo .pdf na aba Modelos."
                    heightClassName="h-[700px]"
                  />
                ) : isActiveDocx ? (
                  <DocxLivePreviewFrame
                    blob={emitDocxBlob}
                    loading={isRenderingDocx}
                    emptyMessage="Arquivo Word não encontrado neste navegador. Reimporte o arquivo .docx na aba Modelos."
                    heightClassName="h-[700px]"
                    onIframeReady={(iframe) => {
                      emitPreviewIframeRef.current = iframe;
                    }}
                  />
                ) : (
                  <div className="rounded-lg border bg-white text-zinc-900 p-5 shadow-sm space-y-4 text-xs leading-relaxed">
                    <div className="flex items-start justify-between border-b pb-3 gap-2">
                      <div>
                        <p className="font-bold text-sm text-zinc-900">RECIBO / COMPROVANTE DE BALCÃO</p>
                        <p className="font-medium text-zinc-700">{storeName}</p>
                        <p className="text-[11px] text-zinc-500">CNPJ: {storeCnpj} • {storeCityUf}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono font-bold text-zinc-900">{currentReceiptNumber}</p>
                        <p className="text-[11px] text-zinc-500">{issueDate}</p>
                      </div>
                    </div>

                    <div className="rounded bg-amber-50 border border-amber-300 px-2.5 py-1.5 text-[10px] font-semibold text-amber-800 text-center">
                      COMPROVANTE ADMINISTRATIVO DE BALCÃO — SEM VALOR FISCAL (NÃO SUBSTITUI NF-e)
                    </div>

                    <div className="whitespace-pre-wrap text-[12px] text-zinc-800 min-h-[220px]">
                      {renderedPreview}
                    </div>

                    <div className="grid grid-cols-2 gap-6 pt-6 border-t text-center text-[10px] text-zinc-600">
                      <div>
                        <div className="border-t border-zinc-400 pt-1 font-medium text-zinc-800 truncate">
                          {storeName}
                        </div>
                        <span>Emitente</span>
                      </div>
                      <div>
                        <div className="border-t border-zinc-400 pt-1 font-medium text-zinc-800 truncate">
                          {customerName || 'Cliente / Comprador'}
                        </div>
                        <span>Comprador</span>
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* =============================================================== */}
        {/* ABA 2: MODELOS EDITÁVEIS (TEXTO + IMPORTAÇÃO WORD .DOCX)        */}
        {/* =============================================================== */}
        <TabsContent value="modelos" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Lista de modelos */}
            <Card className="lg:col-span-4">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">Seus Modelos</CardTitle>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      className="gap-1 h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => pdfUploadInputRef.current?.click()}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      PDF
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => docxUploadInputRef.current?.click()}
                      className="gap-1 h-8 text-xs"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Word
                    </Button>
                    <Button size="sm" variant="secondary" onClick={handleCreateTemplate} className="gap-1 h-8 text-xs">
                      <Plus className="w-3.5 h-3.5" />
                      Texto
                    </Button>
                  </div>
                </div>
                <CardDescription>
                  Importe arquivos PDF prontos (100% fiel, sem conversão), Word (.docx) ou crie modelos de texto.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {templates.map((tpl) => {
                  const isSelected = editingTemplate?.id === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      onClick={() => setEditingTemplateId(tpl.id)}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:bg-muted/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <p className="font-medium text-sm truncate">{tpl.name}</p>
                            {tpl.kind === 'pdf' && (
                              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 text-[9px] px-1.5 py-0 h-4 shrink-0">
                                PDF
                              </Badge>
                            )}
                            {tpl.kind === 'docx' && (
                              <Badge className="bg-blue-600 text-white hover:bg-blue-600 text-[9px] px-1.5 py-0 h-4 shrink-0">
                                DOCX
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground line-clamp-1">{tpl.subtitle}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Duplicar"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDuplicateTemplate(tpl);
                            }}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive hover:text-destructive"
                            title="Excluir"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteTemplate(tpl.id);
                            }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleResetDefaultTemplates}
                  className="w-full mt-3 gap-1.5 text-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restaurar Modelos Padrão
                </Button>
              </CardContent>
            </Card>

            {/* Editor do modelo selecionado */}
            <Card className="lg:col-span-8">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">
                  {editingTemplate?.kind === 'pdf'
                    ? 'Editor Visual de PDF Direto (Sem Conversão)'
                    : editingTemplate?.kind === 'docx'
                      ? 'Configuração do Modelo Word (.docx)'
                      : 'Editor de Modelo de Texto'}
                </CardTitle>
                <CardDescription>
                  {editingTemplate?.kind === 'pdf'
                    ? 'Seu PDF original é mantido 100% intacto (todas as linhas, bordas e logos). Clique em uma variável e clique sobre o PDF para posicionar campos, ou ative "Cobrir texto original" para substituir qualquer trecho.'
                    : editingTemplate?.kind === 'docx'
                      ? 'Seu arquivo Word é mantido intacto (fontes, tabelas, logos e margens). Use as variáveis {{...}} dentro do Word para preenchimento automático.'
                      : 'Clique em qualquer variável abaixo para inseri-la no texto. As alterações são salvas automaticamente.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {editingTemplate && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Nome do Modelo</Label>
                        <Input
                          value={editingTemplate.name}
                          onChange={(e) => handleUpdateEditingTemplate({ name: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Descrição Curta</Label>
                        <Input
                          value={editingTemplate.subtitle}
                          onChange={(e) => handleUpdateEditingTemplate({ subtitle: e.target.value })}
                        />
                      </div>
                    </div>

                    {editingTemplate.kind === 'pdf' ? (
                      (() => {
                        const pdfOverlays = editingTemplate.pdfOverlays || [];
                        const selectedOverlay = pdfOverlays.find((o) => o.id === selectedPdfOverlayId) || null;
                        return (
                          <div className="space-y-4">
                            <div className="rounded-lg border bg-emerald-500/5 border-emerald-500/30 p-4 flex flex-wrap items-center justify-between gap-3">
                              <div className="space-y-0.5">
                                <p className="text-sm font-semibold flex items-center gap-2">
                                  <FileText className="w-4 h-4 text-emerald-600" />
                                  {editingTemplate.pdfFileName || `${editingTemplate.name}.pdf`}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  Tamanho: {formatFileSize(editingTemplate.pdfFileSize)} • {editingTemplate.pdfPageCount || 1} página(s) • 100% fiel sem conversão
                                  {editingTemplate.pdfAcroFields && editingTemplate.pdfAcroFields.length > 0
                                    ? ` • ${editingTemplate.pdfAcroFields.length} campo(s) AcroForm`
                                    : ''}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  size="sm"
                                  className="gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                                  onClick={handleSavePdfCalibration}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Salvar Ajustes
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-1.5 text-xs"
                                  onClick={() => handleExportPdfLayout(editingTemplate)}
                                  title="Exportar posições, tamanhos e formatação dos campos em .json"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Exportar Layout
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-1.5 text-xs"
                                  onClick={() => pdfLayoutImportInputRef.current?.click()}
                                  title="Restaurar layout salvo (.json)"
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  Importar Layout
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-1.5 text-xs"
                                  onClick={() => handleReprocessPdfFields(editingTemplate)}
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Reprocessar Campos
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-1.5 text-xs"
                                  onClick={() => handleDownloadOriginalPdf(editingTemplate)}
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Baixar Original
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="gap-1.5 text-xs"
                                  onClick={() => pdfReplaceInputRef.current?.click()}
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  Substituir .pdf
                                </Button>
                              </div>
                            </div>

                            {/* Controle rápido de Fonte, Peso, Alinhamento Vertical e Linha do Produto */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border bg-muted/30 p-3">
                              <div className="space-y-1">
                                <Label className="text-xs">Fonte dos textos</Label>
                                <Select
                                  value={editingTemplate.pdfFontFamily || 'serif'}
                                  onValueChange={(v) =>
                                    handleUpdateEditingTemplate({
                                      pdfFontFamily: v as 'auto' | 'sans' | 'serif' | 'mono',
                                    })
                                  }
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="serif">Times New Roman (Serifada)</SelectItem>
                                    <SelectItem value="sans">Arial / Helvetica (Sem serifa)</SelectItem>
                                    <SelectItem value="mono">Courier (Monoespaçada)</SelectItem>
                                    <SelectItem value="auto">Automática (por bloco)</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Peso padrão dos textos</Label>
                                <Select
                                  value={editingTemplate.pdfFontWeight || 'normal'}
                                  onValueChange={(v) =>
                                    handleUpdateEditingTemplate({
                                      pdfFontWeight: v as 'auto' | 'normal' | 'bold',
                                    })
                                  }
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="normal">Normal (recomendado — ative Negrito só onde quiser)</SelectItem>
                                    <SelectItem value="bold">Negrito (Bold) em todos</SelectItem>
                                    <SelectItem value="auto">Automático (por bloco)</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">
                                  Ajuste vertical ({(editingTemplate.pdfVerticalOffsetPt ?? 0) >= 0 ? '+' : ''}
                                  {editingTemplate.pdfVerticalOffsetPt ?? 0} pt)
                                </Label>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 px-2.5 text-xs"
                                    onClick={() =>
                                      handleUpdateEditingTemplate({
                                        pdfVerticalOffsetPt: Number(((editingTemplate.pdfVerticalOffsetPt ?? 0) - 0.5).toFixed(1)),
                                      })
                                    }
                                  >
                                    -0.5
                                  </Button>
                                  <Input
                                    type="number"
                                    step="0.5"
                                    value={editingTemplate.pdfVerticalOffsetPt ?? 0}
                                    onChange={(e) =>
                                      handleUpdateEditingTemplate({
                                        pdfVerticalOffsetPt: Number(e.target.value) || 0,
                                      })
                                    }
                                    className="h-8 text-xs text-center font-mono"
                                  />
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 px-2.5 text-xs"
                                    onClick={() =>
                                      handleUpdateEditingTemplate({
                                        pdfVerticalOffsetPt: Number(((editingTemplate.pdfVerticalOffsetPt ?? 0) + 0.5).toFixed(1)),
                                      })
                                    }
                                  >
                                    +0.5
                                  </Button>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">
                                  Distância linha tracejada após descrição ({(editingTemplate.pdfProductLineOffsetPt ?? 0) >= 0 ? '+' : ''}
                                  {editingTemplate.pdfProductLineOffsetPt ?? 0} pt)
                                </Label>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 px-2 text-xs"
                                    title="Descer linha tracejada (aumentar altura da linha do produto)"
                                    onClick={() =>
                                      handleUpdateEditingTemplate({
                                        pdfProductLineOffsetPt: Number(((editingTemplate.pdfProductLineOffsetPt ?? 0) - 2).toFixed(1)),
                                      })
                                    }
                                  >
                                    ↓ -2
                                  </Button>
                                  <Input
                                    type="number"
                                    step="1"
                                    value={editingTemplate.pdfProductLineOffsetPt ?? 0}
                                    onChange={(e) =>
                                      handleUpdateEditingTemplate({
                                        pdfProductLineOffsetPt: Number(e.target.value) || 0,
                                      })
                                    }
                                    className="h-8 text-xs text-center font-mono"
                                  />
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 px-2 text-xs"
                                    title="Subir linha tracejada (diminuir altura da linha do produto)"
                                    onClick={() =>
                                      handleUpdateEditingTemplate({
                                        pdfProductLineOffsetPt: Number(((editingTemplate.pdfProductLineOffsetPt ?? 0) + 2).toFixed(1)),
                                      })
                                    }
                                  >
                                    ↑ +2
                                  </Button>
                                </div>
                              </div>
                            </div>

                            {editingTemplate.detectedVariables && editingTemplate.detectedVariables.length > 0 && (
                              <div className="space-y-1.5">
                                <Label className="text-xs">
                                  Identificadores {'{{...}}'} detectados automaticamente no PDF (substituídos na emissão)
                                </Label>
                                <div className="flex flex-wrap gap-1.5">
                                  {editingTemplate.detectedVariables.map((v) => (
                                    <Badge key={v} className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-mono text-[11px] hover:bg-emerald-600/20">
                                      {v}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            )}

                            {editingTemplate.pdfAcroFields && editingTemplate.pdfAcroFields.length > 0 && (
                              <div className="space-y-1.5">
                                <Label className="text-xs">Campos AcroForm detectados automaticamente no PDF</Label>
                                <div className="flex flex-wrap gap-1.5">
                                  {editingTemplate.pdfAcroFields.map((f) => (
                                    <Badge key={f} variant="secondary" className="font-mono text-[11px]">
                                      {f}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            )}

                            <div className="space-y-1.5">
                              <Label className="text-xs">
                                {pdfEditorMode === 'blocks'
                                  ? 'Variáveis padrão (clique em um bloco de texto do PDF abaixo e depois clique na variável para inserir ao vivo)'
                                  : 'Variáveis rápidas (clique na variável e depois clique no local exato do PDF para posicionar)'}
                              </Label>
                              <div className="flex flex-wrap gap-1.5">
                                {COUNTER_RECEIPT_VARIABLES.map((v) => {
                                  const isPending = pdfEditorMode === 'overlays' && pdfInsertMode && pendingPdfInsertText === v.token;
                                  return (
                                    <Button
                                      key={v.token}
                                      type="button"
                                      variant={isPending ? 'default' : 'outline'}
                                      size="sm"
                                      className="h-7 text-[11px] font-mono px-2"
                                      onClick={() => handleInsertVariable(v.token)}
                                      title={`Inserir ${v.token}`}
                                    >
                                      {pdfEditorMode === 'blocks' ? v.token : v.label}
                                    </Button>
                                  );
                                })}
                              </div>
                            </div>

                            {editorPdfMissing ? (
                              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-xs text-destructive flex flex-wrap items-center justify-between gap-2">
                                <span>Arquivo PDF não encontrado neste navegador. Clique em Substituir .pdf para recarregar.</span>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => pdfReplaceInputRef.current?.click()}
                                  className="gap-1.5 text-xs"
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  Reimportar .pdf
                                </Button>
                              </div>
                            ) : (
                              <div className="space-y-3 pt-1">
                                {/* Alternador entre Edição de Textos do PDF, Campos Livres e Largura das Células */}
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-1.5">
                                  <div className="inline-flex flex-wrap items-center gap-1">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={pdfEditorMode === 'blocks' ? 'default' : 'ghost'}
                                      className="h-7 text-xs gap-1.5"
                                      onClick={() => {
                                        setPdfEditorMode('blocks');
                                        setPdfInsertMode(false);
                                      }}
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                      Editar Textos ({pdfBlocks.length})
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={pdfEditorMode === 'overlays' ? 'default' : 'ghost'}
                                      className="h-7 text-xs gap-1.5"
                                      onClick={() => setPdfEditorMode('overlays')}
                                    >
                                      <MousePointerClick className="w-3.5 h-3.5" />
                                      Posicionar Campos ({pdfOverlays.length})
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={pdfEditorMode === 'cells' ? 'default' : 'ghost'}
                                      className={`h-7 text-xs gap-1.5 ${
                                        pdfEditorMode === 'cells'
                                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                          : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10'
                                      }`}
                                      disabled={isDetectingCells}
                                      onClick={() => void handleDetectRecipientCells(false)}
                                    >
                                      <LayoutGrid className="w-3.5 h-3.5" />
                                      {isDetectingCells ? 'Detectando...' : 'Tamanhos das Células'}
                                    </Button>
                                  </div>
                                  {pdfOverlays.length > 0 && pdfEditorMode !== 'cells' && (
                                    <Badge variant="secondary" className="text-[10px]">
                                      {pdfOverlays.length} alteração(ões) ativa(s) no PDF
                                    </Badge>
                                  )}
                                </div>

                                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                                  {/* Painel esquerdo: Textos, Tamanhos das Células OU Inspetor de Campos */}
                                  {pdfEditorMode === 'cells' ? (
                                    <div className="xl:col-span-5 space-y-3">
                                      <div className="flex items-center justify-between gap-2">
                                        <Label className="text-xs font-semibold flex items-center gap-1.5">
                                          <LayoutGrid className="w-3.5 h-3.5 text-emerald-600" />
                                          Largura das Células (Destinatário)
                                        </Label>
                                        <div className="flex items-center gap-1">
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-6 px-2 text-[11px]"
                                            disabled={isDetectingCells}
                                            onClick={() => void handleDetectRecipientCells(true)}
                                            title="Re-detectar células do PDF original"
                                          >
                                            Redetectar
                                          </Button>
                                          {editingTemplate.pdfRecipientGrid?.origCells?.length ? (
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="ghost"
                                              className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
                                              onClick={() => void handleResetRecipientCells()}
                                              title="Restaurar larguras originais do PDF"
                                            >
                                              <RotateCcw className="w-3 h-3" />
                                              Resetar
                                            </Button>
                                          ) : null}
                                        </div>
                                      </div>

                                      {!editingTemplate.pdfRecipientGrid?.origCells?.length ? (
                                        <div className="rounded-lg border border-dashed p-4 text-center space-y-2 text-xs text-muted-foreground">
                                          <p>Clique abaixo para detectar automaticamente as células do bloco Destinatário deste PDF.</p>
                                          <Button
                                            type="button"
                                            size="sm"
                                            className="h-8 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                                            disabled={isDetectingCells}
                                            onClick={() => void handleDetectRecipientCells(true)}
                                          >
                                            <LayoutGrid className="w-3.5 h-3.5" />
                                            {isDetectingCells ? 'Detectando...' : 'Detectar Células'}
                                          </Button>
                                        </div>
                                      ) : (() => {
                                        const grid = editingTemplate.pdfRecipientGrid;
                                        const activeCell =
                                          grid.origCells.find((c) => c.id === selectedCellId) || grid.origCells[0] || null;
                                        const activeRowPcts = activeCell ? grid.rowColPcts[activeCell.rowIndex] || [] : [];
                                        const activePct = activeCell ? activeRowPcts[activeCell.colIndex] ?? 20 : 20;
                                        const activeOrigPct = activeCell ? activeCell.widthPct : 20;
                                        const activeDeltaPct = Number((activePct - activeOrigPct).toFixed(1));
                                        const activeLabel = activeCell
                                          ? grid.cellLabels?.[activeCell.rowIndex]?.[activeCell.colIndex] ?? activeCell.label ?? ''
                                          : '';
                                        const activeNeighborIdx = activeCell
                                          ? activeCell.colIndex < activeRowPcts.length - 1
                                            ? activeCell.colIndex + 1
                                            : activeCell.colIndex - 1
                                          : 0;
                                        const activeMaxPct = activeCell
                                          ? Math.max(
                                              6,
                                              Math.min(
                                                92,
                                                Number((activePct + (activeRowPcts[activeNeighborIdx] || 0) - 4).toFixed(1))
                                              )
                                            )
                                          : 90;
                                        const minDelta = Number((4 - activeOrigPct).toFixed(1));
                                        const maxDelta = Number((activeMaxPct - activeOrigPct).toFixed(1));

                                        return (
                                          <div className="space-y-3">
                                            <p className="text-[11px] text-muted-foreground">
                                              Selecione a célula abaixo ou <strong>clique direto na folha do PDF ao lado</strong>. Arraste a borda direita ou use o controle para mudar apenas a largura (%).
                                            </p>

                                            {/* Mini-mapa clicável das 3 linhas */}
                                            <div className="space-y-1.5">
                                              {grid.rowHeightsPt.map((_rowH, rIdx) => {
                                                const rowPcts = grid.rowColPcts[rIdx] || [];
                                                const rowCells = grid.origCells.filter((c) => c.rowIndex === rIdx);
                                                return (
                                                  <div key={`tab-row-map-${rIdx}`} className="space-y-0.5">
                                                    <span className="text-[10px] font-semibold text-muted-foreground">
                                                      Linha {rIdx + 1}
                                                    </span>
                                                    <div className="flex w-full h-8 rounded-md border border-border overflow-hidden bg-muted/20">
                                                      {rowPcts.map((pct, cIdx) => {
                                                        const cell = rowCells[cIdx];
                                                        const cId = cell?.id || `r${rIdx}c${cIdx}`;
                                                        const isSel = activeCell?.id === cId;
                                                        return (
                                                          <button
                                                            key={cId}
                                                            type="button"
                                                            style={{ width: `${pct}%` }}
                                                            onClick={() => setSelectedCellId(cId)}
                                                            className={`h-full border-r last:border-r-0 border-border/80 px-1.5 flex items-center justify-between gap-1 truncate transition-colors text-left ${
                                                              isSel
                                                                ? 'bg-emerald-600 text-white font-bold'
                                                                : 'bg-background hover:bg-emerald-500/10 text-foreground'
                                                            }`}
                                                            title={`Selecionar ${cell?.displayName || cId} (${pct.toFixed(1)}%)`}
                                                          >
                                                            <span className="truncate text-[10px]">
                                                              {cell?.displayName || `C${cIdx + 1}`}
                                                            </span>
                                                            <span
                                                              className={`font-mono text-[9.5px] shrink-0 ${
                                                                isSel ? 'text-white/90' : 'text-primary'
                                                              }`}
                                                            >
                                                              {(() => {
                                                                const d = Number((pct - (cell?.widthPct ?? pct)).toFixed(1));
                                                                return Math.abs(d) < 0.05 ? '0' : `${d > 0 ? '+' : ''}${d}%`;
                                                              })()}
                                                            </span>
                                                          </button>
                                                        );
                                                      })}
                                                    </div>
                                                  </div>
                                                );
                                              })}
                                            </div>

                                            {/* Inspetor focado exclusivamente na largura da célula selecionada */}
                                            {activeCell && (
                                              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3 space-y-3">
                                                <div className="flex items-center justify-between gap-2">
                                                  <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                                                    {activeCell.displayName} (Linha {activeCell.rowIndex + 1})
                                                  </span>
                                                  <div className="flex items-center gap-1.5">
                                                    <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 font-mono text-[10px]">
                                                      {Math.abs(activeDeltaPct) < 0.05
                                                        ? '0 (Padrão)'
                                                        : `${activeDeltaPct > 0 ? '+' : ''}${activeDeltaPct.toFixed(1)}%`}
                                                    </Badge>
                                                    {Math.abs(activeDeltaPct) >= 0.05 && (
                                                      <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="ghost"
                                                        className="h-5 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
                                                        onClick={() =>
                                                          handleUpdateCellWidthPct(
                                                            activeCell.rowIndex,
                                                            activeCell.colIndex,
                                                            activeOrigPct
                                                          )
                                                        }
                                                        title="Voltar para 0 (tamanho original do PDF)"
                                                      >
                                                        Zerar
                                                      </Button>
                                                    )}
                                                  </div>
                                                </div>

                                                <div className="space-y-1.5">
                                                  <Label className="text-[11px]">Ajuste de Largura (0 = padrão original do PDF)</Label>
                                                  <div className="flex items-center gap-1.5">
                                                    <Button
                                                      type="button"
                                                      size="sm"
                                                      variant="outline"
                                                      className="h-7 px-2 text-xs"
                                                      onClick={() =>
                                                        handleUpdateCellWidthPct(
                                                          activeCell.rowIndex,
                                                          activeCell.colIndex,
                                                          activePct - 1
                                                        )
                                                      }
                                                    >
                                                      -1
                                                    </Button>
                                                    <input
                                                      type="range"
                                                      min={minDelta}
                                                      max={maxDelta}
                                                      step={0.5}
                                                      value={activeDeltaPct}
                                                      onChange={(e) =>
                                                        handleUpdateCellWidthPct(
                                                          activeCell.rowIndex,
                                                          activeCell.colIndex,
                                                          activeOrigPct + Number(e.target.value)
                                                        )
                                                      }
                                                      className="flex-1 h-1.5 accent-emerald-600 cursor-pointer"
                                                    />
                                                    <Input
                                                      type="number"
                                                      step={0.5}
                                                      min={minDelta}
                                                      max={maxDelta}
                                                      value={activeDeltaPct}
                                                      onChange={(e) =>
                                                        handleUpdateCellWidthPct(
                                                          activeCell.rowIndex,
                                                          activeCell.colIndex,
                                                          activeOrigPct + (Number(e.target.value) || 0)
                                                        )
                                                      }
                                                      className="h-7 w-16 text-xs font-mono text-center px-1"
                                                    />
                                                    <Button
                                                      type="button"
                                                      size="sm"
                                                      variant="outline"
                                                      className="h-7 px-2 text-xs"
                                                      onClick={() =>
                                                        handleUpdateCellWidthPct(
                                                          activeCell.rowIndex,
                                                          activeCell.colIndex,
                                                          activePct + 1
                                                        )
                                                      }
                                                    >
                                                      +1
                                                    </Button>
                                                  </div>
                                                </div>

                                                <div className="space-y-1">
                                                  <Label className="text-[11px]">Rótulo Impresso (Topo)</Label>
                                                  <Input
                                                    value={activeLabel}
                                                    onChange={(e) =>
                                                      handleUpdateCellLabel(
                                                        activeCell.rowIndex,
                                                        activeCell.colIndex,
                                                        e.target.value
                                                      )
                                                    }
                                                    placeholder="Ex: ENDEREÇO"
                                                    className="h-7 text-xs"
                                                  />
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  ) : pdfEditorMode === 'blocks' ? (
                                    <div className="xl:col-span-5 space-y-2">
                                      <div className="flex items-center justify-between gap-2">
                                        <Label className="text-xs font-semibold">
                                          Textos e Células do PDF ({pdfBlocks.length})
                                        </Label>
                                        {focusedPdfBlockKey && (
                                          <Badge variant="outline" className="text-[10px]">
                                            Editando bloco
                                          </Badge>
                                        )}
                                      </div>
                                      <div className="relative">
                                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                                        <Input
                                          value={pdfBlockSearch}
                                          onChange={(e) => setPdfBlockSearch(e.target.value)}
                                          placeholder="Filtrar texto no PDF..."
                                          className="pl-8 h-8 text-xs"
                                        />
                                      </div>
                                      {pdfBlocks.length === 0 ? (
                                        <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground space-y-2">
                                          <p>
                                            Este PDF parece ser escaneado (imagem sem camada de texto selecionável). Use o modo <strong>Posicionar / Arrastar Campos</strong> para escrever em qualquer lugar da página.
                                          </p>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="text-xs h-7"
                                            onClick={() => setPdfEditorMode('overlays')}
                                          >
                                            Abrir Posicionamento Visual
                                          </Button>
                                        </div>
                                      ) : (
                                        <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                                          {pdfBlocks
                                            .filter((b) => {
                                              const q = pdfBlockSearch.trim().toLowerCase();
                                              if (!q) return true;
                                              const val = (pdfBlockEdits[b.blockKey] ?? b.text).toLowerCase();
                                              return val.includes(q) || b.text.toLowerCase().includes(q);
                                            })
                                            .map((b, idx) => {
                                              const val = pdfBlockEdits[b.blockKey] ?? b.text;
                                              const isFocused = focusedPdfBlockKey === b.blockKey;
                                              const isModified = val !== b.text;
                                              const linkedOverlay = pdfOverlays.find((o) => o.sourceBlockKey === b.blockKey);
                                              const isOverlayBold = linkedOverlay
                                                ? linkedOverlay.bold ?? editingTemplate.pdfFontWeight === 'bold'
                                                : false;
                                              const isMultiline = val.length > 70;
                                              return (
                                                <div
                                                  key={b.blockKey}
                                                  className={`rounded-md border p-2 space-y-1 transition-colors ${
                                                    isFocused
                                                      ? 'border-primary bg-primary/5'
                                                      : isModified
                                                        ? 'border-emerald-500/50 bg-emerald-500/5'
                                                        : 'border-border bg-background'
                                                  }`}
                                                >
                                                  <div className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
                                                    <span>
                                                      Bloco #{idx + 1} • Pág. {b.page}
                                                    </span>
                                                    <div className="flex items-center gap-1">
                                                      {linkedOverlay && (
                                                        <>
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              handleUpdatePdfOverlay(linkedOverlay.id, {
                                                                bold: !isOverlayBold,
                                                              })
                                                            }
                                                            className={`px-1.5 h-4 rounded text-[10px] font-bold border transition-colors ${
                                                              isOverlayBold
                                                                ? 'bg-primary text-primary-foreground border-primary'
                                                                : 'bg-background text-muted-foreground border-border hover:bg-muted'
                                                            }`}
                                                            title={isOverlayBold ? 'Remover Negrito' : 'Ativar Negrito'}
                                                          >
                                                            B
                                                          </button>
                                                          <button
                                                            type="button"
                                                            onClick={() => {
                                                              setSelectedPdfOverlayId(linkedOverlay.id);
                                                              setPdfEditorMode('overlays');
                                                            }}
                                                            className="px-1.5 h-4 rounded text-[10px] border border-border bg-background text-foreground hover:bg-muted"
                                                            title="Ajustar posição, tamanho e alinhamento deste campo no PDF"
                                                          >
                                                            Posição
                                                          </button>
                                                        </>
                                                      )}
                                                      {val.includes('{{') && (
                                                        <Badge variant="secondary" className="text-[9px] h-4 px-1.5">
                                                          Com variável
                                                        </Badge>
                                                      )}
                                                      {isModified && (
                                                        <button
                                                          type="button"
                                                          onClick={() => handleEditPdfBlock(b, b.text)}
                                                          className="text-[10px] text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                                                          title="Restaurar texto original do PDF"
                                                        >
                                                          Restaurar
                                                        </button>
                                                      )}
                                                    </div>
                                                  </div>
                                                  {isMultiline ? (
                                                    <Textarea
                                                      rows={3}
                                                      value={val}
                                                      onFocus={() => setFocusedPdfBlockKey(b.blockKey)}
                                                      onChange={(e) => handleEditPdfBlock(b, e.target.value)}
                                                      className="text-xs leading-snug"
                                                    />
                                                  ) : (
                                                    <Input
                                                      value={val}
                                                      onFocus={() => setFocusedPdfBlockKey(b.blockKey)}
                                                      onChange={(e) => handleEditPdfBlock(b, e.target.value)}
                                                      className="h-8 text-xs"
                                                    />
                                                  )}
                                                </div>
                                              );
                                            })}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="xl:col-span-5 space-y-3">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant={pdfInsertMode ? 'default' : 'outline'}
                                          className="gap-1.5 text-xs flex-1"
                                          onClick={() => setPdfInsertMode((v) => !v)}
                                        >
                                          <MousePointerClick className="w-3.5 h-3.5" />
                                          {pdfInsertMode ? 'Cancelar clique' : 'Posicionar no clique'}
                                        </Button>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="secondary"
                                          className="gap-1.5 text-xs"
                                          onClick={() => handleAddPdfOverlayAt(1, 0.12, 0.18, 'Texto personalizado')}
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                          Caixa livre
                                        </Button>
                                      </div>

                                      {selectedOverlay ? (
                                        <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 space-y-3">
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="text-xs font-semibold text-primary">
                                              Campo Selecionado (Pág. {selectedOverlay.page})
                                            </span>
                                            <div className="flex items-center gap-1">
                                              <Button
                                                type="button"
                                                size="icon"
                                                variant="ghost"
                                                className="h-6 w-6"
                                                title="Duplicar campo"
                                                onClick={() => handleDuplicatePdfOverlay(selectedOverlay)}
                                              >
                                                <Copy className="w-3.5 h-3.5" />
                                              </Button>
                                              <Button
                                                type="button"
                                                size="icon"
                                                variant="ghost"
                                                className="h-6 w-6 text-destructive hover:text-destructive"
                                                title="Remover campo"
                                                onClick={() => handleDeletePdfOverlay(selectedOverlay.id)}
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </Button>
                                            </div>
                                          </div>

                                          <div className="space-y-1">
                                            <Label className="text-[11px]">Texto ou Variável (ex: {'{{cliente_nome}}'})</Label>
                                            <Textarea
                                              rows={2}
                                              value={selectedOverlay.text}
                                              onChange={(e) =>
                                                handleUpdatePdfOverlay(selectedOverlay.id, { text: e.target.value })
                                              }
                                              className="text-xs font-mono"
                                            />
                                          </div>

                                          <div className="grid grid-cols-3 gap-2">
                                            <div className="space-y-1">
                                              <Label className="text-[11px]">Tamanho (pt)</Label>
                                              <Input
                                                type="number"
                                                step="0.5"
                                                min={5}
                                                max={36}
                                                value={selectedOverlay.fontSize}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    fontSize: Math.max(5, Math.min(36, Number(e.target.value) || 10)),
                                                  })
                                                }
                                                className="h-7 text-xs font-mono"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[11px]">Fonte</Label>
                                              <Select
                                                value={selectedOverlay.fontFamily || 'default'}
                                                onValueChange={(v) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    fontFamily: v === 'default' ? undefined : (v as 'sans' | 'serif' | 'mono'),
                                                  })
                                                }
                                              >
                                                <SelectTrigger className="h-7 text-[11px] px-2">
                                                  <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="default">Padrão</SelectItem>
                                                  <SelectItem value="serif">Times</SelectItem>
                                                  <SelectItem value="sans">Arial</SelectItem>
                                                  <SelectItem value="mono">Courier</SelectItem>
                                                </SelectContent>
                                              </Select>
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[11px]">Negrito</Label>
                                              {(() => {
                                                const isFieldBold =
                                                  selectedOverlay.bold !== undefined
                                                    ? Boolean(selectedOverlay.bold)
                                                    : editingTemplate.pdfFontWeight === 'bold';
                                                return (
                                                  <Button
                                                    type="button"
                                                    size="sm"
                                                    variant={isFieldBold ? 'default' : 'outline'}
                                                    className="h-7 w-full text-xs gap-1"
                                                    onClick={() =>
                                                      handleUpdatePdfOverlay(selectedOverlay.id, {
                                                        bold: !isFieldBold,
                                                      })
                                                    }
                                                  >
                                                    <Bold className="w-3 h-3" />
                                                    {isFieldBold ? 'Negrito' : 'Normal'}
                                                  </Button>
                                                );
                                              })()}
                                            </div>
                                          </div>

                                          <div className="grid grid-cols-3 gap-2">
                                            <div className="space-y-1">
                                              <Label className="text-[11px]">Formato</Label>
                                              <Select
                                                value={selectedOverlay.textTransform || 'none'}
                                                onValueChange={(v) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    textTransform: v as 'none' | 'uppercase' | 'lowercase',
                                                  })
                                                }
                                              >
                                                <SelectTrigger className="h-7 text-[11px] px-2">
                                                  <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="none">Normal</SelectItem>
                                                  <SelectItem value="uppercase">MAIÚSCULAS</SelectItem>
                                                  <SelectItem value="lowercase">minúsculas</SelectItem>
                                                </SelectContent>
                                              </Select>
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[11px]">Espaç. letras</Label>
                                              <Input
                                                type="number"
                                                step="0.2"
                                                min={-2}
                                                max={8}
                                                value={selectedOverlay.letterSpacingPt ?? 0}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    letterSpacingPt: Number(e.target.value) || 0,
                                                  })
                                                }
                                                className="h-7 text-xs font-mono"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[11px]">Alt. linha</Label>
                                              <Input
                                                type="number"
                                                step="0.05"
                                                min={0.8}
                                                max={2.5}
                                                value={selectedOverlay.lineHeight ?? 1.18}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    lineHeight: Math.max(0.8, Math.min(2.5, Number(e.target.value) || 1.18)),
                                                  })
                                                }
                                                className="h-7 text-xs font-mono"
                                              />
                                            </div>
                                          </div>

                                          <div className="grid grid-cols-5 gap-1.5">
                                            <div className="space-y-1">
                                              <Label className="text-[10px]">Pos. X (%)</Label>
                                              <Input
                                                type="number"
                                                step="0.2"
                                                min={0}
                                                max={98}
                                                value={Number((selectedOverlay.xPct * 100).toFixed(2))}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    xPct: Math.max(0, Math.min(0.98, (Number(e.target.value) || 0) / 100)),
                                                  })
                                                }
                                                className="h-7 text-[11px] font-mono px-1.5"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[10px]">Pos. Y (%)</Label>
                                              <Input
                                                type="number"
                                                step="0.2"
                                                min={0}
                                                max={98}
                                                value={Number((selectedOverlay.yPct * 100).toFixed(2))}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    yPct: Math.max(0, Math.min(0.98, (Number(e.target.value) || 0) / 100)),
                                                  })
                                                }
                                                className="h-7 text-[11px] font-mono px-1.5"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[10px]">Larg. (%)</Label>
                                              <Input
                                                type="number"
                                                step="0.5"
                                                min={2}
                                                max={100}
                                                value={Number((selectedOverlay.widthPct * 100).toFixed(1))}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    widthPct: Math.max(0.02, Math.min(1, (Number(e.target.value) || 10) / 100)),
                                                  })
                                                }
                                                className="h-7 text-[11px] font-mono px-1.5"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[10px]">Alt. (%)</Label>
                                              <Input
                                                type="number"
                                                step="0.2"
                                                min={1}
                                                max={60}
                                                value={Number((selectedOverlay.heightPct * 100).toFixed(2))}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    heightPct: Math.max(0.01, Math.min(0.6, (Number(e.target.value) || 2) / 100)),
                                                  })
                                                }
                                                className="h-7 text-[11px] font-mono px-1.5"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <Label className="text-[10px]">Cor</Label>
                                              <Input
                                                type="color"
                                                value={selectedOverlay.color || '#000000'}
                                                onChange={(e) =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, { color: e.target.value })
                                                }
                                                className="h-7 p-0.5 cursor-pointer"
                                              />
                                            </div>
                                          </div>

                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="inline-flex items-center gap-1">
                                              <Button
                                                type="button"
                                                size="icon"
                                                variant={(selectedOverlay.align || 'left') === 'left' ? 'secondary' : 'ghost'}
                                                className="h-7 w-7"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, { align: 'left' })
                                                }
                                              >
                                                <AlignLeft className="w-3.5 h-3.5" />
                                              </Button>
                                              <Button
                                                type="button"
                                                size="icon"
                                                variant={selectedOverlay.align === 'center' ? 'secondary' : 'ghost'}
                                                className="h-7 w-7"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, { align: 'center' })
                                                }
                                              >
                                                <AlignCenter className="w-3.5 h-3.5" />
                                              </Button>
                                              <Button
                                                type="button"
                                                size="icon"
                                                variant={selectedOverlay.align === 'right' ? 'secondary' : 'ghost'}
                                                className="h-7 w-7"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, { align: 'right' })
                                                }
                                              >
                                                <AlignRight className="w-3.5 h-3.5" />
                                              </Button>
                                            </div>

                                            <Button
                                              type="button"
                                              size="sm"
                                              variant={selectedOverlay.maskBackground ? 'default' : 'outline'}
                                              className="h-7 text-[11px] gap-1"
                                              onClick={() =>
                                                handleUpdatePdfOverlay(selectedOverlay.id, {
                                                  maskBackground: !selectedOverlay.maskBackground,
                                                })
                                              }
                                              title="Desenha fundo branco sólido atrás do texto para cobrir e substituir um texto fixo do PDF"
                                            >
                                              <Eraser className="w-3 h-3" />
                                              {selectedOverlay.maskBackground ? 'Cobrindo fundo' : 'Cobrir texto original'}
                                            </Button>
                                          </div>
                                          {/\{\{\s*(cliente_cpf|cpf|cliente_documento)\s*\}\}/i.test(selectedOverlay.text || '') && (
                                            <div className="rounded-md bg-background/80 border border-primary/30 px-2.5 py-1.5 text-[10px] text-muted-foreground space-y-1">
                                              <div className="font-semibold text-foreground">
                                                Espaço marcado para CPF / CNPJ ({Number((selectedOverlay.widthPct * 100).toFixed(1))}%)
                                              </div>
                                              <p>
                                                Arraste a alça direita da caixa azul no PDF ou ajuste <strong>Larg. (%)</strong> acima para delimitar o espaço. O texto fica centralizado automaticamente e reduz a fonte se for CNPJ.
                                              </p>
                                              {selectedOverlay.align !== 'center' && (
                                                <Button
                                                  type="button"
                                                  size="sm"
                                                  variant="secondary"
                                                  className="h-6 text-[10px] px-2"
                                                  onClick={() =>
                                                    handleUpdatePdfOverlay(selectedOverlay.id, { align: 'center' })
                                                  }
                                                >
                                                  Centralizar CPF/CNPJ no Espaço
                                                </Button>
                                              )}
                                            </div>
                                          )}
                                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t">
                                            <span className="text-[11px] text-muted-foreground">Mover posição:</span>
                                            <div className="inline-flex items-center gap-1">
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-6 px-2 text-xs"
                                                title="Mover para esquerda"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    xPct: Math.max(0, selectedOverlay.xPct - 0.005),
                                                  })
                                                }
                                              >
                                                ←
                                              </Button>
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-6 px-2 text-xs"
                                                title="Mover para cima"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    yPct: Math.max(0, selectedOverlay.yPct - 0.003),
                                                  })
                                                }
                                              >
                                                ↑
                                              </Button>
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-6 px-2 text-xs"
                                                title="Mover para baixo"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    yPct: Math.min(1 - selectedOverlay.heightPct, selectedOverlay.yPct + 0.003),
                                                  })
                                                }
                                              >
                                                ↓
                                              </Button>
                                              <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-6 px-2 text-xs"
                                                title="Mover para direita"
                                                onClick={() =>
                                                  handleUpdatePdfOverlay(selectedOverlay.id, {
                                                    xPct: Math.min(1 - selectedOverlay.widthPct, selectedOverlay.xPct + 0.005),
                                                  })
                                                }
                                              >
                                                →
                                              </Button>
                                            </div>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                                          Clique em uma variável acima e clique no PDF para posicionar um novo campo, ou clique em um campo já posicionado para editar/arrastar.
                                        </div>
                                      )}

                                      <div className="space-y-1.5">
                                        <Label className="text-xs font-semibold">
                                          Campos posicionados ({pdfOverlays.length})
                                        </Label>
                                        <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
                                          {pdfOverlays.length === 0 ? (
                                            <p className="text-[11px] text-muted-foreground italic">
                                              Nenhum campo posicionado ainda.
                                            </p>
                                          ) : (
                                            pdfOverlays.map((ov, idx) => {
                                              const isOvBold =
                                                ov.bold !== undefined
                                                  ? Boolean(ov.bold)
                                                  : editingTemplate.pdfFontWeight === 'bold';
                                              return (
                                                <div
                                                  key={ov.id}
                                                  onClick={() => setSelectedPdfOverlayId(ov.id)}
                                                  className={`rounded-md border px-2.5 py-1.5 cursor-pointer flex items-center justify-between gap-2 text-xs transition-colors ${
                                                    ov.id === selectedPdfOverlayId
                                                      ? 'border-primary bg-primary/5'
                                                      : 'border-border hover:bg-muted/50'
                                                  }`}
                                                >
                                                  <div className="min-w-0 flex-1">
                                                    <span className={`font-mono text-[11px] truncate block ${isOvBold ? 'font-bold' : 'font-normal'}`}>
                                                      #{idx + 1} (P{ov.page}) {ov.text || '(vazio)'}
                                                    </span>
                                                  </div>
                                                  <div className="flex items-center gap-1 shrink-0">
                                                    <Button
                                                      type="button"
                                                      size="icon"
                                                      variant={isOvBold ? 'default' : 'outline'}
                                                      className="h-6 w-6 text-[10px] font-bold"
                                                      title={isOvBold ? 'Desativar Negrito neste campo' : 'Ativar Negrito neste campo'}
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleUpdatePdfOverlay(ov.id, { bold: !isOvBold });
                                                      }}
                                                    >
                                                      B
                                                    </Button>
                                                    <Button
                                                      type="button"
                                                      size="icon"
                                                      variant="ghost"
                                                      className="h-6 w-6 text-destructive hover:text-destructive"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleDeletePdfOverlay(ov.id);
                                                      }}
                                                    >
                                                      <Trash2 className="w-3 h-3" />
                                                    </Button>
                                                  </div>
                                                </div>
                                              );
                                            })
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                  {/* Prévia em tempo real do PDF */}
                                  <div className="xl:col-span-7 space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <Label className="text-xs font-semibold">
                                        {pdfEditorMode === 'blocks'
                                          ? 'Renderização em Tempo Real do PDF Modificado (100% Fiel)'
                                          : 'Editor Visual em Tempo Real (Arraste, redimensione ou use as setas)'}
                                      </Label>
                                      {pdfEditorMode === 'overlays' && (
                                        <div className="inline-flex items-center gap-1">
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant={pdfEditorShowFilled ? 'secondary' : 'ghost'}
                                            className="h-6 px-2 text-[11px]"
                                            onClick={() => setPdfEditorShowFilled(true)}
                                          >
                                            Prévia Preenchida
                                          </Button>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant={!pdfEditorShowFilled ? 'secondary' : 'ghost'}
                                            className="h-6 px-2 text-[11px]"
                                            onClick={() => setPdfEditorShowFilled(false)}
                                          >
                                            PDF Original
                                          </Button>
                                        </div>
                                      )}
                                    </div>
                                    {pdfEditorMode === 'cells' ? (
                                      <PdfLivePreviewFrame
                                        blob={editorPdfBlob}
                                        loading={isRenderingEditorPdf}
                                        cellEditMode
                                        recipientGrid={editingTemplate.pdfRecipientGrid}
                                        selectedCellId={selectedCellId}
                                        onSelectCell={setSelectedCellId}
                                        onResizeCellWidth={handleUpdateCellWidthPct}
                                        heightClassName="h-[620px]"
                                      />
                                    ) : pdfEditorMode === 'blocks' ? (
                                      <PdfLivePreviewFrame
                                        blob={editorPdfBlob}
                                        loading={isRenderingEditorPdf}
                                        heightClassName="h-[620px]"
                                      />
                                    ) : (
                                      <PdfLivePreviewFrame
                                        blob={pdfEditorShowFilled ? editorPdfBlob : editorPdfOriginalBlob}
                                        loading={pdfEditorShowFilled && isRenderingEditorPdf}
                                        editable
                                        transparentBoxes={pdfEditorShowFilled}
                                        overlays={pdfOverlays}
                                        selectedOverlayId={selectedPdfOverlayId}
                                        insertMode={pdfInsertMode}
                                        onSelectOverlay={setSelectedPdfOverlayId}
                                        onAddOverlayAt={(page, xPct, yPct) => handleAddPdfOverlayAt(page, xPct, yPct)}
                                        onUpdateOverlay={handleUpdatePdfOverlay}
                                        onDeleteOverlay={handleDeletePdfOverlay}
                                        heightClassName="h-[620px]"
                                      />
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    ) : editingTemplate.kind === 'docx' ? (
                      <div className="space-y-4">
                        <div className="rounded-lg border bg-blue-500/5 border-blue-500/30 p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold flex items-center gap-2">
                              <FileText className="w-4 h-4 text-blue-600" />
                              {editingTemplate.docxFileName || `${editingTemplate.name}.docx`}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Tamanho: {formatFileSize(editingTemplate.docxFileSize)} • Formatação Word preservada 100%
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5 text-xs"
                              onClick={() => handleDownloadOriginalDocx(editingTemplate)}
                            >
                              <Download className="w-3.5 h-3.5" />
                              Baixar Original
                            </Button>
                            <Button
                              size="sm"
                              className="gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                              onClick={() => pdfReplaceInputRef.current?.click()}
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Trocar por PDF (.pdf)
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              className="gap-1.5 text-xs"
                              onClick={() => docxReplaceInputRef.current?.click()}
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Substituir .docx
                            </Button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">Variáveis detectadas neste arquivo Word</Label>
                          {editingTemplate.detectedVariables && editingTemplate.detectedVariables.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {editingTemplate.detectedVariables.map((v) => (
                                <Badge key={v} variant="secondary" className="font-mono text-[11px]">
                                  {v}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground bg-muted/50 rounded-md p-3">
                              Nenhuma variável <code>{'{{...}}'}</code> encontrada neste arquivo ainda. Para preencher campos automaticamente, abra o arquivo no Word, escreva as variáveis abaixo onde deseja que os dados apareçam (ex.: <code>{'{{cliente_nome}}'}</code>, <code>{'{{cliente_documento}}'}</code>, <code>{'{{valor_total}}'}</code>) e clique em <strong>Substituir .docx</strong>. Você também pode criar qualquer variável própria como <code>{'{{vendedor}}'}</code> que o sistema cria o campo na hora!
                            </p>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">
                            Variáveis padrão (clique em um bloco de texto abaixo e depois clique na variável para inserir ao vivo)
                          </Label>
                          <div className="flex flex-wrap gap-1.5">
                            {COUNTER_RECEIPT_VARIABLES.map((v) => (
                              <Button
                                key={v.token}
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-[11px] font-mono px-2"
                                onClick={() => handleInsertVariable(v.token)}
                                title={`Inserir ${v.token}`}
                              >
                                {v.token}
                              </Button>
                            ))}
                          </div>
                        </div>

                        {/* Editor interno ao vivo + Renderização em tempo real do Word */}
                        {editorDocxMissing ? (
                          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-xs text-destructive flex flex-wrap items-center justify-between gap-2">
                            <span>Arquivo Word não encontrado neste navegador. Clique em Substituir .docx para recarregar o arquivo.</span>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => docxReplaceInputRef.current?.click()}
                              className="gap-1.5 text-xs"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Reimportar .docx
                            </Button>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 pt-1">
                            {/* Lista de blocos/células editáveis do Word */}
                            <div className="xl:col-span-5 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <Label className="text-xs font-semibold">
                                  Textos e Células do Word ({docxBlocks.length})
                                </Label>
                                {focusedDocxBlockKey && (
                                  <Badge variant="outline" className="text-[10px]">
                                    Editando campo
                                  </Badge>
                                )}
                              </div>
                              <div className="relative">
                                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                                <Input
                                  value={docxBlockSearch}
                                  onChange={(e) => setDocxBlockSearch(e.target.value)}
                                  placeholder="Filtrar texto no documento..."
                                  className="pl-8 h-8 text-xs"
                                />
                              </div>
                              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                                {docxBlocks
                                  .filter((b) => {
                                    const q = docxBlockSearch.trim().toLowerCase();
                                    if (!q) return true;
                                    const val = (docxBlockEdits[b.blockKey] ?? b.text).toLowerCase();
                                    return val.includes(q) || b.text.toLowerCase().includes(q);
                                  })
                                  .map((b, idx) => {
                                    const val = docxBlockEdits[b.blockKey] ?? b.text;
                                    const isFocused = focusedDocxBlockKey === b.blockKey;
                                    const isMultiline = val.length > 70;
                                    return (
                                      <div
                                        key={b.blockKey}
                                        className={`rounded-md border p-2 space-y-1 transition-colors ${
                                          isFocused ? 'border-primary bg-primary/5' : 'border-border bg-background'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                                          <span>Bloco #{idx + 1}</span>
                                          {val.includes('{{') && (
                                            <Badge variant="secondary" className="text-[9px] h-4 px-1.5">
                                              Com variável
                                            </Badge>
                                          )}
                                        </div>
                                        {isMultiline ? (
                                          <Textarea
                                            rows={3}
                                            value={val}
                                            onFocus={() => setFocusedDocxBlockKey(b.blockKey)}
                                            onChange={(e) => handleEditDocxBlock(b.blockKey, e.target.value)}
                                            className="text-xs leading-snug"
                                          />
                                        ) : (
                                          <Input
                                            value={val}
                                            onFocus={() => setFocusedDocxBlockKey(b.blockKey)}
                                            onChange={(e) => handleEditDocxBlock(b.blockKey, e.target.value)}
                                            className="h-8 text-xs"
                                          />
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>
                            </div>

                            {/* Renderização em tempo real do documento Word */}
                            <div className="xl:col-span-7 space-y-2">
                              <Label className="text-xs font-semibold">
                                Renderização em Tempo Real (Formato Original Isolado do Word)
                              </Label>
                              <DocxLivePreviewFrame
                                blob={editorDocxBlob}
                                loading={isRenderingEditorDocx}
                                heightClassName="h-[580px]"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="rounded-lg border border-dashed border-emerald-500/40 bg-emerald-500/5 p-3.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                              <FileUp className="w-4 h-4 text-emerald-600" />
                              Usar um arquivo pronto (PDF Direto ou Word .docx) neste modelo
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              Recomendado: anexe seu <strong>PDF pronto (.pdf)</strong> para manter 100% das linhas, bordas e layout sem conversão.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              className="gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                              onClick={() => pdfReplaceInputRef.current?.click()}
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Anexar PDF (.pdf)
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="gap-1.5 text-xs border-blue-500/40 text-blue-700 dark:text-blue-400 hover:bg-blue-500/10"
                              onClick={() => docxReplaceInputRef.current?.click()}
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Anexar Word (.docx)
                            </Button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">Variáveis Dinâmicas (clique para inserir)</Label>
                          <div className="flex flex-wrap gap-1.5">
                            {COUNTER_RECEIPT_VARIABLES.map((v) => (
                              <Button
                                key={v.token}
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-[11px] font-mono px-2"
                                onClick={() => handleInsertVariable(v.token)}
                              >
                                {v.label}
                              </Button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">Corpo do Documento</Label>
                          <Textarea
                            rows={14}
                            className="font-mono text-xs leading-relaxed"
                            value={editingTemplate.body}
                            onChange={(e) => handleUpdateEditingTemplate({ body: e.target.value })}
                          />
                        </div>
                      </>
                    )}

                    <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Salvo automaticamente neste navegador
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSelectedTemplateId(editingTemplate.id);
                          setActiveTab('emitir');
                        }}
                      >
                        Usar este modelo agora
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* =============================================================== */}
        {/* ABA 3: HISTÓRICO DE RECIBOS EMITIDOS                            */}
        {/* =============================================================== */}
        <TabsContent value="historico" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Histórico de Recibos Emitidos</CardTitle>
                  <CardDescription>
                    Consulte ou baixe novamente os recibos de balcão gerados.
                  </CardDescription>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                  <Input
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Buscar por nº, cliente, CPF ou moto..."
                    className="pl-8 h-9"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {filteredHistory.length === 0 ? (
                <div className="text-center py-10 text-sm text-muted-foreground">
                  Nenhum recibo de balcão emitido ainda.
                </div>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Nº Interno</TableHead>
                        <TableHead>Data</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Item</TableHead>
                        <TableHead className="text-right">Valor Total</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredHistory.map((item) => (
                        <TableRow key={item.receiptNumber}>
                          <TableCell className="font-mono font-medium text-xs">
                            {item.receiptNumber}
                          </TableCell>
                          <TableCell className="text-xs">{item.issueDate}</TableCell>
                          <TableCell>
                            <div className="text-xs font-medium">{item.customerName}</div>
                            <div className="text-[11px] text-muted-foreground">{item.customerDocument || '—'}</div>
                          </TableCell>
                          <TableCell className="text-xs max-w-[240px] truncate">
                            {item.productDescription}
                          </TableCell>
                          <TableCell className="text-right font-semibold text-xs">
                            R$ {formatBRL(item.totalValue)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-7 gap-1 text-xs"
                                onClick={() => handleCloneHistoryToEdit(item)}
                                title="Carregar informações desta nota para editar e emitir com novo código"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Editar (Novo Cód.)
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 text-xs"
                                onClick={() => generateCounterReceiptPdf(item)}
                              >
                                <Download className="w-3.5 h-3.5" />
                                PDF
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-destructive hover:text-destructive"
                                onClick={() =>
                                  setHistory((prev) =>
                                    prev.filter((r) => r.receiptNumber !== item.receiptNumber)
                                  )
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="solicitacoes" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Inbox className="w-4 h-4 text-primary" />
                    Fichas de Faturamento Recebidas
                  </CardTitle>
                  <CardDescription>
                    Dados enviados pelo link exclusivo (<span className="font-mono text-xs">/faturamento/{exclusiveAccessToken}</span>). Confira e finalize a emissão.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-xs"
                    onClick={handleCopyExclusiveLink}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Copiar Link Exclusivo
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-xs text-amber-700 dark:text-amber-400 border-amber-500/40"
                    onClick={handleRotateExclusiveToken}
                    title="Gera uma nova chave exclusiva e invalida o link anterior"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Renovar Chave
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-xs"
                    disabled={isLoadingRequests}
                    onClick={() => void fetchPublicRequests()}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingRequests ? 'animate-spin' : ''}`} />
                    Atualizar
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {publicRequests.length === 0 ? (
                <div className="text-center py-10 text-sm text-muted-foreground space-y-2">
                  <p>Nenhuma ficha recebida pelo link exclusivo ainda.</p>
                  <p className="text-xs">
                    Compartilhe o link exclusivo gerado acima para que preencham e enviem para você conferir.
                  </p>
                </div>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Data/Hora</TableHead>
                        <TableHead>Solicitante</TableHead>
                        <TableHead>Cliente / CPF-CNPJ</TableHead>
                        <TableHead>Produto</TableHead>
                        <TableHead className="text-right">Valor</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {publicRequests.map((req) => (
                        <TableRow key={req.id}>
                          <TableCell className="text-xs font-mono whitespace-nowrap">
                            {new Date(req.created_at).toLocaleString('pt-BR', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </TableCell>
                          <TableCell className="text-xs font-medium">
                            {req.requester_name || '—'}
                            {req.store_name && (
                              <div className="text-[10px] text-muted-foreground truncate max-w-[140px]">
                                {req.store_name}
                              </div>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="text-xs font-semibold">{req.customer_name}</div>
                            <div className="text-[11px] font-mono text-muted-foreground">
                              {req.customer_document || '—'}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs max-w-[220px] truncate">
                            {req.product_description}
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold whitespace-nowrap">
                            R$ {formatBRL((Number(req.unit_value) || 0) * (Number(req.quantity) || 1))}
                          </TableCell>
                          <TableCell>
                            {req.status === 'emitida' ? (
                              <Badge className="bg-emerald-600 text-white text-[10px]">
                                Emitida {req.emitted_receipt_number ? `(${req.emitted_receipt_number})` : ''}
                              </Badge>
                            ) : req.status === 'em_revisao' ? (
                              <Badge variant="secondary" className="text-[10px]">
                                Em Revisão
                              </Badge>
                            ) : (
                              <Badge className="bg-amber-500 text-white text-[10px]">Pendente</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                size="sm"
                                className="h-7 gap-1 text-xs"
                                onClick={() => void handleLoadPublicRequest(req)}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Conferir &amp; Emitir
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-destructive hover:text-destructive"
                                onClick={() => void handleDeletePublicRequest(req.id)}
                                title="Excluir solicitação"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
