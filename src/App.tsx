import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock3,
  Download,
  Headset,
  History,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  User,
  Volume2,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPage } from './components/AdminPage';
import { InstallAppModal } from './components/InstallAppModal';
import { LiveSpringCard } from './components/LiveSpringCard';
import { OneUITabButton } from './components/OneUITabButton';
import { PayoutToast } from './components/PayoutToast';
import { RegisterAccountModal } from './components/RegisterAccountModal';
import { SpotlightVoiceGuide } from './components/SpotlightVoiceGuide';
import { SupportContactModal } from './components/SupportContactModal';
import { TeamPage } from './components/TeamPage';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { WelcomeScreen } from './components/WelcomeScreen';
import { WithdrawHistoryModal, WithdrawModal } from './components/WithdrawModals';
import { formatSeconds, formatTsh, HERO_IMAGE } from './constants/config';
import { getPackageById, type PackageId } from './constants/packages';
import { DASHBOARD_THEMES, getDashboardTheme } from './constants/themes';
import { VIDEO_CATEGORIES, VIDEO_TASKS, type VideoCategory, type VideoTask } from './data/videos';
import {
  buildTodayTeamNotifications,
  getEatDateKey,
  normalizeUsername,
  SESSION_HINT_KEY,
  useMemberSession,
} from './hooks/useMemberSession';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import {
  captureOriginPoint,
  OS_HOVER_LIFT,
  OS_SPRING_CONTROL,
  OS_SPRING_ELASTIC,
  OS_SPRING_PAGE,
  OS_SPRING_SOFT,
  OS_TAP,
  OS_TAP_ELASTIC,
  OS_TAP_SUBTLE,
  triggerHapticTap,
  type ModalOriginPoint,
} from './utils/motion';
import { unlockAudio } from './utils/sound';

const INITIAL_VISIBLE_COUNT = 18;

function hasReferralInCurrentUrl(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const qRef = normalizeUsername(params.get('ref') || '');
    const pathMatch = window.location.pathname.match(/\/ref\/([^/?#]+)/i);
    const pRef = pathMatch ? normalizeUsername(pathMatch[1]) : '';
    return qRef.length >= 3 || pRef.length >= 3;
  } catch {
    return false;
  }
}

function hasStoredSessionHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function formatDisplayPhone(msisdn: string): string {
  if (msisdn.startsWith('255') && msisdn.length === 12) {
    return `+255 ${msisdn.slice(3, 6)} ${msisdn.slice(6, 9)} ${msisdn.slice(9)}`;
  }
  return msisdn.startsWith('+') ? msisdn : `+${msisdn}`;
}

function AnimatedTsh({ value }: { value: number }) {
  const [displayValue, setDisplayValue] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    if (start === end) {
      setDisplayValue(end);
      return;
    }

    const duration = 650;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(start + (end - start) * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        prevRef.current = end;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      prevRef.current = end;
    };
  }, [value]);

  return <>{formatTsh(displayValue)}</>;
}

function VideoCoverImage({ task }: { task: VideoTask }) {
  const [src, setSrc] = useState(task.coverUrl);

  useEffect(() => {
    setSrc(task.coverUrl);
  }, [task.coverUrl]);

  return (
    <img
      src={src}
      alt={task.title}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => {
        if (src !== task.fallbackImage) {
          setSrc(task.fallbackImage);
        }
      }}
      className="h-full w-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.035]"
    />
  );
}

