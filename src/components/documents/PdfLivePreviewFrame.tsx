import { useEffect, useRef, useState } from 'react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Maximize2, ZoomIn, ZoomOut, Trash2, MousePointerClick } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PdfOverlayField, PdfRecipientGridOverride } from '@/lib/counterReceiptPdf';

interface RenderedPageMeta {
  pageNumber: number;
  pdfWidthPt: number;
  pdfHeightPt: number;
  dataUrl: string;
}

interface PdfLivePreviewFrameProps {
  blob: Blob | null;
  loading?: boolean;
  emptyMessage?: string;
  heightClassName?: string;
  editable?: boolean;
  /** Quando true, exibe caixas translúcidas sem texto duplicado por cima do PDF já preenchido */
  transparentBoxes?: boolean;
  overlays?: PdfOverlayField[];
  selectedOverlayId?: string | null;
  insertMode?: boolean;
  onSelectOverlay?: (id: string | null) => void;
  onAddOverlayAt?: (page: number, xPct: number, yPct: number) => void;
  onUpdateOverlay?: (id: string, patch: Partial<PdfOverlayField>) => void;
  onDeleteOverlay?: (id: string) => void;
  /** Modo de seleção e redimensionamento direto das células do Destinatário sobre o PDF */
  cellEditMode?: boolean;
  recipientGrid?: PdfRecipientGridOverride;
  selectedCellId?: string | null;
  onSelectCell?: (cellId: string | null) => void;
  onResizeCellWidth?: (rowIndex: number, colIndex: number, nextPct: number) => void;
  onResizeRowHeight?: (rowIndex: number, nextHeightPt: number) => void;
}

/**
 * Renderiza um arquivo PDF diretamente via PDF.js com 100% de fidelidade visual
 * (todas as linhas, bordas, tabelas, logos e fontes originais sem nenhuma conversão).
 * No modo `editable`, permite clicar para inserir, arrastar e redimensionar campos/variáveis
 * diretamente sobre as páginas do PDF.
 */
