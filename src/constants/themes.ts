import type { PackageId } from './packages';

export type DashboardThemeId = 'starter' | 'pro' | 'vip';

export interface DashboardTierTheme {
  id: DashboardThemeId;
  tierLabel: string;
  headerClass: string;
  heroBgClass: string;
  heroAuraStyle: string;
  heroScrimClass: string;
  kickerTextClass: string;
  navUnderlineClass: string;
  primaryCtaClass: string;
  modalCtaClass: string;
  modalSoftPillClass: string;
  profitCardClass: string;
  profitIconClass: string;
  profitSubtextClass: string;
  profitSparkClass: string;
  glassCardClass: string;
  balanceIconClass: string;
  withdrawButtonClass: string;
  progressTrackClass: string;
  progressFillClass: string;
  calloutCardClass: string;
  stepBadgeClass: string;
  pageCanvasClass: string;
  tasksKickerClass: string;
  tabContainerClass: string;
  activeTabIndicatorClass: string;
  cardBorderHoverClass: string;
  cardCategoryClass: string;
  cardPlayButtonClass: string;
  cardPlayIconClass: string;
  cardPlayHoverClass: string;
  rewardBadgeBgClass: string;
  accentTextClass: string;
  walletPassClass: string;
  memberAccentText: string;
  floatingButtonClass: string;
  toastCardClass: string;
  toastPhoneClass: string;
  toastAmountClass: string;
  toastMetaClass: string;
  toastCloseClass: string;
  spotlightBackdropClass: string;
  spotlightRingClass: string;
  spotlightCardClass: string;
  spotlightBadgeClass: string;
  spotlightControlBtnClass: string;
  spotlightBodyTextClass: string;
  spotlightDotActiveClass: string;
  spotlightNextBtnClass: string;
}

