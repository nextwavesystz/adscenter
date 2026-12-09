import { ArrowRight, Play, ShieldCheck, Sparkles, TrendingUp, Volume2, Wallet } from 'lucide-react';
import { motion } from 'motion/react';
import {
  captureOriginPoint,
  OS_EASE,
  OS_SPRING_CONTROL,
  OS_SPRING_ELASTIC,
  OS_SPRING_PAGE,
  OS_TAP,
  OS_TAP_ELASTIC,
  triggerHapticTap,
  type ModalOriginPoint,
} from '../utils/motion';
import { unlockAudio } from '../utils/sound';
import { LiveSpringCard } from './LiveSpringCard';

interface WelcomeScreenProps {
  accountLabel?: string;
  onEnter: () => void;
  onReplayGuide?: () => void;
  onOpenRegister: (origin?: ModalOriginPoint | null) => void;
}

export function WelcomeScreen({
  accountLabel,
  onEnter,
  onReplayGuide,
  onOpenRegister,
}: WelcomeScreenProps) {
  const handleStart = () => {
    unlockAudio();
    onEnter();
  };

  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.994 }}
      transition={OS_SPRING_PAGE}
      className="transform-gpu relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#050E1F] text-white"
    >
      {/* Atmospheric Navy Depth Layers */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 80% 55% at 50% -10%, rgba(21, 94, 239, 0.38), transparent 70%), radial-gradient(circle at 85% 85%, rgba(56, 189, 248, 0.16), transparent 45%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.4) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Top Navigation Brand Strip */}
      <header className="relative z-10 mx-auto flex w-full max-w-[1200px] items-center justify-between px-5 pt-6 sm:px-8">
        <div className="flex items-center gap-2.5 font-display text-lg font-extrabold tracking-tight text-white sm:text-xl">
          <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-[#155EEF] to-[#0B3B9E] text-sky-300 ring-1 ring-sky-300/30 shadow-lg shadow-blue-950/50">
            <Play className="size-4 fill-current" aria-hidden="true" />
          </span>
          <span>AdsCenter</span>
        </div>

        <div className="flex items-center gap-2.5">
          {onReplayGuide && (
            <motion.button
              whileTap={OS_TAP}
              transition={OS_SPRING_CONTROL}
              type="button"
              onClick={() => {
                unlockAudio();
                onReplayGuide();
              }}
              className="transform-gpu inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-sky-400/30 bg-[#0B2249]/80 px-3.5 py-2 text-xs font-semibold text-sky-200 backdrop-blur-md transition-colors hover:border-sky-300/50 hover:bg-[#113166] hover:text-white"
            >
              <Volume2 className="size-3.5 text-sky-300" aria-hidden="true" />
              <span>Mwongozo</span>
            </motion.button>
          )}
          <motion.button
            whileTap={OS_TAP}
            transition={OS_SPRING_CONTROL}
            type="button"
            onClick={(e) => {
              unlockAudio();
              onOpenRegister(captureOriginPoint(e));
            }}
            className="transform-gpu inline-flex min-h-10 items-center rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-blue-100 backdrop-blur-md transition-colors hover:border-sky-300/40 hover:bg-white/10 hover:text-white"
          >
            {accountLabel || 'Fungua / Ingia'}
          </motion.button>
        </div>
      </header>

      {/* Center Editorial Hero */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1120px] flex-1 flex-col items-center justify-center px-5 py-10 text-center sm:px-8">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.62, delay: 0.04, ease: OS_EASE }}
          className="inline-flex items-center gap-2 rounded-xl border border-sky-400/25 bg-[#0C2147]/80 px-4 py-2 text-xs font-bold tracking-[0.22em] text-sky-300 uppercase backdrop-blur-md"
        >
          <ShieldCheck className="size-4 shrink-0 text-sky-400" aria-hidden="true" />
          <span>JUKWAA SALAMA</span>
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.68, delay: 0.1, ease: OS_EASE }}
          className="mt-6 font-display font-extrabold tracking-tight text-white"
          style={{
            fontSize: 'clamp(2.25rem, 6.2vw, 4.5rem)',
            lineHeight: 1.05,
            textWrap: 'balance',
          }}
        >
          WELCOME TO{' '}
          <span className="bg-gradient-to-r from-sky-300 via-blue-200 to-white bg-clip-text text-transparent">
            ADSCENTER
          </span>
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.68, delay: 0.16, ease: OS_EASE }}
          className="mt-5 max-w-2xl text-sm leading-relaxed text-blue-100/80 sm:text-lg"
        >
          Tazama video za wafanyabiashara waliothibitishwa; mapato yako yanaongezeka kadri
          unavyotazama video na unaweza kufuatilia kila muamala kwenye dashboard ya kisasa.
        </motion.p>

        {/* Primary Entry CTA */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.68, delay: 0.22, ease: OS_EASE }}
          className="mt-8 flex w-full max-w-md flex-col items-center justify-center gap-3 sm:max-w-none sm:flex-row"
        >
          <motion.button
            whileHover={{ y: -2, scale: 1.01 }}
            whileTap={OS_TAP_ELASTIC}
            transition={OS_SPRING_ELASTIC}
            type="button"
            data-tour="welcome-start"
            onClick={() => {
              triggerHapticTap();
              handleStart();
            }}
            className="transform-gpu inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-[#155EEF] to-[#2563EB] px-8 py-4 font-display text-base font-extrabold tracking-wide text-white shadow-2xl shadow-blue-600/35 ring-1 ring-sky-300/30 transition-colors hover:from-[#1D6BFF] hover:to-[#3B82F6] sm:w-auto"
          >
            <span>Anza Sasa · Ingia Dashboard</span>
            <ArrowRight className="size-5" aria-hidden="true" />
          </motion.button>
        </motion.div>

        {/* Modern 3-Card Bento Feature Strip */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.72, delay: 0.28, ease: OS_EASE }}
          className="mt-12 grid w-full gap-4 text-left sm:grid-cols-3"
        >
          <LiveSpringCard
            jiggleIntensity="playful"
            className="rounded-2xl border border-white/10 bg-[#0A1B3B]/80 p-5 backdrop-blur-md"
          >
            <div className="grid size-10 place-items-center rounded-xl bg-[#155EEF]/20 text-sky-300 ring-1 ring-sky-400/25">
              <Sparkles className="size-5" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-display text-base font-bold text-white">
              Zaidi ya Video 7,000+
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-blue-100/75 sm:text-sm">
              Zaidi ya video 7,000+ za wafanyabiashara zipo kwenye jukwaa hili — chagua unayoipenda
              na uitazame hadi sekunde zikamilike.
            </p>
          </LiveSpringCard>

          <LiveSpringCard
            jiggleIntensity="playful"
            className="rounded-2xl border border-white/10 bg-[#0A1B3B]/80 p-5 backdrop-blur-md"
          >
            <div className="grid size-10 place-items-center rounded-xl bg-[#155EEF]/20 text-sky-300 ring-1 ring-sky-400/25">
              <TrendingUp className="size-5" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-display text-base font-bold text-white">
              Mapato ya Uwazi
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-blue-100/75 sm:text-sm">
              Mapato yanaongezeka kadri unavyotazama video.
            </p>
          </LiveSpringCard>

          <LiveSpringCard
            jiggleIntensity="playful"
            className="rounded-2xl border border-white/10 bg-[#0A1B3B]/80 p-5 backdrop-blur-md"
          >
            <div className="grid size-10 place-items-center rounded-xl bg-[#155EEF]/20 text-sky-300 ring-1 ring-sky-400/25">
              <Wallet className="size-5" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-display text-base font-bold text-white">
              Jukwaa Salama & Haraka
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-blue-100/75 sm:text-sm">
              Fuatilia Net Profit, Balance, na Toa Pesa moja kwa moja kwenye kifaa chako.
            </p>
          </LiveSpringCard>
        </motion.div>
      </div>

      {/* Quiet Bottom Signature */}
      <footer className="relative z-10 mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-center gap-3 px-5 pb-6 text-center text-xs text-blue-200/55 sm:px-8">
        <span>AdsCenter · Jukwaa Salama · Watch. Earn. Repeat.</span>
      </footer>
    </motion.section>
  );
}
