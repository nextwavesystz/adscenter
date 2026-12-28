import {
  ArrowLeft,
  ArrowUpCircle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Link2,
  PackageCheck,
  Phone,
  Search,
  Sparkles,
  Users,
  Volume2,
  Wallet,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { formatTsh } from '../constants/config';
import { getPackageById, PACKAGE_COMMISSIONS, PAYMENT_PACKAGES } from '../constants/packages';
import type { DashboardTierTheme } from '../constants/themes';
import { getWithdrawBreakdown } from '../constants/withdrawFees';
import {
  buildTodayTeamNotifications,
  formatMemberReferralLink,
  getEatDateKey,
  type CommissionRecord,
  type MemberProfile,
  type TeamMemberRecord,
  type TodayTeamNotification,
} from '../hooks/useMemberSession';
import type { WithdrawRecord } from '../hooks/useWallet';
import { useVoiceTutorial, type VoiceTutorialScript } from '../hooks/useVoiceTutorial';
import {
  OS_SPRING_CONTROL,
  OS_SPRING_ELASTIC,
  OS_SPRING_SOFT,
  OS_TAP,
} from '../utils/motion';
import { LiveSpringCard } from './LiveSpringCard';
import { OneUITabButton } from './OneUITabButton';
import { VoiceTutorialBanner } from './VoiceTutorialBanner';

type TeamCueTarget = 'team-link' | 'team-levels' | 'team-table';

const TEAM_TUTORIAL_DIRECTORY: VoiceTutorialScript<TeamCueTarget> = {
  id: 'team-directory',
  title: 'Mwongozo · Timu Yangu & Kamisheni',
  speechText:
    'Karibu kwenye Timu Yangu. <breath> Nakili link yako ya kualika hapa juu na uwatumie marafiki wajisajili. <breath> Utawaona kwenye Team Level one, two, na three kulingana na ngazi waliojiunga. <breath> Chini unaweza kutafuta kwa username, simu, au email, na kuona status pamoja na kiasi cha kamisheni kwa kila aliyelipia.',
  audioUrl: '/audio/team-directory.mp3',
  cues: [
    { atSeconds: 0, target: 'team-link', label: '1/3 · Nakili Link Yako ya Kualika' },
    { atSeconds: 8.0, target: 'team-levels', label: '2/3 · Team Level 1, 2 na 3' },
    { atSeconds: 14.5, target: 'team-table', label: '3/3 · Tafuta, Status & Kamisheni' },
  ],
};

const INITIAL_TEAM_VISIBLE = 8;
const INITIAL_NOTIF_VISIBLE = 6;

interface TeamPageProps {
  profile: MemberProfile | null;
  teamMembers: TeamMemberRecord[];
  commissions: CommissionRecord[];
  withdrawHistory?: WithdrawRecord[];
  todayEatKey?: string;
  unreadDirectCount?: number;
  preferredSection?: 'team' | 'notifications';
  sectionTrigger?: number;
  theme: DashboardTierTheme;
  onBackToVideos: () => void;
  onOpenRegister: () => void;
  onNotificationsViewed?: () => void;
}

const SWAHILI_DAYS = [
  'Jumapili',
  'Jumatatu',
  'Jumanne',
  'Jumatano',
  'Alhamisi',
  'Ijumaa',
  'Jumamosi',
];

function formatExactJoinTimestamp(iso: string): { dayDate: string; timeWithSeconds: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { dayDate: '-', timeWithSeconds: '--:--:--' };
  }
  const dayName = SWAHILI_DAYS[date.getDay()] ?? '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return {
    dayDate: `${dayName}, ${dd}/${mm}/${yyyy}`,
    timeWithSeconds: `${hh}:${min}:${ss}`,
  };
}

function formatDisplayPhone(phone: string): string {
  if (phone.startsWith('255') && phone.length === 12) {
    return `+${phone.slice(0, 3)} ${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}`;
  }
  return phone;
}

