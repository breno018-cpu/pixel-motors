import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Trash2,
  ExternalLink,
  Eye,
  Download,
  Plus,
  FileText,
  CheckCircle2,
  Loader2,
  ZoomIn,
  ZoomOut,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  X,
  FileImage,
  Paperclip,
  Maximize2,
  Move,
  Sparkles,
  AlertTriangle,
  Pencil,
  Check,
  ScanLine,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useConfirm } from '@/contexts/ConfirmationContext';
import { supabase } from '@/integrations/supabase/client';
import {
  extractReceiptDataFromFile,
  extractReceiptDataFromUrl,
  reconcileSaleReceipts,
  RECEIPT_METHOD_LABELS,
  type ReceiptPaymentMethod,
  type SalePaymentBreakdown,
} from '@/lib/receiptOcrParser';

export type { SalePaymentBreakdown, ReceiptPaymentMethod };

export interface PaymentReceipt {
  id: string;
  name: string;
  url: string;
  uploaded_at: string;
  size?: number;
  type?: string;
  storagePath?: string;
  detected_amount?: number | null;
  detected_method?: ReceiptPaymentMethod;
  detected_confidence?: 'high' | 'medium' | 'low' | 'manual';
  ocr_status?: 'pending' | 'reading' | 'done' | 'failed';
  ocr_excerpt?: string;
}

const STORAGE_RECEIPTS_PREFIX = 'dealflow_sale_receipts_';
const RECEIPTS_BUCKET = 'contract-assets';

function isValidReceiptUrl(url?: string): boolean {
  if (!url) return false;
  return (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('data:') ||
    url.startsWith('blob:') ||
    url.startsWith('/')
  );
}

function getStoragePublicUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:')) {
    return path;
  }
  const { data } = supabase.storage.from(RECEIPTS_BUCKET).getPublicUrl(path);
  return data?.publicUrl || path;
}

function inferMimeType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

function mergeReceiptsLists(...lists: PaymentReceipt[][]): PaymentReceipt[] {
  const byKey = new Map<string, PaymentReceipt>();
  for (const list of lists) {
    for (const item of list || []) {
      if (!item || !isValidReceiptUrl(item.url)) continue;
      // Deduplica por storagePath, URL (quando http), ou nome+tamanho
      const key =
        item.storagePath ||
        (item.url.startsWith('http') ? item.url : `${item.name}::${item.size || item.id}`);
      const existing = byKey.get(key);
      // Prefere URL pública HTTP do Supabase Storage sobre base64 local, mas preserva metadados de OCR
      if (!existing) {
        byKey.set(key, item);
      } else {
        const preferItemUrl = !existing.url.startsWith('http') && item.url.startsWith('http');
        const primary = preferItemUrl ? item : existing;
        const secondary = preferItemUrl ? existing : item;
        byKey.set(key, {
          ...secondary,
          ...primary,
          detected_amount:
            primary.detected_amount !== undefined && primary.detected_amount !== null
              ? primary.detected_amount
              : secondary.detected_amount,
          detected_method: primary.detected_method || secondary.detected_method,
          detected_confidence: primary.detected_confidence || secondary.detected_confidence,
          ocr_status: primary.ocr_status || secondary.ocr_status,
          ocr_excerpt: primary.ocr_excerpt || secondary.ocr_excerpt,
        });
      }
    }
  }
  return Array.from(byKey.values()).sort(
    (a, b) => new Date(b.uploaded_at || 0).getTime() - new Date(a.uploaded_at || 0).getTime()
  );
}

function extractReceiptsFromContractRow(row: {
  id: string;
  external_data?: unknown;
  evidence_paths?: string[] | null;
}): PaymentReceipt[] {
  const found: PaymentReceipt[] = [];
  const ext = (row.external_data || {}) as Record<string, unknown>;
  if (Array.isArray(ext.receipts)) {
    for (const r of ext.receipts as PaymentReceipt[]) {
      if (r && isValidReceiptUrl(r.url)) {
        found.push(r);
      }
    }
  }
  if (Array.isArray(row.evidence_paths)) {
    for (const rawPath of row.evidence_paths) {
      if (!rawPath || typeof rawPath !== 'string') continue;
      const cleanName = rawPath.split('/').pop() || 'comprovante';
      const url = getStoragePublicUrl(rawPath);
      found.push({
        id: `ev-${rawPath}`,
        name: cleanName,
        url,
        uploaded_at: new Date().toISOString(),
        type: inferMimeType(cleanName),
        storagePath: rawPath.startsWith('http') ? undefined : rawPath,
      });
    }
  }
  return found;
}

