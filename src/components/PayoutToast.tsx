import {
  collection,
  getDocs,
  limit,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { MIN_WITHDRAW_TSH } from '../constants/config';
import { DASHBOARD_THEMES, type DashboardTierTheme } from '../constants/themes';
import { db } from '../lib/firebase';
import { OS_SPRING_TOAST } from '../utils/motion';
import { playNotificationChime, unlockAudio } from '../utils/sound';

const FIRST_NAMES = [
  'Rehema', 'Juma', 'Abdallah', 'Sara', 'Salome', 'Amina', 'John', 'David', 'Sadiki', 'Rosemary',
  'Mariam', 'Hassan', 'Jumanne', 'Kuria', 'Julie', 'Neema', 'Baraka', 'Asha', 'Grace', 'Rajabu',
  'Halima', 'Emmanuel', 'Kelvin', 'Hamisi', 'Salma', 'Ibrahimu', 'Joyce', 'Mohamed', 'Upendo', 'Daniel',
  'Zuhura', 'Godfrey', 'Farida', 'Paschal', 'Mwajuma', 'Elias', 'Nasra', 'Jackson', 'Beatrice', 'Yusuph',
  'Erick', 'Pendo', 'Ramadhani', 'Fatuma', 'Josephat', 'Rukia', 'Dickson', 'Subira', 'Omary', 'Janeth',
  'Benedict', 'Agnes', 'Irene', 'Steven', 'Sophia', 'Esther', 'Joseph', 'Zainabu', 'Bakari', 'Victor',
  'Khadija', 'Hussein', 'Mwanahamisi', 'Frank', 'Ally', 'Hadija', 'Said', 'Mariamu', 'Ismail', 'Veronica',
  'Shaban', 'Gloria', 'Rashid', 'Mwanaidi', 'Peter', 'Lilian', 'Issa', 'Nuru', 'Clement', 'Bahati',
  'Zuberi', 'Wema', 'Selemani', 'Happy', 'Mustafa', 'Fadhila', 'Paul', 'Jackline', 'Haruna', 'Marietha',
];

const SURNAMES = [
  'Mushi', 'Massawe', 'Kimaro', 'Mwakalindile', 'Msigwa', 'Mwenda', 'Mkumbwa', 'Mapunda', 'Shayo', 'Chacha',
  'Mbwambo', 'Ally', 'Nassoro', 'Shirima', 'Ndomba', 'Omari', 'Lyimo', 'Selemani', 'Nyoni', 'Shabani',
  'Mwakalinga', 'Mhando', 'Tarimo', 'Mwinuka', 'Mfugale', 'Mwasote', 'Kessy', 'Salum', 'Komba', 'Issa',
  'Magesa', 'Rashid', 'Mkude', 'Mgaya', 'Maulid', 'Mosha', 'Nkwabi', 'Mfinanga', 'Ngowi', 'Lema',
  'Kondo', 'Mwandambo', 'Temba', 'Msuya', 'Mgonja', 'Kiwelu', 'Makame', 'Nanyaro', 'Ndunguru', 'Pallangyo',
  'Mwambene', 'Kileo', 'Mariki', 'Swai', 'Kaaya', 'Mrema', 'Mbise', 'Kitomari', 'Mnzava', 'Mchomvu',
  'Mtui', 'Khamis', 'Mdoe', 'Kagoma', 'Mwansasu', 'Ngalawa', 'Sanga', 'Kapinga', 'Lugome', 'Mbilinyi',
  'Kiula', 'Nchimbi', 'Mrope', 'Kipingu', 'Mwakyusa', 'Ngalla', 'Kibona', 'Semfuko', 'Mwambe', 'Kombo',
  'Mlay', 'Ndosi', 'Suleiman', 'Mkandawile', 'Minja', 'Mtei', 'Ngonyani', 'Kijazi',
];

const PLACES = [
  'Dar es Salaam', 'Mwanza', 'Arusha', 'Dodoma', 'Mbeya', 'Morogoro', 'Tanga', 'Zanzibar',
  'Iringa', 'Moshi', 'Tabora', 'Kigoma', 'Shinyanga', 'Bukoba', 'Mtwara', 'Songea',
  'Singida', 'Musoma', 'Kahama', 'Babati', 'Geita', 'Lindi', 'Njombe', 'Sumbawanga',
  'Kibaha', 'Bagamoyo', 'Ifakara', 'Mpanda',
];

// Realistic everyday distribution: mostly 22k–890k, with rare occasional 1M+ highlights
type AmountBracket =
  | 'small'
  | 'medium'
  | 'upper_mid'
  | 'mill_rare';

const BALANCED_BRACKET_DECK: readonly AmountBracket[] = [
  'small',
  'medium',
  'small',
  'small',
  'upper_mid',
  'small',
  'medium',
  'small',
  'medium',
  'upper_mid',
  'small',
  'small',
  'medium',
  'small',
  'upper_mid',
  'small',
  'medium',
  'small',
  'medium',
  'mill_rare',
];

const TIME_LABEL_DECK: readonly string[] = [
  'Sasa hivi',
  'Dakika 1 iliyopita',
  'Dakika 2 zilizopita',
  'Sasa hivi',
  'Dakika 3 zilizopita',
  'Dakika 2 zilizopita',
  'Dakika 4 zilizopita',
  'Dakika 1 iliyopita',
  'Dakika 5 zilizopita',
  'Dakika 7 zilizopita',
];

const PREFIXES = [
  '786', '712', '755', '763', '678', '745', '718', '765', '754', '655', '784',
  '688', '742', '625', '714', '693', '758',
];
const SEEN_PAIRS_KEY = 'adscenter_toast_seen_pairs_v5';

interface RealPublicPayout {
  id: string;
  memberName: string;
  maskedPhone: string;
  amount: number;
  createdAtMs: number;
}

interface PayoutNotice {
  key: number;
  name: string;
  phone: string;
  place: string | null;
  amount: number;
  timeLabel: string;
  isLargeHighlight: boolean;
}

function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function drawFromDeck<T>(deckRef: { current: T[] }, source: readonly T[], lastValue?: T): T {
  if (deckRef.current.length === 0) {
    const reshuffled = shuffleArray(source);
    if (lastValue !== undefined && reshuffled.length > 1 && reshuffled[0] === lastValue) {
      const swapIdx = 1 + Math.floor(Math.random() * (reshuffled.length - 1));
      [reshuffled[0], reshuffled[swapIdx]] = [reshuffled[swapIdx], reshuffled[0]];
    }
    deckRef.current = reshuffled;
  }
  return deckRef.current.shift() as T;
}

function loadSeenPairs(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.sessionStorage.getItem(SEEN_PAIRS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((s): s is string => typeof s === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenPairs(seen: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SEEN_PAIRS_KEY, JSON.stringify([...seen].slice(-300)));
  } catch {
    // Ignore storage errors
  }
}

function formatRealTimeLabel(createdAtMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - createdAtMs) / 1000));
  if (diffSec < 95) return 'Sasa hivi';
  const mins = Math.floor(diffSec / 60);
  if (mins === 1) return 'Dakika 1 iliyopita';
  if (mins <= 59) return `Dakika ${mins} zilizopita`;
  const hrs = Math.floor(mins / 60);
  if (hrs <= 23) return `Saa ${hrs} zilizopita`;
  return 'Hivi karibuni';
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function generateDynamicAmount(bracket: AmountBracket, recentAmounts: number[]): number {
  const oddHundreds = [0, 200, 300, 400, 500, 600, 700, 800, 900];
  const smallClean = [25000, 30000, 45000, 50000, 51000, 52000, 65000, 75000];
  const lastAmount = recentAmounts[0] ?? 0;
  const lastMillionFloor = lastAmount >= 1000000 ? Math.floor(lastAmount / 1000000) : -1;

  for (let attempt = 0; attempt < 24; attempt += 1) {
    let candidate = 52000;
    const hundredTail =
      Math.random() < 0.55 ? oddHundreds[Math.floor(Math.random() * oddHundreds.length)] : 0;

    if (bracket === 'small') {
      // e.g. 25,000, 34,500, 51,000, 52,000, 68,200, 89,400
      candidate =
        Math.random() < 0.3
          ? smallClean[Math.floor(Math.random() * smallClean.length)]
          : randomInt(22, 97) * 1000 + hundredTail;
    } else if (bracket === 'medium') {
      // e.g. 100,000, 115,000, 148,500, 200,000, 265,200, 340,000
      const cleanMed = [100000, 120000, 150000, 200000, 250000, 300000, 350000];
      candidate =
        Math.random() < 0.25
          ? cleanMed[Math.floor(Math.random() * cleanMed.length)]
          : randomInt(103, 392) * 1000 + hundredTail;
    } else if (bracket === 'upper_mid') {
      // e.g. 400,000, 485,500, 520,000, 690,000, 745,200, 860,000
      const cleanUpper = [400000, 500000, 600000, 700000, 800000];
      candidate =
        Math.random() < 0.22
          ? cleanUpper[Math.floor(Math.random() * cleanUpper.length)]
          : randomInt(408, 925) * 1000 + hundredTail;
    } else {
      // Rare million payouts: mostly 1M–1.9M, occasional 2M–2.9M, very rare 3M–4.6M
      const roll = Math.random();
      if (roll < 0.65) {
        candidate = randomInt(1020, 1890) * 1000 + (Math.random() < 0.4 ? hundredTail : 0);
      } else if (roll < 0.9) {
        candidate = randomInt(2030, 2860) * 1000 + (Math.random() < 0.35 ? hundredTail : 0);
      } else {
        candidate = randomInt(3050, 4680) * 1000 + (Math.random() < 0.35 ? hundredTail : 0);
      }
    }

    const candidateMillionFloor = candidate >= 1000000 ? Math.floor(candidate / 1000000) : -2;
    if (
      candidate >= MIN_WITHDRAW_TSH &&
      candidate <= 5999000 &&
      !recentAmounts.slice(0, 8).includes(candidate) &&
      candidateMillionFloor !== lastMillionFloor
    ) {
      return candidate;
    }
  }

  return 105000;
}