export function TeamPage({
  profile,
  teamMembers,
  commissions,
  withdrawHistory = [],
  todayEatKey: propTodayEatKey,
  unreadDirectCount = 0,
  preferredSection = 'team',
  sectionTrigger = 0,
  theme,
  onBackToVideos,
  onOpenRegister,
  onNotificationsViewed,
}: TeamPageProps) {
  const [activeSection, setActiveSection] = useState<'team' | 'notifications'>(preferredSection);
  const [selectedLevel, setSelectedLevel] = useState<'all' | 1 | 2 | 3 | 'active_today' | 'active_all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'unpaid'>('all');
  const [notifFilter, setNotifFilter] = useState<
    'all' | 'direct' | 'active' | 'pending' | 'withdrawals'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleTeamCount, setVisibleTeamCount] = useState(INITIAL_TEAM_VISIBLE);
  const [visibleNotifCount, setVisibleNotifCount] = useState(INITIAL_NOTIF_VISIBLE);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setActiveSection(preferredSection);
    if (preferredSection === 'notifications') {
      setNotifFilter('direct');
      onNotificationsViewed?.();
    }
  }, [preferredSection, sectionTrigger, onNotificationsViewed]);

  useEffect(() => {
    if (activeSection === 'notifications') {
      onNotificationsViewed?.();
    }
  }, [activeSection, onNotificationsViewed]);

  const todayEatKey = propTodayEatKey || getEatDateKey();

  const voice = useVoiceTutorial<TeamCueTarget>();
  const isActivated = profile?.activationStatus === 'active';
  const playTeamVoice = voice.play;
  const closeTeamVoice = voice.close;

  useEffect(() => {
    if (!isActivated || !profile) {
      closeTeamVoice();
      return;
    }

    const storageKey = `ads_team_voice_played_${profile.uid}`;
    let alreadyPlayed = false;
    try {
      alreadyPlayed = window.sessionStorage.getItem(storageKey) === '1';
    } catch {
      alreadyPlayed = false;
    }

    if (!alreadyPlayed) {
      try {
        window.sessionStorage.setItem(storageKey, '1');
      } catch {
        // Ignore storage restrictions
      }
      void playTeamVoice(TEAM_TUTORIAL_DIRECTORY);
    }
  }, [isActivated, profile, playTeamVoice, closeTeamVoice]);

  useEffect(() => {
    setVisibleTeamCount(INITIAL_TEAM_VISIBLE);
  }, [selectedLevel, statusFilter, searchQuery]);

  useEffect(() => {
    setVisibleNotifCount(INITIAL_NOTIF_VISIBLE);
  }, [notifFilter, searchQuery]);

  const cueHighlight = (target: TeamCueTarget) =>
    voice.isOpen && voice.activeCue?.target === target
      ? 'ring-2 ring-sky-400 shadow-[0_0_28px_rgba(56,189,248,0.28)] transition-all duration-300'
      : 'transition-all duration-300';

  const referralUrl = profile ? formatMemberReferralLink(profile.username) : '';

  const todayNotifications = useMemo(
    () => buildTodayTeamNotifications(teamMembers, commissions, todayEatKey),
    [teamMembers, commissions, todayEatKey],
  );

  const activeTodayUidSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of todayNotifications) {
      if (item.kind === 'activated_today') {
        set.add(item.member.uid);
      }
    }
    return set;
  }, [todayNotifications]);

  const sortedWithdrawals = useMemo(
    () =>
      [...withdrawHistory].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      ),
    [withdrawHistory],
  );

  const todayWithdrawals = useMemo(
    () => sortedWithdrawals.filter((w) => getEatDateKey(w.date) === todayEatKey),
    [sortedWithdrawals, todayEatKey],
  );

  const notifCounts = useMemo(() => {
    let direct = 0;
    let active = 0;
    let pending = 0;
    for (const item of todayNotifications) {
      if (item.member.level === 1) direct += 1;
      if (item.kind === 'activated_today') active += 1;
      else pending += 1;
    }
    return {
      all: todayNotifications.length + todayWithdrawals.length,
      direct,
      active,
      pending,
      withdrawals: sortedWithdrawals.length,
    };
  }, [todayNotifications, todayWithdrawals.length, sortedWithdrawals.length]);

  const counts = useMemo(() => {
    let l1 = 0;
    let l1Active = 0;
    let l1TotalTsh = 0;
    let l2 = 0;
    let l2Active = 0;
    let l2TotalTsh = 0;
    let l3 = 0;
    let l3Active = 0;
    let l3TotalTsh = 0;
    let activeToday = 0;
    for (const m of teamMembers) {
      const paid = m.activationStatus === 'active';
      const pkg = getPackageById(m.packageId);
      if (m.level === 1) {
        l1++;
        if (paid) {
          l1Active++;
          l1TotalTsh += pkg.commissions.level1;
        }
      } else if (m.level === 2) {
        l2++;
        if (paid) {
          l2Active++;
          l2TotalTsh += pkg.commissions.level2;
        }
      } else {
        l3++;
        if (paid) {
          l3Active++;
          l3TotalTsh += pkg.commissions.level3;
        }
      }
      if (activeTodayUidSet.has(m.uid)) activeToday++;
    }
    let l1LedgerTsh = 0;
    let l2LedgerTsh = 0;
    let l3LedgerTsh = 0;
    for (const c of commissions) {
      if (c.level === 2) l2LedgerTsh += c.amount;
      else if (c.level === 3) l3LedgerTsh += c.amount;
      else l1LedgerTsh += c.amount;
    }
    return {
      all: teamMembers.length,
      l1,
      l1Active,
      l1Unpaid: l1 - l1Active,
      l1TotalTsh,
      l1LedgerTsh,
      l2,
      l2Active,
      l2Unpaid: l2 - l2Active,
      l2TotalTsh,
      l2LedgerTsh,
      l3,
      l3Active,
      l3Unpaid: l3 - l3Active,
      l3TotalTsh,
      l3LedgerTsh,
      allTotalTsh: l1TotalTsh + l2TotalTsh + l3TotalTsh,
      activeToday,
      activeAll: l1Active + l2Active + l3Active,
    };
  }, [teamMembers, commissions, activeTodayUidSet]);

  const levelScopedMembers = useMemo(() => {
    return teamMembers.filter((m) => {
      if (selectedLevel === 'active_today') {
        return activeTodayUidSet.has(m.uid);
      }
      if (selectedLevel === 'active_all') {
        return m.activationStatus === 'active';
      }
      if (selectedLevel !== 'all' && m.level !== selectedLevel) {
        return false;
      }
      return true;
    });
  }, [teamMembers, selectedLevel, activeTodayUidSet]);

  const statusCountsInLevel = useMemo(() => {
    let active = 0;
    let unpaid = 0;
    for (const m of levelScopedMembers) {
      if (m.activationStatus === 'active') active += 1;
      else unpaid += 1;
    }
    return { all: levelScopedMembers.length, active, unpaid };
  }, [levelScopedMembers]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return levelScopedMembers.filter((m) => {
      if (statusFilter === 'active' && m.activationStatus !== 'active') return false;
      if (statusFilter === 'unpaid' && m.activationStatus === 'active') return false;
      if (!q) return true;
      const pkgName = getPackageById(m.packageId).name.toLowerCase();
      const statusText = m.activationStatus === 'active' ? 'active' : 'inactive hawajalipia';
      return (
        m.username.toLowerCase().includes(q) ||
        m.fullName.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q) ||
        pkgName.includes(q) ||
        statusText.includes(q) ||
        `team level ${m.level}`.includes(q)
      );
    });
  }, [levelScopedMembers, statusFilter, searchQuery]);

  const displayedMembers = useMemo(
    () => filteredMembers.slice(0, visibleTeamCount),
    [filteredMembers, visibleTeamCount],
  );

  type NotificationEntry =
    | { entryType: 'team'; sortIso: string; item: TodayTeamNotification }
    | { entryType: 'withdrawal'; sortIso: string; withdrawal: WithdrawRecord };

  const filteredNotifications = useMemo<NotificationEntry[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchesWithdrawal = (w: WithdrawRecord) => {
      if (!q) return true;
      const { netAmount, feeAmount } = getWithdrawBreakdown(w.amount, w.fee, w.netAmount);
      const statusText =
        w.status === 'approved' ? 'approved imelipwa imethibitishwa' : 'pending inasubiri';
      return (
        w.id.toLowerCase().includes(q) ||
        statusText.includes(q) ||
        String(netAmount).includes(q) ||
        String(w.amount).includes(q) ||
        String(feeAmount).includes(q) ||
        (w.payoutSource === 'video_special' ? 'video' : 'toa pesa kamisheni').includes(q)
      );
    };

    if (notifFilter === 'withdrawals') {
      return sortedWithdrawals.filter(matchesWithdrawal).map((withdrawal) => ({
        entryType: 'withdrawal',
        sortIso: withdrawal.date,
        withdrawal,
      }));
    }

    const teamEntries: NotificationEntry[] = todayNotifications
      .filter((item) => {
        if (notifFilter === 'direct' && item.member.level !== 1) return false;
        if (notifFilter === 'active' && item.kind !== 'activated_today') return false;
        if (notifFilter === 'pending' && item.kind !== 'joined_today') return false;
        if (!q) return true;
        const pkgName = getPackageById(item.member.packageId).name.toLowerCase();
        return (
          item.member.username.toLowerCase().includes(q) ||
          item.member.fullName.toLowerCase().includes(q) ||
          item.member.phone.toLowerCase().includes(q) ||
          pkgName.includes(q)
        );
      })
      .map((item) => ({
        entryType: 'team',
        sortIso: item.eventIso,
        item,
      }));

    if (notifFilter === 'all') {
      const wdEntries: NotificationEntry[] = todayWithdrawals
        .filter(matchesWithdrawal)
        .map((withdrawal) => ({
          entryType: 'withdrawal',
          sortIso: withdrawal.date,
          withdrawal,
        }));
      return [...teamEntries, ...wdEntries].sort(
        (a, b) => new Date(b.sortIso).getTime() - new Date(a.sortIso).getTime(),
      );
    }

    return teamEntries;
  }, [todayNotifications, sortedWithdrawals, todayWithdrawals, notifFilter, searchQuery]);

  const displayedNotifications = useMemo(
    () => filteredNotifications.slice(0, visibleNotifCount),
    [filteredNotifications, visibleNotifCount],
  );

  const handleCopy = async () => {
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setCopiedLink(false);
    }
  };

  if (!profile || profile.activationStatus !== 'active') {
    const isUnpaidAccount = Boolean(profile && profile.activationStatus !== 'active');
    return (
      <section className="mx-auto max-w-[960px] px-4 py-12 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <motion.button
            whileTap={OS_TAP}
            transition={OS_SPRING_CONTROL}
            type="button"
            onClick={onBackToVideos}
            className="transform-gpu inline-flex min-h-10 items-center gap-2 rounded-xl px-2 py-1 text-xs font-bold text-slate-600 transition-colors hover:text-[#0A192F]"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Rudi kwenye Video Tasks</span>
          </motion.button>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={OS_SPRING_SOFT}
          className="mt-6 rounded-[26px] border border-[#DCE5F4] bg-white p-8 text-center shadow-xs sm:p-12"
        >
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#EEF3FC] text-[#155EEF]">
            <Users className="size-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-extrabold text-[#0A192F]">
            {isUnpaidAccount
              ? 'Kamilisha Malipo Kufungua Sehemu Hii'
              : 'Fungua & Lipia Akaunti Kwanza'}
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
            {isUnpaidAccount && profile
              ? `Akaunti yako (@${profile.username}) bado inasubiri malipo ya package. Kamilisha malipo ili kufungua huduma hii kikamilifu.`
              : 'Sehemu hii hufunguliwa baada ya kufungua akaunti yako na kukamilisha malipo ya package yako.'}
          </p>
          <motion.button
            whileTap={OS_TAP}
            transition={OS_SPRING_CONTROL}
            type="button"
            onClick={onOpenRegister}
            className="transform-gpu mt-6 inline-flex min-h-11 items-center justify-center rounded-2xl bg-[#155EEF] px-6 py-3 text-sm font-bold text-white shadow-md transition-colors hover:bg-[#1049C5]"
          >
            {isUnpaidAccount ? 'Kamilisha Malipo Sasa' : 'Fungua / Ingia Kwenye Akaunti'}
          </motion.button>
        </motion.div>
      </section>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-16">
      <audio ref={voice.audioRef} playsInline preload="auto" className="hidden" />
      {/* Top Tiered Header Band with Team Level 1 / 2 / 3 right at the top */}
      <section className={`relative overflow-hidden py-7 transition-colors duration-500 sm:py-9 ${theme.heroBgClass}`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: theme.heroAuraStyle }}
        />

        <div className="relative z-10 mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <motion.button
              whileTap={OS_TAP}
              transition={OS_SPRING_CONTROL}
              type="button"
              onClick={onBackToVideos}
              className="transform-gpu inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-white/[0.12]"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Rudi kwenye Video Tasks</span>
            </motion.button>

            <div className="flex flex-wrap items-center gap-2">
              <motion.button
                whileTap={OS_TAP}
                transition={OS_SPRING_CONTROL}
                type="button"
                onClick={() => voice.toggle(TEAM_TUTORIAL_DIRECTORY)}
                aria-pressed={voice.isOpen && voice.status === 'playing'}
                className={`transform-gpu inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors ${
                  voice.isOpen && (voice.status === 'playing' || voice.status === 'loading')
                    ? 'border-sky-300/60 bg-sky-400/25 text-white'
                    : 'border-white/15 bg-white/[0.08] text-sky-200 hover:bg-white/[0.14] hover:text-white'
                }`}
              >
                <Volume2
                  className={`size-3.5 ${voice.status === 'playing' ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                <span>Mwongozo wa Sauti</span>
              </motion.button>

              {profile.activationStatus !== 'active' ? (
                <motion.button
                  whileTap={OS_TAP}
                  transition={OS_SPRING_CONTROL}
                  type="button"
                  onClick={onOpenRegister}
                  className={`transform-gpu inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold shadow-md ring-1 transition-colors ${theme.primaryCtaClass}`}
                >
                  <ArrowUpCircle className="size-4" aria-hidden="true" />
                  <span>Kamilisha Malipo</span>
                </motion.button>
              ) : profile.packageId !== 'vip' ? (
                <motion.button
                  whileTap={OS_TAP}
                  transition={OS_SPRING_CONTROL}
                  type="button"
                  onClick={onOpenRegister}
                  className={`transform-gpu inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold shadow-md ring-1 transition-colors ${theme.primaryCtaClass}`}
                >
                  <ArrowUpCircle className="size-4" aria-hidden="true" />
                  <span>Pandisha Daraja</span>
                </motion.button>
              ) : null}
            </div>
          </div>

          <div className="mt-4 empty:hidden">
            <VoiceTutorialBanner
              open={voice.isOpen}
              title={TEAM_TUTORIAL_DIRECTORY.title}
              cueLabel={voice.activeCue?.label}
              status={voice.status}
              error={voice.error}
              variant="dark"
              onReplay={voice.replayCurrent}
              onStop={voice.stop}
              onClose={voice.close}
            />
          </div>

          <div className="mt-6 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <p className={`text-xs font-bold tracking-wider uppercase ${theme.kickerTextClass}`}>
                @{profile.username} · {getPackageById(profile.packageId).name}
              </p>
              <h1
                className="mt-1 font-display font-extrabold tracking-tight text-white"
                style={{ fontSize: 'clamp(1.65rem, 3vw, 2.35rem)', lineHeight: 1.1 }}
              >
                Updates & Timu Yangu
              </h1>
              <p className="mt-1.5 text-xs leading-relaxed text-white/75 sm:text-sm">
                Fuatilia timu yako yote na taarifa za leo za waliojiunga au kuwa active kupitia
                link yako.
              </p>
            </div>

            {/* Clean Branded Referral Link Box */}
            <div className={`w-full rounded-2xl border border-white/15 bg-white/[0.06] p-3 backdrop-blur-md md:w-auto md:min-w-[390px] ${cueHighlight('team-link')}`}>
              <p className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide ${theme.kickerTextClass}`}>
                <Link2 className="size-3.5" aria-hidden="true" />
                <span>Link Yako ya Kualika</span>
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  aria-label="Link yako ya kualika"
                  value={referralUrl}
                  className="min-h-9 min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-3 font-mono text-xs text-white outline-none"
                />
                <motion.button
                  whileTap={OS_TAP}
                  transition={OS_SPRING_CONTROL}
                  type="button"
                  onClick={() => void handleCopy()}
                  className={`transform-gpu inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-colors ${theme.withdrawButtonClass}`}
                >
                  {copiedLink ? (
                    <>
                      <Check className="size-3.5" aria-hidden="true" />
                      <span>Imenakiliwa</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Nakili</span>
                    </>
                  )}
                </motion.button>
              </div>
            </div>
          </div>

          {/* Top 4 KPI Tiles: Team Level 1, Team Level 2, Team Level 3, Jumla ya Kamisheni */}
          <div className={`mt-6 grid grid-cols-2 gap-3 rounded-2xl lg:grid-cols-4 ${cueHighlight('team-levels')}`}>
            <OneUITabButton
              whileHover={{ y: -2, scale: 1.012 }}
              pressScale={0.942}
              swellScale={1.038}
              hapticMs={8}
              type="button"
              onClick={() => {
                setSelectedLevel((curr) => (curr === 1 ? 'all' : 1));
              }}
              className={`rounded-2xl p-4 text-left transition-colors ${theme.glassCardClass} ${
                selectedLevel === 1 ? 'ring-2 ring-white/60' : 'hover:bg-white/[0.08]'
              }`}
            >
              <p className={`text-[11px] font-bold tracking-wider uppercase ${theme.kickerTextClass}`}>
                Team Level 1
              </p>
              <p className="mt-2 font-mono text-2xl font-extrabold text-white tabular-nums sm:text-3xl">
                {counts.l1}
              </p>
              <p className="mt-1 text-[11px] text-white/75">
                {counts.l1Active} Active · {counts.l1Unpaid} Hawajalipia
              </p>
              <p className="mt-2 border-t border-white/15 pt-1.5 font-mono text-xs font-extrabold text-emerald-300 tabular-nums">
                Total L1: {formatTsh(counts.l1TotalTsh)}
              </p>
            </OneUITabButton>

            <OneUITabButton
              whileHover={{ y: -2, scale: 1.012 }}
              pressScale={0.942}
              swellScale={1.038}
              hapticMs={8}
              type="button"
              onClick={() => {
                setSelectedLevel((curr) => (curr === 2 ? 'all' : 2));
              }}
              className={`rounded-2xl p-4 text-left transition-colors ${theme.glassCardClass} ${
                selectedLevel === 2 ? 'ring-2 ring-white/60' : 'hover:bg-white/[0.08]'
              }`}
            >
              <p className={`text-[11px] font-bold tracking-wider uppercase ${theme.kickerTextClass}`}>
                Team Level 2
              </p>
              <p className="mt-2 font-mono text-2xl font-extrabold text-white tabular-nums sm:text-3xl">
                {counts.l2}
              </p>
              <p className="mt-1 text-[11px] text-white/75">
                {counts.l2Active} Active · {counts.l2Unpaid} Hawajalipia
              </p>
              <p className="mt-2 border-t border-white/15 pt-1.5 font-mono text-xs font-extrabold text-emerald-300 tabular-nums">
                Total L2: {formatTsh(counts.l2TotalTsh)}
              </p>
            </OneUITabButton>

            <OneUITabButton
              whileHover={{ y: -2, scale: 1.012 }}
              pressScale={0.942}
              swellScale={1.038}
              hapticMs={8}
              type="button"
              onClick={() => {
                setSelectedLevel((curr) => (curr === 3 ? 'all' : 3));
              }}
              className={`rounded-2xl p-4 text-left transition-colors ${theme.glassCardClass} ${
                selectedLevel === 3 ? 'ring-2 ring-white/60' : 'hover:bg-white/[0.08]'
              }`}
            >
              <p className={`text-[11px] font-bold tracking-wider uppercase ${theme.kickerTextClass}`}>
                Team Level 3
              </p>
              <p className="mt-2 font-mono text-2xl font-extrabold text-white tabular-nums sm:text-3xl">
                {counts.l3}
              </p>
              <p className="mt-1 text-[11px] text-white/75">
                {counts.l3Active} Active · {counts.l3Unpaid} Hawajalipia
              </p>
              <p className="mt-2 border-t border-white/15 pt-1.5 font-mono text-xs font-extrabold text-emerald-300 tabular-nums">
                Total L3: {formatTsh(counts.l3TotalTsh)}
              </p>
            </OneUITabButton>

            <LiveSpringCard
              jiggleIntensity="playful"
              className={`rounded-2xl p-4 ${theme.profitCardClass}`}
            >
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold tracking-wider text-white/90 uppercase">
                  Jumla ya Kamisheni
                </p>
                <Wallet className="size-4 text-white/80" aria-hidden="true" />
              </div>
              <p className="mt-2 font-mono text-2xl font-extrabold text-white tabular-nums sm:text-3xl">
                {formatTsh(profile.commissionEarned)}
              </p>
              <p className="mt-1 text-[11px] text-white/80">
                Watu {counts.all} kwenye timu yako
              </p>
            </LiveSpringCard>
          </div>
        </div>
      </section>

      {/* Main Updates Workspace: Timu Yangu + Notifications za Leo */}
      <section className="mx-auto max-w-[1200px] px-4 pt-8 sm:px-6">
        {/* Primary Switcher: Timu Yangu vs Notifications za Leo */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#DCE5F4] bg-white p-1.5 shadow-xs">
            <OneUITabButton
              hapticMs={6}
              pressScale={0.915}
              swellScale={1.06}
              type="button"
              onClick={() => setActiveSection('team')}
              className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                activeSection === 'team' ? 'text-white' : 'text-slate-600 hover:text-[#0A192F]'
              }`}
            >
              {activeSection === 'team' && (
                <motion.span
                  layoutId="updates-section-thumb"
                  transition={OS_SPRING_ELASTIC}
                  className={`absolute inset-0 rounded-xl shadow-xs ${theme.activeTabIndicatorClass}`}
                />
              )}
              <Users className="relative z-10 size-4" aria-hidden="true" />
              <span className="relative z-10">Timu Yangu ({counts.all})</span>
            </OneUITabButton>

            <OneUITabButton
              hapticMs={6}
              pressScale={0.915}
              swellScale={1.06}
              type="button"
              onClick={() => setActiveSection('notifications')}
              className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                activeSection === 'notifications'
                  ? 'text-white'
                  : 'text-slate-600 hover:text-[#0A192F]'
              }`}
            >
              {activeSection === 'notifications' && (
                <motion.span
                  layoutId="updates-section-thumb"
                  transition={OS_SPRING_ELASTIC}
                  className={`absolute inset-0 rounded-xl shadow-xs ${theme.activeTabIndicatorClass}`}
                />
              )}
              <Bell className="relative z-10 size-4" aria-hidden="true" />
              <span className="relative z-10">Notifications za Leo</span>
              {activeSection !== 'notifications' && unreadDirectCount > 0 && (
                <span className="relative z-10 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FF4D2A] px-1.5 font-sans text-[11px] font-bold leading-none text-white tabular-nums">
                  {unreadDirectCount > 999 ? '999+' : unreadDirectCount}
                </span>
              )}
            </OneUITabButton>
          </div>

          <p className="text-[11px] font-medium text-slate-500">
            Active leo:{' '}
            <strong className="font-mono text-emerald-700 tabular-nums">
              {notifCounts.active}
            </strong>{' '}
            · Wanasubiri:{' '}
            <strong className="font-mono text-[#0A192F] tabular-nums">
              {notifCounts.pending}
            </strong>{' '}
            · Withdrawals:{' '}
            <strong className="font-mono text-[#155EEF] tabular-nums">
              {notifCounts.withdrawals}
            </strong>
          </p>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {activeSection === 'notifications' ? (
            <motion.div
              key="updates-notifications"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={OS_SPRING_SOFT}
              className="rounded-[24px] border border-[#DCE5F4] bg-white p-4 shadow-xs sm:p-6"
            >
              <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-5 lg:flex-row lg:items-center">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="grid size-8 place-items-center rounded-xl bg-[#EEF3FC] text-[#155EEF]">
                      <Bell className="size-4" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="font-display text-base font-extrabold text-[#0A192F]">
                        Taarifa za Waliojiunga Leo ({todayEatKey})
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Huanza kuhesabu upya kila siku saa 6:00 usiku (Saa za Afrika Mashariki).
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1">
                    {(
                      [
                        { id: 'direct', label: `Link Yangu (${notifCounts.direct})` },
                        { id: 'all', label: `Zote za Leo (${notifCounts.all})` },
                        { id: 'active', label: `Active Today (${notifCounts.active})` },
                        { id: 'pending', label: `Wanasubiri (${notifCounts.pending})` },
                        { id: 'withdrawals', label: `Withdrawals (${notifCounts.withdrawals})` },
                      ] as const
                    ).map((tab) => {
                      const active = notifFilter === tab.id;
                      return (
                        <OneUITabButton
                          key={tab.id}
                          hapticMs={6}
                          pressScale={0.915}
                          swellScale={1.06}
                          type="button"
                          onClick={() => setNotifFilter(tab.id)}
                          className={`min-h-9 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                            active ? 'text-white' : 'text-slate-600 hover:text-[#0A192F]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="notif-filter-thumb"
                              transition={OS_SPRING_ELASTIC}
                              className={`absolute inset-0 rounded-xl shadow-xs ${theme.activeTabIndicatorClass}`}
                            />
                          )}
                          <span className="relative z-10">{tab.label}</span>
                        </OneUITabButton>
                      );
                    })}
                  </div>

                  <div className="relative w-full sm:w-64">
                    <Search
                      className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tafuta username, simu, package..."
                      aria-label="Tafuta notification za leo"
                      className="min-h-10 w-full rounded-2xl border border-[#D5E0F0] bg-[#F8FAFD] pl-10 pr-3 text-xs font-medium text-[#0A192F] outline-none transition focus:border-[#155EEF] focus:bg-white"
                    />
                  </div>
                </div>
              </div>

              {filteredNotifications.length === 0 ? (
                <div className="py-12 text-center">
                  <div className="mx-auto grid size-11 place-items-center rounded-2xl bg-slate-100 text-slate-400">
                    {notifFilter === 'withdrawals' ? (
                      <Wallet className="size-5" aria-hidden="true" />
                    ) : (
                      <Bell className="size-5" aria-hidden="true" />
                    )}
                  </div>
                  <p className="mt-3 font-display text-base font-bold text-[#0A192F]">
                    {notifFilter === 'withdrawals'
                      ? sortedWithdrawals.length === 0
                        ? 'Bado hujaomba kutoa pesa (Withdrawals)'
                        : 'Hakuna ombi la kutoa pesa lililolingana na utafutaji wako'
                      : todayNotifications.length === 0 && todayWithdrawals.length === 0
                        ? 'Hakuna taarifa mpya za leo bado'
                        : 'Hakuna taarifa iliyolingana na utafutaji wako'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {notifFilter === 'withdrawals'
                      ? 'Maombi yako yote ya Toa Pesa yanayosubiri na yaliyolipwa yataonekana hapa.'
                      : todayNotifications.length === 0 && todayWithdrawals.length === 0
                        ? 'Mtu yeyote akijiunga leo, akiwasha akaunti leo kupitia link yako, au ukitoa pesa ataonekana hapa papo hapo.'
                        : 'Jaribu kutafuta kwa username, package, au namba nyingine ya simu.'}
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {displayedNotifications.map((entry) => {
                    if (entry.entryType === 'withdrawal') {
                      const w = entry.withdrawal;
                      const { feeAmount, netAmount } = getWithdrawBreakdown(
                        w.amount,
                        w.fee,
                        w.netAmount,
                      );
                      const when = formatExactJoinTimestamp(w.date);
                      const isTodayWd = getEatDateKey(w.date) === todayEatKey;
                      const isApproved = w.status === 'approved';
                      return (
                        <div
                          key={`wd-${w.id}`}
                          className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors sm:flex-row sm:items-center ${
                            isApproved
                              ? 'border-emerald-200 bg-emerald-50/45'
                              : 'border-amber-200 bg-amber-50/45'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <span
                              className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl ${
                                isApproved
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-amber-100 text-amber-700'
                              }`}
                            >
                              <Wallet className="size-4" aria-hidden="true" />
                            </span>

                            <div className="min-w-0">
                              <p className="text-xs leading-relaxed text-[#0A192F] sm:text-sm">
                                <strong className="font-display font-extrabold">
                                  Ombi la Toa Pesa #{w.id}
                                </strong>{' '}
                                {isApproved
                                  ? 'limethibitishwa na kulipwa kwenda namba yako ya simu.'
                                  : 'limepokelewa na linasubiri uthibitisho wa malipo.'}
                              </p>

                              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                                <span className="font-mono font-bold text-emerald-700 tabular-nums">
                                  Utapokea: {formatTsh(netAmount)}
                                </span>
                                <span className="font-mono text-slate-600 tabular-nums">
                                  Makato: {formatTsh(feeAmount)}
                                </span>
                                <span className="font-mono text-slate-500 tabular-nums">
                                  Jumla Katwa: {formatTsh(w.amount)}
                                </span>
                                <span className="font-mono tabular-nums text-slate-500">
                                  {isTodayWd ? 'Leo' : when.dayDate} · {when.timeWithSeconds}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-3 border-t border-slate-200/70 pt-2.5 sm:border-0 sm:pt-0 sm:text-right">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                isApproved
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              <span>{isApproved ? 'Imelipwa (Approved)' : 'Inasubiri Malipo'}</span>
                            </span>

                            <p
                              className={`font-mono text-xs font-extrabold tabular-nums sm:text-sm ${
                                isApproved ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {formatTsh(netAmount)}
                            </p>
                          </div>
                        </div>
                      );
                    }

                    const { member, kind, eventIso, commissionAmount } = entry.item;
                    const pkg = getPackageById(member.packageId);
                    const when = formatExactJoinTimestamp(eventIso);
                    const isActive = kind === 'activated_today';

                    return (
                      <div
                        key={entry.item.id}
                        className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors sm:flex-row sm:items-center ${
                          isActive
                            ? 'border-emerald-200 bg-emerald-50/45'
                            : 'border-[#DCE5F4] bg-[#F8FAFD]'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl ${
                              isActive
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-blue-100 text-[#155EEF]'
                            }`}
                          >
                            {isActive ? (
                              <CheckCircle2 className="size-4" aria-hidden="true" />
                            ) : (
                              <Clock3 className="size-4" aria-hidden="true" />
                            )}
                          </span>

                          <div className="min-w-0">
                            <p className="text-xs leading-relaxed text-[#0A192F] sm:text-sm">
                              <strong className="font-display font-extrabold">
                                @{member.username}
                              </strong>{' '}
                              {isActive
                                ? `amejiunga na kuthibitishwa leo (Team Level ${member.level}) kwa package ya `
                                : `amejiunga leo kupitia link yako (Team Level ${member.level}) kwa package ya `}
                              <strong className="font-bold text-[#155EEF]">
                                {pkg.name} ({formatTsh(pkg.priceTsh)})
                              </strong>
                              .
                            </p>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                              <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#0A192F] tabular-nums">
                                <Phone className="size-3 text-slate-400" aria-hidden="true" />
                                {formatDisplayPhone(member.phone)}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <PackageCheck className="size-3 text-slate-400" aria-hidden="true" />
                                {pkg.name}
                              </span>
                              <span className="font-mono tabular-nums text-slate-500">
                                Leo · {when.timeWithSeconds}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 border-t border-slate-200/70 pt-2.5 sm:border-0 sm:pt-0 sm:text-right">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                              isActive
                                ? 'bg-emerald-600 text-white'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            <span>{isActive ? 'Active Today' : 'Inasubiri Malipo'}</span>
                          </span>

                          {isActive && (
                            <p className="font-mono text-xs font-extrabold text-emerald-700 tabular-nums sm:text-sm">
                              +{formatTsh(commissionAmount)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {filteredNotifications.length > visibleNotifCount && (
                    <div className="pt-2 text-center">
                      <button
                        type="button"
                        onClick={() => setVisibleNotifCount((c) => c + 8)}
                        className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-5 py-2 text-xs font-bold text-[#0A192F] transition hover:bg-[#EEF3FC]"
                      >
                        View more ({filteredNotifications.length - visibleNotifCount} zimebaki)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="updates-team-directory"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={OS_SPRING_SOFT}
              className={`rounded-[24px] border border-[#DCE5F4] bg-white p-4 shadow-xs sm:p-6 ${cueHighlight('team-table')}`}
            >
              {/* Search + Level Filter Controls (including Active Users Today & Active Users at the end) */}
              <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-5 lg:flex-row lg:items-center">
                <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1">
                  {(
                    [
                      { id: 'all', label: `Wote (${counts.all})` },
                      { id: 1, label: `Team Level 1 (${counts.l1})` },
                      { id: 2, label: `Team Level 2 (${counts.l2})` },
                      { id: 3, label: `Team Level 3 (${counts.l3})` },
                      { id: 'active_today', label: `Active Users Today (${counts.activeToday})` },
                      { id: 'active_all', label: `Active Users (${counts.activeAll})` },
                    ] as const
                  ).map((tab) => {
                    const active = selectedLevel === tab.id;
                    return (
                      <OneUITabButton
                        key={String(tab.id)}
                        hapticMs={6}
                        pressScale={0.915}
                        swellScale={1.06}
                        type="button"
                        onClick={() => {
                          setSelectedLevel(tab.id);
                          if (tab.id === 'active_all') {
                            setStatusFilter('all');
                          }
                        }}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                          active ? 'text-white' : 'text-slate-600 hover:text-[#0A192F]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="team-level-thumb"
                            transition={OS_SPRING_ELASTIC}
                            className={`absolute inset-0 rounded-xl shadow-xs ${theme.activeTabIndicatorClass}`}
                          />
                        )}
                        {tab.id === 'active_today' && (
                          <Sparkles
                            className={`relative z-10 size-3.5 ${
                              active ? 'text-white' : 'text-emerald-600'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        {tab.id === 'active_all' && (
                          <CheckCircle2
                            className={`relative z-10 size-3.5 ${
                              active ? 'text-white' : 'text-emerald-600'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </OneUITabButton>
                    );
                  })}
                </div>

                <div className="relative w-full lg:w-80">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search username, simu, package au jina..."
                    aria-label="Tafuta mwanachama kwenye timu"
                    className="min-h-11 w-full rounded-2xl border border-[#D5E0F0] bg-[#F8FAFD] pl-10 pr-3.5 text-xs font-medium text-[#0A192F] outline-none transition focus:border-[#155EEF] focus:bg-white focus:ring-4 focus:ring-blue-500/10 sm:text-sm"
                  />
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `Hali Zote (${statusCountsInLevel.all})` },
                      { id: 'active', label: `Active (${statusCountsInLevel.active})` },
                      { id: 'unpaid', label: `Hawajalipia (${statusCountsInLevel.unpaid})` },
                    ] as const
                  ).map((st) => (
                    <OneUITabButton
                      key={st.id}
                      hapticMs={5}
                      pressScale={0.935}
                      swellScale={1.045}
                      type="button"
                      onClick={() => setStatusFilter(st.id)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                        statusFilter === st.id
                          ? st.id === 'unpaid'
                            ? 'bg-amber-600 text-white'
                            : st.id === 'active'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-[#0A192F] text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st.label}
                    </OneUITabButton>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-600">
                  {selectedLevel === 1 ? (
                    <>
                      <span>
                        Level 1: <strong className="font-mono text-[#0A192F]">{counts.l1Active}/{counts.l1}</strong> Active
                      </span>
                      <span className="font-mono font-extrabold text-emerald-700">
                        Total Level 1: {formatTsh(counts.l1TotalTsh)}
                      </span>
                      {commissions.length > 0 && counts.l1LedgerTsh !== counts.l1TotalTsh && (
                        <span className="font-mono text-[10px] font-semibold text-amber-700">
                          (Rekodi: {formatTsh(counts.l1LedgerTsh)})
                        </span>
                      )}
                    </>
                  ) : selectedLevel === 2 ? (
                    <>
                      <span>
                        Level 2: <strong className="font-mono text-[#0A192F]">{counts.l2Active}/{counts.l2}</strong> Active
                      </span>
                      <span className="font-mono font-extrabold text-emerald-700">
                        Total Level 2: {formatTsh(counts.l2TotalTsh)}
                      </span>
                      {commissions.length > 0 && counts.l2LedgerTsh !== counts.l2TotalTsh && (
                        <span className="font-mono text-[10px] font-semibold text-amber-700">
                          (Rekodi: {formatTsh(counts.l2LedgerTsh)})
                        </span>
                      )}
                    </>
                  ) : selectedLevel === 3 ? (
                    <>
                      <span>
                        Level 3: <strong className="font-mono text-[#0A192F]">{counts.l3Active}/{counts.l3}</strong> Active
                      </span>
                      <span className="font-mono font-extrabold text-emerald-700">
                        Total Level 3: {formatTsh(counts.l3TotalTsh)}
                      </span>
                      {commissions.length > 0 && counts.l3LedgerTsh !== counts.l3TotalTsh && (
                        <span className="font-mono text-[10px] font-semibold text-amber-700">
                          (Rekodi: {formatTsh(counts.l3LedgerTsh)})
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="font-mono font-bold text-emerald-700">
                        L1: {formatTsh(counts.l1TotalTsh)}
                      </span>
                      <span className="font-mono font-bold text-emerald-700">
                        L2: {formatTsh(counts.l2TotalTsh)}
                      </span>
                      <span className="font-mono font-bold text-emerald-700">
                        L3: {formatTsh(counts.l3TotalTsh)}
                      </span>
                      <span className="text-slate-500">
                        · Hawajalipia: <strong className="font-mono text-[#0A192F]">{counts.l1Unpaid + counts.l2Unpaid + counts.l3Unpaid}</strong>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Roster Table (Latest on top + View more) */}
              <AnimatePresence mode="wait" initial={false}>
              {filteredMembers.length === 0 ? (
                <motion.div
                  key="team-empty"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={OS_SPRING_SOFT}
                  className="py-12 text-center"
                >
                  <p className="font-display text-base font-bold text-[#0A192F]">
                    {selectedLevel === 'active_today'
                      ? 'Bado hakuna mwanachama aliyekuwa active leo'
                      : selectedLevel === 'active_all'
                        ? 'Bado hakuna mwanachama aliyekuwa active'
                        : teamMembers.length === 0
                          ? 'Bado hujawa na mwanachama kwenye timu yako'
                          : 'Hakuna mwanachama aliyelingana na utafutaji wako'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {selectedLevel === 'active_today'
                      ? 'Mtu yeyote akijiunga na kulipia leo ataonekana hapa moja kwa moja.'
                      : selectedLevel === 'active_all'
                        ? 'Mwanachama yeyote kwenye timu yako akilipia na kuwa active ataonekana hapa.'
                        : teamMembers.length === 0
                          ? 'Nakili link yako ya mwaliko hapo juu na uwatumie marafiki wajisajili.'
                          : 'Jaribu kuandika username, package, au namba nyingine ya simu.'}
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key={`team-table-${String(selectedLevel)}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={OS_SPRING_SOFT}
                  className="mt-4"
                >
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                          <th className="py-3 pr-4">Mwanachama & Username</th>
                          <th className="py-3 px-4">Package & Ngazi</th>
                          <th className="py-3 px-4">Namba ya Simu</th>
                          <th className="py-3 px-4">Muda Aliojiunga</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 pl-4 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {displayedMembers.map((member, idx) => {
                          const joined = formatExactJoinTimestamp(member.createdAt);
                          const pkg = getPackageById(member.packageId);
                          const schedule = PACKAGE_COMMISSIONS[member.packageId];
                          const isActive = member.activationStatus === 'active';
                          const commissionAmount = !isActive
                            ? 0
                            : member.level === 1
                              ? schedule.level1
                              : member.level === 2
                                ? schedule.level2
                                : schedule.level3;

                          return (
                            <motion.tr
                              key={`${member.level}-${member.uid}`}
                              initial={{ opacity: 0, y: 8 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ ...OS_SPRING_SOFT, delay: Math.min(idx * 0.02, 0.16) }}
                              className="transform-gpu transition-colors hover:bg-slate-50/80"
                            >
                              <td className="py-3.5 pr-4">
                                <p className="font-display text-sm font-bold text-[#0A192F]">
                                  @{member.username}
                                </p>
                                <p className="text-[11px] text-slate-500">{member.fullName}</p>
                              </td>

                              <td className="py-3.5 px-4">
                                <p className="font-semibold text-[#0A192F]">
                                  {pkg.name} ({formatTsh(pkg.priceTsh)})
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Team Level {member.level}
                                  {member.invitedByCode ? ` · kupitia @${member.invitedByCode}` : ''}
                                </p>
                              </td>

                              <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#0A192F] tabular-nums">
                                <span className="inline-flex items-center gap-1.5">
                                  <Phone className="size-3.5 text-slate-400" aria-hidden="true" />
                                  <span>{formatDisplayPhone(member.phone)}</span>
                                </span>
                              </td>

                              <td className="py-3.5 px-4">
                                <div className="inline-flex items-start gap-1.5">
                                  <CalendarClock
                                    className="mt-0.5 size-3.5 shrink-0 text-slate-400"
                                    aria-hidden="true"
                                  />
                                  <div>
                                    <p className="font-medium text-[#0A192F]">{joined.dayDate}</p>
                                    <p className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                                      {joined.timeWithSeconds}
                                    </p>
                                  </div>
                                </div>
                              </td>

                              <td className="py-3.5 px-4">
                                <span
                                  className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                                    isActive ? 'text-emerald-700' : 'text-slate-500'
                                  }`}
                                >
                                  <span
                                    className={`size-2 rounded-full ${
                                      isActive ? 'bg-emerald-500' : 'bg-slate-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>{isActive ? 'Active' : 'Inactive'}</span>
                                </span>
                              </td>

                              <td className="py-3.5 pl-4 text-right">
                                <p
                                  className={`font-mono text-xs font-bold tabular-nums sm:text-sm ${
                                    isActive ? 'text-emerald-700' : 'text-slate-400'
                                  }`}
                                >
                                  {formatTsh(commissionAmount)}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {isActive ? `Kamisheni Level ${member.level}` : 'Haijalipiwa'}
                                </p>
                              </td>
                            </motion.tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {filteredMembers.length > visibleTeamCount && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5 border-t border-slate-100 pt-4">
                      <button
                        type="button"
                        onClick={() => setVisibleTeamCount((c) => c + 10)}
                        className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-5 py-2 text-xs font-bold text-[#0A192F] transition hover:bg-[#EEF3FC]"
                      >
                        View more ({filteredMembers.length - visibleTeamCount} zimebaki)
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibleTeamCount(filteredMembers.length)}
                        className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#0A192F] bg-[#0A192F] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#14294A]"
                      >
                        Onyesha wote ({filteredMembers.length})
                      </button>
                    </div>
                  )}
                </motion.div>
              )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Bottom 2-Column Info: Commission History + Rate Schedule */}
        <div className="mt-6 grid gap-5 lg:grid-cols-12">
          <div className="rounded-[24px] border border-[#DCE5F4] bg-white p-5 shadow-xs lg:col-span-5">
            <h2 className="font-display text-base font-bold text-[#0A192F]">
              Historia ya Kamisheni ({commissions.length})
            </h2>
            {commissions.length === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Kila mwanachama wa timu yako anapolipia au kupandisha kifurushi, kamisheni yako
                huingia hapa moja kwa moja.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100">
                {commissions.map((item) => {
                  const when = formatExactJoinTimestamp(item.createdAt);
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[#0A192F]">
                          Team Level {item.level} · @{item.buyerUsername}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {getPackageById(item.packageId).name} · {when.dayDate} {when.timeWithSeconds}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono font-bold text-emerald-700 tabular-nums">
                          +{formatTsh(item.amount)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {item.status === 'claimed' ? 'Imeingia Wallet' : 'Inachakatwa'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-[24px] border border-[#DCE5F4] bg-white p-5 shadow-xs lg:col-span-7">
            <h2 className="font-display text-base font-bold text-[#0A192F]">
              Viwango vya Kamisheni kwa Kila Daraja
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Malipo huhesabiwa kulingana na kifurushi alicholipia mteja aliyepo kwenye timu yako.
            </p>
            <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[440px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">Kifurushi</th>
                    <th className="px-4 py-3">Team Level 1</th>
                    <th className="px-4 py-3">Team Level 2</th>
                    <th className="px-4 py-3">Team Level 3</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {PAYMENT_PACKAGES.map((pkg) => {
                    const row = PACKAGE_COMMISSIONS[pkg.id];
                    return (
                      <tr key={pkg.id}>
                        <td className="px-4 py-3 font-semibold text-[#0A192F]">
                          {pkg.name}{' '}
                          <span className="font-mono text-slate-500 tabular-nums">
                            ({formatTsh(pkg.priceTsh)})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-emerald-700 tabular-nums">
                          {formatTsh(row.level1)}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-[#0A192F] tabular-nums">
                          {formatTsh(row.level2)}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-600 tabular-nums">
                          {formatTsh(row.level3)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
