import { ArrowRight, Check, Loader2, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DASHBOARD_THEMES, type DashboardTierTheme } from '../constants/themes';
import { OS_SPRING_CONTROL, OS_SPRING_SHEET, OS_TAP } from '../utils/motion';
import { unlockAudio } from '../utils/sound';

export interface TourCue {
  atSeconds: number;
  selector: string;
  hintLabel?: string;
}

export interface TourStep {
  id: string;
  selector: string;
  cues?: TourCue[];
  title: string;
  description: string;
  speechText: string;
  audioUrl?: string;
  screen: 'welcome' | 'dashboard';
}

export const GUEST_TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome-start',
    selector: '[data-tour="welcome-start"]',
    screen: 'welcome',
    title: 'Anza hapa',
    description:
      'Kuanza kuangalia video za wafanyabiashara kwenye jukwaa hili na kupokea pesa kwa kila video unayotazama au kununua bidhaa zao utakazo zipenda, bonyeza hapa.',
    speechText:
      'Karibu AdsCenter. <breath> Kuanza kuangalia video za wafanyabiashara kwenye jukwaa hili, na kupokea pesa kwa kila video unayotazama, au kununua bidhaa zao utakazozipenda, <breath> bonyeza hapa.',
    audioUrl: '/audio/welcome-start.mp3',
  },
  {
    id: 'dashboard-wallet',
    selector: '[data-tour="dashboard-wallet"]',
    screen: 'dashboard',
    title: 'Fuatilia Mapato Yako',
    description:
      'Hapa kwenye Net Profit na Balance utaona salio lako likiongezeka papo hapo kila unapomaliza kutazama video ya mfanyabiashara.',
    speechText:
      'Hapa juu kwenye Net Profit na Balance, <breath> utaona pesa zako zikiongezeka papo hapo, kila unapomaliza kutazama video moja hadi mwisho.',
    audioUrl: '/audio/dashboard-wallet.mp3',
  },
  {
    id: 'dashboard-tasks',
    selector: '[data-tour="dashboard-tasks"]',
    cues: [
      {
        atSeconds: 0,
        selector: '[data-tour="dashboard-tasks"]',
        hintLabel: 'Chagua video',
      },
      {
        atSeconds: 3.75,
        selector: '[data-tour="first-video-play"]',
        hintLabel: 'Bonyeza Play',
      },
      {
        atSeconds: 7.65,
        selector: '[data-tour="first-video-buy"]',
        hintLabel: 'Bonyeza Nunua / Buy',
      },
    ],
    screen: 'dashboard',
    title: 'Chagua na Tazama Video',
    description:
      'Chagua kundi au video unayoipenda hapa chini. Bonyeza Play kuitazama na ulipwe, au bonyeza Nunua kuwasiliana na muuzaji moja kwa moja.',
    speechText:
      'Chagua video ya mfanyabiashara unayoipenda, hapa chini. <breath> Bonyeza Play, kuitazama hadi sekunde ziishe upate malipo, <breath> au bonyeza Nunua, kuwasiliana na muuzaji moja kwa moja.',
    audioUrl: '/audio/dashboard-tasks.mp3',
  },
  {
    id: 'dashboard-payout',
    selector: '[data-tour="dashboard-withdraw"]',
    cues: [
      {
        atSeconds: 0,
        selector: '[data-tour="dashboard-withdraw"]',
        hintLabel: 'Bonyeza Toa pesa',
      },
      {
        atSeconds: 5.85,
        selector: '[data-tour="dashboard-account-cta"], [data-tour="dashboard-payout"]',
        hintLabel: 'Chagua Package & Fungua Account',
      },
    ],
    screen: 'dashboard',
    title: 'Jisajili & Toa Pesa',
    description:
      'Bonyeza Toa pesa. Ili malipo yako yasipotee, unapaswa kufungua account na kuweka namba yako ya simu ambayo itatumika kupokea pesa, kisha uchague package (TSh 20,000/=, 30,000/=, au 50,000/=).',
    speechText:
      'Ukishakusanya salio lako na ukihitaji kutoa pesa, <breath> bonyeza Toa pesa. Ili malipo yako yasipotee, unapaswa kufungua account na kuweka namba yako ya simu, ambayo itatumika kupokea pesa. <breath> Unapofungua account, utatakiwa kuchagua kati ya package tatu: ya kwanza shilingi elfu ishirini, ya pili elfu thelathini, au ya tatu shilingi elfu hamsini. <breath> Baada ya hapo, utaweza kupokea malipo yako kwa usalama.',
    audioUrl: '/audio/dashboard-payout.mp3',
  },
];