export function getSaleReceipts(saleId: string): PaymentReceipt[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_RECEIPTS_PREFIX}${saleId}`);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error('Erro ao ler comprovantes:', e);
  }
  return [];
}

export function saveSaleReceipts(saleId: string, receipts: PaymentReceipt[]): void {
  try {
    localStorage.setItem(`${STORAGE_RECEIPTS_PREFIX}${saleId}`, JSON.stringify(receipts));
  } catch (e) {
    console.error('Erro ao salvar comprovantes:', e);
  }
}

/**
 * Busca todos os comprovantes de uma venda específica direto da nuvem (Supabase DB + Storage)
 * e mescla com o cache local, garantindo que qualquer comprovante anexado por qualquer vendedor
 * apareça imediatamente em qualquer dispositivo.
 */
export async function fetchSaleReceiptsFromCloud(saleId: string): Promise<PaymentReceipt[]> {
  const local = getSaleReceipts(saleId);
  if (!saleId || saleId.startsWith('sale-temp-')) return local;

  const dbReceipts: PaymentReceipt[] = [];
  const storageReceipts: PaymentReceipt[] = [];

  await Promise.all([
    // 1. Lê external_data.receipts e evidence_paths da tabela contracts
    (async () => {
      try {
        const { data } = await supabase
          .from('contracts')
          .select('id, external_data, evidence_paths')
          .eq('id', saleId)
          .maybeSingle();
        if (data) {
          dbReceipts.push(...extractReceiptsFromContractRow(data as never));
        }
      } catch (err) {
        console.warn('[Receipts] Erro ao consultar contracts:', err);
      }
    })(),
    // 2. Lista arquivos já enviados no bucket contract-assets/receipts/ com prefixo da venda
    (async () => {
      try {
        const { data: files } = await supabase.storage
          .from(RECEIPTS_BUCKET)
          .list('receipts', { limit: 200, search: saleId });
        if (Array.isArray(files)) {
          for (const f of files) {
            if (!f.name || !f.name.startsWith(`${saleId}_`)) continue;
            const path = `receipts/${f.name}`;
            const displayName = f.name.replace(new RegExp(`^${saleId}_\\d+_`), '') || f.name;
            storageReceipts.push({
              id: `st-${f.name}`,
              name: displayName,
              url: getStoragePublicUrl(path),
              uploaded_at: f.created_at || f.updated_at || new Date().toISOString(),
              size: (f.metadata as { size?: number } | null)?.size,
              type: (f.metadata as { mimetype?: string } | null)?.mimetype || inferMimeType(displayName),
              storagePath: path,
            });
          }
        }
      } catch (err) {
        console.warn('[Receipts] Erro ao listar Storage:', err);
      }
    })(),
  ]);

  const merged = mergeReceiptsLists(storageReceipts, dbReceipts, local);
  saveSaleReceipts(saleId, merged);
  return merged;
}

/**
 * Busca em lote os comprovantes de TODAS as vendas direto do Supabase (DB + Storage)
 * para uso na Auditoria de Comprovantes do Painel do Dono e na listagem de Vendas.
 */
export async function fetchAllCloudReceiptsMap(): Promise<Record<string, PaymentReceipt[]>> {
  const bySale: Record<string, PaymentReceipt[]> = {};

  const addForSale = (saleId: string, items: PaymentReceipt[]) => {
    if (!saleId || items.length === 0) return;
    bySale[saleId] = mergeReceiptsLists(bySale[saleId] || [], items);
  };

  await Promise.all([
    // 1. Todos os contratos que tenham comprovantes em external_data ou evidence_paths
    (async () => {
      try {
        const { data } = await supabase
          .from('contracts')
          .select('id, external_data, evidence_paths')
          .limit(1000);
        if (Array.isArray(data)) {
          for (const row of data) {
            const items = extractReceiptsFromContractRow(row as never);
            if (items.length > 0) addForSale(row.id, items);
          }
        }
      } catch (err) {
        console.warn('[Receipts] Erro ao carregar comprovantes em lote do DB:', err);
      }
    })(),
    // 2. Todos os arquivos na pasta receipts/ do Supabase Storage
    (async () => {
      try {
        const { data: files } = await supabase.storage
          .from(RECEIPTS_BUCKET)
          .list('receipts', { limit: 1000, sortBy: { column: 'created_at', order: 'desc' } });
        if (Array.isArray(files)) {
          for (const f of files) {
            if (!f.name || f.name === '.emptyFolderPlaceholder') continue;
            // Formato salvo: `${saleId}_${timestamp}_${filename}`
            const match = f.name.match(/^(.+?)_(\d{10,})_(.+)$/);
            if (!match) continue;
            const [, saleId, , cleanName] = match;
            const path = `receipts/${f.name}`;
            addForSale(saleId, [
              {
                id: `st-${f.name}`,
                name: cleanName || f.name,
                url: getStoragePublicUrl(path),
                uploaded_at: f.created_at || f.updated_at || new Date().toISOString(),
                size: (f.metadata as { size?: number } | null)?.size,
                type: (f.metadata as { mimetype?: string } | null)?.mimetype || inferMimeType(cleanName),
                storagePath: path,
              },
            ]);
          }
        }
      } catch (err) {
        console.warn('[Receipts] Erro ao listar pasta receipts/ no Storage:', err);
      }
    })(),
  ]);

  // Mescla com localStorage e atualiza o cache local de cada venda encontrada
  for (const [saleId, cloudItems] of Object.entries(bySale)) {
    const merged = mergeReceiptsLists(cloudItems, getSaleReceipts(saleId));
    bySale[saleId] = merged;
    saveSaleReceipts(saleId, merged);
  }

  return bySale;
}

export async function addReceiptFileToSale(saleId: string, file: File): Promise<PaymentReceipt> {
  const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const storagePath = `receipts/${saleId}_${Date.now()}_${safeName}`;
  let finalUrl = '';
  let uploadedToStorage = false;

  try {
    const { error } = await supabase.storage
      .from(RECEIPTS_BUCKET)
      .upload(storagePath, file, { upsert: true, contentType: file.type || undefined });
    if (!error) {
      finalUrl = getStoragePublicUrl(storagePath);
      uploadedToStorage = true;
    }
  } catch {
    // fallback base64 abaixo se offline
  }

  if (!finalUrl) {
    finalUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });
  }

  const newReceipt: PaymentReceipt = {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: file.name,
    url: finalUrl,
    uploaded_at: new Date().toISOString(),
    size: file.size,
    type: file.type || inferMimeType(file.name),
    storagePath: uploadedToStorage ? storagePath : undefined,
  };

  const current = getSaleReceipts(saleId);
  const updated = mergeReceiptsLists([newReceipt], current);
  saveSaleReceipts(saleId, updated);
  return newReceipt;
}

interface ReceiptAttachmentManagerProps {
  saleId: string;
  saleTitle?: string;
  readOnly?: boolean;
  paymentBreakdown?: SalePaymentBreakdown;
  onReceiptsChange?: (receipts: PaymentReceipt[]) => void;
}

const formatBRL = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);

export function ReceiptAttachmentManager({
  saleId,
  saleTitle,
  readOnly = false,
  paymentBreakdown,
  onReceiptsChange,
}: ReceiptAttachmentManagerProps) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [receipts, setReceipts] = useState<PaymentReceipt[]>(() => getSaleReceipts(saleId));
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isScanningAll, setIsScanningAll] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [editingReceiptId, setEditingReceiptId] = useState<string | null>(null);
  const [editAmountStr, setEditAmountStr] = useState('');
  const [editMethod, setEditMethod] = useState<ReceiptPaymentMethod>('pix');
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const persistReceiptsToCloud = useCallback(
    async (updated: PaymentReceipt[]) => {
      saveSaleReceipts(saleId, updated);
      onReceiptsChange?.(updated);
      if (!saleId || saleId.startsWith('sale-temp-')) return;
      try {
        const { data: contract } = await supabase
          .from('contracts')
          .select('external_data')
          .eq('id', saleId)
          .maybeSingle();

        if (contract) {
          const ext = (contract.external_data as Record<string, unknown>) || {};
          await supabase
            .from('contracts')
            .update({
              external_data: {
                ...ext,
                receipts: updated,
              },
            } as never)
            .eq('id', saleId);
        }
      } catch (e) {
        console.warn('Erro ao sincronizar comprovantes no Supabase:', e);
      }
    },
    [saleId, onReceiptsChange]
  );

  const reconciliation = useMemo(() => {
    if (!paymentBreakdown) return null;
    return reconcileSaleReceipts(paymentBreakdown, receipts);
  }, [paymentBreakdown, receipts]);

  // Sincroniza comprovantes da nuvem (Supabase DB + Storage) ao abrir ou trocar de venda
  useEffect(() => {
    let cancelled = false;
    setReceipts(getSaleReceipts(saleId));
    if (!saleId || saleId.startsWith('sale-temp-')) return;

    setIsLoadingCloud(true);
    fetchSaleReceiptsFromCloud(saleId)
      .then((cloudReceipts) => {
        if (cancelled) return;
        setReceipts(cloudReceipts);
        onReceiptsChange?.(cloudReceipts);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCloud(false);
      });

    return () => {
      cancelled = true;
    };
  }, [saleId]);

  // Lightbox State (Zoom + Pan + Pinch + Rotação)
  const [activeLightboxIndex, setActiveLightboxIndex] = useState<number | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [rotationDegrees, setRotationDegrees] = useState<number>(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef<number>(1);
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
    pan: { x: number; y: number };
    midX: number;
    midY: number;
  } | null>(null);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    panX: number;
    panY: number;
  } | null>(null);

  useEffect(() => {
    zoomRef.current = zoomLevel;
  }, [zoomLevel]);

  useEffect(() => {
    panRef.current = panOffset;
  }, [panOffset]);

  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 6;

  const activeReceipt = activeLightboxIndex !== null ? receipts[activeLightboxIndex] : null;
  const isActivePdf = Boolean(
    activeReceipt &&
      (activeReceipt.type?.includes('pdf') || activeReceipt.name.toLowerCase().endsWith('.pdf'))
  );

  const resetLightboxView = useCallback(() => {
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setRotationDegrees(0);
    setIsPanning(false);
    activePointersRef.current.clear();
    dragStartRef.current = null;
    pinchStartRef.current = null;
  }, []);

  const applyZoomAtPoint = useCallback((nextZoomRaw: number, clientX?: number, clientY?: number) => {
    const prevZoom = zoomRef.current;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(nextZoomRaw.toFixed(3))));
    if (nextZoom === prevZoom) return;

    if (nextZoom <= 1) {
      setZoomLevel(nextZoom);
      setPanOffset({ x: 0, y: 0 });
      return;
    }

    const stage = stageRef.current;
    if (stage && clientX !== undefined && clientY !== undefined) {
      const rect = stage.getBoundingClientRect();
      const mx = clientX - (rect.left + rect.width / 2);
      const my = clientY - (rect.top + rect.height / 2);
      const scaleRatio = nextZoom / prevZoom;
      const prevPan = panRef.current;
      setPanOffset({
        x: mx - (mx - prevPan.x) * scaleRatio,
        y: my - (my - prevPan.y) * scaleRatio,
      });
    } else {
      const scaleRatio = nextZoom / prevZoom;
      const prevPan = panRef.current;
      setPanOffset({
        x: prevPan.x * scaleRatio,
        y: prevPan.y * scaleRatio,
      });
    }

    setZoomLevel(nextZoom);
  }, []);

  // Processamento de lista de arquivos com leitura automática OCR/PDF
  const processFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setIsUploading(true);

    const newItems: PaymentReceipt[] = [];
    let detectedSummaryParts: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        // Executa upload e leitura OCR/PDF em paralelo para máxima agilidade
        const [item, ocrResult] = await Promise.all([
          addReceiptFileToSale(saleId, file),
          extractReceiptDataFromFile(file),
        ]);

        const enriched: PaymentReceipt = {
          ...item,
          detected_amount: ocrResult.amount,
          detected_method: ocrResult.method,
          detected_confidence: ocrResult.confidence,
          ocr_status: 'done',
          ocr_excerpt: ocrResult.rawExcerpt || undefined,
        };
        newItems.push(enriched);

        if (ocrResult.amount) {
          detectedSummaryParts.push(
            `${formatBRL(ocrResult.amount)} (${RECEIPT_METHOD_LABELS[ocrResult.method]})`
          );
        }
      } catch (err) {
        console.error('Erro ao processar comprovante:', err);
      }
    }

    const updated = mergeReceiptsLists(newItems, receipts);
    setReceipts(updated);
    await persistReceiptsToCloud(updated);

    toast({
      title: `${newItems.length} comprovante(s) anexado(s)!`,
      description:
        detectedSummaryParts.length > 0
          ? `Leitura automática: ${detectedSummaryParts.join(' • ')}`
          : 'Salvo na nuvem. Você pode informar ou revisar o valor manualmente no card.',
    });

    setIsUploading(false);
  };

  // Lê (OCR/PDF) um comprovante já salvo na nuvem
  const handleScanReceipt = async (rec: PaymentReceipt) => {
    setScanningId(rec.id);
    try {
      const ocrResult = await extractReceiptDataFromUrl(rec.url, rec.name, rec.type);
      const updated = receipts.map((r) =>
        r.id === rec.id
          ? {
              ...r,
              detected_amount: ocrResult.amount,
              detected_method: ocrResult.method,
              detected_confidence: ocrResult.confidence,
              ocr_status: 'done' as const,
              ocr_excerpt: ocrResult.rawExcerpt || undefined,
            }
          : r
      );
      setReceipts(updated);
      await persistReceiptsToCloud(updated);

      if (ocrResult.amount) {
        toast({
          title: 'Valor identificado automaticamente!',
          description: `${formatBRL(ocrResult.amount)} • ${RECEIPT_METHOD_LABELS[ocrResult.method]}`,
        });
      } else {
        toast({
          title: 'Não foi possível ler o valor automaticamente',
          description: 'Clique no lápis no card do comprovante para informar o valor manualmente.',
        });
      }
    } finally {
      setScanningId(null);
    }
  };

  // Lê todos os comprovantes ainda não analisados
  const handleScanAllUnscanned = async () => {
    const targets = receipts.filter(
      (r) => r.detected_amount === undefined || r.detected_amount === null
    );
    if (targets.length === 0) return;

    setIsScanningAll(true);
    let currentList = [...receipts];
    let foundCount = 0;

    try {
      for (const rec of targets) {
        setScanningId(rec.id);
        const ocrResult = await extractReceiptDataFromUrl(rec.url, rec.name, rec.type);
        if (ocrResult.amount) foundCount++;
        currentList = currentList.map((r) =>
          r.id === rec.id
            ? {
                ...r,
                detected_amount: ocrResult.amount,
                detected_method: ocrResult.method,
                detected_confidence: ocrResult.confidence,
                ocr_status: 'done' as const,
                ocr_excerpt: ocrResult.rawExcerpt || undefined,
              }
            : r
        );
        setReceipts(currentList);
      }
      await persistReceiptsToCloud(currentList);
      toast({
        title: 'Leitura concluída!',
        description:
          foundCount > 0
            ? `${foundCount} de ${targets.length} comprovante(s) lido(s) com valor identificado.`
            : 'Nenhum valor numérico claro foi encontrado. Você pode ajustar manualmente no lápis.',
      });
    } finally {
      setScanningId(null);
      setIsScanningAll(false);
    }
  };

  const handleStartEditReceipt = (rec: PaymentReceipt) => {
    setEditingReceiptId(rec.id);
    setEditAmountStr(
      rec.detected_amount && rec.detected_amount > 0
        ? rec.detected_amount.toFixed(2).replace('.', ',')
        : ''
    );
    setEditMethod(rec.detected_method || 'pix');
  };

  const handleSaveEditReceipt = async (recId: string) => {
    const cleaned = editAmountStr.replace(/[^\d.,]/g, '').trim();
    let parsed: number | null = null;
    if (cleaned) {
      const normalized = cleaned.includes(',')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned;
      const num = parseFloat(normalized);
      if (Number.isFinite(num) && num > 0) {
        parsed = Math.round(num * 100) / 100;
      }
    }

    const updated = receipts.map((r) =>
      r.id === recId
        ? {
            ...r,
            detected_amount: parsed,
            detected_method: editMethod,
            detected_confidence: 'manual' as const,
            ocr_status: 'done' as const,
          }
        : r
    );
    setReceipts(updated);
    setEditingReceiptId(null);
    await persistReceiptsToCloud(updated);
    toast({
      title: 'Valor do comprovante atualizado!',
      description: parsed
        ? `${formatBRL(parsed)} (${RECEIPT_METHOD_LABELS[editMethod]}) salvo na nuvem.`
        : 'Valor limpo.',
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      await processFiles(e.target.files);
    }
    if (e.target) e.target.value = '';
  };

  // Drag and Drop de arquivos na caixa
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!readOnly) setIsDraggingOver(true);
  };

  const handleDragLeave = () => {
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (readOnly) return;

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processFiles(e.dataTransfer.files);
    }
  };

  const handleDelete = async (id: string) => {
    const ok = await confirm({
      title: 'Excluir Comprovante?',
      description: 'Deseja realmente remover este comprovante de pagamento anexado?',
      confirmText: 'Excluir Comprovante',
      cancelText: 'Cancelar',
      variant: 'destructive',
    });
    if (!ok) return;

    const target = receipts.find((r) => r.id === id);
    const updated = receipts.filter((r) => r.id !== id);
    setReceipts(updated);
    saveSaleReceipts(saleId, updated);
    if (onReceiptsChange) onReceiptsChange(updated);
    if (activeLightboxIndex !== null && receipts[activeLightboxIndex]?.id === id) {
      setActiveLightboxIndex(null);
    }

    if (target?.storagePath) {
      supabase.storage.from(RECEIPTS_BUCKET).remove([target.storagePath]).catch(() => {});
    }

    if (saleId && !saleId.startsWith('sale-temp-')) {
      supabase
        .from('contracts')
        .select('external_data')
        .eq('id', saleId)
        .maybeSingle()
        .then(({ data }) => {
          if (data) {
            const ext = (data.external_data as any) || {};
            supabase
              .from('contracts')
              .update({
                external_data: {
                  ...ext,
                  receipts: updated,
                },
              } as any)
              .eq('id', saleId)
              .then(() => {});
          }
        });
    }

    toast({ title: 'Comprovante removido' });
  };

  // Lightbox navigation
  const handleOpenLightbox = (index: number) => {
    setActiveLightboxIndex(index);
    resetLightboxView();
  };

  const handleCloseLightbox = useCallback(() => {
    setActiveLightboxIndex(null);
    resetLightboxView();
  }, [resetLightboxView]);

  const handleNext = useCallback(() => {
    if (activeLightboxIndex !== null && receipts.length > 0) {
      setActiveLightboxIndex((activeLightboxIndex + 1) % receipts.length);
      resetLightboxView();
    }
  }, [activeLightboxIndex, receipts.length, resetLightboxView]);

  const handlePrev = useCallback(() => {
    if (activeLightboxIndex !== null && receipts.length > 0) {
      setActiveLightboxIndex((activeLightboxIndex - 1 + receipts.length) % receipts.length);
      resetLightboxView();
    }
  }, [activeLightboxIndex, receipts.length, resetLightboxView]);

  // Zoom suave no ponteiro com scroll do mouse (non-passive)
  useEffect(() => {
    if (activeLightboxIndex === null || isActivePdf) return;
    const stage = stageRef.current;
    if (!stage) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      applyZoomAtPoint(zoomRef.current * factor, e.clientX, e.clientY);
    };

    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
  }, [activeLightboxIndex, isActivePdf, applyZoomAtPoint]);

  // Pointer drag (mouse/touch) e pinch-to-zoom (2 dedos)
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isActivePdf) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1) {
      dragStartRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      pinchStartRef.current = null;
      setIsPanning(true);
    } else if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      pinchStartRef.current = {
        distance: dist,
        zoom: zoomRef.current,
        pan: { ...panRef.current },
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      dragStartRef.current = null;
      setIsPanning(true);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isActivePdf || !activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const start = pinchStartRef.current;

      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, start.zoom * (dist / start.distance)));
      const stage = stageRef.current;
      if (stage) {
        const rect = stage.getBoundingClientRect();
        const originX = start.midX - (rect.left + rect.width / 2);
        const originY = start.midY - (rect.top + rect.height / 2);
        const scaleRatio = nextZoom / start.zoom;
        const moveX = midX - start.midX;
        const moveY = midY - start.midY;
        setPanOffset({
          x: originX - (originX - start.pan.x) * scaleRatio + moveX,
          y: originY - (originY - start.pan.y) * scaleRatio + moveY,
        });
      }
      setZoomLevel(nextZoom);
      return;
    }

    if (activePointersRef.current.size === 1 && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.pointerX;
      const dy = e.clientY - dragStartRef.current.pointerY;
      setPanOffset({
        x: dragStartRef.current.panX + dx,
        y: dragStartRef.current.panY + dy,
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (activePointersRef.current.size === 1) {
      const [remaining] = Array.from(activePointersRef.current.values());
      dragStartRef.current = {
        pointerX: remaining.x,
        pointerY: remaining.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      pinchStartRef.current = null;
    } else if (activePointersRef.current.size === 0) {
      dragStartRef.current = null;
      pinchStartRef.current = null;
      setIsPanning(false);
    }
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isActivePdf) return;
    if (zoomRef.current > 1.15) {
      setZoomLevel(1);
      setPanOffset({ x: 0, y: 0 });
    } else {
      applyZoomAtPoint(2.5, e.clientX, e.clientY);
    }
  };

  // Keyboard navigation & zoom shortcuts inside lightbox
  useEffect(() => {
    if (activeLightboxIndex === null) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') handleNext();
      if (e.key === 'ArrowLeft') handlePrev();
      if (e.key === 'Escape') handleCloseLightbox();
      if (e.key === '+' || e.key === '=') applyZoomAtPoint(zoomRef.current * 1.25);
      if (e.key === '-') applyZoomAtPoint(zoomRef.current / 1.25);
      if (e.key === '0') resetLightboxView();
      if (e.key.toLowerCase() === 'r') setRotationDegrees((r) => (r + 90) % 360);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLightboxIndex, handleNext, handlePrev, handleCloseLightbox, applyZoomAtPoint, resetLightboxView]);

  return (
    <div className="space-y-3">
      {/* Barra de Título & Ação */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-primary" />
          <span className="text-xs font-black uppercase tracking-wider text-foreground">
            Galeria de Comprovantes ({receipts.length})
          </span>
          {isLoadingCloud && (
            <Badge variant="outline" className="text-[10px] py-0 px-1.5 gap-1 font-medium text-muted-foreground">
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              Buscando na nuvem...
            </Badge>
          )}
          {receipts.length > 0 && (
            <Badge variant="secondary" className="text-[10px] py-0 px-1.5 font-bold">
              {receipts.length === 1 ? '1 Anexo' : `${receipts.length} Anexos`}
            </Badge>
          )}
        </div>

        {!readOnly && (
          <div className="flex items-center gap-1.5">
            {receipts.some((r) => r.detected_amount === undefined || r.detected_amount === null) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleScanAllUnscanned()}
                disabled={isScanningAll || isUploading}
                className="h-8 px-2.5 gap-1.5 text-xs font-semibold border-primary/40 text-primary hover:bg-primary/10"
                title="Ler automaticamente os valores de todos os comprovantes ainda não lidos"
              >
                {isScanningAll ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Lendo...
                  </>
                ) : (
                  <>
                    <ScanLine className="w-3.5 h-3.5" />
                    Ler Valores (OCR)
                  </>
                )}
              </Button>
            )}
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*,application/pdf"
              multiple
              className="hidden"
              onChange={handleFileUpload}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="h-8 px-2.5 gap-1.5 text-xs font-semibold bg-background hover:bg-primary/5 hover:border-primary/40"
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                  Lendo e salvando...
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5 text-primary" />
                  Adicionar Comprovantes
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      {/* Painel de Conferência Automática de Valores (PIX + Restante da Venda) */}
      {reconciliation && reconciliation.expectedTotal > 0 && (
        <div
          className={`rounded-2xl border p-3 space-y-2.5 text-xs ${
            reconciliation.overallStatus === 'justified'
              ? 'bg-emerald-500/8 border-emerald-500/35'
              : reconciliation.overallStatus === 'partial'
                ? 'bg-amber-500/8 border-amber-500/35'
                : 'bg-muted/30 border-border'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {reconciliation.overallStatus === 'justified' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : reconciliation.overallStatus === 'partial' ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <Sparkles className="w-4 h-4 text-primary shrink-0" />
              )}
              <div>
                <p className="font-bold text-foreground leading-tight">
                  {reconciliation.overallStatus === 'justified'
                    ? 'Valores 100% conferidos pelos comprovantes!'
                    : reconciliation.overallStatus === 'partial'
                      ? `Faltam ${formatBRL(reconciliation.missingTotal)} em comprovantes para fechar a venda`
                      : reconciliation.overallStatus === 'unscanned'
                        ? 'Comprovantes aguardando leitura automática de valor'
                        : 'Nenhum comprovante lido ainda para esta venda'}
                </p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Comprovado:{' '}
                  <span className="font-bold text-foreground">{formatBRL(reconciliation.provenTotal)}</span>{' '}
                  de{' '}
                  <span className="font-bold text-foreground">{formatBRL(reconciliation.expectedTotal)}</span>
                  {reconciliation.expectedPix > 0 && (
                    <>
                      {' '}• PIX:{' '}
                      <span
                        className={
                          reconciliation.missingPix <= 1
                            ? 'font-bold text-emerald-600 dark:text-emerald-400'
                            : 'font-bold text-rose-600 dark:text-rose-400'
                        }
                      >
                        {formatBRL(reconciliation.provenPix)} / {formatBRL(reconciliation.expectedPix)}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <Badge
              variant="outline"
              className={`text-[10px] font-bold px-2 py-0.5 ${
                reconciliation.overallStatus === 'justified'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : reconciliation.overallStatus === 'partial'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                    : 'bg-background text-muted-foreground'
              }`}
            >
              {reconciliation.overallStatus === 'justified'
                ? 'Conferido'
                : reconciliation.overallStatus === 'partial'
                  ? `Falta ${formatBRL(reconciliation.missingTotal)}`
                  : reconciliation.overallStatus === 'unscanned'
                    ? `${reconciliation.unscannedCount} sem leitura`
                    : 'Pendente'}
            </Badge>
          </div>

          {/* Detalhamento por forma de pagamento (PIX e todo o resto) */}
          {reconciliation.rows.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-border/50">
              {reconciliation.rows.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-background/80 border border-border/60 text-[11px]"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-foreground block truncate">{row.label}</span>
                    <span className="text-[10px] text-muted-foreground">
                      Esperado: {formatBRL(row.expected)}
                    </span>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`font-bold block ${
                        row.status === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : row.status === 'excess'
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatBRL(row.proven)}
                    </span>
                    <span className="text-[9.5px] font-semibold text-muted-foreground">
                      {row.status === 'ok'
                        ? 'OK'
                        : row.status === 'excess'
                          ? `+${formatBRL(row.diff)}`
                          : `Falta ${formatBRL(Math.abs(row.diff))}`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Dropzone & Grid de Imagens */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`transition-all rounded-2xl ${
          isDraggingOver
            ? 'border-2 border-dashed border-primary bg-primary/10 ring-2 ring-primary/20 scale-[0.99]'
            : ''
        }`}
      >
        {receipts.length === 0 ? (
          <div
            onClick={() => !readOnly && fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
              !readOnly
                ? 'cursor-pointer hover:border-primary/50 hover:bg-primary/5 bg-muted/10'
                : 'bg-muted/10'
            }`}
          >
            <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto mb-2">
              <Upload className="w-5 h-5" />
            </div>
            <p className="text-xs font-bold text-foreground">
              {readOnly ? 'Nenhum comprovante anexado a esta venda.' : 'Arraste e solte fotos/recibos aqui'}
            </p>
            {!readOnly && (
              <p className="text-[11px] text-muted-foreground mt-1 max-w-sm mx-auto">
                Ou clique para selecionar fotos de comprovantes de PIX, financiamento, TED, cartão ou canhotos. Suporta múltiplos arquivos simultaneamente.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              {receipts.map((rec, idx) => {
                const isPdf = rec.type?.includes('pdf') || rec.name.toLowerCase().endsWith('.pdf');

                return (
                  <div
                    key={rec.id}
                    className="group relative rounded-xl border bg-card p-2 shadow-xs hover:border-primary/50 hover:shadow-md transition-all flex flex-col justify-between"
                  >
                    {/* Thumbnail com Zoom / Click para Lightbox */}
                    <div
                      onClick={() => handleOpenLightbox(idx)}
                      className="w-full h-28 rounded-lg bg-muted/30 overflow-hidden flex items-center justify-center cursor-pointer relative"
                    >
                      {isPdf ? (
                        <div className="flex flex-col items-center gap-1.5 text-muted-foreground p-2 text-center">
                          <FileText className="w-8 h-8 text-primary" />
                          <span className="text-[10px] font-bold line-clamp-1">{rec.name}</span>
                          <Badge variant="outline" className="text-[9px] py-0 px-1 font-mono">PDF</Badge>
                        </div>
                      ) : (
                        <img
                          src={rec.url}
                          alt={rec.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      )}

                      {/* Overlay com ação ao passar o mouse */}
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5 text-white">
                        <ZoomIn className="w-5 h-5 drop-shadow" />
                        <span className="text-[11px] font-bold">Ver Grande</span>
                      </div>

                      {/* Badge sequencial */}
                      <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/60 text-white text-[9px] font-bold backdrop-blur">
                        #{idx + 1}
                      </div>
                    </div>

                    {/* Detalhes do comprovante + Valor Lido (OCR / Manual) */}
                    <div className="pt-2 text-[10px] space-y-1">
                      <div className="font-semibold text-foreground truncate" title={rec.name}>
                        {rec.name}
                      </div>

                      {editingReceiptId === rec.id ? (
                        <div className="space-y-1 p-1.5 rounded-lg bg-muted/60 border border-primary/30">
                          <Input
                            type="text"
                            value={editAmountStr}
                            onChange={(e) => setEditAmountStr(e.target.value)}
                            placeholder="Ex: 2500,00"
                            className="h-6 text-[10px] px-1.5 bg-background font-mono"
                            autoFocus
                          />
                          <div className="flex items-center gap-1">
                            <select
                              value={editMethod}
                              onChange={(e) => setEditMethod(e.target.value as ReceiptPaymentMethod)}
                              className="h-6 flex-1 rounded-md border bg-background px-1 text-[10px] text-foreground"
                            >
                              {Object.entries(RECEIPT_METHOD_LABELS).map(([k, lbl]) => (
                                <option key={k} value={k}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleSaveEditReceipt(rec.id)}
                              className="h-6 w-6 rounded bg-emerald-600 text-white flex items-center justify-center hover:bg-emerald-700 shrink-0"
                              title="Salvar valor"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingReceiptId(null)}
                              className="h-6 w-6 rounded bg-muted text-muted-foreground flex items-center justify-center hover:text-foreground shrink-0"
                              title="Cancelar"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1">
                          {scanningId === rec.id ? (
                            <span className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-primary">
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              Lendo valor...
                            </span>
                          ) : rec.detected_amount && rec.detected_amount > 0 ? (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 font-bold text-[10px] truncate"
                              title={
                                rec.detected_confidence === 'manual'
                                  ? 'Valor confirmado manualmente'
                                  : 'Valor lido automaticamente via OCR'
                              }
                            >
                              {formatBRL(rec.detected_amount)}
                              {rec.detected_method && (
                                <span className="text-[9px] opacity-80 font-semibold">
                                  • {RECEIPT_METHOD_LABELS[rec.detected_method]}
                                </span>
                              )}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleScanReceipt(rec)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/12 text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 font-semibold text-[9.5px] transition-colors"
                              title="Clique para ler o valor deste comprovante via OCR"
                            >
                              <ScanLine className="w-2.5 h-2.5" />
                              Ler valor
                            </button>
                          )}

                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => handleStartEditReceipt(rec)}
                              className="text-muted-foreground hover:text-primary p-0.5 rounded shrink-0"
                              title="Editar valor ou forma de pagamento manualmente"
                            >
                              <Pencil className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      )}

                      <div className="text-muted-foreground text-[9px] flex justify-between">
                        <span>
                          {new Date(rec.uploaded_at).toLocaleDateString('pt-BR')}
                        </span>
                        {rec.size && (
                          <span>{(rec.size / 1024).toFixed(0)} KB</span>
                        )}
                      </div>
                    </div>

                    {/* Barra de Ações Rápidas */}
                    <div className="flex items-center justify-between pt-1.5 border-t mt-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleOpenLightbox(idx)}
                        className="h-6 px-1.5 text-[10px] gap-1 text-primary hover:bg-primary/10 font-bold"
                      >
                        <Eye className="w-3 h-3" /> Abrir
                      </Button>

                      <div className="flex items-center gap-0.5">
                        <a
                          href={rec.url}
                          download={rec.name}
                          target="_blank"
                          rel="noreferrer"
                          className="text-muted-foreground hover:text-foreground p-1 rounded"
                          title="Baixar comprovante"
                        >
                          <Download className="w-3 h-3" />
                        </a>

                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => handleDelete(rec.id)}
                            className="text-muted-foreground hover:text-destructive p-1 rounded transition-colors"
                            title="Remover anexo"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dropzone sutil para anexar mais imagens */}
            {!readOnly && (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="p-2 border border-dashed rounded-xl text-center text-[11px] text-muted-foreground hover:border-primary/50 hover:bg-primary/5 cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-primary" />
                <span>Arraste mais comprovantes aqui ou clique para selecionar</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* LIGHTBOX FORA DA CURVA: VISUALIZADOR DE IMAGENS EM TELA CHEIA COM ZOOM NO CURSOR, ARRASTAR (PAN), PINCH E ROTAÇÃO */}
      <Dialog open={activeLightboxIndex !== null} onOpenChange={(open) => !open && handleCloseLightbox()}>
        <DialogContent className="max-w-6xl w-[95vw] h-[92vh] rounded-3xl p-4 flex flex-col bg-background/95 backdrop-blur-xl border border-border shadow-2xl overflow-hidden [&>button.absolute]:hidden">
          {activeReceipt && (
            <>
              {/* Cabeçalho do Lightbox */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <FileImage className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-foreground leading-tight truncate max-w-[220px] sm:max-w-sm">
                      {activeReceipt.name}
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Foto {(activeLightboxIndex ?? 0) + 1} de {receipts.length} • {saleTitle || 'Venda'}
                    </p>
                  </div>
                </div>

                {/* Controles de Zoom, Reset e Rotação */}
                <div className="flex flex-wrap items-center gap-1">
                  {!isActivePdf && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => applyZoomAtPoint(zoomLevel / 1.25)}
                        disabled={zoomLevel <= MIN_ZOOM}
                        className="h-8 px-2 text-xs"
                        title="Diminuir Zoom (-)"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={resetLightboxView}
                        className="h-8 px-2.5 text-xs font-mono font-bold min-w-[58px]"
                        title="Resetar Zoom e Centralizar (Tecla 0)"
                      >
                        {Math.round(zoomLevel * 100)}%
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => applyZoomAtPoint(zoomLevel * 1.25)}
                        disabled={zoomLevel >= MAX_ZOOM}
                        className="h-8 px-2 text-xs"
                        title="Aumentar Zoom (+)"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={resetLightboxView}
                        disabled={zoomLevel === 1 && panOffset.x === 0 && panOffset.y === 0 && rotationDegrees === 0}
                        className="h-8 px-2 text-xs gap-1"
                        title="Ajustar à Tela (Tecla 0)"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span className="hidden md:inline text-[11px]">Ajustar</span>
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setRotationDegrees((r) => (r + 90) % 360)}
                        className="h-8 px-2 text-xs gap-1"
                        title="Girar Imagem 90° (Tecla R)"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span className="hidden md:inline text-[11px]">Girar</span>
                      </Button>
                    </>
                  )}

                  <a href={activeReceipt.url} download={activeReceipt.name} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs gap-1 font-semibold">
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Baixar</span>
                    </Button>
                  </a>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleCloseLightbox}
                    className="h-8 w-8 p-0 rounded-full"
                    title="Fechar (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Área Central Interativa (Zoom no Cursor + Arrastar + Pinch) */}
              <div
                ref={stageRef}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                onDoubleClick={handleStageDoubleClick}
                className={`relative flex-1 min-h-0 overflow-hidden flex items-center justify-center bg-zinc-950/90 dark:bg-black/80 rounded-2xl my-2 select-none touch-none ${
                  isActivePdf
                    ? ''
                    : isPanning
                      ? 'cursor-grabbing'
                      : 'cursor-grab'
                }`}
              >
                {/* Botão Anterior */}
                {receipts.length > 1 && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={handlePrev}
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur shadow-lg transition-transform hover:scale-110 z-20"
                    title="Comprovante Anterior (Seta Esquerda)"
                  >
                    <ChevronLeft className="w-6 h-6" />
                  </button>
                )}

                {/* Conteúdo (Imagem ou PDF) */}
                {isActivePdf ? (
                  <iframe
                    src={activeReceipt.url}
                    className="w-full h-full rounded-xl border bg-white"
                    title={activeReceipt.name}
                  />
                ) : (
                  <div
                    className={`flex items-center justify-center will-change-transform ${
                      isPanning ? 'transition-none' : 'transition-transform duration-150 ease-out'
                    }`}
                    style={{
                      transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomLevel}) rotate(${rotationDegrees}deg)`,
                      transformOrigin: 'center center',
                    }}
                  >
                    <img
                      src={activeReceipt.url}
                      alt={activeReceipt.name}
                      draggable={false}
                      className="max-w-[86vw] max-h-[72vh] object-contain rounded-lg shadow-2xl pointer-events-none select-none"
                    />
                  </div>
                )}

                {/* Botão Próximo */}
                {receipts.length > 1 && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={handleNext}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur shadow-lg transition-transform hover:scale-110 z-20"
                    title="Próximo Comprovante (Seta Direita)"
                  >
                    <ChevronRight className="w-6 h-6" />
                  </button>
                )}

                {/* Dica discreta de controle */}
                {!isActivePdf && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/65 text-white/90 text-[11px] font-medium backdrop-blur-md flex items-center gap-2 pointer-events-none z-10 whitespace-nowrap"
                  >
                    <Move className="w-3 h-3 text-primary" />
                    <span>Scroll para zoom • Arraste para mover • Duplo clique para ampliar</span>
                  </div>
                )}
              </div>

              {/* Faixa Inferior de Miniaturas (Thumbnail Strip) */}
              {receipts.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto py-1 px-1 border-t shrink-0">
                  {receipts.map((rec, i) => (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => handleOpenLightbox(i)}
                      className={`h-12 w-16 rounded-lg overflow-hidden border-2 shrink-0 transition-all ${
                        i === activeLightboxIndex
                          ? 'border-primary ring-2 ring-primary/40 scale-105'
                          : 'border-transparent opacity-60 hover:opacity-100'
                      }`}
                    >
                      {rec.type?.includes('pdf') ? (
                        <div className="w-full h-full bg-muted flex items-center justify-center text-[9px] font-bold">
                          PDF
                        </div>
                      ) : (
                        <img src={rec.url} alt={rec.name} className="w-full h-full object-cover" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
