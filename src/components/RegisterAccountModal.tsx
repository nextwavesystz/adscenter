import {
  AlertCircle,
  ArrowRight,
  ArrowUpCircle,
  AtSign,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  PencilLine,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  sanitizeTillOrderId,
  type TillNetworkId,
} from '../constants/lipaNamba';
import {
  canUpgradePackage,
  getPackageById,
  PAYMENT_PACKAGES,
  type PackageId,
} from '../constants/packages';
import { DASHBOARD_THEMES } from '../constants/themes';
import { VIDEO_TASKS } from '../data/videos';
import {
  DuplicateAccountError,
  formatMemberReferralLink,
  mapAuthErrorToSwahili,
  normalizeUsername,
  readLastKnownUsername,
  type MemberProfile,
} from '../hooks/useMemberSession';
import { useOriginSheet } from '../hooks/useOriginSheet';
import {
  loadVoiceTutorialUrl,
  useVoiceTutorial,
  type VoiceTutorialScript,
} from '../hooks/useVoiceTutorial';
import { normalizeTzPhone } from '../hooks/useWalletAffiliate';
import {
  OS_EASE,
  OS_SPRING_CONTROL,
  OS_SPRING_ORIGIN,
  OS_SPRING_SOFT,
  OS_TAP,
  OS_TAP_SUBTLE,
  type ModalOriginPoint,
} from '../utils/motion';
import { NetworkBrandLogo } from './NetworkBrandLogo';
import { OriginReturnPulse } from './OriginReturnPulse';
import { SelcomTillCard } from './SelcomTillCard';
import { VoiceTutorialBanner } from './VoiceTutorialBanner';

interface RegisterAccountModalProps {
  open: boolean;
  originPoint?: ModalOriginPoint | null;
  isSignedIn: boolean;
  needsProfileSetup: boolean;
  defaultDisplayName?: string | null;
  defaultEmail?: string | null;
  capturedRef?: string;
  profile: MemberProfile | null;
  onClose: () => void;
  onSignUp: (payload: {
    username: string;
    email?: string;
    password: string;
    fullName: string;
    phone: string;
    packageId: PackageId;
    invitedByCode?: string;
  }) => Promise<void>;
  onSignIn: (identifier: string, password: string) => Promise<void>;
  onGoogleAuth: () => Promise<void>;
  onCompleteGoogleProfile: (payload: {
    username: string;
    email?: string;
    fullName: string;
    phone: string;
    packageId: PackageId;
    invitedByCode?: string;
  }) => Promise<void>;
  onUpdateProfile: (payload: {
    fullName: string;
    phone: string;
    packageId: PackageId;
  }) => Promise<void>;
  onUpdatePackage: (packageId: PackageId) => Promise<void>;
  onPaymentPending: (orderId: string, packageId: PackageId) => Promise<void>;
  onActivated: (orderId?: string, targetPackageId?: PackageId) => Promise<void>;
  onLogout: () => Promise<void>;
  onOpenTeam?: () => void;
  quotaExceeded?: boolean;
  onRetryProfile?: () => Promise<void> | void;
}

type AccountCueTarget =
  | 'reg-form'
  | 'reg-packages'
  | 'reg-submit'
  | 'login-fields'
  | 'login-submit'
  | 'pay-switcher'
  | 'pay-push-tab'
  | 'pay-till-tab'
  | 'pay-net-vodacom'
  | 'pay-net-yas'
  | 'pay-net-airtel'
  | 'pay-net-halotel'
  | 'pay-prompt'
  | 'pay-cta'
  | 'active-summary'
  | 'active-referral'
  | 'active-upgrade';

const ACCOUNT_TUTORIALS: Record<
  'register' | 'login' | 'unpaid' | 'active' | 'edit',
  VoiceTutorialScript<AccountCueTarget>
> = {
  register: {
    id: 'account-register',
    title: 'Mwongozo · Kufungua Akaunti',
    speechText:
      'Hapa unafungua akaunti yako. <breath> Jaza jina lako kamili, username utakayotumia kuingia, namba yako ya simu ya kupokea pesa, na neno la siri, au bonyeza Fungua Haraka na Google. <breath> Kisha chagua package ya elfu ishirini, elfu thelathini, au elfu hamsini, <breath> halafu bonyeza Fungua Akaunti na Endelea.',
    audioUrl: '/audio/account-register.mp3',
    cues: [
      { atSeconds: 0, target: 'reg-form', label: '1/3 · Jaza Taarifa za Akaunti' },
      { atSeconds: 15.2, target: 'reg-packages', label: '2/3 · Chagua Package (20k / 30k / 50k)' },
      { atSeconds: 22.0, target: 'reg-submit', label: '3/3 · Bonyeza Fungua Akaunti & Endelea' },
    ],
  },
  login: {
    id: 'account-login',
    title: 'Mwongozo · Kuingia (Login)',
    speechText:
      'Kama tayari umeshafungua akaunti, <breath> weka username uliyosajili pamoja na neno lako la siri, kisha bonyeza Ingia Kwenye Akaunti. <breath> Kama ulifungua kwa Google, bonyeza Ingia na Google hapa chini.',
    audioUrl: '/audio/account-login.mp3',
    cues: [
      { atSeconds: 0, target: 'login-fields', label: '1/2 · Weka Username & Neno la Siri' },
      { atSeconds: 9.8, target: 'login-submit', label: '2/2 · Ingia au Tumia Google' },
    ],
  },
  unpaid: {
    id: 'account-unpaid-v2',
    title: 'Mwongozo · Kulipia (Automatic & USSD)',
    speechText:
      'Hongera kwa kufungua akaunti. <breath> Kwanza chagua package yako ya elfu ishirini, elfu thelathini, au elfu hamsini hapa juu. <breath> Unaweza kulipia kwa mfumo wa automatic kwa kubonyeza PIN Kwenye Simu, kisha uweke pini yako ikifika. <breath> Lakini kama ujumbe wa pini haukufika au ukikwama, bonyeza hapa pembeni kwenye Lipa Namba sita moja mbili, tano moja sita, moja nane, upate maelekezo ya kulipia kwa USSD. <breath> Ukishabonyeza, chagua mtandao wako: bonyeza hapa kama utatumia Vodacom Em Pesa, <breath> bonyeza hapa kama utatumia Tigo kupata Mix by Yas, <breath> bonyeza hapa kwa Airtel Money, au hapa kwa Halopesa, kisha fuata hatua zinazoonekana. <breath> Ukimaliza kulipa, bonyeza Nimeshalipa Thibitisha kuwasha akaunti yako.',
    audioUrl: '/audio/account-unpaid-v2.mp3',
    cues: [
      { atSeconds: 0, target: 'pay-switcher', label: '1/8 · Chagua Kiasi cha Package (20k / 30k / 50k)' },
      { atSeconds: 8.6, target: 'pay-push-tab', label: '2/8 · Jaribu PIN Kwenye Simu (Automatic)' },
      {
        atSeconds: 15.6,
        target: 'pay-till-tab',
        label: '3/8 · Ukikwama, Bonyeza Lipa Namba 61251618 (USSD)',
      },
      {
        atSeconds: 30.3,
        target: 'pay-net-vodacom',
        label: '4/8 · Bonyeza Hapa kwa Vodacom (M-PESA)',
      },
      {
        atSeconds: 36.6,
        target: 'pay-net-yas',
        label: '5/8 · Bonyeza Hapa kwa Tigo (Mixx by Yas)',
      },
      {
        atSeconds: 41.1,
        target: 'pay-net-airtel',
        label: '6/8 · Bonyeza Hapa kwa Airtel Money',
      },
      {
        atSeconds: 43.6,
        target: 'pay-net-halotel',
        label: '7/8 · Au Hapa kwa Halopesa',
      },
      {
        atSeconds: 48.3,
        target: 'pay-cta',
        label: '8/8 · Bonyeza Nimeshalipa · Thibitisha',
      },
    ],
  },
  active: {
    id: 'account-active',
    title: 'Mwongozo · Akaunti Yako, Timu & Upgrade',
    speechText:
      'Hongera, akaunti yako iko hai sasa. <breath> Hapa juu unaona idadi ya video, kamisheni, na balance yako. <breath> Chini yake unaweza kunakili link yako ya kualika marafiki kwenye Timu Yako na kupata kamisheni za Level one, two, na three, <breath> au kupandisha daraja kwenda package ya juu.',
    audioUrl: '/audio/account-active.mp3',
    cues: [
      { atSeconds: 0, target: 'active-summary', label: '1/3 · Salio, Video & Kamisheni Zako' },
      { atSeconds: 7.8, target: 'active-referral', label: '2/3 · Nakili Link & Fungua Timu' },
      { atSeconds: 16.5, target: 'active-upgrade', label: '3/3 · Pandisha Daraja Wakati Wowote' },
    ],
  },
  edit: {
    id: 'account-edit',
    title: 'Mwongozo · Kuhariri Taarifa',
    speechText:
      'Hapa unaweza kubadilisha jina lako kamili au namba ya simu ya kupokea pesa. <breath> Ukishakamilisha, bonyeza Hifadhi Mabadiliko.',
    audioUrl: '/audio/account-edit.mp3',
    cues: [{ atSeconds: 0, target: 'reg-form', label: 'Badili Jina au Namba ya Simu' }],
  },
};

const SPRING_SNAP = OS_SPRING_CONTROL;

