import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { DASHBOARD_THEMES, type DashboardTierTheme } from '../constants/themes';
import { db } from '../lib/firebase';
import { OS_SPRING_TOAST } from '../utils/motion';
import { playNotificationChime, unlockAudio } from '../utils/sound';

const FIRST_NAMES = [
  'Rehema',
  'Juma',
  'Abdallah',
  'Sara',
  'Salome',
  'Amina',
  'John',
  'David',
  'Sadiki',
  'Rosemary',
  'Mariam',
  'Hassan',
  'Jumanne',
  'Kuria',
  'Julie',
  'Neema',
  'Baraka',
  'Asha',
  'Grace',
  'Rajabu',
  'Halima',
  'Emmanuel',
  'Kelvin',
  'Hamisi',
  'Salma',
  'Ibrahimu',
  'Joyce',
  'Mohamed',
  'Upendo',
  'Daniel',
  'Zuhura',
  'Godfrey',
  'Farida',
  'Paschal',
  'Mwajuma',
  'Elias',
  'Nasra',
  'Jackson',
  'Beatrice',
  'Yusuph',
  'Erick',
  'Pendo',
  'Ramadhani',
  'Fatuma',
  'Josephat',
  'Rukia',
  'Dickson',
  'Subira',
  'Omary',
  'Janeth',
  'Benedict',
  'Agnes',
  'Irene',
  'Steven',
  'Sophia',
  'Esther',
  'Joseph',
  'Zainabu',
  'Bakari',
  'Victor',
];

const SURNAMES = [
  'Mushi',
  'Massawe',
  'Kimaro',
  'Mwakalindile',
  'Msigwa',
  'Mwenda',
  'Mkumbwa',
  'Mapunda',
  'Shayo',
  'Chacha',
  'Mbwambo',
  'Ally',
  'Nassoro',
  'Shirima',
  'Ndomba',
  'Omari',
  'Lyimo',
  'Selemani',
  'Nyoni',
  'Shabani',
  'Mwakalinga',
  'Mhando',
  'Tarimo',
  'Mwinuka',
  'Mfugale',
  'Mwasote',
  'Kessy',
  'Salum',
  'Komba',
  'Issa',
  'Magesa',
  'Rashid',
  'Mkude',
  'Mgaya',
  'Maulid',
  'Mosha',
  'Nkwabi',
  'Mfinanga',
  'Ngowi',
  'Lema',
  'Kondo',
  'Mwandambo',
  'Temba',
  'Msuya',
  'Mgonja',
  'Kiwelu',
  'Makame',
  'Nanyaro',
  'Ndunguru',
  'Pallangyo',
  'Mwambene',
  'Kileo',
  'Mariki',
  'Swai',
  'Kaaya',
  'Mrema',
  'Mbise',
  'Kitomari',
  'Mnzava',
  'Mchomvu',
];

const PLACES = [
  'Dar es Salaam',
  'Mwanza',
  'Arusha',
  'Dodoma',
  'Mbeya',
  'Morogoro',
  'Tanga',
  'Zanzibar',
  'Iringa',
  'Moshi',
  'Tabora',
  'Kigoma',
  'Shinyanga',
  'Bukoba',
  'Mtwara',
  'Songea',
  'Singida',
  'Musoma',
  'Kahama',
  'Babati',
];

type AmountBracket = 'micro' | 'mid' | 'upper' | 'mill_2_3' | 'mill_4_5' | 'mill_6_7';
const BRACKET_SCHEDULE: readonly AmountBracket[] = [
  'mill_2_3',
  'micro',
  'mill_6_7',
  'mid',
  'mill_4_5',
  'upper',
  'micro',
  'mill_6_7',
  'mill_2_3',
  'mid',
  'mill_4_5',
  'upper',
];

const TIME_LABEL_DECK: readonly string[] = [
  'Sasa hivi',
  'Sasa hivi',
  'Dakika 2 zilizopita',
  'Sasa hivi',
  'Dakika 3 zilizopita',
  'Dakika 1 iliyopita',
  'Sasa hivi',
  'Dakika 4 zilizopita',
  'Dakika 2 zilizopita',
  'Sasa hivi',
  'Dakika 5 zilizopita',
];

