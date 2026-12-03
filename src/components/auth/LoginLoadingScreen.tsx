import { cn } from '@/lib/utils';

interface LoginLoadingScreenProps {
  message?: string;
  submessage?: string;
  compact?: boolean;
}

export function LoginLoadingScreen({
  message = 'Inicializando sistema...',
  submessage = 'Sincronizando dados e permissões em tempo real',
  compact = false,
}: LoginLoadingScreenProps) {
  return (
    <div
      className={cn(
        'relative flex min-h-[100dvh] w-full flex-col items-center justify-center overflow-hidden bg-background px-4 text-foreground',
        compact && 'min-h-[260px] rounded-2xl',
      )}
      aria-live="polite"
      role="status"
    >
      {/* Brilho ambiente sutil */}
      {!compact && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div className="h-72 w-72 rounded-full bg-primary/10 blur-3xl animate-pulse" />
        </div>
      )}

      <div className="relative z-10 flex w-full max-w-xs flex-col items-center text-center space-y-5">
        {/* Emblema animado com duplo anel */}
        <div className="relative flex h-16 w-16 items-center justify-center">
          <div className="absolute inset-0 rounded-2xl border-2 border-primary/20" />
          <div
            className="absolute inset-0 rounded-2xl border-2 border-transparent border-t-primary border-r-primary/60 animate-spin"
            style={{ animationDuration: '1.1s' }}
          />
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-md shadow-primary/25">
            <span className="font-display text-sm font-black tracking-tighter">L1M</span>
          </div>
        </div>

        {/* Texto e barra de progresso fluida */}
        <div className="w-full space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
            Grupo L1MA Motors
          </div>
          <p className="text-sm font-semibold text-foreground">{message}</p>
          {submessage && (
            <p className="text-[11px] text-muted-foreground">{submessage}</p>
          )}
        </div>

        <div className="h-1.5 w-48 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full w-1/2 rounded-full bg-gradient-to-r from-primary/40 via-primary to-primary/40"
            style={{
              animation: 'l1ma-loader-slide 1.25s ease-in-out infinite',
            }}
          />
        </div>
      </div>

      <style>{`
        @keyframes l1ma-loader-slide {
          0% { transform: translateX(-110%); }
          100% { transform: translateX(220%); }
        }
      `}</style>
    </div>
  );
}