export function RegisterAccountModal({
  open,
  originPoint,
  isSignedIn,
  needsProfileSetup,
  defaultDisplayName,
  defaultEmail,
  capturedRef = '',
  profile,
  onClose,
  onSignUp,
  onSignIn,
  onGoogleAuth,
  onCompleteGoogleProfile,
  onUpdateProfile,
  onUpdatePackage,
  onPaymentPending,
  onActivated,
  onLogout,
  onOpenTeam,
  quotaExceeded = false,
  onRetryProfile,
}: RegisterAccountModalProps) {
  const [authTab, setAuthTab] = useState<'register' | 'login'>('register');
  const [editingProfile, setEditingProfile] = useState(false);

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [selectedPkg, setSelectedPkg] = useState<PackageId>('pro');

  const [upgradeTargetPkg, setUpgradeTargetPkg] = useState<PackageId | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [authLoading, setAuthLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [redirectNotice, setRedirectNotice] = useState<string | null>(null);
  const [lastKnownUsername, setLastKnownUsername] = useState<string>('');

  const [payLoading, setPayLoading] = useState(false);
  const [payMessage, setPayMessage] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [paymentMode, setPaymentMode] = useState<'till' | 'push'>('push');
  const [pushPhoneInput, setPushPhoneInput] = useState('');
  const [autoPollingSelcom, setAutoPollingSelcom] = useState(false);
  const [stoppedOrderId, setStoppedOrderId] = useState<string | null>(null);
  const [tillNetwork, setTillNetwork] = useState<TillNetworkId>('vodacom');
  const [tillReference, setTillReference] = useState('');
  const [resolvingSlow, setResolvingSlow] = useState(false);

  const cleanCapturedRef = normalizeUsername(capturedRef);
  const hasLockedInvite = Boolean(cleanCapturedRef);

  const wasOpenRef = useRef(false);
  const userPickedPayModeRef = useRef(false);
  const lastSeedModeRef = useRef<'none' | 'guest' | 'setup' | 'profile'>('none');

  const voice = useVoiceTutorial<AccountCueTarget>();
  const { sheetRef, hasOrigin, initialDelta, exitDelta, closingPulseOrigin } = useOriginSheet(
    open,
    originPoint,
    { isBottomSheet: true, bottomPaddingPx: 0, estimatedMobileCenterRatio: 0.54 },
  );

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastSeedModeRef.current = 'none';
      return;
    }

    const isFreshOpen = !wasOpenRef.current;
    wasOpenRef.current = true;

    const currentMode: 'guest' | 'setup' | 'profile' = profile
      ? 'profile'
      : needsProfileSetup
        ? 'setup'
        : 'guest';
    const modeChanged = lastSeedModeRef.current !== currentMode;

    if (isFreshOpen) {
      userPickedPayModeRef.current = false;
      setFormError(null);
      setRedirectNotice(null);
      setLastKnownUsername(readLastKnownUsername());
      setPayMessage(null);
      setPayError(null);
      setStoppedOrderId(null);
      setTillReference('');
      setPaymentMode(profile?.lastOrderId?.startsWith('TILL_') ? 'till' : 'push');
      setShowPassword(false);
      setCopiedLink(false);
      setUpgradeTargetPkg(null);
      setEditingProfile(false);
    }

    if (!isFreshOpen && !modeChanged) {
      return;
    }

    lastSeedModeRef.current = currentMode;

    if (profile) {
      setFullName(profile.fullName);
      setUsername(profile.username);
      setEmailInput(profile.email ?? '');
      setPhoneInput(profile.phone);
      setPushPhoneInput(
        profile.phone.startsWith('255') && profile.phone.length === 12
          ? `0${profile.phone.slice(3)}`
          : profile.phone,
      );
      setSelectedPkg(profile.packageId);
      setUpgradeTargetPkg(null);
      setEditingProfile(false);
      setFormError(null);
    } else if (needsProfileSetup) {
      const seedName = defaultDisplayName?.trim() || '';
      const seedHandle = normalizeUsername(
        defaultEmail?.split('@')[0] || seedName.replace(/\s+/g, '') || 'user',
      ).slice(0, 18);
      setFullName(seedName);
      setUsername(seedHandle.length >= 3 ? seedHandle : `${seedHandle}255`);
      setEmailInput(defaultEmail?.trim() || '');
      setPhoneInput('');
      setSelectedPkg('pro');
      setEditingProfile(false);
      setFormError(null);
    } else if (!isSignedIn) {
      setFullName('');
      setUsername('');
      setEmailInput('');
      setPhoneInput('');
      setPassword('');
      if (hasLockedInvite) {
        setAuthTab('register');
      }
      setLoginIdentifier('');
      setLoginPassword('');
      setSelectedPkg('pro');
      setUpgradeTargetPkg(null);
      setEditingProfile(false);
    }
  }, [
    open,
    isSignedIn,
    profile,
    needsProfileSetup,
    defaultDisplayName,
    defaultEmail,
    cleanCapturedRef,
    hasLockedInvite,
  ]);

  const activePackage = useMemo(
    () => getPackageById(profile?.packageId ?? selectedPkg),
    [profile?.packageId, selectedPkg],
  );

  const passTheme = useMemo(
    () => DASHBOARD_THEMES[profile?.packageId ?? selectedPkg],
    [profile?.packageId, selectedPkg],
  );

  const referralUrl = useMemo(() => {
    if (!profile) return '';
    return formatMemberReferralLink(profile.username);
  }, [profile]);

  const handleCopyReferral = async () => {
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading || googleLoading) return;
    const trimmedName = fullName.trim();
    const cleanUser = normalizeUsername(username);
    const normalizedPhone = normalizeTzPhone(phoneInput);
    const cleanInvite = cleanCapturedRef;

    if (trimmedName.length < 2) {
      setFormError('Tafadhali weka jina lako kamili (angalau herufi 2).');
      return;
    }
    if (cleanUser.length < 3 || cleanUser.length > 24) {
      setFormError('Weka username yenye herufi au namba 3 hadi 24 (mfano: amina255).');
      return;
    }
    if (!normalizedPhone) {
      setFormError('Weka namba sahihi ya simu ya Tanzania (mfano 07XXXXXXXX au 06XXXXXXXX).');
      return;
    }
    if (!needsProfileSetup && !editingProfile && password.length < 6) {
      setFormError('Neno la siri linapaswa kuwa na angalau herufi au namba 6.');
      return;
    }

    setFormError(null);
    setAuthLoading(true);
    if (!editingProfile) {
      voice.primeForAutoplay();
      void loadVoiceTutorialUrl(ACCOUNT_TUTORIALS.unpaid).catch(() => {});
    }
    try {
      if (editingProfile && profile) {
        await onUpdateProfile({
          fullName: trimmedName,
          phone: normalizedPhone,
          packageId: selectedPkg,
        });
        setEditingProfile(false);
      } else if (needsProfileSetup) {
        await onCompleteGoogleProfile({
          username: cleanUser,
          email: emailInput.trim() || undefined,
          fullName: trimmedName,
          phone: normalizedPhone,
          packageId: selectedPkg,
          invitedByCode: cleanInvite || undefined,
        });
      } else {
        await onSignUp({
          username: cleanUser,
          email: emailInput.trim() || undefined,
          password,
          fullName: trimmedName,
          phone: normalizedPhone,
          packageId: selectedPkg,
          invitedByCode: cleanInvite || undefined,
        });
      }
    } catch (error) {
      if (error instanceof DuplicateAccountError) {
        setFormError(null);
        setRedirectNotice(error.message);
        if (error.existingUsername) {
          setLoginIdentifier(error.existingUsername);
        }
        setAuthTab('login');
        window.setTimeout(() => {
          const targetId = error.existingUsername ? 'login-password' : 'login-identifier';
          document.getElementById(targetId)?.focus();
        }, 120);
        return;
      }
      let msg = mapAuthErrorToSwahili(error);
      if (error instanceof Error && error.message && !error.message.startsWith('Firebase:')) {
        if (error.message.trim().startsWith('{')) {
          if (/permission|insufficient/i.test(error.message)) {
            msg =
              'Username hii au taarifa za akaunti zimezuiwa kwa muda (huenda username tayari inatumika). Jaribu username nyingine mpya.';
          } else {
            msg = 'Imeshindwa kuhifadhi akaunti. Hakikisha taarifa na namba ya simu ziko sahihi.';
          }
        } else {
          msg = error.message;
        }
      }
      setFormError(msg);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading || googleLoading) return;
    if (loginIdentifier.trim().length < 3) {
      setFormError('Weka username yako uliyosajili.');
      return;
    }
    if (loginPassword.length < 6) {
      setFormError('Weka neno la siri sahihi (angalau herufi 6).');
      return;
    }

    setFormError(null);
    setAuthLoading(true);
    voice.primeForAutoplay();
    void loadVoiceTutorialUrl(ACCOUNT_TUTORIALS.unpaid).catch(() => {});
    try {
      await onSignIn(loginIdentifier, loginPassword);
    } catch (error) {
      setFormError(mapAuthErrorToSwahili(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setFormError(null);
    setGoogleLoading(true);
    voice.primeForAutoplay();
    void loadVoiceTutorialUrl(ACCOUNT_TUTORIALS.unpaid).catch(() => {});
    try {
      await onGoogleAuth();
    } catch (error) {
      setFormError(mapAuthErrorToSwahili(error));
    } finally {
      setGoogleLoading(false);
    }
  };

  const checkoutTargetPkg: PackageId | null = useMemo(() => {
    if (!profile) return null;
    if (profile.activationStatus !== 'active') return profile.packageId;
    if (upgradeTargetPkg && canUpgradePackage(profile.packageId, upgradeTargetPkg)) {
      return upgradeTargetPkg;
    }
    return null;
  }, [profile, upgradeTargetPkg]);

  const checkoutTargetPackage = useMemo(
    () => (checkoutTargetPkg ? getPackageById(checkoutTargetPkg) : null),
    [checkoutTargetPkg],
  );

  const formatMutationError = (error: unknown, fallback: string): string => {
    if (error instanceof Error && error.message) {
      const trimmed = error.message.trim();
      if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('Firebase:')) {
        return trimmed;
      }
    }
    return fallback;
  };

  const handleVerifyTillPayment = async () => {
    if (!profile || !checkoutTargetPkg || !checkoutTargetPackage) return;
    setPayLoading(true);
    setPayError(null);
    setPayMessage(null);

    const trimmedRef = tillReference.trim();
    if (trimmedRef && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(`adscenter_last_till_ref_${profile.uid}`, trimmedRef);
      } catch {
        // Ignore storage quota errors
      }
    }

    try {
      const res = await fetch('/api/till/verify-claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: trimmedRef,
          payerPhone: profile.phone,
          fullName: profile.fullName,
          packageId: checkoutTargetPkg,
          username: profile.username,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        verified?: boolean;
        reason?: string;
        orderId?: string;
        receiptCode?: string;
        amount?: number | null;
        error?: string;
      };

      if (!res.ok) {
        setPayError(data.error || 'Imeshindwa kuhakiki malipo kwa sasa.');
        return;
      }

      if (data.verified && data.orderId) {
        if (typeof data.amount === 'number' && data.amount < checkoutTargetPackage.priceTsh) {
          setPayError(
            `Kiasi kilicholipwa (TSh ${data.amount.toLocaleString('en-US')}/=) hakitoshi kuwasha kifurushi cha ${checkoutTargetPackage.name} (TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/=).`,
          );
          return;
        }
        let activated = false;
        let lastActivateErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            await onActivated(data.orderId, checkoutTargetPkg);
            activated = true;
            break;
          } catch (err) {
            lastActivateErr = err;
            if (attempt === 0) {
              await new Promise((resolve) => window.setTimeout(resolve, 1500));
            }
          }
        }
        if (!activated) {
          await onPaymentPending(data.orderId, checkoutTargetPkg).catch(() => undefined);
          throw lastActivateErr;
        }
        setUpgradeTargetPkg(null);
        setTillReference('');
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.removeItem(`adscenter_last_till_ref_${profile.uid}`);
          } catch {
            // Ignore storage errors
          }
        }
        setPayMessage(
          `Malipo yamethibitishwa moja kwa moja (${data.receiptCode || data.orderId})! Akaunti yako imewashwa.`,
        );
        return;
      }

      if (data.reason === 'need_name') {
        setPayError(
          'Kwa usalama wa akaunti, andika Jina kamili la aliyelipa pamoja na namba hiyo (mfano: Jina la Mlipaji 07XXXXXXXX) kisha bonyeza Thibitisha.',
        );
        return;
      }
      if (data.reason === 'amount_insufficient') {
        setPayError(
          `Malipo yaliyopokelewa hayatoshi kuwasha kifurushi cha ${checkoutTargetPackage.name} (TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/=). Wasiliana na Admin kama ni kosa.`,
        );
        return;
      }
      if (data.reason === 'push_channel_blocked') {
        setPayError(
          'Muamala huu ni wa malipo ya moja kwa moja (PIN Push) na hauwezi kutumika kwenye Lipa Namba 61251618. Tumia kichupo cha Malipo ya Automatic au lipa upya kwenye 61251618.',
        );
        return;
      }
      if (data.reason === 'already_claimed') {
        setPayError(
          'Malipo haya tayari yalishatumika kuwasha akaunti nyingine. Kama ni malipo yako mapya, hakikisha umeweka jina au Ref sahihi.',
        );
        return;
      }

      const pendingOrderId = sanitizeTillOrderId(
        tillNetwork,
        trimmedRef || profile.phone,
      );
      await onPaymentPending(pendingOrderId, checkoutTargetPkg);
      setPayMessage(
        `Uthibitisho (${pendingOrderId}) umepokelewa! Kama tayari umelipa TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/= kwenda 61251618, bonyeza tena Thibitisha baada ya sekunde chache mara SMS ikifika.`,
      );
    } catch (error) {
      setPayError(
        formatMutationError(
          error,
          'Tatizo la mtandao wakati wa kuhakiki malipo. Kama umelipa, bonyeza Thibitisha tena kukamilisha.',
        ),
      );
    } finally {
      setPayLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();

    void fetch('/api/selcom/status', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json().catch(() => null)) as { configured?: boolean } | null;
      })
      .then((data) => {
        if (cancelled || !data) return;
        const ready = Boolean(data.configured);
        if (!userPickedPayModeRef.current && !profile?.lastOrderId?.startsWith('TILL_')) {
          setPaymentMode(ready ? 'push' : 'till');
        }
      })
      .catch(() => {
        // Keep current fallback mode on network blip
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, profile?.lastOrderId]);

  const handleCheckout = async () => {
    if (paymentMode === 'till') {
      await handleVerifyTillPayment();
      return;
    }
    if (!profile || !checkoutTargetPkg) return;
    const targetMsisdn = normalizeTzPhone(pushPhoneInput.trim() || profile.phone);
    if (!targetMsisdn) {
      setPayError(
        'Weka namba sahihi ya simu ya Tanzania kupokea ombi la PIN (mfano 07XXXXXXXX au 06XXXXXXXX).',
      );
      return;
    }

    setPayLoading(true);
    setPayError(null);
    setPayMessage(null);
    setStoppedOrderId(null);

    try {
      const res = await fetch('/api/selcom/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: profile.fullName,
          phone: targetMsisdn,
          packageId: checkoutTargetPkg,
          uid: profile.uid,
          username: profile.username,
        }),
      });
      const rawText = await res.text().catch(() => '');
      let data = {} as {
        orderId?: string;
        paymentGatewayUrl?: string;
        message?: string;
        error?: string;
      };
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = {};
      }

      if (data.orderId) {
        try {
          await onPaymentPending(data.orderId, checkoutTargetPkg);
        } catch {
          await new Promise((resolve) => window.setTimeout(resolve, 1000));
          await onPaymentPending(data.orderId, checkoutTargetPkg).catch(() => undefined);
        }
      }

      if (!res.ok) {
        setPayError(
          data.error ||
            `Imeshindwa kuanzisha malipo (HTTP ${res.status}). Jaribu Lipa Namba 61251618.`,
        );
        return;
      }

      setPayMessage(
        data.message ||
          `Ombi la malipo limetumwa kwenye namba ${formatDisplayPhone(targetMsisdn)}. Ingiza namba yako ya siri (PIN) kukamilisha — itathibitisha moja kwa moja.`,
      );
    } catch (error) {
      setPayError(
        formatMutationError(
          error,
          'Tatizo la mtandao wakati wa kuwasiliana na seva ya malipo.',
        ),
      );
    } finally {
      setPayLoading(false);
    }
  };

  const handleCheckStatus = async () => {
    if (!profile?.lastOrderId) return;
    setCheckingStatus(true);
    setPayError(null);

    try {
      if (profile.lastOrderId.startsWith('TILL_')) {
        const targetPkg = checkoutTargetPkg ?? profile.packageId;
        let savedRef = '';
        if (typeof window !== 'undefined') {
          try {
            savedRef = (window.localStorage.getItem(`adscenter_last_till_ref_${profile.uid}`) || '').trim();
          } catch {
            savedRef = '';
          }
        }
        // Only fall back to lastOrderId suffix when it looks like a numeric/receipt token (never a stripped full name)
        const rawSuffix = profile.lastOrderId.replace(/^TILL_[A-Z]+_/, '').trim();
        const safeSuffix = /\d/.test(rawSuffix) && rawSuffix.length >= 6 ? rawSuffix : '';
        const refToSend = tillReference.trim() || savedRef || safeSuffix;
        const res = await fetch('/api/till/verify-claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference: refToSend,
            payerPhone: profile.phone,
            fullName: profile.fullName,
            packageId: targetPkg,
            username: profile.username,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          verified?: boolean;
          reason?: string;
          orderId?: string;
          receiptCode?: string;
          amount?: number | null;
          error?: string;
        };
        const expectedPkg = getPackageById(targetPkg);
        if (data.verified && data.orderId) {
          if (typeof data.amount === 'number' && data.amount < expectedPkg.priceTsh) {
            setPayError(
              `Kiasi kilicholipwa (TSh ${data.amount.toLocaleString('en-US')}/=) hakitoshi kuwasha kifurushi cha ${expectedPkg.name} (TSh ${expectedPkg.priceTsh.toLocaleString('en-US')}/=).`,
            );
            return;
          }
          await onActivated(data.orderId, targetPkg);
          setUpgradeTargetPkg(null);
          setTillReference('');
          if (typeof window !== 'undefined') {
            try {
              window.localStorage.removeItem(`adscenter_last_till_ref_${profile.uid}`);
            } catch {
              // Ignore storage errors
            }
          }
          setPayMessage(
            `Malipo yamethibitishwa (${data.receiptCode || data.orderId})! Akaunti yako imewashwa.`,
          );
        } else if (data.reason === 'need_name') {
          setPayError(
            'Kwa usalama wa akaunti, andika Jina kamili la aliyelipa pamoja na namba hiyo kisha bonyeza Thibitisha.',
          );
        } else if (data.reason === 'amount_insufficient') {
          setPayError(
            `Malipo yaliyopokelewa hayatoshi kuwasha kifurushi cha ${expectedPkg.name} (TSh ${expectedPkg.priceTsh.toLocaleString('en-US')}/=).`,
          );
        } else if (data.reason === 'push_channel_blocked') {
          setPayMessage(null);
          setPayError(
            'Muamala huu ni wa malipo ya moja kwa moja (PIN Push) na hauwezi kutumika kwenye Lipa Namba 61251618.',
          );
        } else if (data.reason === 'already_claimed') {
          setPayMessage(null);
          setPayError(
            'Malipo haya tayari yalishatumika kuwasha akaunti nyingine. Wasiliana na Admin kama ni kosa.',
          );
        } else {
          setPayMessage(
            'Malipo ya Lipa Namba 61251618 bado yanahakikiwa. Kama umeshatuma pesa, subiri sekunde chache au uhakiki na Admin.',
          );
        }
        return;
      }

      const targetPkg = checkoutTargetPkg ?? profile.packageId;
      const expectedPkg = getPackageById(targetPkg);
      const res = await fetch(
        `/api/selcom/order-status?orderId=${encodeURIComponent(profile.lastOrderId)}`,
      );
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        amount?: number | null;
        error?: string;
      };

      if (!res.ok) {
        setPayError(data.error || 'Imeshindwa kukagua hali ya malipo.');
        return;
      }

      const statusUpper = String(data.status || '').trim().toUpperCase();
      if (statusUpper === 'COMPLETED' || statusUpper === 'PAID' || statusUpper === 'SUCCESS') {
        if (typeof data.amount === 'number' && data.amount < expectedPkg.priceTsh) {
          setStoppedOrderId(profile.lastOrderId);
          setPayMessage(null);
          setPayError(
            `Kiasi cha oda (TSh ${data.amount.toLocaleString('en-US')}/=) ni chini ya bei ya kifurushi (${expectedPkg.priceTsh.toLocaleString('en-US')}/=).`,
          );
          return;
        }
        setStoppedOrderId(profile.lastOrderId);
        setPayError(null);
        let activated = false;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            await onActivated(profile.lastOrderId, targetPkg);
            activated = true;
            break;
          } catch (err) {
            lastErr = err;
            if (attempt === 0) {
              await new Promise((resolve) => window.setTimeout(resolve, 1500));
            }
          }
        }
        if (!activated) {
          throw lastErr;
        }
        setUpgradeTargetPkg(null);
        setPayMessage('Malipo yamepokelewa! Akaunti yako imewashwa.');
      } else if (
        statusUpper === 'CANCELLED' ||
        statusUpper === 'USERCANCELLED' ||
        statusUpper === 'ABORTED'
      ) {
        setStoppedOrderId(profile.lastOrderId);
        setAutoPollingSelcom(false);
        setPayMessage(null);
        setPayError(
          'Umeghairi malipo kwenye simu yako. Hakuna pesa iliyokatwa — bonyeza "Lipia Sasa" kutuma PIN tena au tumia Lipa Namba 61251618.',
        );
      } else if (statusUpper === 'EXPIRED' || statusUpper === 'TIMEOUT') {
        setStoppedOrderId(profile.lastOrderId);
        setAutoPollingSelcom(false);
        setPayMessage(null);
        setPayError(
          'Muda wa kuweka PIN umeisha. Bonyeza "Lipia Sasa" kutuma PIN tena au tumia Lipa Namba 61251618.',
        );
      } else if (
        statusUpper === 'REJECTED' ||
        statusUpper === 'FAILED' ||
        statusUpper === 'DECLINED'
      ) {
        setStoppedOrderId(profile.lastOrderId);
        setAutoPollingSelcom(false);
        setPayMessage(null);
        setPayError(
          'Malipo hayakukamilika. Hakikisha salio linatosha kisha jaribu tena au tumia Lipa Namba 61251618.',
        );
      } else {
        setPayError(null);
        setPayMessage(
          'Malipo bado yanasubiriwa — angalia simu yako na uweke PIN kukamilisha.',
        );
      }
    } catch (error) {
      setPayMessage(null);
      setPayError(
        formatMutationError(
          error,
          'Imeshindwa kuwasiliana na seva kukagua malipo.',
        ),
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  const onActivatedRef = useRef(onActivated);
  onActivatedRef.current = onActivated;

  const profileOrderId = profile?.lastOrderId?.trim() ?? '';
  const profileActivationStatus = profile?.activationStatus;
  const profilePackageId = profile?.packageId;
  const hasProfile = Boolean(profile);

  // Automatic payment status polling every 4s (stops immediately on complete, cancel, fail, or timeout)
  useEffect(() => {
    const isAutoOrder = Boolean(profileOrderId) && !profileOrderId.startsWith('TILL_');
    const isStopped = Boolean(stoppedOrderId && stoppedOrderId === profileOrderId);
    const needsConfirmation =
      Boolean(open && hasProfile && isAutoOrder && !isStopped) &&
      (profileActivationStatus !== 'active' || Boolean(upgradeTargetPkg));

    if (!needsConfirmation || !profilePackageId) {
      setAutoPollingSelcom(false);
      return;
    }

    let cancelled = false;
    let pollCount = 0;
    const maxPolls = 45; // ~3 minutes max, never infinite
    let timerId: number | undefined;
    const targetPkg = checkoutTargetPkg ?? profilePackageId;

    setAutoPollingSelcom(true);

    const stopWithFailure = (message: string) => {
      setAutoPollingSelcom(false);
      setStoppedOrderId(profileOrderId);
      setPayMessage(null);
      setPayError(message);
    };

    const pollOnce = async () => {
      if (cancelled) return;
      if (pollCount >= maxPolls) {
        stopWithFailure(
          'Muda wa kusubiri PIN umeisha. Bonyeza "Lipia Sasa" kutuma PIN tena, "Kagua Hali ya Malipo", au tumia Lipa Namba 61251618.',
        );
        return;
      }
      pollCount += 1;

      try {
        const res = await fetch(
          `/api/selcom/order-status?orderId=${encodeURIComponent(profileOrderId)}`,
        );
        const data = (await res.json().catch(() => ({}))) as {
          status?: string;
          amount?: number | null;
        };
        if (cancelled) return;

        const statusUpper = String(data.status || '').trim().toUpperCase();

        if (res.ok && (statusUpper === 'COMPLETED' || statusUpper === 'PAID' || statusUpper === 'SUCCESS')) {
          const expectedPkg = getPackageById(targetPkg);
          if (typeof data.amount === 'number' && data.amount < expectedPkg.priceTsh) {
            stopWithFailure(
              `Kiasi cha malipo (TSh ${data.amount.toLocaleString('en-US')}/=) hakitoshi kuwasha kifurushi cha ${expectedPkg.name} (TSh ${expectedPkg.priceTsh.toLocaleString('en-US')}/=).`,
            );
            return;
          }
          setAutoPollingSelcom(false);
          setPayError(null);
          let activated = false;
          let lastActivationErr: unknown = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              await onActivatedRef.current(profileOrderId, targetPkg);
              activated = true;
              break;
            } catch (err) {
              lastActivationErr = err;
              if (attempt < 2) {
                await new Promise((resolve) => window.setTimeout(resolve, 1500));
              }
            }
          }
          setStoppedOrderId(profileOrderId);
          if (activated) {
            setUpgradeTargetPkg(null);
            setPayMessage('Malipo yamepokelewa! Akaunti yako imewashwa.');
          } else {
            setPayMessage(null);
            setPayError(
              formatMutationError(
                lastActivationErr,
                'Malipo yamekamilika lakini imeshindwa kuwasha akaunti kwa muda. Bonyeza Kagua Hali ya Malipo kujaribu tena.',
              ),
            );
          }
          return;
        }

        if (
          res.ok &&
          (statusUpper === 'CANCELLED' ||
            statusUpper === 'USERCANCELLED' ||
            statusUpper === 'ABORTED')
        ) {
          stopWithFailure(
            'Umeghairi malipo kwenye simu yako. Hakuna pesa iliyokatwa — bonyeza "Lipia Sasa" kutuma PIN tena au tumia Lipa Namba 61251618.',
          );
          return;
        }

        if (res.ok && (statusUpper === 'EXPIRED' || statusUpper === 'TIMEOUT')) {
          stopWithFailure(
            'Muda wa kuweka PIN umeisha. Bonyeza "Lipia Sasa" kutuma PIN tena au tumia Lipa Namba 61251618.',
          );
          return;
        }

        if (
          res.ok &&
          (statusUpper === 'REJECTED' ||
            statusUpper === 'FAILED' ||
            statusUpper === 'DECLINED')
        ) {
          stopWithFailure(
            'Malipo hayakukamilika. Hakikisha salio linatosha kisha jaribu tena au tumia Lipa Namba 61251618.',
          );
          return;
        }
      } catch {
        // Silent retry on transient network error
      }

      if (!cancelled && pollCount < maxPolls) {
        timerId = window.setTimeout(() => {
          void pollOnce();
        }, 4000);
      } else if (!cancelled) {
        stopWithFailure(
          'Muda wa kusubiri PIN umeisha. Bonyeza "Lipia Sasa" kutuma PIN tena, "Kagua Hali ya Malipo", au tumia Lipa Namba 61251618.',
        );
      }
    };

    timerId = window.setTimeout(() => {
      void pollOnce();
    }, 1800);

    return () => {
      cancelled = true;
      setAutoPollingSelcom(false);
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    open,
    hasProfile,
    profileOrderId,
    profileActivationStatus,
    profilePackageId,
    stoppedOrderId,
    upgradeTargetPkg,
    checkoutTargetPkg,
  ]);

  const formatDisplayPhone = (msisdn: string) => {
    if (msisdn.startsWith('255') && msisdn.length === 12) {
      return `+255 ${msisdn.slice(3, 6)} ${msisdn.slice(6, 9)} ${msisdn.slice(9)}`;
    }
    return msisdn;
  };

  const showMemberPassView = Boolean(isSignedIn && profile && !editingProfile);
  const isResolvingMemberProfile = Boolean(
    isSignedIn && !profile && !needsProfileSetup && !editingProfile,
  );

  useEffect(() => {
    if (!open || !isResolvingMemberProfile) {
      setResolvingSlow(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setResolvingSlow(true);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [open, isResolvingMemberProfile]);

  const modalTheme = showMemberPassView ? passTheme : DASHBOARD_THEMES.pro;
  const showLoginForm = !isSignedIn && authTab === 'login';
  const hasUpgradeOptions =
    profile?.activationStatus === 'active' &&
    PAYMENT_PACKAGES.some((pkg) => canUpgradePackage(profile.packageId, pkg.id));

  const accountVoiceMode: keyof typeof ACCOUNT_TUTORIALS = showMemberPassView && profile
    ? profile.activationStatus === 'active'
      ? 'active'
      : 'unpaid'
    : editingProfile
      ? 'edit'
      : showLoginForm
        ? 'login'
        : 'register';
  const currentVoiceScript = ACCOUNT_TUTORIALS[accountVoiceMode];

  const closeVoice = voice.close;
  const stopVoice = voice.stop;
  const playVoice = voice.play;
  const replayVoice = voice.replayCurrent;
  const isVoiceOpen = voice.isOpen;
  const voiceStatus = voice.status;

  const dismissedVoiceRef = useRef(false);
  const prevVoiceModeRef = useRef<keyof typeof ACCOUNT_TUTORIALS | null>(null);

  useEffect(() => {
    if (!open) {
      dismissedVoiceRef.current = false;
      prevVoiceModeRef.current = null;
      // Cut audio immediately on close, but leave VoiceTutorialBanner UI frozen until exit animation completes
      stopVoice();
      return;
    }

    const previousMode = prevVoiceModeRef.current;
    if (
      accountVoiceMode === 'unpaid' ||
      (previousMode === 'unpaid' && accountVoiceMode === 'active')
    ) {
      dismissedVoiceRef.current = false;
    }

    if (previousMode !== accountVoiceMode) {
      prevVoiceModeRef.current = accountVoiceMode;
      if (!dismissedVoiceRef.current) {
        void playVoice(currentVoiceScript);
      }
    }

    if (accountVoiceMode === 'register') {
      void loadVoiceTutorialUrl(ACCOUNT_TUTORIALS.login).catch(() => {});
      void loadVoiceTutorialUrl(ACCOUNT_TUTORIALS.unpaid).catch(() => {});
    } else if (accountVoiceMode === 'unpaid') {
      void loadVoiceTutorialUrl(ACCOUNT_TUTORIALS.active).catch(() => {});
    }
  }, [open, accountVoiceMode, currentVoiceScript, stopVoice, playVoice]);

  const activeCueTarget = voice.isOpen ? voice.activeCue?.target ?? null : null;

  const voiceHighlightedNetwork: TillNetworkId | null = useMemo(() => {
    switch (activeCueTarget) {
      case 'pay-net-vodacom':
        return 'vodacom';
      case 'pay-net-yas':
        return 'yas';
      case 'pay-net-airtel':
        return 'airtel';
      case 'pay-net-halotel':
        return 'halotel';
      default:
        return null;
    }
  }, [activeCueTarget]);

  // Synchronize visible payment tab & network card with the spoken voice tutorial cues
  useEffect(() => {
    if (!open || !voice.isOpen || voice.status !== 'playing') return;
    if (
      userPickedPayModeRef.current ||
      payLoading ||
      autoPollingSelcom ||
      Boolean(profile?.lastOrderId)
    ) {
      return;
    }
    if (activeCueTarget === 'pay-push-tab') {
      setPaymentMode('push');
      return;
    }
    if (
      activeCueTarget === 'pay-net-vodacom' ||
      activeCueTarget === 'pay-net-yas' ||
      activeCueTarget === 'pay-net-airtel' ||
      activeCueTarget === 'pay-net-halotel'
    ) {
      setPaymentMode('till');
      if (voiceHighlightedNetwork) {
        setTillNetwork(voiceHighlightedNetwork);
      }
    }
  }, [
    open,
    voice.isOpen,
    voice.status,
    activeCueTarget,
    voiceHighlightedNetwork,
    payLoading,
    autoPollingSelcom,
    profile?.lastOrderId,
  ]);

  const handleToggleHeaderVoice = () => {
    if (isVoiceOpen && (voiceStatus === 'playing' || voiceStatus === 'loading')) {
      dismissedVoiceRef.current = true;
      stopVoice();
      return;
    }
    dismissedVoiceRef.current = false;
    void playVoice(currentVoiceScript);
  };

  const cueGlow = (target: AccountCueTarget) =>
    voice.isOpen && voice.activeCue?.target === target
      ? 'ring-2 ring-[#155EEF] shadow-[0_8px_28px_rgba(21,94,239,0.2)] transition-all duration-300'
      : 'transition-all duration-300';

  return (
    <>
      <audio ref={voice.audioRef} playsInline preload="auto" className="hidden" />
      <OriginReturnPulse origin={closingPulseOrigin} />
      <AnimatePresence onExitComplete={closeVoice}>
      {open && (
        <motion.div
          key="register-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.22, ease: OS_EASE } }}
          transition={{ duration: 0.24, ease: OS_EASE }}
          onClick={onClose}
          className="fixed inset-0 z-[70] flex items-end justify-center bg-[#040B1A]/78 sm:items-center sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="register-modal-title"
        >
          <motion.div
            ref={sheetRef}
            initial={{
              opacity: hasOrigin ? 0.2 : 0,
              x: initialDelta.x,
              y: initialDelta.y,
              scale: hasOrigin ? 0.2 : 0.94,
            }}
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              scale: 1,
              transition: OS_SPRING_ORIGIN,
            }}
            exit={{
              opacity: 0,
              x: exitDelta.x,
              y: exitDelta.y,
              scale: hasOrigin ? 0.16 : 0.95,
              transition: { duration: 0.26, ease: OS_EASE },
            }}
            onClick={(e) => e.stopPropagation()}
            className="transform-gpu will-change-transform flex max-h-[92vh] w-full max-w-[460px] flex-col overflow-hidden rounded-t-[34px] bg-[#F2F5FA] text-[#0A192F] shadow-[0_28px_80px_rgba(4,11,26,0.55)] ring-1 ring-white/40 sm:rounded-[34px]"
          >
            {/* Mobile Grab Handle */}
            <div className="flex justify-center pt-3 sm:hidden" aria-hidden="true">
              <span className="h-1 w-11 rounded-full bg-slate-300/90" />
            </div>

            {/* One UI / iOS 18 Viewing Header */}
            <header className="flex items-start justify-between gap-3 px-6 pt-4 pb-3 sm:pt-6">
              <div className="min-w-0">
                <p className={`text-xs font-semibold transition-colors ${modalTheme.accentTextClass}`}>
                  AdsCenter · Akaunti &amp; Malipo
                </p>
                <h2
                  id="register-modal-title"
                  className="mt-0.5 font-display text-[22px] font-bold tracking-tight text-[#0A192F]"
                  style={{ textWrap: 'balance' }}
                >
                  {showMemberPassView
                    ? profile?.activationStatus === 'active'
                      ? 'Akaunti Yako Binafsi'
                      : 'Kamilisha Malipo'
                    : editingProfile
                      ? 'Hariri Taarifa Zako'
                      : isResolvingMemberProfile
                        ? 'Inafungua Akaunti Yako...'
                        : needsProfileSetup
                          ? 'Kamilisha Wasifu Wako'
                          : showLoginForm
                            ? 'Ingia Kwenye Akaunti'
                            : 'Fungua Akaunti Yako'}
                </h2>
              </div>

              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                <motion.button
                  whileTap={OS_TAP}
                  transition={SPRING_SNAP}
                  type="button"
                  onClick={handleToggleHeaderVoice}
                  aria-label="Sikiliza mwongozo wa sauti"
                  aria-pressed={voice.isOpen && voice.status === 'playing'}
                  className={`transform-gpu inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold shadow-xs transition-colors ${
                    voice.isOpen && (voice.status === 'playing' || voice.status === 'loading')
                      ? modalTheme.modalCtaClass
                      : `bg-white ${modalTheme.accentTextClass} hover:bg-slate-50`
                  }`}
                >
                  <Volume2
                    className={`size-3.5 ${voice.status === 'playing' ? 'animate-pulse' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Sauti</span>
                </motion.button>

                {isSignedIn && (
                  <motion.button
                    whileTap={OS_TAP}
                    transition={SPRING_SNAP}
                    type="button"
                    onClick={() => void onLogout()}
                    className="transform-gpu inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-100 hover:text-[#0A192F]"
                    aria-label="Toka kwenye akaunti"
                  >
                    <LogOut className="size-3.5" aria-hidden="true" />
                    <span>Toka</span>
                  </motion.button>
                )}

                <motion.button
                  whileTap={OS_TAP}
                  transition={SPRING_SNAP}
                  type="button"
                  onClick={onClose}
                  className="transform-gpu grid size-11 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-xs transition-colors hover:bg-slate-100 hover:text-[#0A192F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155EEF]"
                  aria-label="Funga"
                >
                  <X className="size-5" />
                </motion.button>
              </div>
            </header>

            <div className="px-6 empty:hidden">
              <div className={voice.isOpen ? 'pb-3' : ''}>
                <VoiceTutorialBanner
                  open={voice.isOpen}
                  title={currentVoiceScript.title}
                  cueLabel={voice.activeCue?.label}
                  status={voice.status}
                  error={voice.error}
                  onReplay={() => {
                    dismissedVoiceRef.current = false;
                    replayVoice();
                  }}
                  onStop={() => {
                    dismissedVoiceRef.current = true;
                    stopVoice();
                  }}
                  onClose={() => {
                    dismissedVoiceRef.current = true;
                    closeVoice();
                  }}
                />
              </div>
            </div>

            {/* Auth Mode Segmented Switcher (for guests) */}
            {!isSignedIn && (
              <div className="px-6 pb-3">
                <div
                  role="tablist"
                  aria-label="Chagua kufungua akaunti au kuingia"
                  className="grid grid-cols-2 gap-1 rounded-[18px] bg-[#E4EAF3] p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'register'}
                    onClick={() => {
                      setAuthTab('register');
                      setFormError(null);
                      setRedirectNotice(null);
                    }}
                    className={`relative flex min-h-[44px] items-center justify-center gap-1.5 rounded-[14px] px-3 text-xs font-bold transition-colors ${
                      authTab === 'register'
                        ? 'text-[#0A192F]'
                        : 'text-slate-600 hover:text-[#0A192F]'
                    }`}
                  >
                    {authTab === 'register' && (
                      <motion.span
                        layoutId="auth-mode-thumb"
                        transition={SPRING_SNAP}
                        className="absolute inset-0 rounded-[14px] bg-white shadow-xs"
                      />
                    )}
                    <UserPlus className="relative z-10 size-3.5" aria-hidden="true" />
                    <span className="relative z-10 whitespace-nowrap">Fungua Akaunti</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'login'}
                    onClick={() => {
                      setAuthTab('login');
                      setFormError(null);
                      setRedirectNotice(null);
                    }}
                    className={`relative flex min-h-[44px] items-center justify-center gap-1.5 rounded-[14px] px-3 text-xs font-bold transition-colors ${
                      authTab === 'login'
                        ? 'text-[#0A192F]'
                        : 'text-slate-600 hover:text-[#0A192F]'
                    }`}
                  >
                    {authTab === 'login' && (
                      <motion.span
                        layoutId="auth-mode-thumb"
                        transition={SPRING_SNAP}
                        className="absolute inset-0 rounded-[14px] bg-white shadow-xs"
                      />
                    )}
                    <LogIn className="relative z-10 size-3.5" aria-hidden="true" />
                    <span className="relative z-10 whitespace-nowrap">Ingia (Login)</span>
                  </button>
                </div>
              </div>
            )}

            {showMemberPassView && profile ? (
              <motion.div
                key={`member-pass-${profile.activationStatus}`}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={OS_SPRING_SOFT}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex-1 space-y-5 overflow-y-auto px-6 pb-5 pt-1">
                  {/* Flagship Digital Wallet Pass */}
                  <div
                    className={`relative overflow-hidden rounded-[26px] bg-gradient-to-br ${passTheme.walletPassClass} p-5 text-white shadow-[0_14px_34px_rgba(7,19,41,0.28)]`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className={`text-xs font-medium ${passTheme.memberAccentText}`}>
                          @{profile.username}
                          <span className="mx-1.5" aria-hidden="true">
                            ·
                          </span>
                          {activePackage.name}
                        </p>
                        <h3 className="mt-1 truncate font-display text-xl font-bold tracking-tight">
                          {profile.fullName}
                        </h3>
                        <p className="mt-1 font-mono text-sm text-white/85 tabular-nums">
                          {formatDisplayPhone(profile.phone)}
                        </p>
                      </div>

                      <motion.button
                        whileTap={OS_TAP}
                        transition={SPRING_SNAP}
                        type="button"
                        onClick={() => setEditingProfile(true)}
                        className="transform-gpu inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-[14px] bg-white/12 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                      >
                        <PencilLine className="size-3.5" aria-hidden="true" />
                        <span>Badili</span>
                      </motion.button>
                    </div>

                    <div className="mt-5 flex flex-wrap items-end justify-between gap-3 border-t border-white/12 pt-4">
                      <div className="flex items-end gap-5">
                        <div>
                          <p className="text-[11px] font-medium text-white/75">Package Uliyolipa</p>
                          <p className="mt-0.5 font-mono text-xl font-bold tracking-tight text-white tabular-nums sm:text-2xl">
                            TSh {activePackage.priceTsh.toLocaleString('en-US')}/=
                          </p>
                        </div>
                        <div className="h-8 w-px bg-white/15" aria-hidden="true" />
                        <div>
                          <p className="text-[11px] font-medium text-white/75">Hela Uliyoingiza</p>
                          <p className={`mt-0.5 font-mono text-xl font-bold tracking-tight tabular-nums sm:text-2xl ${passTheme.memberAccentText}`}>
                            TSh {profile.profit.toLocaleString('en-US')}/=
                          </p>
                        </div>
                      </div>

                      {profile.activationStatus === 'active' ? (
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${passTheme.memberAccentText}`}>
                          <CheckCircle2 className="size-4" aria-hidden="true" />
                          <span>Imethibitishwa</span>
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${passTheme.memberAccentText}`}>
                          <Clock3 className="size-4" aria-hidden="true" />
                          <span>Inasubiri Malipo</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {profile.activationStatus !== 'active' ? (
                    <>
                      {/* iOS 18 / One UI Segmented Package Switcher */}
                      <div>
                        <p className="mb-2 px-1 text-xs font-semibold text-slate-500">
                          Chagua Kiasi cha Package
                        </p>
                        <div
                          role="group"
                          aria-label="Chagua kiasi cha package"
                          className={`grid grid-cols-3 gap-1 rounded-[18px] bg-[#E4EAF3] p-1 ${cueGlow('pay-switcher')}`}
                        >
                          {PAYMENT_PACKAGES.map((pkg) => {
                            const selected = profile.packageId === pkg.id;
                            return (
                              <button
                                key={pkg.id}
                                type="button"
                                onClick={async () => {
                                  setPayError(null);
                                  setPayMessage(null);
                                  try {
                                    await onUpdatePackage(pkg.id);
                                  } catch (error) {
                                    setPayError(
                                      formatMutationError(
                                        error,
                                        'Imeshindwa kubadili package kwa sasa. Tafadhali jaribu tena.',
                                      ),
                                    );
                                  }
                                }}
                                className={`relative min-h-[44px] rounded-[14px] px-2 py-2 text-center transition-colors ${
                                  selected
                                    ? 'text-[#0A192F]'
                                    : 'text-slate-600 hover:text-[#0A192F]'
                                }`}
                              >
                                {selected && (
                                  <motion.span
                                    layoutId="payment-pkg-thumb"
                                    transition={SPRING_SNAP}
                                    className="absolute inset-0 rounded-[14px] bg-white shadow-xs"
                                  />
                                )}
                                <span className="relative z-10 block font-mono text-xs font-bold tabular-nums">
                                  {(pkg.priceTsh / 1000).toFixed(0)},000/=
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Payment Prompt & Compact Lipa Namba Switcher */}
                      <div className={`space-y-4 rounded-[22px] bg-white p-4 shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('pay-prompt')}`}>
                        <div className="grid grid-cols-2 gap-1 rounded-[14px] bg-[#EEF2F7] p-1">
                          <button
                            type="button"
                            onClick={() => {
                              userPickedPayModeRef.current = true;
                              setPaymentMode('push');
                              setPayError(null);
                            }}
                            className={`flex min-h-9 items-center justify-center rounded-[10px] px-2 text-xs font-bold whitespace-nowrap transition ${
                              paymentMode === 'push'
                                ? 'bg-[#0A192F] text-white shadow-xs'
                                : 'text-slate-600 hover:text-[#0A192F]'
                            } ${
                              activeCueTarget === 'pay-push-tab'
                                ? 'ring-2 ring-[#155EEF] ring-offset-1 shadow-[0_6px_18px_rgba(21,94,239,0.28)]'
                                : ''
                            }`}
                          >
                            PIN Kwenye Simu
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              userPickedPayModeRef.current = true;
                              setPaymentMode('till');
                              setPayError(null);
                            }}
                            className={`flex min-h-9 items-center justify-center rounded-[10px] px-2 text-xs font-bold whitespace-nowrap transition ${
                              paymentMode === 'till'
                                ? 'bg-[#0A192F] text-white shadow-xs'
                                : 'text-slate-600 hover:text-[#0A192F]'
                            } ${
                              activeCueTarget === 'pay-till-tab'
                                ? 'ring-2 ring-[#155EEF] ring-offset-1 shadow-[0_6px_18px_rgba(21,94,239,0.28)]'
                                : ''
                            }`}
                          >
                            Lipa Namba 61251618
                          </button>
                        </div>

                        {paymentMode === 'till' ? (
                          <SelcomTillCard
                            amountTsh={getPackageById(profile.packageId).priceTsh}
                            memberPhoneFormatted={formatDisplayPhone(profile.phone)}
                            selectedNetwork={tillNetwork}
                            onSelectNetwork={setTillNetwork}
                            highlightedNetwork={voiceHighlightedNetwork}
                            referenceValue={tillReference}
                            onReferenceChange={setTillReference}
                          />
                        ) : (
                          <div className="space-y-3.5 pt-0.5">
                            <div className="text-center">
                              <div
                                className="flex items-center justify-center gap-2"
                                aria-label="Mitandao inayokubaliwa: M-Pesa, Mixx by Yas, Airtel Money, HaloPesa"
                              >
                                <NetworkBrandLogo
                                  network="vodacom"
                                  variant="badge"
                                  className="h-7 w-13 rounded-lg border border-slate-200/80 px-1.5 py-1 shadow-2xs"
                                />
                                <NetworkBrandLogo
                                  network="yas"
                                  variant="badge"
                                  className="h-7 w-13 rounded-lg px-1.5 py-1 shadow-2xs"
                                />
                                <NetworkBrandLogo
                                  network="airtel"
                                  variant="badge"
                                  className="h-7 w-13 rounded-lg border border-slate-200/80 px-1.5 py-1 shadow-2xs"
                                />
                                <NetworkBrandLogo
                                  network="halotel"
                                  variant="badge"
                                  className="h-7 w-13 rounded-lg border border-slate-200/80 px-1.5 py-1 shadow-2xs"
                                />
                              </div>

                              <p className="mt-3 font-display text-[15px] font-bold text-[#0A192F]">
                                Malipo ya Automatic
                              </p>
                              <p className="mx-auto mt-1 max-w-[330px] text-xs leading-relaxed text-slate-500">
                                Ukibonyeza kulipa chini, utapokea ujumbe wa PIN kwenye simu yako na
                                akaunti itawashwa moja kwa moja baada ya kulipa.
                              </p>
                            </div>

                            <label
                              htmlFor="selcom-push-phone"
                              className="block rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] px-4 py-3 text-center transition focus-within:border-[#155EEF] focus-within:bg-white"
                            >
                              <span className="block text-[11px] font-semibold text-slate-500">
                                Namba ya Simu ya Kupokea Ombi la PIN
                              </span>
                              <input
                                id="selcom-push-phone"
                                type="tel"
                                inputMode="tel"
                                value={pushPhoneInput}
                                onChange={(e) => setPushPhoneInput(e.target.value)}
                                placeholder="07XXXXXXXX"
                                className="mt-1 w-full bg-transparent text-center font-mono text-lg font-extrabold tracking-wide text-[#0A192F] tabular-nums outline-none placeholder:font-normal placeholder:text-slate-400"
                              />
                            </label>

                            {autoPollingSelcom && (
                              <div className="flex items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] font-semibold text-sky-900">
                                <Loader2 className="size-3.5 shrink-0 animate-spin text-[#155EEF]" aria-hidden="true" />
                                <span>
                                  Inasubiri PIN yako — itawasha akaunti moja kwa moja...
                                </span>
                              </div>
                            )}

                            <p className="text-center text-xs text-slate-500">
                              PIN haikufika?{' '}
                              <button
                                type="button"
                                onClick={() => {
                                  userPickedPayModeRef.current = true;
                                  setPaymentMode('till');
                                  setPayError(null);
                                }}
                                className="inline-flex items-center gap-1 font-bold text-[#155EEF] underline-offset-2 hover:underline"
                              >
                                <span>Tumia Lipa Namba 61251618</span>
                                <ArrowRight className="size-3" aria-hidden="true" />
                              </button>
                            </p>
                          </div>
                        )}

                        {payMessage && (
                          <div
                            role="status"
                            className="flex items-start gap-2.5 rounded-2xl bg-emerald-50 px-3.5 py-3 text-xs font-medium text-emerald-950"
                          >
                            <CheckCircle2
                              className="mt-0.5 size-4 shrink-0 text-emerald-600"
                              aria-hidden="true"
                            />
                            <span>{payMessage}</span>
                          </div>
                        )}

                        {payError && (
                          <div
                            role="alert"
                            className="space-y-2 rounded-2xl bg-amber-50 px-3.5 py-3 text-xs font-medium text-amber-950"
                          >
                            <div className="flex items-start gap-2.5">
                              <AlertCircle
                                className="mt-0.5 size-4 shrink-0 text-amber-600"
                                aria-hidden="true"
                              />
                              <span>{payError}</span>
                            </div>
                            {paymentMode === 'push' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentMode('till');
                                  setPayError(null);
                                }}
                                className="inline-flex min-h-8 items-center gap-1 rounded-xl bg-amber-900 px-3 text-[11px] font-bold text-white transition hover:bg-amber-950"
                              >
                                Tumia Lipa Namba 61251618 Sasa
                              </button>
                            )}
                          </div>
                        )}

                        {profile.lastOrderId && (
                          <button
                            type="button"
                            disabled={checkingStatus}
                            onClick={() => void handleCheckStatus()}
                            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#F2F5FA] px-4 py-2 text-xs font-semibold text-[#0A192F] transition hover:bg-[#E5ECF6] disabled:opacity-60"
                          >
                            {checkingStatus ? (
                              <>
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                <span>Inakagua hali ya malipo...</span>
                              </>
                            ) : (
                              <>
                                <RefreshCw className={`size-3.5 ${passTheme.accentTextClass}`} aria-hidden="true" />
                                <span>Kagua Hali ya Malipo</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="space-y-4">
                      {/* Active Summary + Stats */}
                      <div className="flex items-start gap-3 rounded-[22px] bg-emerald-50 p-4 text-emerald-950">
                        <ShieldCheck
                          className="mt-0.5 size-5 shrink-0 text-emerald-600"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-display text-sm font-bold">
                            {activePackage.name} Imethibitishwa
                          </p>
                          <p className="mt-0.5 text-xs leading-relaxed text-emerald-900/85">
                            Akaunti yako iko hai. Unaweza kuingia wakati wowote kwa username{' '}
                            <strong className="font-mono">@{profile.username}</strong>.
                          </p>
                        </div>
                      </div>

                      <div className={`grid grid-cols-3 gap-2 rounded-[22px] bg-white p-4 text-center shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('active-summary')}`}>
                        <div>
                          <p className="text-[11px] font-medium text-slate-500">Video</p>
                          <p className="mt-0.5 font-mono text-sm font-bold text-[#0A192F] tabular-nums">
                            {profile.watchedIds.length}/{VIDEO_TASKS.length}
                          </p>
                        </div>
                        <div className="border-x border-slate-100">
                          <p className="text-[11px] font-medium text-slate-500">Kamisheni</p>
                          <p className="mt-0.5 font-mono text-sm font-bold text-[#0A192F] tabular-nums">
                            {profile.commissionEarned.toLocaleString('en-US')}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-medium text-slate-500">Video (TSh)</p>
                          <p className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${passTheme.accentTextClass}`}>
                            {Math.max(0, profile.profit - profile.commissionEarned).toLocaleString('en-US')}
                          </p>
                        </div>
                      </div>

                      {/* Personal Referral Link Quick Copy */}
                      <div className={`rounded-[22px] bg-white p-4 shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('active-referral')}`}>
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-display text-sm font-bold text-[#0A192F]">
                            Link Yako ya Kualika (Level 1–3)
                          </p>
                          <motion.button
                            whileTap={OS_TAP}
                            transition={SPRING_SNAP}
                            type="button"
                            onClick={() => void handleCopyReferral()}
                            className={`transform-gpu inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${passTheme.modalSoftPillClass}`}
                          >
                            {copiedLink ? (
                              <>
                                <Check className="size-3.5" aria-hidden="true" />
                                <span>Imenakiliwa</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3.5" aria-hidden="true" />
                                <span>Nakili Link</span>
                              </>
                            )}
                          </motion.button>
                        </div>
                        <p className="mt-2 truncate rounded-xl bg-[#F2F5FA] px-3 py-2 font-mono text-xs text-slate-700">
                          {referralUrl}
                        </p>
                        {onOpenTeam && (
                          <motion.button
                            whileTap={OS_TAP_SUBTLE}
                            transition={SPRING_SNAP}
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenTeam();
                            }}
                            className="transform-gpu mt-2.5 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-3 text-xs font-bold text-[#0A192F] transition-colors hover:bg-slate-100"
                          >
                            <Link2 className={`size-3.5 ${passTheme.accentTextClass}`} aria-hidden="true" />
                            <span>Fungua Ukurasa wa Timu Yangu</span>
                          </motion.button>
                        )}
                      </div>

                      {/* Upgrade-Only Package Switcher (No Downgrade!) */}
                      <div>
                        <div className="mb-2 flex items-center justify-between gap-2 px-1">
                          <p className="text-xs font-semibold text-slate-500">
                            Pandisha Daraja (Upgrade Pekee)
                          </p>
                          <p className="text-[11px] font-medium text-slate-400">
                            {hasUpgradeOptions ? 'Chagua daraja la juu' : 'Daraja la juu kabisa'}
                          </p>
                        </div>

                        <div className={`overflow-hidden rounded-[22px] bg-white shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('active-upgrade')}`}>
                          {PAYMENT_PACKAGES.map((pkg, idx) => {
                            const isCurrent = pkg.id === profile.packageId;
                            const canUpgrade = canUpgradePackage(profile.packageId, pkg.id);
                            const isSelectedUpgrade = upgradeTargetPkg === pkg.id;
                            const isLast = idx === PAYMENT_PACKAGES.length - 1;

                            return (
                              <button
                                key={pkg.id}
                                type="button"
                                disabled={!canUpgrade}
                                onClick={() => {
                                  if (canUpgrade) {
                                    setUpgradeTargetPkg(isSelectedUpgrade ? null : pkg.id);
                                    setPayError(null);
                                    setPayMessage(null);
                                  }
                                }}
                                className={`flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                                  !isLast ? 'border-b border-slate-100' : ''
                                } ${
                                  isSelectedUpgrade
                                    ? 'bg-[#EEF4FF]'
                                    : canUpgrade
                                      ? 'bg-white hover:bg-slate-50'
                                      : 'cursor-not-allowed bg-slate-50/70 opacity-65'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <span
                                    className={`grid size-7 shrink-0 place-items-center rounded-full ${
                                      isCurrent
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : canUpgrade
                                          ? isSelectedUpgrade
                                            ? 'bg-[#155EEF] text-white'
                                            : 'bg-[#EEF3FC] text-[#155EEF]'
                                          : 'bg-slate-200 text-slate-500'
                                    }`}
                                  >
                                    {isCurrent ? (
                                      <Check className="size-3.5" aria-hidden="true" />
                                    ) : canUpgrade ? (
                                      <ArrowUpCircle className="size-4" aria-hidden="true" />
                                    ) : (
                                      <Lock className="size-3.5" aria-hidden="true" />
                                    )}
                                  </span>

                                  <div className="min-w-0">
                                    <p className="truncate font-display text-sm font-bold text-[#0A192F]">
                                      {pkg.name}
                                    </p>
                                    <p className="truncate text-[11px] text-slate-500">
                                      {isCurrent
                                        ? 'Inatumika sasa'
                                        : canUpgrade
                                          ? 'Bonyeza kupandisha daraja'
                                          : 'Haipatikani (huwezi kushusha)'}
                                    </p>
                                  </div>
                                </div>

                                <p className="shrink-0 font-mono text-sm font-bold text-[#0A192F] tabular-nums">
                                  TSh {pkg.priceTsh.toLocaleString('en-US')}/=
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <AnimatePresence initial={false}>
                      {upgradeTargetPkg && checkoutTargetPackage && (
                        <motion.div
                          key={upgradeTargetPkg}
                          initial={{ opacity: 0, y: 10, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 8, scale: 0.98 }}
                          transition={OS_SPRING_SOFT}
                          className="space-y-3 rounded-[22px] bg-white p-4 shadow-[0_2px_14px_rgba(10,25,47,0.04)]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-display text-sm font-bold text-[#0A192F]">
                              Malipo ya Upgrade kwenda {checkoutTargetPackage.name}
                            </p>
                            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
                              <button
                                type="button"
                                onClick={() => {
                                  userPickedPayModeRef.current = true;
                                  setPaymentMode('push');
                                  setPayError(null);
                                }}
                                className={`rounded-lg px-2.5 py-1 transition ${
                                  paymentMode === 'push'
                                    ? 'bg-[#0A192F] text-white'
                                    : 'text-slate-600'
                                }`}
                              >
                                PIN Simu (Auto)
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  userPickedPayModeRef.current = true;
                                  setPaymentMode('till');
                                  setPayError(null);
                                }}
                                className={`rounded-lg px-2.5 py-1 transition ${
                                  paymentMode === 'till'
                                    ? 'bg-[#0A192F] text-white'
                                    : 'text-slate-600'
                                }`}
                              >
                                Lipa Namba
                              </button>
                            </div>
                          </div>

                          {paymentMode === 'till' ? (
                            <SelcomTillCard
                              amountTsh={checkoutTargetPackage.priceTsh}
                              memberPhoneFormatted={formatDisplayPhone(profile.phone)}
                              selectedNetwork={tillNetwork}
                              onSelectNetwork={setTillNetwork}
                              highlightedNetwork={voiceHighlightedNetwork}
                              referenceValue={tillReference}
                              onReferenceChange={setTillReference}
                            />
                          ) : (
                            <div className="space-y-2.5">
                              <label
                                htmlFor="selcom-upgrade-push-phone"
                                className="block rounded-2xl border border-[#DCE5F4] bg-[#F8FAFD] px-3.5 py-2.5 focus-within:border-[#155EEF] focus-within:bg-white"
                              >
                                <span className="block text-[11px] font-bold text-slate-600">
                                  Namba ya Simu ya Kupokea Ombi la PIN
                                </span>
                                <input
                                  id="selcom-upgrade-push-phone"
                                  type="tel"
                                  inputMode="tel"
                                  value={pushPhoneInput}
                                  onChange={(e) => setPushPhoneInput(e.target.value)}
                                  placeholder="07XXXXXXXX"
                                  className="mt-1 w-full bg-transparent font-mono text-sm font-extrabold text-[#0A192F] outline-none placeholder:font-normal placeholder:text-slate-400"
                                />
                              </label>

                              {autoPollingSelcom && (
                                <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] font-semibold text-sky-900">
                                  <Loader2 className="size-3.5 shrink-0 animate-spin text-[#155EEF]" aria-hidden="true" />
                                  <span>
                                    Inasubiri PIN yako — itathibitisha upgrade moja kwa moja...
                                  </span>
                                </div>
                              )}

                            </div>
                          )}

                          {payMessage && (
                            <div
                              role="status"
                              className="flex items-start gap-2.5 rounded-2xl bg-emerald-50 px-3.5 py-3 text-xs font-medium text-emerald-950"
                            >
                              <CheckCircle2
                                className="mt-0.5 size-4 shrink-0 text-emerald-600"
                                aria-hidden="true"
                              />
                              <span>{payMessage}</span>
                            </div>
                          )}

                          {payError && (
                            <div
                              role="alert"
                              className="space-y-2 rounded-2xl bg-amber-50 px-3.5 py-3 text-xs font-medium text-amber-950"
                            >
                              <div className="flex items-start gap-2.5">
                                <AlertCircle
                                  className="mt-0.5 size-4 shrink-0 text-amber-600"
                                  aria-hidden="true"
                                />
                                <span>{payError}</span>
                              </div>
                              {paymentMode === 'push' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPaymentMode('till');
                                    setPayError(null);
                                  }}
                                  className="inline-flex min-h-8 items-center rounded-xl bg-amber-900 px-3 text-[11px] font-bold text-white transition hover:bg-amber-950"
                                >
                                  Tumia Lipa Namba 61251618
                                </button>
                              )}
                            </div>
                          )}

                          {profile.lastOrderId && (
                            <motion.button
                              whileTap={OS_TAP_SUBTLE}
                              transition={SPRING_SNAP}
                              type="button"
                              disabled={checkingStatus}
                              onClick={() => void handleCheckStatus()}
                              className="transform-gpu flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#F2F5FA] px-4 py-2 text-xs font-semibold text-[#0A192F] transition-colors hover:bg-[#E5ECF6] disabled:opacity-60"
                            >
                              {checkingStatus ? (
                                <>
                                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                  <span>Inakagua hali ya malipo...</span>
                                </>
                              ) : (
                                <>
                                  <RefreshCw
                                    className={`size-3.5 ${passTheme.accentTextClass}`}
                                    aria-hidden="true"
                                  />
                                  <span>Thibitisha Malipo ya Upgrade</span>
                                </>
                              )}
                            </motion.button>
                          )}
                        </motion.div>
                      )}
                      </AnimatePresence>
                    </div>
                  )}
                </div>

                {/* Pinned Bottom Thumb-Zone CTA */}
                <div className="border-t border-slate-200/70 bg-[#F2F5FA]/95 px-6 py-4 backdrop-blur-md">
                  {checkoutTargetPackage ? (
                      <motion.button
                        whileTap={OS_TAP}
                        transition={SPRING_SNAP}
                        type="button"
                        disabled={payLoading}
                        onClick={() => void handleCheckout()}
                        className={`transform-gpu flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[18px] px-6 text-sm font-bold shadow-lg transition-colors disabled:opacity-65 ${passTheme.modalCtaClass} ${cueGlow('pay-cta')}`}
                      >
                      {payLoading ? (
                        <>
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          <span>
                            {paymentMode === 'till'
                              ? 'Inahakiki malipo...'
                              : 'Inatuma ombi la malipo...'}
                          </span>
                        </>
                      ) : (
                        <>
                          <CreditCard className="size-4 shrink-0" aria-hidden="true" />
                          <span className="whitespace-nowrap">
                            {paymentMode === 'till'
                              ? profile.activationStatus === 'active'
                                ? `Nimeshalipa Upgrade · TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/=`
                                : `Nimeshalipa · Thibitisha (TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/=)`
                              : profile.activationStatus === 'active'
                                ? `Lipia Upgrade · TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/=`
                                : `Lipia TSh ${checkoutTargetPackage.priceTsh.toLocaleString('en-US')}/= Sasa`}
                          </span>
                        </>
                      )}
                    </motion.button>
                  ) : (
                    <motion.button
                      whileTap={OS_TAP}
                      transition={SPRING_SNAP}
                      type="button"
                      onClick={onClose}
                      className={`transform-gpu flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[18px] px-6 text-sm font-bold shadow-lg transition-colors ${passTheme.cardPlayButtonClass}`}
                    >
                      <span>Endelea Kwenye Dashboard Yako</span>
                      <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                    </motion.button>
                  )}
                </div>
              </motion.div>
            ) : isResolvingMemberProfile ? (
              <motion.div
                key="resolving-profile"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={OS_SPRING_SOFT}
                className="flex min-h-[260px] flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center"
              >
                <span className="grid size-12 place-items-center rounded-2xl bg-[#EEF3FC] text-[#155EEF]">
                  {quotaExceeded ? (
                    <AlertCircle className="size-6 text-[#155EEF]" aria-hidden="true" />
                  ) : (
                    <Loader2 className="size-6 animate-spin" aria-hidden="true" />
                  )}
                </span>
                <p className="font-display text-base font-bold text-[#0A192F]">
                  {quotaExceeded
                    ? 'System Under Maintenance'
                    : 'Inafungua akaunti yako...'}
                </p>
                <p className="max-w-xs text-xs leading-relaxed text-slate-500">
                  {quotaExceeded
                    ? 'Mfumo upo kwenye maboresho mafupi ya muda. Tafadhali jaribu tena baada ya muda mfupi.'
                    : resolvingSlow
                      ? 'Mtandao unaonekana kuwa taratibu kidogo. Bonyeza Jaribu Tena kufungua akaunti yako mara moja.'
                      : 'Subiri sekunde chache tunapokamilisha kukuingiza moja kwa moja.'}
                </p>
                {(resolvingSlow || quotaExceeded) && (
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                    {onRetryProfile && (
                      <button
                        type="button"
                        onClick={() => {
                          setResolvingSlow(false);
                          void onRetryProfile();
                        }}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#155EEF] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#1049C5]"
                      >
                        <RefreshCw className="size-3.5" aria-hidden="true" />
                        <span>Jaribu Tena</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void onLogout()}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
                    >
                      <LogOut className="size-3.5" aria-hidden="true" />
                      <span>Toka / Jaribu Kuingia</span>
                    </button>
                  </div>
                )}
              </motion.div>
            ) : showLoginForm ? (
              <motion.form
                key="login-form"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={OS_SPRING_SOFT}
                onSubmit={(e) => void handleLoginSubmit(e)}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex-1 space-y-5 overflow-y-auto px-6 pb-5 pt-1">
                  {redirectNotice && (
                    <div
                      role="status"
                      className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold leading-relaxed text-amber-950"
                    >
                      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                      <span>{redirectNotice}</span>
                    </div>
                  )}

                  <p className="text-[13px] leading-relaxed text-slate-600">
                    Ingia kwa username na neno lako la siri kuona salio, video ulizotazama, na
                    kamisheni zako.
                  </p>

                  <div className={`overflow-hidden rounded-[24px] bg-white shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('login-fields')}`}>
                    <label
                      htmlFor="login-identifier"
                      className="flex min-h-[56px] items-center gap-3.5 border-b border-slate-100 px-4 py-2.5 focus-within:bg-[#F8FAFF]"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                        <AtSign className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <span className="block text-[11px] font-semibold text-slate-500">
                          Username
                        </span>
                        <input
                          id="login-identifier"
                          type="text"
                          required
                          autoCapitalize="none"
                          autoCorrect="off"
                          value={loginIdentifier}
                          onChange={(e) => setLoginIdentifier(e.target.value)}
                          placeholder="Mfano: amina255"
                          className="mt-0.5 w-full bg-transparent text-[15px] font-semibold text-[#0A192F] outline-none placeholder:font-normal placeholder:text-slate-400"
                        />
                      </div>
                    </label>

                    <div className="flex min-h-[56px] items-center gap-3.5 px-4 py-2.5 focus-within:bg-[#F8FAFF]">
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                        <Lock className="size-4" aria-hidden="true" />
                      </span>
                      <label htmlFor="login-password" className="min-w-0 flex-1">
                        <span className="block text-[11px] font-semibold text-slate-500">
                          Neno la Siri (Password)
                        </span>
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          placeholder="Weka neno la siri"
                          className="mt-0.5 w-full bg-transparent text-[15px] font-semibold text-[#0A192F] outline-none placeholder:font-normal placeholder:text-slate-400"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ficha neno la siri' : 'Onyesha neno la siri'}
                        className="grid size-10 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-[#0A192F]"
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="h-px flex-1 bg-slate-200" />
                    <span className="text-[11px] font-semibold text-slate-400">AU</span>
                    <span className="h-px flex-1 bg-slate-200" />
                  </div>

                  <motion.button
                    whileTap={OS_TAP_SUBTLE}
                    transition={SPRING_SNAP}
                    type="button"
                    disabled={googleLoading}
                    onClick={() => void handleGoogleSignIn()}
                    className={`transform-gpu flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-[18px] bg-white px-4 text-sm font-semibold text-[#0A192F] shadow-[0_2px_14px_rgba(10,25,47,0.06)] transition-colors hover:bg-slate-50 disabled:opacity-60 ${cueGlow('login-submit')}`}
                  >
                    {googleLoading ? (
                      <Loader2 className="size-4 animate-spin text-[#155EEF]" aria-hidden="true" />
                    ) : (
                      <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                    )}
                    <span>Ingia na Google</span>
                  </motion.button>

                  {formError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-2xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-700"
                    >
                      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>{formError}</span>
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-200/70 bg-[#F2F5FA]/95 px-6 py-4 backdrop-blur-md">
                  <motion.button
                    whileTap={OS_TAP}
                    transition={SPRING_SNAP}
                    type="submit"
                    disabled={authLoading}
                    className={`transform-gpu flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[18px] bg-[#155EEF] px-6 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition-colors hover:bg-[#1049C5] disabled:opacity-65 ${cueGlow('login-submit')}`}
                  >
                    {authLoading ? (
                      <>
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        <span>Inaingia...</span>
                      </>
                    ) : (
                      <>
                        <span>Ingia Kwenye Akaunti</span>
                        <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                      </>
                    )}
                  </motion.button>
                </div>
              </motion.form>
            ) : (
              <motion.form
                key={editingProfile ? 'edit-form' : 'register-form'}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                transition={OS_SPRING_SOFT}
                onSubmit={(e) => void handleRegisterSubmit(e)}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex-1 space-y-5 overflow-y-auto px-6 pb-5 pt-1">
                  {!isSignedIn && lastKnownUsername && (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#155EEF]/25 bg-[#EEF3FC] px-4 py-3 text-xs text-[#0A192F]">
                      <div className="min-w-0">
                        <p className="font-bold">Tayari una akaunti kwenye simu hii</p>
                        <p className="truncate font-mono font-semibold text-[#155EEF]">
                          @{lastKnownUsername}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginIdentifier(lastKnownUsername);
                          setFormError(null);
                          setRedirectNotice(
                            `Karibu tena @${lastKnownUsername}! Weka neno la siri kuingia kwenye akaunti yako.`,
                          );
                          setAuthTab('login');
                          window.setTimeout(() => {
                            document.getElementById('login-password')?.focus();
                          }, 120);
                        }}
                        className="shrink-0 rounded-xl bg-[#155EEF] px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#1049C5]"
                      >
                        Ingia Hapa
                      </button>
                    </div>
                  )}

                  <p className="text-[13px] leading-relaxed text-slate-600">
                    {editingProfile
                      ? 'Hariri jina au namba yako ya kupokea pesa.'
                      : 'Tengeneza username na neno la siri, weka namba ya kupokea pesa, kisha chagua package inayokufaa.'}
                  </p>

                  {!isSignedIn && (
                    <motion.button
                      whileTap={OS_TAP_SUBTLE}
                      transition={SPRING_SNAP}
                      type="button"
                      disabled={googleLoading}
                      onClick={() => void handleGoogleSignIn()}
                      className="transform-gpu flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-[18px] bg-white px-4 text-sm font-semibold text-[#0A192F] shadow-[0_2px_14px_rgba(10,25,47,0.05)] transition-colors hover:bg-slate-50 disabled:opacity-60"
                    >
                      {googleLoading ? (
                        <Loader2 className="size-4 animate-spin text-[#155EEF]" aria-hidden="true" />
                      ) : (
                        <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                          />
                        </svg>
                      )}
                      <span>Fungua Haraka na Google</span>
                    </motion.button>
                  )}

                  {/* iOS 18 / One UI Inset Grouped Fields */}
                  <div>
                    <p className="mb-2 px-1 text-xs font-semibold text-slate-500">
                      Taarifa za Akaunti
                    </p>
                    <div className={`overflow-hidden rounded-[24px] bg-white shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('reg-form')}`}>
                      {/* Full Name */}
                      <label
                        htmlFor="reg-fullname"
                        className="flex min-h-[56px] items-center gap-3.5 border-b border-slate-100 px-4 py-2.5 focus-within:bg-[#F8FAFF]"
                      >
                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                          <User className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="block text-[11px] font-semibold text-slate-500">
                            Jina Kamili
                          </span>
                          <input
                            id="reg-fullname"
                            type="text"
                            required
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Mfano: Amina Hassan"
                            className="mt-0.5 w-full bg-transparent text-[15px] font-semibold text-[#0A192F] outline-none placeholder:font-normal placeholder:text-slate-400"
                          />
                        </div>
                      </label>

                      {/* Username */}
                      {!editingProfile && (
                        <label
                          htmlFor="reg-username"
                          className="flex min-h-[56px] items-center gap-3.5 border-b border-slate-100 px-4 py-2.5 focus-within:bg-[#F8FAFF]"
                        >
                          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                            <AtSign className="size-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <span className="block text-[11px] font-semibold text-slate-500">
                              Username (ya kulog-in)
                            </span>
                            <input
                              id="reg-username"
                              type="text"
                              required
                              autoCapitalize="none"
                              autoCorrect="off"
                              value={username}
                              onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                              placeholder="Mfano: amina255"
                              className="mt-0.5 w-full bg-transparent font-mono text-[15px] font-semibold text-[#0A192F] outline-none placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
                            />
                          </div>
                        </label>
                      )}

                      {/* Phone */}
                      <label
                        htmlFor="reg-phone"
                        className="flex min-h-[56px] items-center gap-3.5 border-b border-slate-100 px-4 py-2.5 focus-within:bg-[#F8FAFF]"
                      >
                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                          <Phone className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="block text-[11px] font-semibold text-slate-500">
                            Namba ya Kupokea Pesa (M-Pesa / Mixx / Airtel / Halopesa)
                          </span>
                          <input
                            id="reg-phone"
                            type="tel"
                            inputMode="tel"
                            required
                            value={phoneInput}
                            onChange={(e) => setPhoneInput(e.target.value)}
                            placeholder="07XXXXXXXX au +2557XXXXXXXX"
                            className="mt-0.5 w-full bg-transparent font-mono text-[15px] font-semibold text-[#0A192F] tabular-nums outline-none placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
                          />
                        </div>
                      </label>

                      {/* Optional Email */}
                      {!editingProfile && (
                        <label
                          htmlFor="reg-email"
                          className="flex min-h-[56px] items-center gap-3.5 border-b border-slate-100 px-4 py-2.5 focus-within:bg-[#F8FAFF]"
                        >
                          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                            <Mail className="size-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <span className="block text-[11px] font-semibold text-slate-500">
                              Barua Pepe / Email (Hiari)
                            </span>
                            <input
                              id="reg-email"
                              type="email"
                              autoCapitalize="none"
                              value={emailInput}
                              onChange={(e) => setEmailInput(e.target.value)}
                              placeholder="Mfano: amina@gmail.com"
                              className="mt-0.5 w-full bg-transparent text-[15px] font-semibold text-[#0A192F] outline-none placeholder:font-normal placeholder:text-slate-400"
                            />
                          </div>
                        </label>
                      )}

                      {/* Locked Referral Inviter (when arrived via shared link) or Optional Manual Code */}
                      {!editingProfile &&
                        (hasLockedInvite ? (
                          <div
                            aria-label={`Umealikwa na @${cleanCapturedRef} (Imefungwa)`}
                            className={`flex min-h-[56px] select-none items-center gap-3.5 bg-[#F7FAFF] px-4 py-2.5 ${
                              !needsProfileSetup ? 'border-b border-slate-100' : ''
                            }`}
                          >
                            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-700">
                              <Users className="size-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="block text-[11px] font-semibold text-slate-500">
                                Aliyekualika (Kupitia Link)
                              </span>
                              <p className="mt-0.5 truncate font-mono text-[15px] font-bold text-[#0A192F]">
                                @{cleanCapturedRef}
                              </p>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                              <Lock className="size-3" aria-hidden="true" />
                              <span>Imefungwa</span>
                            </span>
                          </div>
                        ) : (
                          <div
                            className={`flex min-h-[56px] items-center gap-3.5 bg-[#F8FAFF] px-4 py-2.5 ${
                              !needsProfileSetup ? 'border-b border-slate-100' : ''
                            }`}
                          >
                            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                              <ShieldCheck className="size-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="block text-[11px] font-semibold text-slate-500">
                                Usajili Kupitia Link ya Mfumo (System)
                              </span>
                              <p className="mt-0.5 truncate font-mono text-[15px] font-bold text-[#0A192F]">
                                Mfumo Mkuu · Direct
                              </p>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#E6EEFE] px-2.5 py-1 text-[11px] font-bold text-[#155EEF]">
                              <Lock className="size-3" aria-hidden="true" />
                              <span>Imefungwa</span>
                            </span>
                          </div>
                        ))}

                      {/* Password */}
                      {!editingProfile && !needsProfileSetup && (
                        <div className="flex min-h-[56px] items-center gap-3.5 px-4 py-2.5 focus-within:bg-[#F8FAFF]">
                          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#EEF3FC] text-[#155EEF]">
                            <Lock className="size-4" aria-hidden="true" />
                          </span>
                          <label htmlFor="reg-password" className="min-w-0 flex-1">
                            <span className="block text-[11px] font-semibold text-slate-500">
                              Neno la Siri (Password · herufi 6+)
                            </span>
                            <input
                              id="reg-password"
                              type={showPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Tengeneza neno la siri"
                              className="mt-0.5 w-full bg-transparent text-[15px] font-semibold text-[#0A192F] outline-none placeholder:font-normal placeholder:text-slate-400"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Ficha neno la siri' : 'Onyesha neno la siri'}
                            className="grid size-10 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-[#0A192F]"
                          >
                            {showPassword ? (
                              <EyeOff className="size-4" />
                            ) : (
                              <Eye className="size-4" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Inset Grouped Package List (clean titles without theme color names) */}
                  {profile?.activationStatus !== 'active' && (
                    <div>
                      <p className="mb-2 px-1 text-xs font-semibold text-slate-500">
                        Chagua Package
                      </p>
                      <div className={`overflow-hidden rounded-[24px] bg-white shadow-[0_2px_14px_rgba(10,25,47,0.04)] ${cueGlow('reg-packages')}`}>
                        {PAYMENT_PACKAGES.map((pkg, idx) => {
                          const isSelected = selectedPkg === pkg.id;
                          const isLast = idx === PAYMENT_PACKAGES.length - 1;
                          const pkgTheme = DASHBOARD_THEMES[pkg.id];
                          return (
                            <motion.button
                              key={pkg.id}
                              whileTap={{ scale: 0.985 }}
                              transition={SPRING_SNAP}
                              type="button"
                              onClick={() => setSelectedPkg(pkg.id)}
                              aria-pressed={isSelected}
                              className={`flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors ${
                                !isLast ? 'border-b border-slate-100' : ''
                              } ${isSelected ? pkgTheme.rewardBadgeBgClass : 'bg-white hover:bg-slate-50/70'}`}
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  className={`grid size-6 shrink-0 place-items-center rounded-full border transition-colors ${
                                    isSelected
                                      ? `border-transparent ${pkgTheme.modalCtaClass}`
                                      : 'border-slate-300 bg-white text-transparent'
                                  }`}
                                >
                                  <Check className="size-3.5" aria-hidden="true" />
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate font-display text-[15px] font-bold text-[#0A192F]">
                                    {pkg.name}
                                  </p>
                                  <p className="truncate text-xs text-slate-500">
                                    <span>{pkg.subtitle}</span>
                                    {pkg.badge && (
                                      <>
                                        <span className="mx-1.5" aria-hidden="true">
                                          ·
                                        </span>
                                        <span className={`font-semibold ${pkgTheme.accentTextClass}`}>
                                          {pkg.badge}
                                        </span>
                                      </>
                                    )}
                                  </p>
                                </div>
                              </div>

                              <p className="shrink-0 font-mono text-[15px] font-bold text-[#0A192F] tabular-nums">
                                TSh {pkg.priceTsh.toLocaleString('en-US')}/=
                              </p>
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {formError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-2xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-700"
                    >
                      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>{formError}</span>
                    </div>
                  )}
                </div>

                {/* Pinned Natural Thumb Zone Bottom CTA */}
                <div className="border-t border-slate-200/70 bg-[#F2F5FA]/95 px-6 py-4 backdrop-blur-md">
                  <div className="flex items-center gap-2.5">
                    {editingProfile && profile && (
                      <motion.button
                        whileTap={OS_TAP}
                        transition={SPRING_SNAP}
                        type="button"
                        onClick={() => setEditingProfile(false)}
                        className="transform-gpu flex min-h-[50px] items-center justify-center rounded-[18px] bg-white px-5 text-sm font-semibold text-[#0A192F] shadow-xs transition-colors hover:bg-slate-100"
                      >
                        Ghairi
                      </motion.button>
                    )}
                    <motion.button
                      whileTap={OS_TAP}
                      transition={SPRING_SNAP}
                      type="submit"
                      disabled={authLoading}
                      className={`transform-gpu flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-[18px] bg-[#155EEF] px-6 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition-colors hover:bg-[#1049C5] disabled:opacity-65 ${cueGlow('reg-submit')}`}
                    >
                      {authLoading ? (
                        <>
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          <span>Inahifadhi...</span>
                        </>
                      ) : (
                        <>
                          <span className="whitespace-nowrap">
                            {editingProfile ? 'Hifadhi Mabadiliko' : 'Fungua Akaunti & Endelea'}
                          </span>
                          <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                        </>
                      )}
                    </motion.button>
                  </div>
                </div>
              </motion.form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}