function formatTzs(amount: number): string {
  return `${amount.toLocaleString('en-US')} TZS`;
}

function VerifiedBlueTick() {
  return (
    <svg viewBox="0 0 24 24" className="size-8 shrink-0 drop-shadow-sm" aria-hidden="true">
      <path
        fill="#1D9BF0"
        d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.34 2.19c-1.39-.46-2.9-.2-3.91.81s-1.27 2.52-.81 3.91C2.63 9.33 1.75 10.57 1.75 12s.88 2.67 2.19 3.34c-.46 1.39-.2 2.9.81 3.91s2.52 1.27 3.91.81c.66 1.31 1.91 2.19 3.34 2.19s2.67-.88 3.34-2.19c1.39.46 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34z"
      />
      <path
        fill="#FFFFFF"
        d="M10.54 16.2l-3.68-3.68 1.42-1.41 2.26 2.26 5.18-5.18 1.41 1.42-6.59 6.59z"
      />
    </svg>
  );
}

interface PayoutToastProps {
  enabled?: boolean;
  theme?: DashboardTierTheme;
}

export function PayoutToast({ enabled = true, theme = DASHBOARD_THEMES.pro }: PayoutToastProps) {
  const [notice, setNotice] = useState<PayoutNotice | null>(null);
  const firstDeckRef = useRef<string[]>([]);
  const surnameDeckRef = useRef<string[]>([]);
  const placeDeckRef = useRef<string[]>([]);
  const bracketDeckRef = useRef<AmountBracket[]>([]);
  const timeDeckRef = useRef<string[]>([]);
  const lastFirstRef = useRef<string | undefined>(undefined);
  const lastSurnameRef = useRef<string | undefined>(undefined);
  const lastPlaceRef = useRef<string | undefined>(undefined);
  const lastBracketRef = useRef<AmountBracket | undefined>(undefined);
  const lastTimeRef = useRef<string | undefined>(undefined);
  const recentAmountsRef = useRef<number[]>([]);
  const seenPairsRef = useRef<Set<string> | null>(null);
  // Start with at least 4-7 normal payouts before any rare 1M+ highlight appears
  const forceNormalAfterMillionRef = useRef<number>(randomInt(4, 7));
  const nextTimerRef = useRef<number | undefined>(undefined);
  const hideTimerRef = useRef<number | undefined>(undefined);
  const scheduleAfterGapRef = useRef<((delayMs: number) => void) | null>(null);

  // Real approved member payouts state (from non-PII Firestore public_payouts)
  const realPoolRef = useRef<RealPublicPayout[]>([]);
  const priorityQueueRef = useRef<RealPublicPayout[]>([]);
  const announcedRealIdsRef = useRef<Set<string>>(new Set());
  const initialSnapshotDoneRef = useRef(false);
  const realRotationDeckRef = useRef<RealPublicPayout[]>([]);

  // Fetch approved member payouts safely with a 45m local cache to conserve daily Firestore reads
  useEffect(() => {
    let cancelled = false;
    const PAYOUT_CACHE_KEY = 'adscenter:public_payouts_cache_v1';
    const PAYOUT_CACHE_TTL_MS = 45 * 60 * 1000;

    const applyList = (list: RealPublicPayout[]) => {
      realPoolRef.current = list;
      realRotationDeckRef.current = shuffleArray(list);

      if (!initialSnapshotDoneRef.current) {
        initialSnapshotDoneRef.current = true;
        for (const item of list.slice(0, 3)) {
          if (!announcedRealIdsRef.current.has(item.id)) {
            announcedRealIdsRef.current.add(item.id);
            priorityQueueRef.current.push(item);
          }
        }
        return;
      }

      for (const item of list) {
        if (!announcedRealIdsRef.current.has(item.id)) {
          announcedRealIdsRef.current.add(item.id);
          priorityQueueRef.current.unshift(item);
        }
      }
    };

    try {
      const rawCache = localStorage.getItem(PAYOUT_CACHE_KEY);
      if (rawCache) {
        const parsed = JSON.parse(rawCache) as { cachedAt?: number; items?: RealPublicPayout[] };
        if (
          parsed &&
          typeof parsed.cachedAt === 'number' &&
          Date.now() - parsed.cachedAt < PAYOUT_CACHE_TTL_MS &&
          Array.isArray(parsed.items)
        ) {
          applyList(parsed.items);
          return () => {
            cancelled = true;
          };
        }
      }
    } catch {
      // Ignore storage read errors
    }

    const payoutsQuery = query(
      collection(db, 'public_payouts'),
      where('amount', '>', 0),
      limit(6),
    );

    const loadPublicPayouts = async () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const snap = await getDocs(payoutsQuery);
        if (cancelled) return;
        const list: RealPublicPayout[] = snap.docs
          .map((dSnap) => {
            const d = dSnap.data() as Record<string, unknown>;
            const rawTs = d.createdAt as Timestamp | undefined;
            const createdAtMs =
              rawTs && typeof rawTs.toMillis === 'function' ? rawTs.toMillis() : Date.now();
            return {
              id: String(d.id ?? dSnap.id),
              memberName: String(d.memberName ?? '').trim(),
              maskedPhone: String(d.maskedPhone ?? '').trim(),
              amount: Number(d.amount ?? 0),
              createdAtMs,
            };
          })
          .filter((item) => item.memberName.length >= 2 && item.amount >= MIN_WITHDRAW_TSH)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        try {
          localStorage.setItem(
            PAYOUT_CACHE_KEY,
            JSON.stringify({ cachedAt: Date.now(), items: list }),
          );
        } catch {
          // Ignore storage quota errors
        }

        applyList(list);
      } catch {
        // Non-fatal fallback to dynamic payouts stream if offline or quota reached
      }
    };

    const initialTimer = window.setTimeout(() => {
      void loadPublicPayouts();
    }, 600);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
    };
  }, []);

  useEffect(() => {
    const handleUnlock = () => unlockAudio();
    window.addEventListener('pointerdown', handleUnlock, { once: true });
    window.addEventListener('keydown', handleUnlock, { once: true });

    const clearAllTimers = () => {
      if (nextTimerRef.current !== undefined) {
        window.clearTimeout(nextTimerRef.current);
        nextTimerRef.current = undefined;
      }
      if (hideTimerRef.current !== undefined) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = undefined;
      }
    };

    if (!enabled) {
      clearAllTimers();
      setNotice(null);
      return () => {
        window.removeEventListener('pointerdown', handleUnlock);
        window.removeEventListener('keydown', handleUnlock);
      };
    }

    if (!seenPairsRef.current) {
      seenPairsRef.current = loadSeenPairs();
    }

    let cancelled = false;

    const createNoticeFromReal = (real: RealPublicPayout, liveArrival: boolean): PayoutNotice => ({
      key: Date.now() + Math.random(),
      name: real.memberName,
      phone: real.maskedPhone,
      place: null,
      amount: real.amount,
      timeLabel: liveArrival ? 'Sasa hivi' : formatRealTimeLabel(real.createdAtMs),
      isLargeHighlight: real.amount >= 1000000,
    });

    const pickNextBracket = (): AmountBracket => {
      if (forceNormalAfterMillionRef.current > 0) {
        forceNormalAfterMillionRef.current -= 1;
        const r = Math.random();
        return r < 0.52 ? 'small' : r < 0.84 ? 'medium' : 'upper_mid';
      }

      const candidate = drawFromDeck(bracketDeckRef, BALANCED_BRACKET_DECK, lastBracketRef.current);
      if (candidate === 'mill_rare') {
        // After any rare million payout, force 9–15 normal payouts before another million appears
        forceNormalAfterMillionRef.current = randomInt(9, 15);
      }
      return candidate;
    };

    const computeNextRandomGap = (wasLargeHighlight: boolean): number => {
      if (wasLargeHighlight) {
        // Longer natural quiet breather after a rare big payout (15s – 28s)
        return randomInt(15000, 28000);
      }
      const r = Math.random();
      if (r < 0.45) {
        return randomInt(8000, 13500);
      }
      if (r < 0.82) {
        return randomInt(13500, 19500);
      }
      if (r < 0.92) {
        return randomInt(6500, 8200);
      }
      return randomInt(19500, 26000);
    };

    const createMixedNotice = (): PayoutNotice => {
      // 1. Live or newly arrived real approved referral member payout always goes first
      const liveReal = priorityQueueRef.current.shift();
      if (liveReal) {
        return createNoticeFromReal(liveReal, true);
      }

      // 2. Periodically feature existing real approved members alongside the live stream
      if (realPoolRef.current.length > 0 && Math.random() < 0.28) {
        if (realRotationDeckRef.current.length === 0) {
          realRotationDeckRef.current = shuffleArray(realPoolRef.current);
        }
        const real = realRotationDeckRef.current.shift();
        if (real) {
          return createNoticeFromReal(real, false);
        }
      }

      const seen = seenPairsRef.current ?? new Set<string>();
      let fullName = '';

      for (let i = 0; i < 18; i += 1) {
        const first = drawFromDeck(firstDeckRef, FIRST_NAMES, lastFirstRef.current);
        let surname = drawFromDeck(surnameDeckRef, SURNAMES, lastSurnameRef.current);
        if (first.toLowerCase() === surname.toLowerCase()) {
          surname = drawFromDeck(surnameDeckRef, SURNAMES, surname);
        }
        const candidate = `${first} ${surname}`;
        lastFirstRef.current = first;
        lastSurnameRef.current = surname;
        if (!seen.has(candidate)) {
          fullName = candidate;
          break;
        }
        fullName = candidate;
      }

      seen.add(fullName);
      saveSeenPairs(seen);

      const place = drawFromDeck(placeDeckRef, PLACES, lastPlaceRef.current);
      lastPlaceRef.current = place;

      const bracket = pickNextBracket();
      lastBracketRef.current = bracket;

      const amount = generateDynamicAmount(bracket, recentAmountsRef.current);
      recentAmountsRef.current = [amount, ...recentAmountsRef.current].slice(0, 15);

      const prefix = PREFIXES[Math.floor(Math.random() * PREFIXES.length)];
      const tail = String(Math.floor(100 + Math.random() * 900));
      const timeLabel = drawFromDeck(timeDeckRef, TIME_LABEL_DECK, lastTimeRef.current);
      lastTimeRef.current = timeLabel;

      return {
        key: Date.now() + Math.random(),
        name: fullName,
        phone: `+255 ${prefix}...${tail}`,
        place,
        amount,
        timeLabel,
        isLargeHighlight: amount >= 1000000,
      };
    };

    const scheduleNext = (delayMs: number) => {
      clearAllTimers();
      if (cancelled) return;
      nextTimerRef.current = window.setTimeout(() => {
        nextTimerRef.current = undefined;
        if (cancelled) return;
        const nextItem = createMixedNotice();
        setNotice(nextItem);
        playNotificationChime();

        // Generous stationary display duration (4.2–4.9s normal, 5.0–5.8s rare million) so first-time readers have 3+ full seconds after animation settles
        const visibleDuration = nextItem.isLargeHighlight
          ? randomInt(5000, 5800)
          : randomInt(4200, 4900);

        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = undefined;
          if (cancelled) return;
          setNotice(null);
          scheduleNext(computeNextRandomGap(nextItem.isLargeHighlight));
        }, visibleDuration);
      }, delayMs);
    };

    scheduleAfterGapRef.current = scheduleNext;
    // Calm initial entrance (2.4s – 4.2s after dashboard opens)
    scheduleNext(randomInt(2400, 4200));

    return () => {
      cancelled = true;
      scheduleAfterGapRef.current = null;
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
      clearAllTimers();
    };
  }, [enabled]);

  const handleDismiss = () => {
    if (hideTimerRef.current !== undefined) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = undefined;
    }
    const wasLarge = Boolean(notice?.isLargeHighlight);
    setNotice(null);
    if (scheduleAfterGapRef.current) {
      scheduleAfterGapRef.current(wasLarge ? randomInt(14000, 24000) : randomInt(8500, 17500));
    }
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-18 z-[70] flex justify-center px-4"
      role="status"
      aria-live="polite"
    >
      <AnimatePresence mode="wait">
        {notice && (
          <motion.div
            key={notice.key}
            initial={{ opacity: 0, y: -18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.97 }}
            transition={OS_SPRING_TOAST}
            className={`pointer-events-auto transform-gpu flex w-full max-w-md items-start gap-3 rounded-[22px] border p-3.5 text-white shadow-2xl backdrop-blur-xl transition-colors duration-300 ${theme.toastCardClass}`}
          >
            <VerifiedBlueTick />

            <div className="min-w-0 flex-1 text-xs">
              <p className="font-bold text-white">
                {notice.name}{' '}
                <span className={`font-mono font-semibold tabular-nums ${theme.toastPhoneClass}`}>
                  ({notice.phone})
                </span>
              </p>
              <p className="mt-0.5 font-bold leading-snug text-white">
                ametoa{' '}
                <span className={`font-mono font-extrabold tabular-nums ${theme.toastAmountClass}`}>
                  {formatTzs(notice.amount)}
                </span>{' '}
                {notice.place ? `akiwa ${notice.place}` : 'kwenye simu yake'}
              </p>
              <p className={`mt-1 text-[11px] font-semibold ${theme.toastMetaClass}`}>
                {notice.timeLabel} · Malipo yamefanikiwa
              </p>
            </div>

            <button
              type="button"
              onClick={handleDismiss}
              className={`grid size-6 shrink-0 place-items-center rounded-lg transition-colors active:scale-[0.975] ${theme.toastCloseClass}`}
              aria-label="Funga taarifa"
            >
              <X className="size-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