export function PdfLivePreviewFrame({
  blob,
  loading = false,
  emptyMessage = 'Importe um arquivo PDF (.pdf) para visualizar com fidelidade original.',
  heightClassName = 'h-[640px]',
  editable = false,
  transparentBoxes = false,
  overlays = [],
  selectedOverlayId = null,
  insertMode = false,
  onSelectOverlay,
  onAddOverlayAt,
  onUpdateOverlay,
  onDeleteOverlay,
  cellEditMode = false,
  recipientGrid,
  selectedCellId = null,
  onSelectCell,
  onResizeCellWidth,
  onResizeRowHeight,
}: PdfLivePreviewFrameProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [pages, setPages] = useState<RenderedPageMeta[]>([]);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<'fit' | '100'>('fit');
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [alignGuides, setAlignGuides] = useState<{ page: number; xPct?: number; yPct?: number } | null>(null);

  // Estado de drag/resize de campos sobre o PDF
  const dragStateRef = useRef<{
    type: 'move' | 'resize';
    id: string;
    page: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    pageWidthPx: number;
    pageHeightPx: number;
  } | null>(null);
  const overlaysRef = useRef<PdfOverlayField[]>(overlays);
  overlaysRef.current = overlays;

  // Estado de arraste direto das bordas das células sobre o PDF
  const cellDragRef = useRef<{
    axis: 'width' | 'height';
    rowIndex: number;
    colIndex: number;
    startClientX: number;
    startClientY: number;
    origPct: number;
    origHeightPt: number;
    blockWidthPx: number;
    pxPerPt: number;
  } | null>(null);

  useEffect(() => {
    if (!cellEditMode) return;

    const handleCellPointerMove = (e: PointerEvent) => {
      const st = cellDragRef.current;
      if (!st) return;
      if (st.axis === 'width' && onResizeCellWidth) {
        const dxPct = ((e.clientX - st.startClientX) / Math.max(20, st.blockWidthPx)) * 100;
        onResizeCellWidth(st.rowIndex, st.colIndex, st.origPct + dxPct);
      } else if (st.axis === 'height' && onResizeRowHeight) {
        const dyPt = (e.clientY - st.startClientY) / Math.max(0.2, st.pxPerPt);
        onResizeRowHeight(st.rowIndex, st.origHeightPt + dyPt);
      }
    };

    const handleCellPointerUp = () => {
      cellDragRef.current = null;
    };

    window.addEventListener('pointermove', handleCellPointerMove);
    window.addEventListener('pointerup', handleCellPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleCellPointerMove);
      window.removeEventListener('pointerup', handleCellPointerUp);
    };
  }, [cellEditMode, onResizeCellWidth, onResizeRowHeight]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      setContainerWidth(Math.max(300, el.clientWidth - 28));
    };
    updateWidth();

    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!blob) {
      setPages([]);
      setRenderError(null);
      return;
    }

    let cancelled = false;
    setRendering(true);
    setRenderError(null);

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        const arrayBuffer = await blob.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
        const pdf = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy?.().catch(() => {});
          return;
        }

        const rendered: RenderedPageMeta[] = [];
        // Renderiza em 2x para nitidez máxima de linhas finas e fontes pequenas
        const renderScale = 2;

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
          if (cancelled) break;
          const page = await pdf.getPage(pageNum);
          const baseViewport = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: renderScale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          rendered.push({
            pageNumber: pageNum,
            pdfWidthPt: baseViewport.width,
            pdfHeightPt: baseViewport.height,
            dataUrl: canvas.toDataURL('image/png'),
          });
        }

        await loadingTask.destroy?.().catch(() => {});
        if (!cancelled) {
          setPages(rendered);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Falha ao renderizar arquivo PDF');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [blob]);

  useEffect(() => {
    if (!editable) return;

    const handlePointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || !onUpdateOverlay) return;

      const dxPct = (e.clientX - st.startClientX) / st.pageWidthPx;
      const dyPct = (e.clientY - st.startClientY) / st.pageHeightPx;

      if (st.type === 'move') {
        let nextX = Math.max(0, Math.min(1 - st.origW, st.origX + dxPct));
        let nextY = Math.max(0, Math.min(1 - st.origH, st.origY + dyPct));

        // Snap magnético de alinhamento horizontal/vertical com outros campos da mesma página
        const snapThresholdX = 0.007;
        const snapThresholdY = 0.005;
        let snappedX: number | undefined;
        let snappedY: number | undefined;

        for (const other of overlaysRef.current) {
          if (other.id === st.id || (other.page || 1) !== st.page) continue;
          if (snappedX === undefined && Math.abs(nextX - other.xPct) <= snapThresholdX) {
            nextX = other.xPct;
            snappedX = other.xPct;
          }
          if (snappedY === undefined && Math.abs(nextY - other.yPct) <= snapThresholdY) {
            nextY = other.yPct;
            snappedY = other.yPct;
          }
        }

        setAlignGuides(
          snappedX !== undefined || snappedY !== undefined
            ? { page: st.page, xPct: snappedX, yPct: snappedY }
            : null
        );
        onUpdateOverlay(st.id, { xPct: nextX, yPct: nextY });
      } else {
        const nextW = Math.max(0.05, Math.min(1 - st.origX, st.origW + dxPct));
        const nextH = Math.max(0.015, Math.min(1 - st.origY, st.origH + dyPct));
        onUpdateOverlay(st.id, { widthPct: nextW, heightPct: nextH });
      }
    };

    const handlePointerUp = () => {
      dragStateRef.current = null;
      setAlignGuides(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selectedOverlayId || !onUpdateOverlay) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const selected = overlaysRef.current.find((o) => o.id === selectedOverlayId);
      if (!selected) return;

      const stepX = e.shiftKey ? 0.006 : 0.0012;
      const stepY = e.shiftKey ? 0.004 : 0.0008;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onUpdateOverlay(selected.id, { xPct: Math.max(0, selected.xPct - stepX) });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onUpdateOverlay(selected.id, { xPct: Math.min(1 - selected.widthPct, selected.xPct + stepX) });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onUpdateOverlay(selected.id, { yPct: Math.max(0, selected.yPct - stepY) });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onUpdateOverlay(selected.id, { yPct: Math.min(1 - selected.heightPct, selected.yPct + stepY) });
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [editable, selectedOverlayId, onUpdateOverlay]);

  const firstPagePt = pages[0]?.pdfWidthPt || 595;
  const realPxWidth = firstPagePt * (96 / 72);
  const effectiveScale = zoomMode === '100' ? 1 : Math.min(1, containerWidth / realPxWidth);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">
          {pages.length > 0
            ? `${pages.length} página${pages.length > 1 ? 's' : ''} • Zoom: ${Math.round(effectiveScale * 100)}% ${zoomMode === 'fit' ? '(Ajustado)' : '(Real 100%)'}`
            : 'PDF Nativo (100% fiel)'}
        </span>
        <div className="inline-flex items-center gap-1">
          {editable && insertMode && (
            <span className="inline-flex items-center gap-1 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 text-[10px] font-medium mr-1">
              <MousePointerClick className="w-3 h-3" />
              Clique na página para posicionar
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant={zoomMode === 'fit' ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[11px] gap-1"
            onClick={() => setZoomMode('fit')}
          >
            <Maximize2 className="w-3 h-3" />
            Ajustar
          </Button>
          <Button
            type="button"
            size="sm"
            variant={zoomMode === '100' ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[11px] gap-1"
            onClick={() => setZoomMode('100')}
          >
            {zoomMode === '100' ? <ZoomOut className="w-3 h-3" /> : <ZoomIn className="w-3 h-3" />}
            100%
          </Button>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className={`relative rounded-lg border overflow-auto bg-zinc-200 dark:bg-zinc-900 p-3 ${heightClassName}`}
      >
        {(loading || rendering) && (
          <div className="sticky top-0 left-0 right-0 z-30 mb-2 rounded bg-background/90 border px-3 py-1.5 text-center text-xs font-medium shadow-sm">
            Renderizando PDF original com fidelidade total...
          </div>
        )}

        {renderError && (
          <div className="p-4 rounded bg-background/95 text-xs text-destructive text-center border border-destructive/30">
            Erro ao renderizar PDF: {renderError}
          </div>
        )}

        {!blob && !loading && !rendering && (
          <div className="h-full min-h-[240px] flex items-center justify-center text-xs text-muted-foreground text-center px-4">
            {emptyMessage}
          </div>
        )}

        <div className="flex flex-col items-center gap-4">
          {pages.map((p) => {
            const pageRealW = p.pdfWidthPt * (96 / 72);
            const displayW = zoomMode === '100' ? pageRealW : Math.min(pageRealW, containerWidth);
            const displayH = displayW * (p.pdfHeightPt / p.pdfWidthPt);
            const pxPerPt = displayW / p.pdfWidthPt;
            const pageOverlays = editable ? overlays.filter((o) => (o.page || 1) === p.pageNumber) : [];

            return (
              <div
                key={p.pageNumber}
                style={{ width: `${displayW}px`, height: `${displayH}px` }}
                className={`relative bg-white shadow-md select-none shrink-0 ${
                  editable && insertMode ? 'cursor-crosshair' : ''
                }`}
                onClick={(e) => {
                  if (!editable) return;
                  if (insertMode && onAddOverlayAt) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xPct = Math.max(0, Math.min(0.85, (e.clientX - rect.left) / rect.width));
                    const yPct = Math.max(0, Math.min(0.95, (e.clientY - rect.top) / rect.height));
                    onAddOverlayAt(p.pageNumber, xPct, yPct);
                  } else {
                    onSelectOverlay?.(null);
                  }
                }}
              >
                <img
                  src={p.dataUrl}
                  alt={`Página ${p.pageNumber}`}
                  draggable={false}
                  className="w-full h-full block pointer-events-none"
                />

                {/* Camada interativa de seleção e redimensionamento direto das células do Destinatário */}
                {cellEditMode &&
                  recipientGrid &&
                  (recipientGrid.page || 1) === p.pageNumber && (() => {
                    const totalW = Math.max(20, recipientGrid.blockX1 - recipientGrid.blockX0);
                    const blockWidthPx = totalW * pxPerPt;
                    const renderedCells: JSX.Element[] = [];
                    let currentTopY = recipientGrid.blockY1;

                    recipientGrid.rowHeightsPt.forEach((rawH, rIdx) => {
                      const origRowCells = recipientGrid.origCells.filter((c) => c.rowIndex === rIdx);
                      const rowTopY = origRowCells.length > 0 ? origRowCells[0].origY1 : currentTopY;
                      const rowBotY =
                        origRowCells.length > 0
                          ? origRowCells[0].origY0
                          : currentTopY - Math.max(12, rawH || 22);
                      const rowH = Math.max(10, rowTopY - rowBotY);
                      const colPcts = recipientGrid.rowColPcts[rIdx] || [];
                      const sumPct = colPcts.reduce((s, v) => s + Math.max(2, v), 0) || 100;
                      let curX = recipientGrid.blockX0;

                      colPcts.forEach((rawPct, cIdx) => {
                        const pctNorm = Math.max(2, rawPct) / sumPct;
                        const cellW = cIdx === colPcts.length - 1 ? recipientGrid.blockX1 - curX : totalW * pctNorm;
                        const cellId = `r${rIdx}c${cIdx}`;
                        const origCell = origRowCells.find((c) => c.colIndex === cIdx);
                        const isSelected = selectedCellId === cellId;
                        const leftPx = curX * pxPerPt;
                        const topPx = (p.pdfHeightPt - rowTopY) * pxPerPt;
                        const widthPx = cellW * pxPerPt;
                        const heightPx = rowH * pxPerPt;

                        renderedCells.push(
                          <div
                            key={cellId}
                            style={{
                              left: `${leftPx}px`,
                              top: `${topPx}px`,
                              width: `${widthPx}px`,
                              height: `${heightPx}px`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectCell?.(cellId);
                            }}
                            className={`absolute box-border cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-emerald-500/20 ring-2 ring-emerald-600 z-30 shadow-sm'
                                : 'bg-emerald-500/5 ring-1 ring-emerald-500/60 hover:bg-emerald-500/15 hover:ring-emerald-600 z-20'
                            }`}
                            title={`${origCell?.displayName || cellId} — Clique para selecionar ou arraste as bordas`}
                          >
                            {isSelected && (
                              <div className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold whitespace-nowrap shadow pointer-events-none z-40">
                                {origCell?.displayName || cellId} •{' '}
                                {(() => {
                                  const d = Number((rawPct - (origCell?.widthPct ?? rawPct)).toFixed(1));
                                  return Math.abs(d) < 0.05 ? '0 (Padrão)' : `${d > 0 ? '+' : ''}${d}%`;
                                })()}
                              </div>
                            )}

                            {/* Alça direita: arrastar para mudar apenas a largura (%) da célula */}
                            {cIdx < colPcts.length - 1 && (
                              <div
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  onSelectCell?.(cellId);
                                  cellDragRef.current = {
                                    axis: 'width',
                                    rowIndex: rIdx,
                                    colIndex: cIdx,
                                    startClientX: e.clientX,
                                    startClientY: e.clientY,
                                    origPct: rawPct,
                                    origHeightPt: rowH,
                                    blockWidthPx,
                                    pxPerPt,
                                  };
                                }}
                                className="absolute top-0 bottom-0 -right-1.5 w-3 cursor-ew-resize z-40 flex items-center justify-center group"
                                title="Arraste para ajustar a largura desta célula"
                              >
                                <div
                                  className={`w-1 h-4 rounded-full transition-colors ${
                                    isSelected
                                      ? 'bg-emerald-600'
                                      : 'bg-emerald-500/60 group-hover:bg-emerald-600'
                                  }`}
                                />
                              </div>
                            )}
                          </div>
                        );

                        curX += cellW;
                      });

                      currentTopY -= rowH;
                    });

                    return renderedCells;
                  })()}

                {/* Linhas-guia de alinhamento magnético ao arrastar */}
                {editable && alignGuides?.page === p.pageNumber && alignGuides.xPct !== undefined && (
                  <div
                    style={{ left: `${alignGuides.xPct * 100}%` }}
                    className="absolute top-0 bottom-0 w-px border-l border-dashed border-fuchsia-500 pointer-events-none z-30"
                  />
                )}
                {editable && alignGuides?.page === p.pageNumber && alignGuides.yPct !== undefined && (
                  <div
                    style={{ top: `${alignGuides.yPct * 100}%` }}
                    className="absolute left-0 right-0 h-px border-t border-dashed border-fuchsia-500 pointer-events-none z-30"
                  />
                )}

                {editable && !cellEditMode &&
                  pageOverlays.map((ov) => {
                    const isSelected = ov.id === selectedOverlayId;
                    const scaledFontPx = Math.max(7, (ov.fontSize || 10) * pxPerPt);

                    return (
                      <div
                        key={ov.id}
                        style={{
                          left: `${ov.xPct * 100}%`,
                          top: `${ov.yPct * 100}%`,
                          width: `${ov.widthPct * 100}%`,
                          height: `${ov.heightPct * 100}%`,
                          fontSize: `${scaledFontPx}px`,
                          lineHeight: 1.25,
                          color: ov.color || '#000000',
                          fontWeight: ov.bold ? 700 : 400,
                          textAlign: ov.align || 'left',
                          fontFamily: 'Helvetica, Arial, sans-serif',
                        }}
                        className={`absolute box-border px-0.5 overflow-hidden cursor-move transition-shadow ${
                          transparentBoxes
                            ? isSelected
                              ? 'bg-blue-500/10'
                              : 'bg-blue-500/5'
                            : ov.maskBackground
                              ? 'bg-white'
                              : 'bg-blue-500/10'
                        } ${
                          isSelected
                            ? 'ring-2 ring-blue-600 z-20 shadow-sm'
                            : 'ring-1 ring-blue-500/50 hover:ring-blue-600 z-10'
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectOverlay?.(ov.id);
                        }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelectOverlay?.(ov.id);
                          dragStateRef.current = {
                            type: 'move',
                            id: ov.id,
                            page: p.pageNumber,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origX: ov.xPct,
                            origY: ov.yPct,
                            origW: ov.widthPct,
                            origH: ov.heightPct,
                            pageWidthPx: displayW,
                            pageHeightPx: displayH,
                          };
                        }}
                      >
                        {!transparentBoxes && (
                          <div className="whitespace-pre-wrap break-words pointer-events-none">
                            {ov.text || '(vazio)'}
                          </div>
                        )}

                        {isSelected && onDeleteOverlay && (
                          <button
                            type="button"
                            title="Remover campo"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteOverlay(ov.id);
                            }}
                            className="absolute -top-2.5 -right-2.5 h-5 w-5 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}

                        {isSelected && (
                          <div
                            title="Redimensionar caixa"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              dragStateRef.current = {
                                type: 'resize',
                                id: ov.id,
                                page: p.pageNumber,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: ov.xPct,
                                origY: ov.yPct,
                                origW: ov.widthPct,
                                origH: ov.heightPct,
                                pageWidthPx: displayW,
                                pageHeightPx: displayH,
                              };
                            }}
                            className="absolute bottom-0 right-0 w-3 h-3 bg-blue-600 cursor-nwse-resize rounded-tl-sm"
                          />
                        )}
                      </div>
                    );
                  })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