export const DASHBOARD_THEMES: Record<DashboardThemeId, DashboardTierTheme> = {
  starter: {
    id: 'starter',
    tierLabel: 'Package ya Kwanza · 20,000/=',
    headerClass: 'border-emerald-300/15 bg-[#04151F]/92 text-white',
    heroBgClass: 'bg-gradient-to-b from-[#04151F] via-[#061F2E] to-[#082A3D] text-white',
    heroAuraStyle:
      'radial-gradient(ellipse 75% 60% at 20% 0%, rgba(16, 185, 129, 0.26), transparent 68%), radial-gradient(circle at 88% 85%, rgba(6, 182, 212, 0.2), transparent 52%)',
    heroScrimClass: 'from-[#04151F]/95 via-[#061F2E]/45 to-transparent',
    kickerTextClass: 'text-emerald-300',
    navUnderlineClass: 'bg-emerald-300',
    primaryCtaClass:
      'bg-gradient-to-r from-[#059669] to-[#0D9488] text-white shadow-emerald-700/30 ring-emerald-300/30 hover:from-[#10B981] hover:to-[#14B8A6]',
    modalCtaClass: 'bg-[#047857] text-white shadow-emerald-700/25 hover:bg-[#065F46]',
    modalSoftPillClass: 'bg-[#E7F5F0] text-[#047857] hover:bg-[#D1EDE3]',
    profitCardClass:
      'bg-gradient-to-br from-[#059669] via-[#0D9488] to-[#0F766E] text-white shadow-xl shadow-emerald-950/60 ring-1 ring-emerald-300/35',
    profitIconClass: 'bg-white/15 text-emerald-100',
    profitSubtextClass: 'text-emerald-50/95',
    profitSparkClass: 'text-emerald-200',
    glassCardClass:
      'border border-emerald-300/15 bg-[#082334]/90 text-white shadow-lg shadow-cyan-950/30',
    balanceIconClass: 'bg-emerald-400/15 text-emerald-300',
    withdrawButtonClass: 'bg-emerald-400 text-[#031715] hover:bg-emerald-300',
    progressTrackClass: 'bg-white/12',
    progressFillClass: 'bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-300',
    calloutCardClass:
      'border border-emerald-400/25 bg-gradient-to-r from-[#08293A] to-[#07202D]',
    stepBadgeClass: 'bg-emerald-500/20 text-emerald-300',
    pageCanvasClass: 'bg-[#F1F8F6] text-[#072227]',
    tasksKickerClass: 'text-[#047857]',
    tabContainerClass: 'border-[#CDE5DE] bg-white',
    activeTabIndicatorClass: 'bg-[#064E3B]',
    cardBorderHoverClass: 'border-[#D2E6E0] hover:border-[#34D399]',
    cardCategoryClass: 'text-[#047857]',
    cardPlayButtonClass: 'bg-[#063E36] text-white hover:bg-[#047857]',
    cardPlayIconClass: 'text-emerald-300',
    cardPlayHoverClass: 'bg-[#059669]/90',
    rewardBadgeBgClass: 'bg-[#E7F5F0]',
    accentTextClass: 'text-[#047857]',
    walletPassClass: 'from-[#041B24] via-[#08303E] to-[#0D5257]',
    memberAccentText: 'text-emerald-300',
    floatingButtonClass:
      'border-emerald-400/35 bg-[#063E36]/95 text-white shadow-emerald-950/35 hover:bg-[#047857]',
    toastCardClass: 'border-emerald-400/40 bg-[#05232B]/95 shadow-emerald-950/45',
    toastPhoneClass: 'text-emerald-200/85',
    toastAmountClass: 'text-emerald-300',
    toastMetaClass: 'text-emerald-100/85',
    toastCloseClass: 'text-emerald-200/75 hover:bg-emerald-900/60 hover:text-white',
    spotlightBackdropClass: 'bg-[#021216]/80',
    spotlightRingClass:
      'border-emerald-400 shadow-[0_0_0_9999px_rgba(2,18,22,0.82),0_0_28px_rgba(52,211,153,0.5)]',
    spotlightCardClass: 'border-emerald-400/30 bg-[#052129]/96 shadow-emerald-950/70',
    spotlightBadgeClass: 'border-emerald-400/30 bg-[#0B353F] text-emerald-300',
    spotlightControlBtnClass:
      'border-emerald-400/35 bg-emerald-400/15 text-emerald-200 hover:bg-emerald-400/25',
    spotlightBodyTextClass: 'text-emerald-100/85',
    spotlightDotActiveClass: 'bg-emerald-400',
    spotlightNextBtnClass:
      'bg-emerald-400 text-[#031715] shadow-emerald-500/25 hover:bg-emerald-300',
  },
  pro: {
    id: 'pro',
    tierLabel: 'Package ya Pili · 30,000/=',
    headerClass: 'border-white/10 bg-[#050E1F]/90 text-white',
    heroBgClass: 'bg-[#050E1F] text-white',
    heroAuraStyle:
      'radial-gradient(ellipse 75% 60% at 25% 0%, rgba(21, 94, 239, 0.32), transparent 70%), radial-gradient(circle at 90% 90%, rgba(56, 189, 248, 0.14), transparent 50%)',
    heroScrimClass: 'from-[#050E1F]/95 via-[#07152F]/45 to-transparent',
    kickerTextClass: 'text-sky-300',
    navUnderlineClass: 'bg-sky-300',
    primaryCtaClass:
      'bg-[#155EEF] text-white shadow-blue-600/25 ring-sky-300/25 hover:bg-[#1D6BFF]',
    modalCtaClass: 'bg-[#155EEF] text-white shadow-blue-600/20 hover:bg-[#1049C5]',
    modalSoftPillClass: 'bg-[#EEF3FC] text-[#155EEF] hover:bg-[#DCE7FB]',
    profitCardClass:
      'bg-gradient-to-br from-[#155EEF] via-[#1347C2] to-[#0A2D82] text-white shadow-xl shadow-blue-950/50 ring-1 ring-sky-300/25',
    profitIconClass: 'bg-white/15 text-sky-200',
    profitSubtextClass: 'text-blue-100/90',
    profitSparkClass: 'text-sky-200/85',
    glassCardClass: 'border border-white/10 bg-[#0B1B3A]/90 text-white',
    balanceIconClass: 'bg-sky-400/15 text-sky-300',
    withdrawButtonClass: 'bg-sky-400 text-[#050E1F] hover:bg-sky-300',
    progressTrackClass: 'bg-white/10',
    progressFillClass: 'bg-gradient-to-r from-sky-400 to-blue-400',
    calloutCardClass:
      'border border-sky-400/20 bg-gradient-to-r from-[#0C2147] to-[#0A1A38]',
    stepBadgeClass: 'bg-[#155EEF]/25 text-sky-300',
    pageCanvasClass: 'bg-[#F4F7FC] text-[#0A192F]',
    tasksKickerClass: 'text-[#155EEF]',
    tabContainerClass: 'border-[#DCE5F4] bg-white',
    activeTabIndicatorClass: 'bg-[#0A1931]',
    cardBorderHoverClass: 'border-[#DCE5F4] hover:border-[#9AB3DA]',
    cardCategoryClass: 'text-[#155EEF]',
    cardPlayButtonClass: 'bg-[#0A1931] text-white hover:bg-[#155EEF]',
    cardPlayIconClass: 'text-sky-300',
    cardPlayHoverClass: 'bg-[#155EEF]/90',
    rewardBadgeBgClass: 'bg-[#EEF3FA]',
    accentTextClass: 'text-[#155EEF]',
    walletPassClass: 'from-[#071329] via-[#0B1E40] to-[#133878]',
    memberAccentText: 'text-sky-300',
    floatingButtonClass:
      'border-sky-400/35 bg-[#0A1931]/95 text-white shadow-blue-950/35 hover:bg-[#155EEF]',
    toastCardClass: 'border-sky-400/35 bg-[#0A1931]/95 shadow-blue-950/40',
    toastPhoneClass: 'text-blue-200/85',
    toastAmountClass: 'text-sky-300',
    toastMetaClass: 'text-blue-100/85',
    toastCloseClass: 'text-blue-200/75 hover:bg-[#13294E] hover:text-white',
    spotlightBackdropClass: 'bg-[#030916]/80',
    spotlightRingClass:
      'border-sky-400 shadow-[0_0_0_9999px_rgba(3,9,22,0.82),0_0_28px_rgba(56,189,248,0.5)]',
    spotlightCardClass: 'border-sky-400/25 bg-[#07142C]/96 shadow-blue-950/70',
    spotlightBadgeClass: 'border-sky-400/30 bg-[#0D2B4E] text-sky-300',
    spotlightControlBtnClass:
      'border-sky-400/35 bg-sky-400/15 text-sky-200 hover:bg-sky-400/25',
    spotlightBodyTextClass: 'text-blue-100/85',
    spotlightDotActiveClass: 'bg-sky-400',
    spotlightNextBtnClass: 'bg-sky-400 text-[#050E1F] shadow-sky-500/20 hover:bg-sky-300',
  },
  vip: {
    id: 'vip',
    tierLabel: 'Package ya Tatu · 50,000/=',
    headerClass: 'border-amber-300/20 bg-[#0A0907]/95 text-white',
    heroBgClass: 'bg-gradient-to-b from-[#080706] via-[#12100C] to-[#1A1610] text-white',
    heroAuraStyle:
      'radial-gradient(ellipse 80% 60% at 22% 0%, rgba(245, 158, 11, 0.25), transparent 68%), radial-gradient(circle at 88% 82%, rgba(253, 224, 71, 0.14), transparent 50%)',
    heroScrimClass: 'from-[#080706]/95 via-[#12100C]/45 to-transparent',
    kickerTextClass: 'text-amber-300',
    navUnderlineClass: 'bg-amber-300',
    primaryCtaClass:
      'bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#D97706] text-[#0A0805] shadow-amber-500/25 ring-amber-200/45 hover:from-[#F59E0B] hover:to-[#FBBF24]',
    modalCtaClass: 'bg-[#B45309] text-white shadow-amber-900/25 hover:bg-[#92400E]',
    modalSoftPillClass: 'bg-[#FAF1E4] text-[#B45309] hover:bg-[#F3E2C7]',
    profitCardClass:
      'bg-gradient-to-br from-[#B45309] via-[#D97706] to-[#78350F] text-white shadow-2xl shadow-amber-950/60 ring-1 ring-amber-300/45',
    profitIconClass: 'bg-white/15 text-amber-100',
    profitSubtextClass: 'text-amber-50/95',
    profitSparkClass: 'text-amber-200',
    glassCardClass:
      'border border-amber-300/20 bg-[#16130E]/95 text-white shadow-xl shadow-black/40',
    balanceIconClass: 'bg-amber-400/15 text-amber-300',
    withdrawButtonClass:
      'bg-gradient-to-r from-amber-300 to-amber-400 text-[#0A0805] hover:from-amber-200 hover:to-amber-300',
    progressTrackClass: 'bg-white/12',
    progressFillClass: 'bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500',
    calloutCardClass:
      'border border-amber-400/30 bg-gradient-to-r from-[#1A150E] to-[#120F0A]',
    stepBadgeClass: 'bg-amber-400/20 text-amber-300',
    pageCanvasClass: 'bg-[#FAF7F2] text-[#1A150E]',
    tasksKickerClass: 'text-[#B45309]',
    tabContainerClass: 'border-[#E7DFD1] bg-white',
    activeTabIndicatorClass: 'bg-[#1C160E]',
    cardBorderHoverClass: 'border-[#E7DFD1] hover:border-[#D97706]',
    cardCategoryClass: 'text-[#B45309]',
    cardPlayButtonClass: 'bg-[#1A140C] text-white hover:bg-[#B45309]',
    cardPlayIconClass: 'text-amber-300',
    cardPlayHoverClass: 'bg-[#B45309]/90',
    rewardBadgeBgClass: 'bg-[#FAF1E4]',
    accentTextClass: 'text-[#B45309]',
    walletPassClass: 'from-[#0D0B08] via-[#1E1810] to-[#3B2A12]',
    memberAccentText: 'text-amber-300',
    floatingButtonClass:
      'border-amber-400/35 bg-[#1A140C]/95 text-white shadow-amber-950/35 hover:bg-[#B45309]',
    toastCardClass: 'border-amber-400/40 bg-[#14100A]/95 shadow-amber-950/45',
    toastPhoneClass: 'text-amber-200/85',
    toastAmountClass: 'text-amber-300',
    toastMetaClass: 'text-amber-100/85',
    toastCloseClass: 'text-amber-200/75 hover:bg-amber-900/50 hover:text-white',
    spotlightBackdropClass: 'bg-[#080603]/82',
    spotlightRingClass:
      'border-amber-400 shadow-[0_0_0_9999px_rgba(8,6,3,0.84),0_0_28px_rgba(251,191,36,0.5)]',
    spotlightCardClass: 'border-amber-400/30 bg-[#15110B]/96 shadow-amber-950/70',
    spotlightBadgeClass: 'border-amber-400/35 bg-[#2A2010] text-amber-300',
    spotlightControlBtnClass:
      'border-amber-400/35 bg-amber-400/15 text-amber-200 hover:bg-amber-400/25',
    spotlightBodyTextClass: 'text-amber-100/85',
    spotlightDotActiveClass: 'bg-amber-400',
    spotlightNextBtnClass:
      'bg-gradient-to-r from-amber-300 to-amber-400 text-[#0A0805] shadow-amber-500/25 hover:from-amber-200 hover:to-amber-300',
  },
};

export function getDashboardTheme(
  packageId?: PackageId | null,
  isActive?: boolean,
): DashboardTierTheme {
  if (!isActive || !packageId) {
    return DASHBOARD_THEMES.pro;
  }
  return DASHBOARD_THEMES[packageId] ?? DASHBOARD_THEMES.pro;
}
