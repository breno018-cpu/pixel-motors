import { supabase } from '@/integrations/supabase/client';
import type { CounterReceiptTemplate } from '@/lib/counterReceiptPdf';
import { getPdfTemplateBlob, savePdfTemplateBlob } from '@/lib/counterReceiptPdfTemplate';
import { getDocxTemplateBlob, saveDocxTemplateBlob } from '@/lib/counterReceiptDocx';

const CLOUD_BUCKET = 'contract-assets';
const CLOUD_STATE_PATH = 'counter-receipts/state.json';
const CLOUD_BLOBS_PREFIX = 'counter-receipts/blobs';

export interface CounterReceiptCloudState {
  version: 1;
  updatedAt: string;
  templates: CounterReceiptTemplate[];
  catalogItems: any[];
  sequence: number;
  history: any[];
  usedRandom4: string[];
  exclusiveAccessToken?: string;
}

export async function pushCounterReceiptCloudBackup(payload: {
  templates: CounterReceiptTemplate[];
  catalogItems: any[];
  sequence: number;
  history: any[];
  usedRandom4: string[];
  exclusiveAccessToken?: string;
}): Promise<{ ok: boolean; uploadedBlobs: number }> {
  let uploadedBlobs = 0;

  try {
    // 1. Sobe os arquivos binários (PDF / DOCX) dos modelos vinculados no IndexedDB
    for (const tpl of payload.templates) {
      const pdfKey = tpl.pdfStorageKey || (tpl.kind === 'pdf' ? tpl.id : '');
      if (pdfKey) {
        try {
          const buf = (await getPdfTemplateBlob(tpl.id)) || (tpl.pdfStorageKey ? await getPdfTemplateBlob(tpl.pdfStorageKey) : null);
          if (buf && buf.byteLength > 0) {
            const blob = new Blob([buf], { type: 'application/pdf' });
            const { error } = await supabase.storage
              .from(CLOUD_BUCKET)
              .upload(`${CLOUD_BLOBS_PREFIX}/${pdfKey}.pdf`, blob, {
                upsert: true,
                contentType: 'application/pdf',
                cacheControl: '0',
              });
            if (!error) uploadedBlobs += 1;
          }
        } catch {
          // ignora falha pontual de blob
        }
      }

      const docxKey = tpl.docxStorageKey || (tpl.kind === 'docx' ? tpl.id : '');
      if (docxKey) {
        try {
          const buf = (await getDocxTemplateBlob(tpl.id)) || (tpl.docxStorageKey ? await getDocxTemplateBlob(tpl.docxStorageKey) : null);
          if (buf && buf.byteLength > 0) {
            const blob = new Blob([buf], {
              type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            });
            const { error } = await supabase.storage
              .from(CLOUD_BUCKET)
              .upload(`${CLOUD_BLOBS_PREFIX}/${docxKey}.docx`, blob, {
                upsert: true,
                contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                cacheControl: '0',
              });
            if (!error) uploadedBlobs += 1;
          }
        } catch {
          // ignora falha pontual de blob
        }
      }
    }

    // 2. Sobe o JSON completo de estado (templates, overlays, células, catálogo, sequência, códigos únicos)
    const stateDoc: CounterReceiptCloudState = {
      version: 1,
      updatedAt: new Date().toISOString(),
      templates: payload.templates,
      catalogItems: payload.catalogItems,
      sequence: payload.sequence,
      history: payload.history.slice(0, 120),
      usedRandom4: payload.usedRandom4,
      exclusiveAccessToken: payload.exclusiveAccessToken,
    };

    const jsonBlob = new Blob([JSON.stringify(stateDoc)], { type: 'application/json' });
    const { error } = await supabase.storage
      .from(CLOUD_BUCKET)
      .upload(CLOUD_STATE_PATH, jsonBlob, {
        upsert: true,
        contentType: 'application/json',
        cacheControl: '0',
      });

    return { ok: !error, uploadedBlobs };
  } catch {
    return { ok: false, uploadedBlobs };
  }
}

export async function pullCounterReceiptCloudBackup(): Promise<CounterReceiptCloudState | null> {
  try {
    const { data, error } = await supabase.storage
      .from(CLOUD_BUCKET)
      .download(`${CLOUD_STATE_PATH}?t=${Date.now()}`);
    if (error || !data) return null;

    const text = await data.text();
    const parsed = JSON.parse(text) as CounterReceiptCloudState;
    if (!parsed || !Array.isArray(parsed.templates)) return null;

    // Restaura arquivos PDF/DOCX ausentes no IndexedDB local
    for (const tpl of parsed.templates) {
      const pdfKey = tpl.pdfStorageKey || (tpl.kind === 'pdf' ? tpl.id : '');
      if (pdfKey) {
        try {
          const existing = await getPdfTemplateBlob(tpl.id);
          if (!existing || existing.byteLength === 0) {
            const { data: pdfData } = await supabase.storage
              .from(CLOUD_BUCKET)
              .download(`${CLOUD_BLOBS_PREFIX}/${pdfKey}.pdf?t=${Date.now()}`);
            if (pdfData) {
              const buf = await pdfData.arrayBuffer();
              if (buf.byteLength > 0) {
                await savePdfTemplateBlob(tpl.id, buf);
              }
            }
          }
        } catch {
          // ignora falha pontual
        }
      }

      const docxKey = tpl.docxStorageKey || (tpl.kind === 'docx' ? tpl.id : '');
      if (docxKey) {
        try {
          const existing = await getDocxTemplateBlob(tpl.id);
          if (!existing || existing.byteLength === 0) {
            const { data: docxData } = await supabase.storage
              .from(CLOUD_BUCKET)
              .download(`${CLOUD_BLOBS_PREFIX}/${docxKey}.docx?t=${Date.now()}`);
            if (docxData) {
              const buf = await docxData.arrayBuffer();
              if (buf.byteLength > 0) {
                await saveDocxTemplateBlob(tpl.id, buf);
              }
            }
          }
        } catch {
          // ignora falha pontual
        }
      }
    }

    return parsed;
  } catch {
    return null;
  }
}

export async function verifyExclusiveAccessToken(token?: string | null): Promise<boolean> {
  const clean = (token || '').trim();
  if (!clean || clean.length < 8) return false;

  try {
    const localToken = localStorage.getItem('dealflow_exclusive_faturamento_token_v1');
    if (localToken && localToken === clean) return true;
  } catch {
    // ignore
  }

  try {
    const { data: pub } = supabase.storage.from(CLOUD_BUCKET).getPublicUrl(CLOUD_STATE_PATH);
    if (pub?.publicUrl) {
      const res = await fetch(`${pub.publicUrl}?t=${Date.now()}`);
      if (res.ok) {
        const json = (await res.json()) as CounterReceiptCloudState;
        if (json?.exclusiveAccessToken && json.exclusiveAccessToken === clean) {
          return true;
        }
      }
    }
  } catch {
    // fallback via authenticated download if needed
  }

  return false;
}