const PREFIXES = ['786', '712', '755', '763', '678', '745', '718', '765', '754', '655', '784'];
const SEEN_PAIRS_KEY = 'adscenter_toast_seen_pairs_v3';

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
    window.sessionStorage.setItem(SEEN_PAIRS_KEY, JSON.stringify([...seen].slice(-250)));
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

function generateDynamicAmount(bracket: AmountBracket, recentAmounts: number[]): number {
  const randomStep = (min: number, max: number, step: number) => {
    const count = Math.floor((max - min) / step) + 1;
    return min + Math.floor(Math.random() * count) * step;
  };

  const microClean = [20000, 25000, 30000, 35000, 45000, 60000, 75000, 85000];
  const mill23Clean = [2000000, 2350000, 2500000, 2850000, 3000000, 3450000, 3900000];
  const mill45Clean = [4000000, 4350000, 4600000, 5000000, 5250000, 5700000, 5950000];
  const mill67Clean = [6100000, 6500000, 6900000, 7000000, 7350000, 7650000, 7900000, 7999000];

  const lastAmount = recentAmounts[0] ?? 0;
  const lastMillionFloor = lastAmount >= 1000000 ? Math.floor(lastAmount / 1000000) : -1;

  for (let attempt = 0; attempt < 18; attempt += 1) {
    let candidate = 30000;
    if (bracket === 'micro') {
      candidate =
        Math.random() < 0.35
          ? microClean[Math.floor(Math.random() * microClean.length)]
          : randomStep(20000, 98500, 500);
    } else if (bracket === 'mid') {
      candidate = randomStep(105000, 495000, Math.random() < 0.25 ? 1000 : 500);
    } else if (bracket === 'upper') {
      candidate = randomStep(520000, 1890000, Math.random() < 0.3 ? 5000 : 1000);
    } else if (bracket === 'mill_2_3') {
      candidate =
        Math.random() < 0.42
          ? mill23Clean[Math.floor(Math.random() * mill23Clean.length)]
          : randomStep(2015000, 3985000, 5000);
    } else if (bracket === 'mill_4_5') {
      candidate =
        Math.random() < 0.42
          ? mill45Clean[Math.floor(Math.random() * mill45Clean.length)]
          : randomStep(4015000, 5985000, 5000);
    } else {
      // Strictly capped at 7,999,000 TZS
      candidate =
        Math.random() < 0.45
          ? mill67Clean[Math.floor(Math.random() * mill67Clean.length)]
          : randomStep(6010000, 7999000, 1000);
    }

    const candidateMillionFloor = candidate >= 1000000 ? Math.floor(candidate / 1000000) : -2;
    if (!recentAmounts.includes(candidate) && candidateMillionFloor !== lastMillionFloor) {
      return candidate;
    }
  }

  return 2750000;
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

  // Real approved member payouts state (from non-PII Firestore public_payouts)
  const realPoolRef = useRef<RealPublicPayout[]>([]);
  const priorityQueueRef = useRef<RealPublicPayout[]>([]);
  const announcedRealIdsRef = useRef<Set<string>>(new Set());
  const initialSnapshotDoneRef = useRef(false);
  const realRotationDeckRef = useRef<RealPublicPayout[]>([]);
  const burstRemainingRef = useRef<number>(Math.random() < 0.5 ? 2 : 0);

  // Live subscription to approved member payouts
  useEffect(() => {
    const payoutsQuery = query(
      collection(db, 'public_payouts'),
      where('amount', '>', 0),
      limit(50),
    );

    const unsub = onSnapshot(
      payoutsQuery,
      (snap) => {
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
          .filter((item) => item.memberName.length >= 2 && item.amount > 0)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        realPoolRef.current = list;
        realRotationDeckRef.current = shuffleArray(list);

        if (!initialSnapshotDoneRef.current) {
          initialSnapshotDoneRef.current = true;
          // Seed latest unseen real payouts (up to 3) so already-approved members also appear
          for (const item of list.slice(0, 3)) {
            if (!announcedRealIdsRef.current.has(item.id)) {
              announcedRealIdsRef.current.add(item.id);
              priorityQueueRef.current.push(item);
            }
          }
          return;
        }

        // Any newly approved payout while user is live gets immediate priority
        for (const item of list) {
          if (!announcedRealIdsRef.current.has(item.id)) {
            announcedRealIdsRef.current.add(item.id);
            priorityQueueRef.current.unshift(item);
          }
        }
      },
      () => {
        // Non-fatal fallback to dynamic payouts stream if offline
      },
    );

    return () => unsub();
  }, []);

  useEffect(() => {
    const handleUnlock = () => unlockAudio();
    window.addEventListener('pointerdown', handleUnlock, { once: true });
    window.addEventListener('keydown', handleUnlock, { once: true });

    if (!enabled) {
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
    let nextTimer: number | undefined;
    let hideTimer: number | undefined;

    const createNoticeFromReal = (real: RealPublicPayout, liveArrival: boolean): PayoutNotice => ({
      key: Date.now() + Math.random(),
      name: real.memberName,
      phone: real.maskedPhone,
      place: null,
      amount: real.amount,
      timeLabel: liveArrival ? 'Sasa hivi' : formatRealTimeLabel(real.createdAtMs),
      isLargeHighlight: real.amount >= 2000000,
    });

    const createMixedNotice = (preferMillionAfterQuietPause: boolean): PayoutNotice => {
      // 1. Live or newly arrived real approved referral member payout always goes first
      const liveReal = priorityQueueRef.current.shift();
      if (liveReal) {
        return createNoticeFromReal(liveReal, true);
      }

      // 2. Periodically feature existing real approved members alongside the live stream
      if (realPoolRef.current.length > 0 && Math.random() < 0.34) {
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

      for (let i = 0; i < 15; i += 1) {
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

      let bracket = drawFromDeck(bracketDeckRef, BRACKET_SCHEDULE, lastBracketRef.current);
      if (preferMillionAfterQuietPause && Math.random() < 0.35) {
        const millChoices: AmountBracket[] = ['mill_2_3', 'mill_4_5', 'mill_6_7'].filter(
          (b): b is AmountBracket => b !== lastBracketRef.current,
        );
        bracket = millChoices[Math.floor(Math.random() * millChoices.length)] ?? bracket;
      }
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
        isLargeHighlight: amount >= 2000000,
      };
    };

    const scheduleNext = (delayMs: number, afterQuietPause: boolean) => {
      nextTimer = window.setTimeout(() => {
        if (cancelled) return;
        const nextItem = createMixedNotice(afterQuietPause);
        setNotice(nextItem);
        playNotificationChime();

        const isBurstMode = burstRemainingRef.current > 0;
        const visibleDuration = isBurstMode
          ? Math.round(2400 + Math.random() * 700)
          : nextItem.isLargeHighlight
            ? Math.round(3100 + Math.random() * 800)
            : Math.round(2700 + Math.random() * 700);

        hideTimer = window.setTimeout(() => {
          if (cancelled) return;
          setNotice(null);

          if (burstRemainingRef.current > 0) {
            burstRemainingRef.current -= 1;
            const burstGap = Math.round(350 + Math.random() * 750);
            scheduleNext(burstGap, false);
          } else {
            const shortPauseMs = Math.round(1600 + Math.random() * 1900);
            burstRemainingRef.current = Math.random() < 0.65 ? Math.floor(Math.random() * 3) + 2 : 1;
            scheduleNext(shortPauseMs, true);
          }
        }, visibleDuration);
      }, delayMs);
    };

    scheduleNext(Math.round(450 + Math.random() * 500), false);

    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
      if (nextTimer) window.clearTimeout(nextTimer);
      if (hideTimer) window.clearTimeout(hideTimer);
    };
  }, [enabled]);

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
              onClick={() => setNotice(null)}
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