const ACCOUNT_PASS_STEP: TourStep = {
  id: 'dashboard-account-pass',
  selector: '[data-tour="dashboard-account-pass"]',
  cues: [
    {
      atSeconds: 0,
      selector: '[data-tour="dashboard-account-pass"]',
      hintLabel: 'Taarifa za Akaunti Yako',
    },
    {
      atSeconds: 14.0,
      selector: '[data-tour="dashboard-account-cta"]',
      hintLabel: 'Akaunti Yako & Daraja',
    },
  ],
  screen: 'dashboard',
  title: 'Taarifa za Akaunti Yako',
  description:
    'Hii ndiyo akaunti yako na taarifa zake muhimu: jina lako, username, package uliyolipa, pamoja na hela unayoingiza. Bonyeza Akaunti Yako kuona link ya mwaliko au kupandisha daraja.',
  speechText:
    'Karibu kwenye akaunti yako. <breath> Hii hapa juu ndiyo akaunti yako, na hizo hapo ndizo taarifa za akaunti yako, ikiwemo jina lako, username, package uliyolipa, na hela unayoingiza. <breath> Ukibonyeza Akaunti Yako hapo, unaweza kuona maelezo zaidi au kupandisha daraja wakati wowote.',
  audioUrl: '/audio/dashboard-account-pass.mp3',
};

const PENDING_ACCOUNT_PASS_STEP: TourStep = {
  id: 'dashboard-account-pass-pending',
  selector: '[data-tour="dashboard-account-pass"]',
  cues: [
    {
      atSeconds: 0,
      selector: '[data-tour="dashboard-account-pass"]',
      hintLabel: 'Taarifa za Akaunti Yako',
    },
    {
      atSeconds: 5.5,
      selector: '[data-tour="dashboard-account-cta"]',
      hintLabel: 'Kamilisha Malipo',
    },
  ],
  screen: 'dashboard',
  title: 'Taarifa za Akaunti Yako',
  description:
    'Hii ndiyo akaunti yako na taarifa zake. Bonyeza Kamilisha Malipo kulipia package yako ili kuwasha huduma zote kikamilifu.',
  speechText:
    'Karibu kwenye akaunti yako. <breath> Hii hapa juu ndiyo akaunti yako na taarifa zake. <breath> Bonyeza Kamilisha Malipo ili kulipia package yako na kufungua huduma zote kikamilifu.',
  audioUrl: '/audio/dashboard-account-pass-pending.mp3',
};

export const MEMBER_TOUR_STEPS: TourStep[] = [
  GUEST_TOUR_STEPS[0],
  ACCOUNT_PASS_STEP,
  GUEST_TOUR_STEPS[1],
  GUEST_TOUR_STEPS[2],
  {
    id: 'dashboard-team',
    selector: '[data-tour="nav-team"], [data-tour="quick-team"]',
    cues: [
      {
        atSeconds: 0,
        selector: '[data-tour="nav-team"], [data-tour="quick-team"]',
        hintLabel: 'Fungua Timu Yangu',
      },
    ],
    screen: 'dashboard',
    title: 'Timu Yangu & Kamisheni Level 1–3',
    description:
      'Fungua ukurasa wa Timu Yangu kunakili link yako ya mwaliko, kufuatilia Team Level 1, 2 na 3, na kuona status pamoja na kamisheni za kila mwanachama.',
    speechText:
      'Hapa kwenye Timu Yangu, <breath> utapata link yako ya kualika marafiki, na kuona wanachama wote wa Team Level one, two, na three, <breath> pamoja na kamisheni zako za kila aliyelipia.',
    audioUrl: '/audio/dashboard-team.mp3',
  },
  {
    id: 'dashboard-payout-member',
    selector: '[data-tour="dashboard-withdraw"]',
    screen: 'dashboard',
    title: 'Toa Pesa & Fuatilia Salio',
    description:
      'Bonyeza Toa pesa wakati wowote kutuma ombi la malipo kwenda namba yako ya simu iliyothibitishwa, na uangalie historia yako ya miamala hapa chini.',
    speechText:
      'Ukishakusanya salio lako na ukihitaji kutoa pesa, <breath> bonyeza Toa pesa hapa ili kutuma ombi la malipo kwenda namba yako ya simu iliyothibitishwa.',
    audioUrl: '/audio/dashboard-payout-member.mp3',
  },
];

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface SpotlightVoiceGuideProps {
  active: boolean;
  stepIndex: number;
  currentScreen: 'welcome' | 'dashboard';
  hasAccount?: boolean;
  isActivatedMember?: boolean;
  theme?: DashboardTierTheme;
  onStepChange: (nextIndex: number) => void;
  onRequestDashboard: () => void;
  onClose: () => void;
}

const audioUrlCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<string>>();

async function fetchStepVoiceUrl(targetStep: TourStep): Promise<string> {
  const cacheKey = targetStep.id;
  const cached = audioUrlCache.get(cacheKey);
  if (cached) return cached;

  const existing = inFlightRequests.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    if (targetStep.audioUrl) {
      try {
        const staticRes = await fetch(targetStep.audioUrl);
        const contentType = staticRes.headers.get('content-type') || '';
        if (staticRes.ok && contentType.includes('audio')) {
          const blob = await staticRes.blob();
          if (blob.size > 1000) {
            const objectUrl = URL.createObjectURL(blob);
            audioUrlCache.set(cacheKey, objectUrl);
            return objectUrl;
          }
        }
      } catch {
        // Fall through to live server endpoint
      }
    }

    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: targetStep.speechText }),
    });

    if (!res.ok) {
      let message = 'Imeshindikana kupakia sauti ya mwongozo.';
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) message = errBody.error;
      } catch {
        // Ignore parse error
      }
      throw new Error(message);
    }

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    audioUrlCache.set(cacheKey, objectUrl);
    return objectUrl;
  })();

  inFlightRequests.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

function getCueIndexForTime(cues: TourCue[] | undefined, seconds: number): number {
  if (!cues || cues.length === 0) return 0;
  let matched = 0;
  for (let i = 0; i < cues.length; i += 1) {
    if (seconds >= cues[i].atSeconds) {
      matched = i;
    }
  }
  return matched;
}

export const PENDING_TOUR_STEPS: TourStep[] = [
  GUEST_TOUR_STEPS[0],
  PENDING_ACCOUNT_PASS_STEP,
  GUEST_TOUR_STEPS[1],
  GUEST_TOUR_STEPS[2],
  GUEST_TOUR_STEPS[3],
];