export default function App() {
  const [isAdminRoute, setIsAdminRoute] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.pathname.replace(/\/+$/, '') === '/admin' ||
      window.location.hash === '#admin'
    );
  });
  const [todayEatKey, setTodayEatKey] = useState<string>(() => getEatDateKey());
  const [activeView, setActiveView] = useState<'videos' | 'team'>('videos');
  const [adminSessionToken, setAdminSessionToken] = useState<string | null>(null);
  const [adminSessionUsername, setAdminSessionUsername] = useState<string>('');
  const [impersonatedMemberUid, setImpersonatedMemberUid] = useState<string | null>(null);
  const [adminImpersonateVerified, setAdminImpersonateVerified] = useState(false);

  const {
    firebaseUser,
    authReady,
    profileLoading,
    quotaExceeded,
    isImpersonating,
    needsProfileSetup,
    profile,
    capturedRef,
    profit,
    balance,
    videoProfit,
    withdrawalsLoaded,
    watchedIds,
    withdrawHistory,
    commissions,
    teamMembers,
    refreshMemberData,
    refreshWithdrawals,
    signUpWithUsername,
    signInWithUsername,
    signInWithGoogle,
    completeGoogleProfile,
    updateMemberProfile,
    updateSelectedPackage,
    markPaymentPending,
    markActivated,
    creditReward,
    recordWithdrawAttempt,
    logout,
  } = useMemberSession({
    enabled: !isAdminRoute,
    liveTeamSync: activeView === 'team' && !isAdminRoute,
    impersonateUid: impersonatedMemberUid,
    impersonateVerified: adminImpersonateVerified && Boolean(adminSessionToken),
  });
  const [arrivedViaReferral] = useState<boolean>(hasReferralInCurrentUrl);
  const referralSheetOpenedRef = useRef(false);
  const autoSkippedWelcomeRef = useRef(false);
  const [showWelcome, setShowWelcome] = useState(
    () => !isAdminRoute && !hasReferralInCurrentUrl() && !hasStoredSessionHint(),
  );
  const [tourActive, setTourActive] = useState(
    () => !isAdminRoute && !hasReferralInCurrentUrl() && !hasStoredSessionHint(),
  );
  const [tourStep, setTourStep] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<'Zote' | VideoCategory>('Zote');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [activeVideo, setActiveVideo] = useState<VideoTask | null>(null);
  const [videoOrigin, setVideoOrigin] = useState<ModalOriginPoint | null>(null);

  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerOrigin, setRegisterOrigin] = useState<ModalOriginPoint | null>(null);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawOrigin, setWithdrawOrigin] = useState<ModalOriginPoint | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyOrigin, setHistoryOrigin] = useState<ModalOriginPoint | null>(null);
  const [installOpen, setInstallOpen] = useState(false);
  const [installOrigin, setInstallOrigin] = useState<ModalOriginPoint | null>(null);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportProductTitle, setSupportProductTitle] = useState<string | null>(null);
  const [heroImageError, setHeroImageError] = useState(false);
  const [lastEarnedTsh, setLastEarnedTsh] = useState<number | null>(null);
  const [seenDirectIds, setSeenDirectIds] = useState<string[]>([]);
  const [teamPreferredSection, setTeamPreferredSection] = useState<'team' | 'notifications'>('team');
  const [teamSectionTrigger, setTeamSectionTrigger] = useState(0);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  // Signed-in users returning or restoring session should land directly in Dashboard, never WelcomeScreen
  useEffect(() => {
    if (isAdminRoute || !authReady) return;
    if (firebaseUser || profile) {
      if (!autoSkippedWelcomeRef.current) {
        autoSkippedWelcomeRef.current = true;
        setShowWelcome(false);
        setTourActive(false);
      } else {
        setShowWelcome(false);
      }
    } else {
      autoSkippedWelcomeRef.current = false;
    }
  }, [isAdminRoute, authReady, firebaseUser, profile]);

  useEffect(() => {
    if (
      isAdminRoute ||
      !arrivedViaReferral ||
      !authReady ||
      profileLoading ||
      referralSheetOpenedRef.current
    ) {
      return;
    }
    referralSheetOpenedRef.current = true;
    if (!profile) {
      setTourActive(false);
      setShowWelcome(false);
      setRegisterOrigin(null);
      setRegisterOpen(true);
    }
  }, [isAdminRoute, arrivedViaReferral, authReady, profileLoading, profile]);

  // Auto-rollover daily EAT date key at midnight without any network reads
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getEatDateKey();
      setTodayEatKey((curr) => (curr === next ? curr : next));
    }, 60000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  }, [selectedCategory, searchQuery]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return VIDEO_TASKS.filter((task) => {
      const matchesCategory = selectedCategory === 'Zote' || task.category === selectedCategory;
      if (!matchesCategory) return false;
      if (!q) return true;
      return (
        task.title.toLowerCase().includes(q) ||
        task.category.toLowerCase().includes(q) ||
        String(task.id).includes(q)
      );
    });
  }, [selectedCategory, searchQuery]);

  const displayedVideos = useMemo(
    () => filteredVideos.slice(0, visibleCount),
    [filteredVideos, visibleCount],
  );

  const handleOpenSupport = (productTitle: string | null = null) => {
    unlockAudio();
    setSupportProductTitle(productTitle);
    setSupportOpen(true);
  };

  const handlePlayVideo = (
    task: VideoTask,
    event?: { currentTarget?: EventTarget | null } | null,
  ) => {
    unlockAudio();
    setVideoOrigin(captureOriginPoint(event));
    setActiveVideo(task);
  };

  const handleVideoCompleted = (id: number, amount: number) => {
    void creditReward(id, amount).catch((err) => {
      console.error('Failed to credit video reward:', err);
    });
    setLastEarnedTsh(amount);
    window.setTimeout(() => {
      setLastEarnedTsh((curr) => (curr === amount ? null : curr));
    }, 5000);
  };

  const handleNextVideo = (currentId: number) => {
    const unwatched = VIDEO_TASKS.find((v) => v.id !== currentId && !watchedIds.includes(v.id));
    if (unwatched) {
      setActiveVideo(unwatched);
      return;
    }
    const idx = VIDEO_TASKS.findIndex((v) => v.id === currentId);
    const next = VIDEO_TASKS[(idx + 1) % VIDEO_TASKS.length];
    setActiveVideo(next);
  };

  const completionPercent = Math.round((watchedIds.length / VIDEO_TASKS.length) * 100);
  const progressBarWidth = completionPercent === 0 ? 0 : Math.max(4, completionPercent);

  const previewTier = useMemo<PackageId | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('previewTier');
    return raw === 'starter' || raw === 'pro' || raw === 'vip' ? raw : null;
  }, []);

  const hasActivatedAccount = profile?.activationStatus === 'active';
  const isTierActive = hasActivatedAccount || previewTier !== null;
  const activeTierId: PackageId = previewTier ?? profile?.packageId ?? 'pro';
  const theme = useMemo(
    () => getDashboardTheme(activeTierId, isTierActive),
    [activeTierId, isTierActive],
  );
  const memberPassTheme = useMemo(
    () => DASHBOARD_THEMES[activeTierId] ?? DASHBOARD_THEMES.pro,
    [activeTierId],
  );

  const progressionMilestone = useMemo(() => {
    const count = watchedIds.length;
    if (count >= 50) {
      return {
        rank: 'Hatua ya 4 · Kinara',
        nextLabel: `Bado video ${Math.max(0, VIDEO_TASKS.length - count)} kumaliza zote`,
      };
    }
    if (count >= 25) {
      return {
        rank: 'Hatua ya 3 · Bingwa',
        nextLabel: `Video ${50 - count} kufikia Hatua ya 4`,
      };
    }
    if (count >= 10) {
      return {
        rank: 'Hatua ya 2 · Mchapakazi',
        nextLabel: `Video ${25 - count} kufikia Hatua ya 3`,
      };
    }
    return {
      rank: 'Hatua ya 1 · Mwanzo',
      nextLabel: `Video ${10 - count} kufikia Hatua ya 2`,
    };
  }, [watchedIds.length]);

  const firstName = profile?.fullName.trim().split(/\s+/)[0] || '';
  const reservedReferralWithdrawalsSum = useMemo(
    () =>
      withdrawHistory
        .filter(
          (w) =>
            w.payoutSource !== 'video_special' &&
            (w.status === 'approved' || w.status === 'pending'),
        )
        .reduce((sum, w) => sum + w.amount, 0),
    [withdrawHistory],
  );
  const pendingReferralWithdrawalsSum = useMemo(
    () =>
      withdrawHistory
        .filter((w) => w.payoutSource !== 'video_special' && w.status === 'pending')
        .reduce((sum, w) => sum + w.amount, 0),
    [withdrawHistory],
  );
  const verifiedTeamReferralEarned = useMemo(() => {
    let sum = 0;
    for (const m of teamMembers) {
      if (m.activationStatus !== 'active') continue;
      const pkg = getPackageById(m.packageId);
      if (m.level === 1) sum += pkg.commissions.level1;
      else if (m.level === 2) sum += pkg.commissions.level2;
      else sum += pkg.commissions.level3;
    }
    return sum;
  }, [teamMembers]);
  const strictReferralEarned = profile
    ? teamMembers.length > 0
      ? Math.min(profile.commissionEarned, verifiedTeamReferralEarned)
      : profile.commissionEarned
    : 0;
  const strictTotalIncome = isTierActive ? videoProfit + strictReferralEarned : profit;
  const withdrawableCommission = profile
    ? Math.max(0, strictReferralEarned - reservedReferralWithdrawalsSum)
    : 0;

  const directTodayNotifications = useMemo(
    () =>
      buildTodayTeamNotifications(teamMembers, commissions, todayEatKey).filter(
        (item) => item.member.level === 1,
      ),
    [teamMembers, commissions, todayEatKey],
  );

  useEffect(() => {
    if (!profile?.uid || isImpersonating || typeof window === 'undefined') {
      setSeenDirectIds([]);
      return;
    }
    const storageKey = `adscenter_seen_direct_updates_v1_${profile.uid}_${todayEatKey}`;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) {
        setSeenDirectIds([]);
        return;
      }
      const parsed = JSON.parse(raw);
      setSeenDirectIds(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      setSeenDirectIds([]);
    }
  }, [profile?.uid, todayEatKey, isImpersonating]);

  const seenDirectSet = useMemo(() => new Set(seenDirectIds), [seenDirectIds]);
  const unreadDirectUpdatesCount = useMemo(
    () => directTodayNotifications.filter((item) => !seenDirectSet.has(item.id)).length,
    [directTodayNotifications, seenDirectSet],
  );
  const unreadDirectUpdatesBadge =
    unreadDirectUpdatesCount > 999 ? '999+' : String(unreadDirectUpdatesCount);

  const directIdsRef = useRef<string[]>([]);
  const profileUidRef = useRef<string | null>(null);
  const isImpersonatingRef = useRef(false);

  useEffect(() => {
    directIdsRef.current = directTodayNotifications.map((item) => item.id);
  }, [directTodayNotifications]);

  useEffect(() => {
    profileUidRef.current = profile?.uid ?? null;
  }, [profile?.uid]);

  useEffect(() => {
    isImpersonatingRef.current = isImpersonating;
  }, [isImpersonating]);

  const markDirectNotificationsSeen = useCallback(() => {
    const idsToMark = directIdsRef.current;
    if (idsToMark.length === 0) return;
    setSeenDirectIds((prev) => {
      const nextSet = new Set(prev);
      let changed = false;
      for (const id of idsToMark) {
        if (!nextSet.has(id)) {
          nextSet.add(id);
          changed = true;
        }
      }
      if (!changed) return prev;
      const next = Array.from(nextSet);
      const uid = profileUidRef.current;
      if (uid && !isImpersonatingRef.current && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            `adscenter_seen_direct_updates_v1_${uid}_${todayEatKey}`,
            JSON.stringify(next),
          );
        } catch {
          // Ignore storage restrictions
        }
      }
      return next;
    });
  }, [todayEatKey]);

  const resolveOrigin = (
    arg?: ModalOriginPoint | { currentTarget?: EventTarget | null } | null,
  ): ModalOriginPoint | null => {
    if (!arg) return null;
    if ('x' in arg && 'y' in arg && typeof arg.x === 'number' && typeof arg.y === 'number') {
      return arg;
    }
    return captureOriginPoint(arg as { currentTarget?: EventTarget | null });
  };

  const handleOpenRegister = (
    arg?: ModalOriginPoint | { currentTarget?: EventTarget | null } | null,
  ) => {
    unlockAudio();
    setTourActive(false);
    setRegisterOrigin(resolveOrigin(arg));
    setRegisterOpen(true);
  };

  const handleOpenWithdraw = (
    arg?: ModalOriginPoint | { currentTarget?: EventTarget | null } | null,
  ) => {
    unlockAudio();
    setWithdrawOrigin(resolveOrigin(arg));
    setWithdrawOpen(true);
    void refreshWithdrawals();
  };

  const handleOpenHistory = (
    arg?: ModalOriginPoint | { currentTarget?: EventTarget | null } | null,
  ) => {
    setHistoryOrigin(resolveOrigin(arg));
    setHistoryOpen(true);
    void refreshWithdrawals();
  };

  const handleOpenInstall = (
    arg?: ModalOriginPoint | { currentTarget?: EventTarget | null } | null,
  ) => {
    setInstallOrigin(resolveOrigin(arg));
    setInstallOpen(true);
  };

  const openTeamPage = () => {
    unlockAudio();
    setTourActive(false);
    if (unreadDirectUpdatesCount > 0) {
      setTeamPreferredSection('notifications');
      markDirectNotificationsSeen();
    } else {
      setTeamPreferredSection('team');
    }
    setTeamSectionTrigger((n) => n + 1);
    setActiveView('team');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const openVideosPage = () => {
    setActiveView('videos');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    const syncAdminFromUrl = () => {
      const onAdmin =
        window.location.pathname.replace(/\/+$/, '') === '/admin' ||
        window.location.hash === '#admin';
      setIsAdminRoute(onAdmin);
      if (onAdmin) {
        setTourActive(false);
        setShowWelcome(false);
        setImpersonatedMemberUid(null);
        setAdminImpersonateVerified(false);
      }
    };
    window.addEventListener('popstate', syncAdminFromUrl);
    window.addEventListener('hashchange', syncAdminFromUrl);
    return () => {
      window.removeEventListener('popstate', syncAdminFromUrl);
      window.removeEventListener('hashchange', syncAdminFromUrl);
    };
  }, []);

  const exitAdminPage = () => {
    setIsAdminRoute(false);
    setImpersonatedMemberUid(null);
    setAdminImpersonateVerified(false);
    if (typeof window !== 'undefined') {
      if (
        window.location.pathname.replace(/\/+$/, '') === '/admin' ||
        window.location.hash === '#admin'
      ) {
        window.history.pushState(null, '', '/');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const returnToAdminFromMemberView = () => {
    setImpersonatedMemberUid(null);
    setAdminImpersonateVerified(false);
    setRegisterOpen(false);
    setWithdrawOpen(false);
    setHistoryOpen(false);
    setActiveVideo(null);
    setActiveView('videos');
    setIsAdminRoute(true);
    if (typeof window !== 'undefined') {
      if (window.location.pathname.replace(/\/+$/, '') !== '/admin') {
        window.history.pushState(null, '', '/admin');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (isAdminRoute) {
    return (
      <MotionConfig reducedMotion="user" transition={OS_SPRING_CONTROL}>
        <AdminPage
          firebaseUser={firebaseUser}
          onExit={exitAdminPage}
          initialAdminToken={adminSessionToken}
          initialAdminUsername={adminSessionUsername}
          onAdminSessionChange={(token, username) => {
            setAdminSessionToken(token);
            setAdminSessionUsername(username);
            if (!token) {
              setImpersonatedMemberUid(null);
              setAdminImpersonateVerified(false);
            }
          }}
          onSecureLoginMember={(member, verifiedToken) => {
            if (!verifiedToken || !member.uid) return;
            setAdminSessionToken(verifiedToken);
            setAdminImpersonateVerified(true);
            setImpersonatedMemberUid(member.uid);
            setActiveView('videos');
            setShowWelcome(false);
            setTourActive(false);
            setRegisterOpen(false);
            setWithdrawOpen(false);
            setHistoryOpen(false);
            setIsAdminRoute(false);
            if (typeof window !== 'undefined') {
              if (
                window.location.pathname.replace(/\/+$/, '') === '/admin' ||
                window.location.hash === '#admin'
              ) {
                window.history.pushState(null, '', '/');
              }
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user" transition={OS_SPRING_CONTROL}>
      <AnimatePresence mode="wait">
        {showWelcome ? (
          <WelcomeScreen
            key="welcome-screen"
            accountLabel={profile ? `@${profile.username}` : 'Fungua / Ingia'}
            onEnter={() => {
              setShowWelcome(false);
              if (tourActive && tourStep === 0) {
                setTourStep(1);
              }
            }}
            onReplayGuide={() => {
              setTourStep(0);
              setTourActive(true);
            }}
            onOpenRegister={handleOpenRegister}
          />
        ) : (
          <motion.div
            key="dashboard-shell"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={OS_SPRING_PAGE}
            className={`transform-gpu min-h-screen w-full overflow-x-clip transition-colors duration-500 ${theme.pageCanvasClass}`}
          >
            {/* Top Bar Contract: 3 zones (Brand wordmark — 4 single-line links — 1 primary CTA) */}
            <header className={`sticky top-0 z-30 border-b backdrop-blur-xl transition-colors duration-500 ${theme.headerClass}`}>
              <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6">
                <motion.button
                  whileTap={OS_TAP}
                  transition={OS_SPRING_CONTROL}
                  type="button"
                  onClick={openVideosPage}
                  className="transform-gpu flex items-center gap-1.5 font-display text-base font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 sm:gap-2.5 sm:text-xl"
                >
                  <span className={`grid size-7 place-items-center rounded-[10px] bg-white/10 ring-1 ring-white/20 sm:size-8 ${theme.kickerTextClass}`}>
                    <Play className="size-3.5 fill-current sm:size-4" aria-hidden="true" />
                  </span>
                  <span>AdsCenter</span>
                </motion.button>

                <nav
                  aria-label="Navigeshani kuu"
                  className="hidden items-center gap-7 text-sm font-medium text-white/80 md:flex"
                >
                  <button
                    type="button"
                    onClick={openVideosPage}
                    className={`relative py-2 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                      activeView === 'videos' ? 'font-bold text-white' : ''
                    }`}
                  >
                    <span>Video Tasks</span>
                    {activeView === 'videos' && (
                      <motion.span
                        layoutId="top-nav-underline"
                        transition={OS_SPRING_CONTROL}
                        className={`absolute inset-x-0 -bottom-0.5 h-0.5 rounded-full ${theme.navUnderlineClass}`}
                      />
                    )}
                  </button>
                  {hasActivatedAccount && (
                    <button
                      type="button"
                      data-tour="nav-team"
                      onClick={openTeamPage}
                      className={`relative inline-flex items-center gap-1.5 py-2 whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                        activeView === 'team' ? 'font-bold text-white' : ''
                      }`}
                    >
                      <Bell className={`size-4 ${theme.kickerTextClass}`} aria-hidden="true" />
                      <span>Updates</span>
                      {activeView !== 'team' && unreadDirectUpdatesCount > 0 && (
                        <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#FF4D2A] px-1.5 font-sans text-[11px] font-bold leading-none text-white shadow-xs tabular-nums">
                          {unreadDirectUpdatesBadge}
                        </span>
                      )}
                      {activeView === 'team' && (
                        <motion.span
                          layoutId="top-nav-underline"
                          transition={OS_SPRING_CONTROL}
                          className={`absolute inset-x-0 -bottom-0.5 h-0.5 rounded-full ${theme.navUnderlineClass}`}
                        />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleOpenWithdraw}
                    className="py-2 whitespace-nowrap shrink-0 transition-colors hover:text-white"
                  >
                    Toa Pesa
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenSupport(null)}
                    className="py-2 whitespace-nowrap shrink-0 transition-colors hover:text-white"
                  >
                    Huduma
                  </button>
                </nav>

                <div className="flex min-w-0 items-center gap-2">
                  {hasActivatedAccount && (
                    <motion.button
                      whileTap={OS_TAP}
                      transition={OS_SPRING_CONTROL}
                      type="button"
                      data-tour="quick-team"
                      onClick={activeView === 'team' ? openVideosPage : openTeamPage}
                      aria-label="Updates na Timu Yangu"
                      className="transform-gpu relative inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-white/15 bg-white/[0.08] px-2.5 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-white/[0.15] sm:min-h-10 sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs md:hidden"
                    >
                      <Bell className={`size-3.5 shrink-0 ${theme.kickerTextClass}`} aria-hidden="true" />
                      <span>{activeView === 'team' ? 'Video' : 'Updates'}</span>
                      {activeView !== 'team' && unreadDirectUpdatesCount > 0 && (
                        <span className="absolute -top-1.5 -right-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#FF4D2A] px-1 font-sans text-[10px] font-bold leading-none text-white shadow-[0_2px_6px_rgba(255,77,42,0.45)] ring-[1.5px] ring-[#071923]/85 tabular-nums">
                          {unreadDirectUpdatesBadge}
                        </span>
                      )}
                    </motion.button>
                  )}
                  <motion.button
                    whileTap={OS_TAP}
                    transition={OS_SPRING_CONTROL}
                    type="button"
                    data-tour="header-account"
                    onClick={handleOpenRegister}
                    className={`transform-gpu inline-flex min-h-9 min-w-0 max-w-[144px] items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold shadow-lg ring-1 transition-colors whitespace-nowrap sm:min-h-10 sm:max-w-none sm:shrink-0 sm:gap-1.5 sm:px-4 sm:py-2 sm:text-sm ${theme.primaryCtaClass}`}
                  >
                    {profile && <User className="size-3.5 shrink-0 sm:size-4" aria-hidden="true" />}
                    <span className="truncate">
                      {profile ? `@${profile.username}` : firebaseUser ? 'Kamilisha Wasifu' : 'Fungua / Ingia'}
                    </span>
                    <ArrowUpRight className="size-3.5 shrink-0 sm:size-4" aria-hidden="true" />
                  </motion.button>
                </div>
              </div>
            </header>

            <main id="top">
              {isImpersonating && (
                <div className="border-b border-sky-400/30 bg-[#05182B] px-4 py-2.5 text-white">
                  <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <ShieldCheck className="size-4 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>
                        Admin Secure Login:{' '}
                        <strong className="font-mono text-sky-300">
                          {profile ? `@${profile.username}` : 'Inapakia akaunti...'}
                        </strong>
                        {profile?.fullName ? ` (${profile.fullName})` : ''}
                      </span>
                    </div>
                    <OneUITabButton
                      pressScale={0.935}
                      swellScale={1.045}
                      type="button"
                      onClick={returnToAdminFromMemberView}
                      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-extrabold text-slate-950 shadow-xs transition-colors hover:bg-sky-400"
                    >
                      <ArrowLeft className="size-3.5" aria-hidden="true" />
                      <span>Rudi Admin Portal</span>
                    </OneUITabButton>
                  </div>
                </div>
              )}
              {quotaExceeded && (
                <div className="border-b border-sky-400/25 bg-[#0B1D3D]/95 px-4 py-3 text-sky-100">
                  <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs leading-relaxed">
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0 text-sky-400"
                        aria-hidden="true"
                      />
                      <p>
                        <strong className="font-bold text-white">System Under Maintenance:</strong>{' '}
                        Mfumo upo kwenye maboresho mafupi ya muda. Huduma za akaunti zitarejea
                        kawaida muda si mrefu.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshMemberData()}
                      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-sky-500/30"
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      <span>Jaribu Tena</span>
                    </button>
                  </div>
                </div>
              )}
              <AnimatePresence mode="wait" initial={false}>
              {activeView === 'team' ? (
                <motion.div
                  key="view-team"
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={OS_SPRING_PAGE}
                  className="transform-gpu"
                >
                  <TeamPage
                    profile={profile}
                    teamMembers={teamMembers}
                    commissions={commissions}
                    withdrawHistory={withdrawHistory}
                    todayEatKey={todayEatKey}
                    unreadDirectCount={unreadDirectUpdatesCount}
                    preferredSection={teamPreferredSection}
                    sectionTrigger={teamSectionTrigger}
                    theme={theme}
                    onBackToVideos={openVideosPage}
                    onOpenRegister={handleOpenRegister}
                    onNotificationsViewed={markDirectNotificationsSeen}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="view-videos"
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 10 }}
                  transition={OS_SPRING_PAGE}
                  className="transform-gpu"
                >
              {/* Atmospheric Tiered Hero & Bento Command Center */}
              <section className={`relative overflow-hidden pt-6 pb-12 transition-colors duration-500 sm:pt-9 sm:pb-14 ${theme.heroBgClass}`}>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{ backgroundImage: theme.heroAuraStyle }}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-[0.05]"
                  style={{
                    backgroundImage:
                      'linear-gradient(to right, rgba(255,255,255,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.4) 1px, transparent 1px)',
                    backgroundSize: '44px 44px',
                  }}
                />

                <div className="relative z-10 mx-auto max-w-[1200px] px-4 sm:px-6">
                  {/* Top Greeting Header Row */}
                  <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <p className={`text-xs font-semibold sm:text-sm ${theme.kickerTextClass}`}>
                        {profile ? (
                          <>
                            <span>@{profile.username}</span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>{getPackageById(activeTierId).name}</span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>
                              {isTierActive ? 'Akaunti Imethibitishwa' : 'Inasubiri Malipo'}
                            </span>
                          </>
                        ) : (
                          'AdsCenter. Watch. Earn. Repeat.'
                        )}
                      </p>
                      <h1
                        className="mt-1.5 font-display font-extrabold tracking-tight text-white"
                        style={{
                          fontSize: 'clamp(1.75rem, 3.2vw, 2.5rem)',
                          lineHeight: 1.1,
                          textWrap: 'balance',
                        }}
                      >
                        {firstName ? `Karibu tena, ${firstName}` : 'AdsCenter Dashboard'}
                      </h1>
                    </div>

                    {profile ? (
                      <OneUITabButton
                        type="button"
                        pressScale={0.945}
                        swellScale={1.038}
                        onClick={(e) => {
                          handleOpenRegister(e);
                        }}
                        aria-label="Fungua taarifa za akaunti"
                        className="flex max-w-full items-center gap-3.5 rounded-2xl border border-white/15 bg-white/[0.07] px-4 py-2.5 text-left backdrop-blur-md transition-colors hover:bg-white/[0.12]"
                      >
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/12 text-white">
                          <User className="size-4" aria-hidden="true" />
                        </span>
                        <div className="flex items-center gap-4">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-white/65">
                              Package Uliyolipa
                            </p>
                            <p className="font-mono text-xs font-bold text-white tabular-nums sm:text-sm">
                              {formatTsh(getPackageById(activeTierId).priceTsh)}
                            </p>
                          </div>
                          <div className="h-6 w-px bg-white/15" aria-hidden="true" />
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-white/65">
                              Mapato Yako
                            </p>
                            <p className={`font-mono text-xs font-bold tabular-nums sm:text-sm ${theme.kickerTextClass}`}>
                              {formatTsh(profit)}
                            </p>
                          </div>
                        </div>
                      </OneUITabButton>
                    ) : (
                      <div className="flex items-center gap-3 rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-2.5 backdrop-blur-md">
                        <div className="text-right">
                          <p className="text-[11px] font-medium text-white/70">Video za Leo</p>
                          <p className="font-mono text-sm font-bold text-white tabular-nums">
                            {watchedIds.length} / {VIDEO_TASKS.length} ({completionPercent}%)
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Primary Bento Grid */}
                  <div className="grid items-stretch gap-5 lg:grid-cols-12">
                    {/* Left: Glassmorphic Wallet & Actions Bento */}
                    <div className="flex min-w-0 flex-col justify-between gap-4 lg:col-span-7">
                      {/* Digital Account Pass Card right at the top for ALL logged-in accounts */}
                      {profile && (
                        <LiveSpringCard
                          as="article"
                          jiggleIntensity="playful"
                          data-tour="dashboard-account-pass"
                          className={`relative overflow-hidden rounded-[24px] bg-gradient-to-br ${memberPassTheme.walletPassClass} p-5 text-white shadow-[0_14px_34px_rgba(7,19,41,0.28)] ring-1 ring-white/12 transition-colors duration-500`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className={`text-xs font-semibold ${memberPassTheme.memberAccentText}`}>
                                @{profile.username}
                                <span className="mx-1.5" aria-hidden="true">·</span>
                                {getPackageById(activeTierId).name}
                              </p>
                              <h2 className="mt-1 truncate font-display text-xl font-bold tracking-tight text-white">
                                {profile.fullName}
                              </h2>
                              <p className="mt-1 font-mono text-xs text-white/85 tabular-nums sm:text-sm">
                                {formatDisplayPhone(profile.phone)}
                              </p>
                            </div>

                            <OneUITabButton
                              type="button"
                              data-tour="dashboard-account-cta"
                              onClick={(e) => {
                                handleOpenRegister(e);
                              }}
                              className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 font-display text-xs font-extrabold uppercase tracking-wide shadow-lg ring-1 transition-colors ${theme.primaryCtaClass}`}
                            >
                              <span>{isTierActive ? 'Akaunti Yako' : 'Kamilisha Malipo'}</span>
                              <ArrowUpRight className="size-4" aria-hidden="true" />
                            </OneUITabButton>
                          </div>

                          <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-t border-white/12 pt-4">
                            <div className="flex flex-wrap items-end gap-5">
                              <div>
                                <p className="text-[11px] font-medium text-white/70">Package Uliyolipa</p>
                                <p className="mt-0.5 font-mono text-lg font-bold tracking-tight text-white tabular-nums sm:text-xl">
                                  {formatTsh(getPackageById(activeTierId).priceTsh)}
                                </p>
                              </div>
                              <div className="h-8 w-px bg-white/15" aria-hidden="true" />
                              <div>
                                <p className="text-[11px] font-medium text-white/70">Hela Unayoingiza</p>
                                <p
                                  className={`mt-0.5 font-mono text-lg font-bold tracking-tight tabular-nums sm:text-xl ${memberPassTheme.memberAccentText}`}
                                >
                                  <AnimatedTsh value={strictTotalIncome} />
                                </p>
                              </div>
                            </div>

                            {isTierActive ? (
                              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${memberPassTheme.memberAccentText}`}>
                                <CheckCircle2 className="size-4" aria-hidden="true" />
                                <span>Imethibitishwa</span>
                              </span>
                            ) : (
                              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${memberPassTheme.memberAccentText}`}>
                                <Clock3 className="size-4" aria-hidden="true" />
                                <span>Inasubiri Malipo</span>
                              </span>
                            )}
                          </div>
                        </LiveSpringCard>
                      )}

                      {/* Dual Metric Tiles */}
                      <div data-tour="dashboard-wallet" className="grid gap-4 sm:grid-cols-2">
                        {/* Mapato ya Video (Non-withdrawable) */}
                        <LiveSpringCard
                          as="article"
                          jiggleIntensity="playful"
                          className={`relative overflow-hidden rounded-[24px] p-5 transition-colors duration-500 ${theme.profitCardClass}`}
                        >
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold tracking-wide text-white/90 uppercase">
                              {isTierActive ? 'Mapato ya Video' : 'Net Profit'}
                            </p>
                            <span className={`grid size-8 place-items-center rounded-xl ${theme.profitIconClass}`}>
                              <TrendingUp className="size-4" aria-hidden="true" />
                            </span>
                          </div>
                          <p className="mt-4 font-mono text-3xl font-bold tracking-tight text-white tabular-nums sm:text-[2rem]">
                            <AnimatedTsh value={isTierActive ? videoProfit : profit} />
                          </p>
                          <div className="mt-3 flex items-end justify-between gap-2">
                            <p className={`text-xs ${theme.profitSubtextClass}`}>
                              {lastEarnedTsh
                                ? `+${formatTsh(lastEarnedTsh)} imeongezwa`
                                : isTierActive
                                  ? 'Kwa kutazama video · hayatoki'
                                  : profit === 0
                                    ? 'Tazama video uanze kupata mapato'
                                    : 'Jumla ya mapato uliyokusanya'}
                            </p>
                            <svg
                              viewBox="0 0 80 24"
                              className={`h-5 w-16 shrink-0 ${theme.profitSparkClass}`}
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M2 20 L18 14 L32 16 L48 8 L64 10 L78 2"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </div>
                        </LiveSpringCard>

                        {/* Salio la Referral (Only withdrawable balance for active members) */}
                        <LiveSpringCard
                          as="article"
                          jiggleIntensity="playful"
                          className={`flex flex-col justify-between rounded-[24px] p-5 backdrop-blur-xl transition-colors duration-500 ${theme.glassCardClass}`}
                        >
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold tracking-wide text-white/80 uppercase">
                              {isTierActive ? 'Salio la Referral' : 'Balance Iliyopo'}
                            </p>
                            <span className={`grid size-8 place-items-center rounded-xl ${theme.balanceIconClass}`}>
                              <Wallet className="size-4" aria-hidden="true" />
                            </span>
                          </div>
                          <p className="mt-4 font-mono text-3xl font-bold tracking-tight text-white tabular-nums sm:text-[2rem]">
                            {isTierActive && !withdrawalsLoaded ? (
                              <span className="text-xl text-white/70">Inakagua...</span>
                            ) : (
                              <AnimatedTsh value={isTierActive ? withdrawableCommission : balance} />
                            )}
                          </p>
                          {isTierActive && (
                            <p className="mt-1 text-[11px] font-medium text-white/75">
                              {pendingReferralWithdrawalsSum > 0
                                ? `Ndilo pekee linalotoka · Pending: ${formatTsh(pendingReferralWithdrawalsSum)}`
                                : 'Ndilo pekee linalotoka (Kamisheni L1–L3)'}
                            </p>
                          )}
                          <OneUITabButton
                            type="button"
                            data-tour="dashboard-withdraw"
                            onClick={(e) => {
                              handleOpenWithdraw(e);
                            }}
                            className={`mt-4 flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2 text-xs font-extrabold transition-colors ${theme.withdrawButtonClass}`}
                          >
                            {isTierActive ? 'Toa Pesa (Referral)' : 'Toa pesa'}
                          </OneUITabButton>
                        </LiveSpringCard>
                      </div>

                      {/* Progress + Tier Progression + Quick Action Buttons */}
                      <LiveSpringCard
                        jiggleIntensity="soft"
                        className={`rounded-[24px] p-4 backdrop-blur-xl transition-colors duration-500 sm:p-5 ${theme.glassCardClass}`}
                      >
                        <div className="flex items-center justify-between text-xs text-white/80">
                          <span>
                            {isTierActive ? progressionMilestone.rank : 'Maendeleo ya kazi za leo'}
                          </span>
                          <span className="font-mono font-semibold text-white tabular-nums">
                            {watchedIds.length} kati ya {VIDEO_TASKS.length}
                          </span>
                        </div>
                        <div className={`mt-2.5 h-2.5 w-full overflow-hidden rounded-full ${theme.progressTrackClass}`}>
                          <motion.div
                            initial={false}
                            animate={{ scaleX: progressBarWidth / 100 }}
                            transition={OS_SPRING_SOFT}
                            className={`transform-gpu h-full w-full origin-left rounded-full ${theme.progressFillClass}`}
                          />
                        </div>

                        {isTierActive && (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-white/75">
                            <span>{progressionMilestone.nextLabel}</span>
                            <span className={`font-semibold ${theme.kickerTextClass}`}>
                              {theme.tierLabel}
                            </span>
                          </div>
                        )}

                        <div className={`mt-4 grid gap-2.5 ${hasActivatedAccount ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                          <OneUITabButton
                            type="button"
                            onClick={(e) => {
                              handleOpenHistory(e);
                            }}
                            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-white/[0.12]"
                          >
                            <History className={`size-4 ${theme.kickerTextClass}`} aria-hidden="true" />
                            <span>Withdraw history</span>
                            {withdrawHistory.length > 0 && (
                              <span className={`font-mono text-xs tabular-nums ${theme.kickerTextClass}`}>
                                ({withdrawHistory.length})
                              </span>
                            )}
                          </OneUITabButton>

                          {hasActivatedAccount && (
                            <OneUITabButton
                              type="button"
                              onClick={() => {
                                openTeamPage();
                              }}
                              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-white/[0.12]"
                            >
                              <Bell className={`size-4 ${theme.kickerTextClass}`} aria-hidden="true" />
                              <span>Updates & Timu</span>
                              {unreadDirectUpdatesCount > 0 && (
                                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FF4D2A] px-1.5 font-sans text-[11px] font-bold leading-none text-white shadow-xs tabular-nums">
                                  {unreadDirectUpdatesBadge}
                                </span>
                              )}
                            </OneUITabButton>
                          )}

                          <OneUITabButton
                            type="button"
                            onClick={(e) => {
                              handleOpenInstall(e);
                            }}
                            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-white/[0.12]"
                          >
                            <Download className={`size-4 ${theme.kickerTextClass}`} aria-hidden="true" />
                            <span>Download App</span>
                          </OneUITabButton>
                        </div>
                      </LiveSpringCard>

                      {/* Guest CTA (shown when no profile yet) */}
                      {!profile && (
                        <LiveSpringCard
                          jiggleIntensity="soft"
                          data-tour="dashboard-payout"
                          className={`flex flex-col justify-between gap-4 rounded-[24px] p-5 transition-colors duration-500 sm:flex-row sm:items-center ${theme.calloutCardClass}`}
                        >
                          <div className="min-w-0">
                            <h2 className="font-display text-base font-bold leading-snug text-white">
                              Tazama video za wafanyabiashara — ulipwe kulingana na muda uliotazama!
                            </h2>
                            <p className="mt-1 text-xs leading-relaxed text-white/75">
                              Ili malipo yako yasipotee, fungua account, weka namba yako ya simu ya kupokea pesa, na chagua package (20,000/=, 30,000/=, au 50,000/=).
                            </p>
                          </div>

                          <OneUITabButton
                            type="button"
                            onClick={(e) => {
                              handleOpenRegister(e);
                            }}
                            className={`inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl px-5 py-3 font-display text-xs font-extrabold uppercase tracking-wide shadow-lg ring-1 transition-colors ${theme.primaryCtaClass}`}
                          >
                            <span>Fungua / Ingia</span>
                            <ArrowUpRight className="size-4" aria-hidden="true" />
                          </OneUITabButton>
                        </LiveSpringCard>
                      )}
                    </div>

                    {/* Right: Editorial Hero Showcase */}
                    <div className="min-w-0 lg:col-span-5">
                      <div className="relative h-full min-h-[320px] overflow-hidden rounded-[26px] border border-white/12 bg-[#0A1931] shadow-2xl shadow-blue-950/50 lg:min-h-[440px]">
                        {!heroImageError ? (
                          <img
                            src={HERO_IMAGE}
                            alt="Watumiaji wa AdsCenter wakitazama video za wafanyabiashara kwenye simu kupata malipo"
                            referrerPolicy="no-referrer"
                            onError={() => setHeroImageError(true)}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-[#0A1931] p-8 text-center text-white">
                            <p className="font-display text-2xl font-bold">
                              AdsCenter · Tazama na Ulipwe Leo
                            </p>
                          </div>
                        )}
                        <div className={`absolute inset-0 bg-gradient-to-t ${theme.heroScrimClass}`} />
                        <div className="absolute inset-x-0 bottom-0 p-6 text-white">
                          <p className={`font-mono text-xs font-semibold tabular-nums ${theme.kickerTextClass}`}>
                            {VIDEO_TASKS.length} video · TSh 3,300 – 7,600 kwa video
                          </p>
                          <p className="mt-2 font-display text-2xl font-bold leading-snug">
                            Malipo ya papo hapo ukimaliza kutazama video yoyote.
                          </p>
                          <div className="mt-4 flex flex-wrap items-center gap-3">
                            <motion.a
                              whileTap={OS_TAP}
                              href="#tasks"
                              className="transform-gpu inline-flex min-h-11 items-center gap-2 rounded-2xl bg-white px-5 py-2.5 text-xs font-bold text-[#050E1F] transition-colors hover:bg-slate-100"
                            >
                              <Play
                                className={`size-3.5 fill-current ${theme.accentTextClass}`}
                                aria-hidden="true"
                              />
                              <span>Tazama Sasa</span>
                            </motion.a>
                            <motion.button
                              whileTap={OS_TAP}
                              type="button"
                              onClick={() => handleOpenSupport(null)}
                              className="transform-gpu inline-flex min-h-11 items-center gap-2 rounded-2xl border border-white/20 bg-black/45 px-4 py-2.5 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-black/65"
                            >
                              <Headset className={`size-3.5 ${theme.kickerTextClass}`} aria-hidden="true" />
                              <span>Huduma kwa Wateja</span>
                            </motion.button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Integrated Sleek 3-Step Bento Strip */}
                  <div className="mt-6 grid gap-3 md:grid-cols-3">
                    <LiveSpringCard
                      jiggleIntensity="playful"
                      className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-sm"
                    >
                      <span className={`grid size-8 shrink-0 place-items-center rounded-xl font-mono text-xs font-bold ${theme.stepBadgeClass}`}>
                        01
                      </span>
                      <div>
                        <h2 className="font-display text-sm font-bold text-white">
                          Bonyeza Play kwenye Video
                        </h2>
                        <p className="mt-0.5 text-xs leading-relaxed text-white/75">
                          Chagua video ya bidhaa unayoipenda hapa chini na uitazame hadi sekunde
                          ziishe.
                        </p>
                      </div>
                    </LiveSpringCard>

                    <LiveSpringCard
                      jiggleIntensity="playful"
                      className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-sm"
                    >
                      <span className={`grid size-8 shrink-0 place-items-center rounded-xl font-mono text-xs font-bold ${theme.stepBadgeClass}`}>
                        02
                      </span>
                      <div>
                        <h2 className="font-display text-sm font-bold text-white">
                          Kusanya TSh kuanzia Sifuri
                        </h2>
                        <p className="mt-0.5 text-xs leading-relaxed text-white/75">
                          Kila video iliyokamilika inaongeza malipo yako moja kwa moja kwenye Net
                          Profit na Balance.
                        </p>
                      </div>
                    </LiveSpringCard>

                    <LiveSpringCard
                      jiggleIntensity="playful"
                      className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-sm"
                    >
                      <span className={`grid size-8 shrink-0 place-items-center rounded-xl font-mono text-xs font-bold ${theme.stepBadgeClass}`}>
                        03
                      </span>
                      <div>
                        <h2 className="font-display text-sm font-bold text-white">
                          {hasActivatedAccount
                            ? 'Toa Pesa Kwenye Simu Yako'
                            : profile
                              ? 'Kamilisha Malipo na Toa Pesa'
                              : 'Fungua Account na Toa Pesa'}
                        </h2>
                        <p className="mt-0.5 text-xs leading-relaxed text-white/75">
                          {hasActivatedAccount
                            ? 'Namba yako tayari imethibitishwa — bonyeza Toa pesa wakati wowote kuomba malipo yako.'
                            : profile
                              ? 'Kamilisha malipo ya package yako kwenye akaunti ili upokee miamala yako ya Toa pesa.'
                              : 'Sajili namba yako kupitia Fungua account sasa ili upokee miamala yako ya Toa pesa.'}
                        </p>
                      </div>
                    </LiveSpringCard>
                  </div>
                </div>
              </section>

              {/* Videos to Watch Today (All 77 Real Videos) */}
              <section id="tasks" className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 sm:py-12">
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
                  <div>
                    <p className={`inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase ${theme.tasksKickerClass}`}>
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      <span>Available tasks today</span>
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-extrabold tracking-tight sm:text-3xl">
                      Videos to Watch Today
                    </h2>
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="relative w-full sm:w-68">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Tafuta bidhaa au namba..."
                        aria-label="Tafuta video za bidhaa"
                        className="min-h-11 w-full rounded-2xl border border-[#D5E0F0] bg-white pl-10 pr-3 text-sm text-[#0A192F] shadow-xs outline-none transition focus:border-[#155EEF] focus:ring-4 focus:ring-blue-500/10"
                      />
                    </div>

                    <p className="font-mono text-xs font-bold text-[#142D55] tabular-nums whitespace-nowrap">
                      {filteredVideos.length} videos
                    </p>
                  </div>
                </div>

                {/* Fluid Native-OS Category Segmented Tabs */}
                <div
                  data-tour="dashboard-tasks"
                  role="tablist"
                  aria-label="Chuja kwa aina ya bidhaa"
                  className={`no-scrollbar mt-5 flex w-full min-w-0 items-center gap-1.5 overflow-x-auto rounded-2xl border p-1.5 shadow-xs ${theme.tabContainerClass}`}
                >
                  {VIDEO_CATEGORIES.map((cat) => {
                    const active = selectedCategory === cat.id;
                    return (
                      <OneUITabButton
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        hapticMs={6}
                        pressScale={0.915}
                        swellScale={1.062}
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`min-h-9 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          active ? 'text-white' : 'text-slate-700 hover:text-slate-950'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="category-indicator"
                            transition={OS_SPRING_ELASTIC}
                            className={`absolute inset-0 rounded-xl shadow-xs ${theme.activeTabIndicatorClass}`}
                          />
                        )}
                        <span className="relative z-10">{cat.label}</span>
                      </OneUITabButton>
                    );
                  })}
                </div>

                {filteredVideos.length === 0 ? (
                  <div className="mt-8 rounded-[24px] border border-[#D5E0F0] bg-white p-10 text-center shadow-xs">
                    <p className="font-display text-lg font-bold text-[#0A192F]">
                      Hakuna video iliyolingana na utafutaji wako
                    </p>
                    <motion.button
                      whileTap={OS_TAP}
                      type="button"
                      onClick={() => {
                        setSelectedCategory('Zote');
                        setSearchQuery('');
                      }}
                      className="transform-gpu mt-4 inline-flex min-h-10 items-center justify-center rounded-2xl bg-[#0A1931] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#132C57]"
                    >
                      Onyesha Video Zote ({VIDEO_TASKS.length})
                    </motion.button>
                  </div>
                ) : (
                  <>
                    <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                      {displayedVideos.map((task, idx) => {
                        const isWatched = watchedIds.includes(task.id);
                        return (
                          <motion.article
                            key={task.id}
                            initial={idx < 3 ? false : { opacity: 0, y: 26, scale: 0.935 }}
                            whileInView={{ opacity: 1, y: 0, scale: 1 }}
                            viewport={{ once: true, amount: 0.08 }}
                            whileHover={OS_HOVER_LIFT}
                            whileTap={{ scale: 0.962 }}
                            transition={OS_SPRING_SOFT}
                            className={`transform-gpu group flex flex-col overflow-hidden rounded-[24px] border bg-white shadow-xs transition-shadow duration-300 hover:shadow-lg ${theme.cardBorderHoverClass}`}
                          >
                            <button
                              type="button"
                              onClick={(e) => handlePlayVideo(task, e)}
                              aria-label={`Tazama video ${task.title}`}
                              className="relative aspect-[16/9] w-full overflow-hidden bg-[#0A1931] text-left focus:outline-none"
                            >
                              <VideoCoverImage task={task} />
                              <div className="absolute inset-0 bg-gradient-to-t from-[#050E1F]/80 via-transparent to-[#050E1F]/35" />

                              <div className="absolute inset-x-3 top-3 flex items-center justify-between text-xs font-bold text-white">
                                <span className="rounded-lg bg-[#050E1F]/80 px-2.5 py-1 font-mono tabular-nums backdrop-blur-md">
                                  #{String(task.id).padStart(2, '0')}
                                </span>
                                <span className="flex items-center gap-1 rounded-lg bg-[#050E1F]/80 px-2.5 py-1 font-mono tabular-nums backdrop-blur-md">
                                  <Clock3 className={`size-3.5 ${theme.cardPlayIconClass}`} aria-hidden="true" />
                                  {formatSeconds(task.durationSeconds)}
                                </span>
                              </div>

                              <span className="absolute inset-0 grid place-items-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                                <span className={`grid size-12 place-items-center rounded-full text-white shadow-xl ring-2 ring-white/40 backdrop-blur-sm ${theme.cardPlayHoverClass}`}>
                                  <Play className="size-5 translate-x-0.5 fill-current" />
                                </span>
                              </span>

                              {isWatched && (
                                <div className="absolute bottom-3 left-3">
                                  <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
                                    <CheckCircle2 className="size-3" aria-hidden="true" />
                                    <span>Imetazamwa</span>
                                  </span>
                                </div>
                              )}
                            </button>

                            <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className={`text-[11px] font-bold tracking-wider uppercase ${theme.cardCategoryClass}`}>
                                    {task.category}
                                  </p>
                                  <h3 className="mt-1 font-display text-lg font-bold leading-tight text-[#0A192F]">
                                    {task.title}
                                  </h3>
                                </div>

                                <div className={`shrink-0 rounded-xl px-2.5 py-1.5 text-right ${theme.rewardBadgeBgClass}`}>
                                  <p className="text-[10px] font-medium text-slate-500 uppercase">
                                    Malipo
                                  </p>
                                  <p className="font-mono text-xs font-extrabold text-[#0A1931] tabular-nums sm:text-sm">
                                    {formatTsh(task.rewardTsh)}
                                  </p>
                                </div>
                              </div>

                              <div className="mt-4 grid grid-cols-2 gap-2.5">
                                <OneUITabButton
                                  type="button"
                                  data-tour={idx === 0 ? 'first-video-play' : undefined}
                                  onClick={(e) => {
                                    handlePlayVideo(task, e);
                                  }}
                                  className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition-colors whitespace-nowrap ${theme.cardPlayButtonClass}`}
                                >
                                  <Play
                                    className={`size-3.5 fill-current ${theme.cardPlayIconClass}`}
                                    aria-hidden="true"
                                  />
                                  <span>{isWatched ? 'Play Tena' : 'Play'}</span>
                                </OneUITabButton>

                                <OneUITabButton
                                  type="button"
                                  data-tour={idx === 0 ? 'first-video-buy' : undefined}
                                  onClick={() => {
                                    handleOpenSupport(task.title);
                                  }}
                                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-3 py-2 text-xs font-semibold text-[#0A192F] transition-colors hover:border-[#9AB3DA] hover:bg-[#E7EEF9] whitespace-nowrap"
                                >
                                  <ShoppingBag
                                    className={`size-3.5 ${theme.accentTextClass}`}
                                    aria-hidden="true"
                                  />
                                  <span>Nunua / Buy</span>
                                </OneUITabButton>
                              </div>
                            </div>
                          </motion.article>
                        );
                      })}
                    </div>

                    {visibleCount < filteredVideos.length && (
                      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                        <motion.button
                          whileTap={OS_TAP}
                          type="button"
                          onClick={() => setVisibleCount((c) => c + 18)}
                          className="transform-gpu inline-flex min-h-11 items-center justify-center rounded-2xl border border-[#B9CCE6] bg-white px-6 py-2.5 text-sm font-bold text-[#0A192F] transition-colors hover:bg-[#EEF3FA]"
                        >
                          Onyesha Video Zaidi ({filteredVideos.length - visibleCount} zimebaki)
                        </motion.button>
                        <motion.button
                          whileTap={OS_TAP}
                          type="button"
                          onClick={() => setVisibleCount(filteredVideos.length)}
                          className={`transform-gpu inline-flex min-h-11 items-center justify-center rounded-2xl px-5 py-2.5 text-sm font-bold transition-colors ${theme.cardPlayButtonClass}`}
                        >
                          Fungua Zote ({filteredVideos.length})
                        </motion.button>
                      </div>
                    )}
                  </>
                )}
              </section>
                </motion.div>
              )}
              </AnimatePresence>
            </main>

            {/* Quiet Footer */}
            <footer className="border-t border-[#DCE5F4] bg-white py-8">
              <div className="mx-auto flex max-w-[1200px] flex-col justify-between gap-4 px-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:px-6">
                <div>
                  <span className="font-display text-sm font-bold text-[#0A192F]">AdsCenter</span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span>Jukwaa Salama · Watch. Earn. Repeat.</span>
                </div>

                <div className="flex flex-wrap items-center gap-5">
                  <button
                    type="button"
                    onClick={openVideosPage}
                    className="hover:text-[#0A1931]"
                  >
                    Video Tasks
                  </button>
                  {hasActivatedAccount && (
                    <button
                      type="button"
                      onClick={openTeamPage}
                      className="hover:text-[#0A1931]"
                    >
                      Timu Yangu
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleOpenWithdraw}
                    className="hover:text-[#0A1931]"
                  >
                    Toa Pesa
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenInstall}
                    className="hover:text-[#0A1931]"
                  >
                    Download App
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenSupport(null)}
                    className="hover:text-[#0A1931]"
                  >
                    Huduma kwa Wateja
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenRegister}
                    className={`font-semibold hover:underline ${theme.accentTextClass}`}
                  >
                    {profile ? `@${profile.username}` : 'Fungua / Ingia'}
                  </button>
                </div>
              </div>
            </footer>

            {/* Floating Customer Support Trigger */}
            <motion.button
              whileTap={OS_TAP_ELASTIC}
              transition={OS_SPRING_ELASTIC}
              type="button"
              onClick={() => {
                triggerHapticTap();
                handleOpenSupport(null);
              }}
              aria-label="Huduma kwa wateja"
              className={`transform-gpu fixed bottom-4 right-4 z-40 inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2.5 text-xs font-bold shadow-xl backdrop-blur-md transition-colors sm:bottom-6 sm:right-6 ${theme.floatingButtonClass}`}
            >
              <Headset className={`size-4 ${theme.kickerTextClass}`} aria-hidden="true" />
              <span className="whitespace-nowrap">Huduma kwa wateja</span>
            </motion.button>

            {/* Floating Voice Guide Replay Trigger (bottom-left) */}
            {isOnline && !tourActive && activeView === 'videos' && (
              <motion.button
                whileTap={OS_TAP_ELASTIC}
                transition={OS_SPRING_ELASTIC}
                type="button"
                onClick={() => {
                  triggerHapticTap();
                  unlockAudio();
                  setTourStep(1);
                  setTourActive(true);
                }}
                aria-label="Fungua Mwongozo wa Sauti"
                className={`transform-gpu fixed bottom-4 left-4 z-40 inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2.5 text-xs font-bold shadow-xl backdrop-blur-md transition-colors sm:bottom-6 sm:left-6 ${theme.floatingButtonClass}`}
              >
                <Volume2 className={`size-4 ${theme.kickerTextClass}`} aria-hidden="true" />
                <span className="whitespace-nowrap">Mwongozo</span>
              </motion.button>
            )}

            {/* Non-intrusive Offline Mode Banner */}
            {!isOnline && (
              <div
                role="status"
                className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
              >
                <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Offline Mode — Data iliyohifadhiwa inatumika</span>
              </div>
            )}

            {/* Modals */}
            <VideoPlayerModal
              video={activeVideo}
              originPoint={videoOrigin}
              hasAccount={Boolean(profile)}
              isActivatedMember={hasActivatedAccount}
              onClose={() => setActiveVideo(null)}
              onComplete={handleVideoCompleted}
              onBuyClick={(video) => handleOpenSupport(video.title)}
              onNextVideo={handleNextVideo}
              onOpenRegister={handleOpenRegister}
            />

            <WithdrawModal
              open={withdrawOpen}
              originPoint={withdrawOrigin}
              balance={balance}
              videoProfit={videoProfit}
              withdrawalsLoaded={withdrawalsLoaded}
              withdrawableCommission={withdrawableCommission}
              pendingReferralWithdrawalsSum={pendingReferralWithdrawalsSum}
              registeredAccount={profile}
              onClose={() => setWithdrawOpen(false)}
              onRecordAttempt={(amt) => recordWithdrawAttempt(amt)}
              onOpenRegister={handleOpenRegister}
            />

            <WithdrawHistoryModal
              open={historyOpen}
              originPoint={historyOrigin}
              records={withdrawHistory}
              registeredAccount={profile}
              onClose={() => setHistoryOpen(false)}
              onOpenRegister={handleOpenRegister}
            />

            <InstallAppModal
              open={installOpen}
              originPoint={installOrigin}
              onClose={() => setInstallOpen(false)}
              isInstallable={isInstallable}
              isInstalled={isInstalled}
              isIOS={isIOS}
              onInstall={install}
            />

            <SupportContactModal
              open={supportOpen}
              onClose={() => setSupportOpen(false)}
              productTitle={supportProductTitle}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-App Account, Login & Selcom Checkout Sheet */}
      <RegisterAccountModal
        open={registerOpen}
        originPoint={registerOrigin}
        isSignedIn={Boolean(firebaseUser)}
        needsProfileSetup={needsProfileSetup}
        defaultDisplayName={firebaseUser?.displayName}
        defaultEmail={firebaseUser?.email}
        capturedRef={capturedRef}
        profile={profile}
        onClose={() => setRegisterOpen(false)}
        onSignUp={async (payload) => {
          await signUpWithUsername(payload);
          setShowWelcome(false);
          setTourActive(false);
        }}
        onSignIn={async (identifier, password) => {
          await signInWithUsername(identifier, password);
          setShowWelcome(false);
          setTourActive(false);
          setRegisterOpen(false);
        }}
        onGoogleAuth={async () => {
          await signInWithGoogle();
          setShowWelcome(false);
          setTourActive(false);
        }}
        onCompleteGoogleProfile={async (payload) => {
          await completeGoogleProfile(payload);
          setShowWelcome(false);
          setTourActive(false);
        }}
        onUpdateProfile={updateMemberProfile}
        onUpdatePackage={updateSelectedPackage}
        onPaymentPending={markPaymentPending}
        onActivated={markActivated}
        onLogout={async () => {
          if (isImpersonating) {
            returnToAdminFromMemberView();
            return;
          }
          await logout();
          setActiveView('videos');
          setTourStep(0);
          setRegisterOpen(false);
        }}
        onOpenTeam={hasActivatedAccount ? openTeamPage : undefined}
        quotaExceeded={quotaExceeded}
        onRetryProfile={refreshMemberData}
      />

      {/* Interactive Female Voice Spotlight Guide */}
      <SpotlightVoiceGuide
        active={tourActive}
        stepIndex={tourStep}
        currentScreen={showWelcome ? 'welcome' : 'dashboard'}
        hasAccount={Boolean(profile)}
        isActivatedMember={hasActivatedAccount}
        theme={showWelcome ? DASHBOARD_THEMES.pro : theme}
        onStepChange={setTourStep}
        onRequestDashboard={() => setShowWelcome(false)}
        onClose={() => setTourActive(false)}
      />

      {/* Top Live Payout Notifications (Active once inside the dashboard and after voice guide closes) */}
      <PayoutToast enabled={!showWelcome && !tourActive} theme={theme} />
    </MotionConfig>
  );
}
