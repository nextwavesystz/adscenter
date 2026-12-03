import { Loader2, RotateCcw, Volume2, VolumeX, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { VoiceTutorialStatus } from '../hooks/useVoiceTutorial';
import { OS_SPRING_CONTROL, OS_SPRING_SOFT, OS_TAP } from '../utils/motion';

interface VoiceTutorialBannerProps {
  open: boolean;
  title: string;
  cueLabel?: string;
  status: VoiceTutorialStatus;
  error?: string | null;
  variant?: 'light' | 'dark';
  onReplay: () => void;
  onStop: () => void;
  onClose: () => void;
}

export function VoiceTutorialBanner({
  open,
  title,
  cueLabel,
  status,
  error,
  variant = 'light',
  onReplay,
  onStop,
  onClose,
}: VoiceTutorialBannerProps) {
  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';
  const isDark = variant === 'dark';

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: -10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.98 }}
          transition={OS_SPRING_SOFT}
          className={`transform-gpu flex items-center justify-between gap-2.5 rounded-[18px] border px-3.5 py-2.5 shadow-xs ${
            isDark
              ? 'border-sky-400/25 bg-[#0B2249]/85 text-white backdrop-blur-xl'
              : 'border-[#CFE0F5] bg-[#EAF2FE] text-[#0A192F]'
          }`}
          role="region"
          aria-live="polite"
          aria-label={title}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`grid size-8 shrink-0 place-items-center rounded-full ${
                isDark ? 'bg-sky-400/20 text-sky-300' : 'bg-[#155EEF]/12 text-[#155EEF]'
              }`}
            >
              {isLoading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Volume2 className="size-4 animate-pulse" aria-hidden="true" />
              ) : (
                <VolumeX className="size-4" aria-hidden="true" />
              )}
            </span>

            <div className="min-w-0">
              <p
                className={`truncate text-xs font-bold ${
                  isDark ? 'text-white' : 'text-[#0A192F]'
                }`}
              >
                {error
                  ? error
                  : isLoading
                    ? 'Inaandaa sauti ya mwongozo...'
                    : status === 'needs-tap'
                      ? 'Gusa Rudia kusikiliza sauti'
                      : cueLabel || title}
              </p>
              <p
                className={`truncate text-[11px] font-medium ${
                  isDark ? 'text-blue-200/80' : 'text-slate-600'
                }`}
              >
                {title}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <motion.button
              whileTap={OS_TAP}
              transition={OS_SPRING_CONTROL}
              type="button"
              onClick={isPlaying || isLoading ? onStop : onReplay}
              className={`transform-gpu inline-flex min-h-8 items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-bold transition-colors ${
                isDark
                  ? 'border border-sky-400/30 bg-white/10 text-sky-200 hover:bg-white/15'
                  : 'border border-[#CFE0F5] bg-white text-[#155EEF] hover:bg-[#F5F9FF]'
              }`}
            >
              {isPlaying || isLoading ? (
                <>
                  <VolumeX className="size-3" aria-hidden="true" />
                  <span>Zima</span>
                </>
              ) : (
                <>
                  <RotateCcw className="size-3" aria-hidden="true" />
                  <span>{status === 'error' ? 'Jaribu' : 'Rudia'}</span>
                </>
              )}
            </motion.button>

            <motion.button
              whileTap={OS_TAP}
              transition={OS_SPRING_CONTROL}
              type="button"
              onClick={onClose}
              aria-label="Funga mwongozo wa sauti"
              className={`transform-gpu grid size-8 place-items-center rounded-xl transition-colors ${
                isDark
                  ? 'text-blue-200/75 hover:bg-white/10 hover:text-white'
                  : 'text-slate-500 hover:bg-white/70 hover:text-[#0A192F]'
              }`}
            >
              <X className="size-3.5" aria-hidden="true" />
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
