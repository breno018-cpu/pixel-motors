import { useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';

/**
 * Espelha o estoque na planilha em segundo plano.
 * - Dispara 1x ao abrir o app (`verify`)
 * - Reagenda a cada 5 min enquanto o app estiver aberto (`push`)
 * O throttle é aplicado no edge (mínimo 5 min entre execuções), então
 * chamadas extras são absorvidas sem estourar a cota do Google Sheets.
 */
export function StockSyncWatcher() {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    let disabled = false;
    const kick = async (action: 'verify' | 'push') => {
      if (disabled) return;
      try {
        const { error } = await supabase.functions.invoke('sync-stock-sheet', { body: { action } });
        if (error) {
          // Desativa na sessão se a Edge Function não existir (evita 404/CORS repetidos)
          disabled = true;
        }
      } catch {
        disabled = true;
      }
    };

    void kick('verify');
    const interval = window.setInterval(() => void kick('push'), 5 * 60_000);
    return () => window.clearInterval(interval);
  }, []);
  return null;
}