export function SpotlightVoiceGuide({
  active,
  stepIndex,
  currentScreen,
  hasAccount = false,
  isActivatedMember = false,
  theme = DASHBOARD_THEMES.pro,
  onStepChange,
  onRequestDashboard,
  onClose,
}: SpotlightVoiceGuideProps) {
  const activeSteps = isActivatedMember
    ? MEMBER_TOUR_STEPS
    : hasAccount
      ? PENDING_TOUR_STEPS
      : GUEST_TOUR_STEPS;
  const safeStepIndex = Math.max(0, Math.min(stepIndex, activeSteps.length - 1));
  const step = activeSteps[safeStepIndex] ?? activeSteps[0];
  const [cueIndex, setCueIndex] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [viewport, setViewport] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? window.innerHeight : 844,
  });

  const [muted, setMuted] = useState(false);
  const [audioStatus, setAudioStatus] = useState<
    'idle' | 'loading' | 'playing' | 'needs-tap' | 'paused' | 'error'
  >('idle');
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playTokenRef = useRef(0);

  const activeCue = step.cues?.[cueIndex];
  const activeSelector = activeCue?.selector ?? step.selector;

  const stopAudio = useCallback(() => {
    playTokenRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.ontimeupdate = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
    }
  }, []);

  const attachAudioCueSync = useCallback(
    (audio: HTMLAudioElement, targetStep: TourStep, token: number, allowApiFallback: boolean) => {
      const syncCue = () => {
        if (token !== playTokenRef.current) return;
        const nextCueIdx = getCueIndexForTime(targetStep.cues, audio.currentTime);
        setCueIndex((prev) => (prev === nextCueIdx ? prev : nextCueIdx));
      };

      audio.ontimeupdate = syncCue;
      audio.onended = () => {
        if (token === playTokenRef.current) {
          setAudioStatus('paused');
        }
      };
      audio.onerror = async () => {
        if (token !== playTokenRef.current) return;
        if (allowApiFallback) {
          try {
            const url = await fetchStepVoiceUrl(targetStep);
            if (token !== playTokenRef.current) return;
            audio.src = url;
            attachAudioCueSync(audio, targetStep, token, false);
            await audio.play();
            if (token === playTokenRef.current) setAudioStatus('playing');
            return;
          } catch (err) {
            if (token !== playTokenRef.current) return;
            const msg = err instanceof Error ? err.message : 'Sauti imeshindwa kucheza.';
            setAudioStatus('error');
            setAudioError(msg);
            return;
          }
        }
        setAudioStatus('error');
        setAudioError('Sauti imeshindwa kucheza.');
      };
    },
    [],
  );

  const playStepVoice = useCallback(
    (targetStep: TourStep) => {
      setCueIndex(0);

      if (muted) {
        stopAudio();
        setAudioStatus('paused');
        return;
      }

      stopAudio();
      const token = playTokenRef.current;
      setAudioError(null);

      const audio = audioRef.current;
      if (!audio) return;

      const cachedUrl = audioUrlCache.get(targetStep.id);
      const nextSrc = cachedUrl || targetStep.audioUrl;

      setAudioStatus('loading');

      if (!nextSrc) {
        void fetchStepVoiceUrl(targetStep)
          .then((url) => {
            if (token !== playTokenRef.current) return;
            if (audio.getAttribute('src') !== url) {
              audio.src = url;
            }
            audio.currentTime = 0;
            attachAudioCueSync(audio, targetStep, token, false);
            return audio.play().then(() => {
              if (token === playTokenRef.current) {
                setAudioStatus('playing');
              }
            });
          })
          .catch((err) => {
            if (token !== playTokenRef.current) return;
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
              setAudioStatus('needs-tap');
              return;
            }
            setAudioStatus('error');
            setAudioError(err instanceof Error ? err.message : 'Sauti imeshindwa kucheza.');
          });
        return;
      }

      if (audio.getAttribute('src') !== nextSrc) {
        audio.src = nextSrc;
      }
      audio.currentTime = 0;
      attachAudioCueSync(audio, targetStep, token, !cachedUrl);

      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            if (token === playTokenRef.current) {
              setAudioStatus('playing');
            }
          })
          .catch(() => {
            if (token === playTokenRef.current) {
              setAudioStatus('needs-tap');
            }
          });
      }
    },
    [muted, stopAudio, attachAudioCueSync],
  );

  // Trigger audio immediately when step becomes active or changes, and prefetch next step
  useEffect(() => {
    setCueIndex(0);

    if (!active) {
      stopAudio();
      setAudioStatus('idle');
      return;
    }

    if (step.screen !== currentScreen) return;

    playStepVoice(step);

    const nextStep = activeSteps[safeStepIndex + 1];
    if (nextStep) {
      void fetchStepVoiceUrl(nextStep).catch(() => {});
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && audioRef.current?.paused && !muted) {
        playStepVoice(step);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stopAudio();
    };
  }, [active, activeSteps, safeStepIndex, step, currentScreen, muted, playStepVoice, stopAudio]);

  // Fallback cue progression if audio is muted so visual highlight still demonstrates Play & Nunua
  useEffect(() => {
    if (!active || step.screen !== currentScreen || !step.cues || step.cues.length <= 1) return;
    if (!muted) return;

    const timers = step.cues.slice(1).map((cue, idx) =>
      window.setTimeout(() => {
        setCueIndex(idx + 1);
      }, cue.atSeconds * 1000),
    );

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [active, muted, step, currentScreen]);

  // If browser autoplay policy blocked audio before first touch, unlock & start immediately on any valid activation gesture
  useEffect(() => {
    if (!active || audioStatus !== 'needs-tap' || muted) return;

    let playingStarted = false;
    const handleFirstGesture = () => {
      if (playingStarted) return;
      unlockAudio();
      const existing = audioRef.current;
      if (existing) {
        existing
          .play()
          .then(() => {
            playingStarted = true;
            cleanup();
            setAudioStatus('playing');
          })
          .catch(() => {
            // Wait for touchend/click activation in the same tap sequence
          });
      } else {
        playStepVoice(step);
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointerup', handleFirstGesture, { capture: true });
      window.removeEventListener('touchend', handleFirstGesture, { capture: true });
      window.removeEventListener('click', handleFirstGesture, { capture: true });
      window.removeEventListener('keydown', handleFirstGesture, { capture: true });
    };

    window.addEventListener('pointerup', handleFirstGesture, { capture: true });
    window.addEventListener('touchend', handleFirstGesture, { capture: true, passive: true });
    window.addEventListener('click', handleFirstGesture, { capture: true });
    window.addEventListener('keydown', handleFirstGesture, { capture: true });

    return cleanup;
  }, [active, audioStatus, muted, playStepVoice, step]);

  // Measure active target selector & smoothly track entrance transforms / cue transitions
  useEffect(() => {
    if (!active) {
      setRect(null);
      return;
    }

    let cancelled = false;
    let scrollTimeout: number | undefined;
    let rafId = 0;
    let trackRafId = 0;

    const pickVisibleEl = (selectorList: string): HTMLElement | null => {
      const candidates = document.querySelectorAll<HTMLElement>(selectorList);
      for (const node of candidates) {
        const b = node.getBoundingClientRect();
        if (b.width > 0 && b.height > 0) return node;
      }
      return null;
    };

    const findTargetEl = () => {
      return pickVisibleEl(activeSelector) ?? pickVisibleEl(step.selector);
    };

    const measure = () => {
      if (cancelled) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport((prev) => (prev.width === vw && prev.height === vh ? prev : { width: vw, height: vh }));
      const el = findTargetEl();
      if (!el) {
        setRect(null);
        return;
      }
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;

      const pad = 8;
      const nextRect: TargetRect = {
        top: Math.round(Math.max(4, box.top - pad)),
        left: Math.round(Math.max(4, box.left - pad)),
        width: Math.round(Math.min(window.innerWidth - 8, box.width + pad * 2)),
        height: Math.round(box.height + pad * 2),
      };

      setRect((prev) => {
        if (
          prev &&
          Math.abs(prev.top - nextRect.top) < 1 &&
          Math.abs(prev.left - nextRect.left) < 1 &&
          Math.abs(prev.width - nextRect.width) < 1 &&
          Math.abs(prev.height - nextRect.height) < 1
        ) {
          return prev;
        }
        return nextRect;
      });
    };

    const startSettlingTrack = () => {
      const startTs = performance.now();
      const tick = (now: number) => {
        if (cancelled) return;
        measure();
        if (now - startTs < 900) {
          trackRafId = window.requestAnimationFrame(tick);
        }
      };
      trackRafId = window.requestAnimationFrame(tick);
    };

    const locateAndScroll = () => {
      if (cancelled) return;
      const el = findTargetEl();
      if (!el) {
        rafId = window.requestAnimationFrame(locateAndScroll);
        return;
      }

      const box = el.getBoundingClientRect();
      const needsScroll = box.top < 72 || box.bottom > window.innerHeight - 230;
      if (needsScroll && step.screen === 'dashboard') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scrollTimeout = window.setTimeout(measure, 360);
      }
      startSettlingTrack();
    };

    const delayMs = step.screen === 'dashboard' && cueIndex === 0 ? 220 : 20;
    const initDelay = window.setTimeout(locateAndScroll, delayMs);

    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });

    const observer = new MutationObserver((mutations) => {
      const hasExternalChange = mutations.some((m) => {
        const targetEl = m.target instanceof Element ? m.target : m.target.parentElement;
        return !targetEl?.closest('[data-spotlight-overlay="true"]');
      });
      if (hasExternalChange) {
        measure();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      cancelled = true;
      window.clearTimeout(initDelay);
      if (scrollTimeout) window.clearTimeout(scrollTimeout);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (trackRafId) window.cancelAnimationFrame(trackRafId);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [active, activeSelector, step.selector, step.screen, currentScreen, cueIndex]);

  const handleNext = () => {
    unlockAudio();
    if (safeStepIndex === 0 && currentScreen === 'welcome') {
      onRequestDashboard();
      onStepChange(1);
      return;
    }
    if (safeStepIndex < activeSteps.length - 1) {
      onStepChange(safeStepIndex + 1);
    } else {
      stopAudio();
      onClose();
    }
  };

  const handleSkip = () => {
    stopAudio();
    onClose();
  };

  const handleToggleMute = () => {
    unlockAudio();
    if (!muted) {
      setMuted(true);
      stopAudio();
      setAudioStatus('paused');
    } else {
      setMuted(false);
      setTimeout(() => {
        playStepVoice(step);
      }, 20);
    }
  };

  const handleManualPlay = () => {
    unlockAudio();
    setMuted(false);
    const existing = audioRef.current;
    if (existing && audioStatus === 'needs-tap') {
      existing
        .play()
        .then(() => setAudioStatus('playing'))
        .catch(() => playStepVoice(step));
      return;
    }
    playStepVoice(step);
  };

  // Decide card placement (top vs bottom) so it never covers the highlighted element
  const placeCardAtTop =
    rect !== null &&
    rect.top > 280 &&
    rect.top + rect.height > viewport.height * 0.54;

  const isLastStep = safeStepIndex === activeSteps.length - 1;

  return (
    <>
      <audio ref={audioRef} autoPlay playsInline preload="auto" className="hidden" />
      <AnimatePresence>
        {active && (
          <div
            data-spotlight-overlay="true"
            className="fixed inset-0 z-[80] pointer-events-none"
            aria-live="polite"
            role="dialog"
            aria-modal="true"
            aria-label={`Mwongozo hatua ${safeStepIndex + 1} kati ya ${activeSteps.length}`}
          >
          {/* Dimmed backdrop when target is still mounting */}
          {!rect && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className={`pointer-events-auto fixed inset-0 backdrop-blur-[2px] ${theme.spotlightBackdropClass}`}
            />
          )}

          {/* Crisp Spotlight Cutout Ring (Animates smoothly between Category -> Play -> Buy) */}
          {rect && (
            <>
              <motion.div
                initial={false}
                animate={{
                  top: rect.top,
                  left: rect.left,
                  width: rect.width,
                  height: rect.height,
                }}
                transition={OS_SPRING_SHEET}
                className={`pointer-events-none fixed rounded-[20px] border-2 ${theme.spotlightRingClass}`}
              />

              {/* Allow clicking the highlighted CTA directly on Step 1 */}
              {safeStepIndex === 0 && currentScreen === 'welcome' && (
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="Anza Sasa · Ingia Dashboard"
                  style={{
                    top: rect.top,
                    left: rect.left,
                    width: rect.width,
                    height: rect.height,
                  }}
                  className="pointer-events-auto fixed cursor-pointer rounded-[20px] bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                />
              )}
            </>
          )}

          {/* Modern Native-OS Mwongozo Card matching Active Package Theme */}
          <motion.div
            key={step.id}
            initial={{ opacity: 0, y: placeCardAtTop ? -14 : 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: placeCardAtTop ? -10 : 14, scale: 0.98 }}
            transition={OS_SPRING_SHEET}
            className={`pointer-events-auto fixed inset-x-0 mx-auto w-[calc(100%-1.5rem)] max-w-md rounded-[26px] border p-5 text-white shadow-2xl backdrop-blur-2xl transition-colors duration-300 ${theme.spotlightCardClass} ${
              placeCardAtTop ? 'top-4 sm:top-6' : 'bottom-4 sm:bottom-6'
            }`}
          >
            {/* Header Row: Collision-free responsive layout */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-extrabold tracking-wider uppercase ${theme.spotlightBadgeClass}`}>
                MWONGOZO {safeStepIndex + 1}/{activeSteps.length}
              </span>

              <div className="flex shrink-0 items-center gap-1.5">
                {audioStatus === 'needs-tap' || audioStatus === 'paused' ? (
                  <motion.button
                    whileTap={OS_TAP}
                    transition={OS_SPRING_CONTROL}
                    type="button"
                    onClick={handleManualPlay}
                    className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${theme.spotlightControlBtnClass}`}
                  >
                    <Volume2 className={`size-3.5 shrink-0 ${theme.kickerTextClass}`} aria-hidden="true" />
                    <span>{audioStatus === 'needs-tap' ? 'Washa Sauti' : 'Rudia Sauti'}</span>
                  </motion.button>
                ) : audioStatus === 'loading' ? (
                  <span className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white/5 px-2.5 py-1 text-[11px] font-medium ${theme.spotlightBodyTextClass}`}>
                    <Loader2 className={`size-3.5 shrink-0 animate-spin ${theme.kickerTextClass}`} aria-hidden="true" />
                    <span>Inaandaa...</span>
                  </span>
                ) : audioStatus === 'playing' ? (
                  <motion.button
                    whileTap={OS_TAP}
                    transition={OS_SPRING_CONTROL}
                    type="button"
                    onClick={handleToggleMute}
                    aria-label="Zima sauti"
                    className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${theme.spotlightControlBtnClass}`}
                  >
                    <Volume2 className={`size-3.5 shrink-0 animate-pulse ${theme.kickerTextClass}`} aria-hidden="true" />
                    <span>Inaongea</span>
                  </motion.button>
                ) : (
                  <motion.button
                    whileTap={OS_TAP}
                    transition={OS_SPRING_CONTROL}
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={muted ? 'Washa sauti' : 'Zima sauti'}
                    className={`grid size-8 shrink-0 place-items-center rounded-lg bg-white/5 transition-colors hover:bg-white/10 ${theme.spotlightBodyTextClass}`}
                  >
                    {muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                  </motion.button>
                )}

                <button
                  type="button"
                  onClick={handleSkip}
                  className="min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-white/75 transition-colors hover:bg-white/10 hover:text-white"
                >
                  Ruka
                </button>
              </div>
            </div>

            {activeCue?.hintLabel && (
              <div className="mt-2.5">
                <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${theme.spotlightControlBtnClass}`}>
                  <span className={`size-1.5 rounded-full animate-pulse ${theme.spotlightDotActiveClass}`} />
                  <span>{activeCue.hintLabel}</span>
                </span>
              </div>
            )}

            {/* Step Title & Instructions */}
            <h2 className="mt-3 font-display text-xl font-extrabold tracking-tight text-white">
              {step.title}
            </h2>
            <p className={`mt-1.5 text-sm leading-relaxed ${theme.spotlightBodyTextClass}`}>{step.description}</p>

            {audioStatus === 'needs-tap' && (
              <button
                type="button"
                onClick={handleManualPlay}
                className={`mt-3 flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${theme.spotlightControlBtnClass}`}
              >
                <Volume2 className={`size-4 shrink-0 ${theme.kickerTextClass}`} aria-hidden="true" />
                <span>Gusa hapa au popote kusikiliza sauti ya mwongozo</span>
              </button>
            )}

            {audioStatus === 'error' && audioError && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <span className="min-w-0 truncate">{audioError}</span>
                <button
                  type="button"
                  onClick={handleManualPlay}
                  className={`inline-flex shrink-0 items-center gap-1 font-bold hover:underline ${theme.kickerTextClass}`}
                >
                  <RotateCcw className="size-3" />
                  <span>Jaribu tena</span>
                </button>
              </div>
            )}

            {/* Bottom Progress Dots + Endelea CTA */}
            <div className="mt-5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5" aria-label="Hatua za mwongozo">
                {activeSteps.map((s, idx) => {
                  const isCurrent = idx === safeStepIndex;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-label={`Hatua ${idx + 1}`}
                      onClick={() => {
                        unlockAudio();
                        if (s.screen === 'dashboard' && currentScreen === 'welcome') {
                          onRequestDashboard();
                        }
                        if (s.screen === 'welcome' && currentScreen === 'dashboard') {
                          return;
                        }
                        onStepChange(idx);
                      }}
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        isCurrent ? `w-6 ${theme.spotlightDotActiveClass}` : 'w-1.5 bg-white/25 hover:bg-white/45'
                      }`}
                    />
                  );
                })}
              </div>

              <motion.button
                whileTap={OS_TAP}
                transition={OS_SPRING_CONTROL}
                type="button"
                onClick={handleNext}
                className={`inline-flex min-h-11 items-center gap-2 rounded-2xl px-5 py-2.5 font-display text-sm font-extrabold shadow-lg transition-colors ${theme.spotlightNextBtnClass}`}
              >
                <span>{isLastStep ? 'Maliza' : 'Endelea'}</span>
                {isLastStep ? (
                  <Check className="size-4 stroke-[2.6]" aria-hidden="true" />
                ) : (
                  <ArrowRight className="size-4 stroke-[2.5]" aria-hidden="true" />
                )}
              </motion.button>
            </div>
          </motion.div>
        </div>
        )}
      </AnimatePresence>
    </>
  );
}
