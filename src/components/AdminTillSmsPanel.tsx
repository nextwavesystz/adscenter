import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MessageSquareText,
  Phone,
  RefreshCw,
  Send,
  Share2,
  Smartphone,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatTsh } from '../constants/config';
import { MERCHANT_SMS_PHONE, SELCOM_BUSINESS_NAME, SELCOM_LIPA_NAMBA } from '../constants/lipaNamba';
import { PACKAGE_RANK, type PackageId } from '../constants/packages';
import type { MemberProfile } from '../hooks/useMemberSession';
import { OS_SPRING_SOFT } from '../utils/motion';
import { LiveSpringCard } from './LiveSpringCard';
import { OneUITabButton } from './OneUITabButton';

export interface AdminTillSmsRecord {
  id: string;
  receivedAt: string;
  sender: string;
  rawMessage: string;
  isSimulation?: boolean;
  parsed: {
    amount: number | null;
    receiptCode: string | null;
    transId?: string | null;
    payerName?: string | null;
    payerPhone: string | null;
    maskedPhone?: {
      prefixLocal: string;
      suffix: string;
      raw: string;
    } | null;
    network: string;
    packageId: PackageId | null;
    isIncomingPayment: boolean;
  };
  status: 'unmatched' | 'claimed' | 'ignored';
  claimedByUsername?: string;
  claimedOrderId?: string;
  claimedAt?: string;
}

interface AdminTillSmsPanelProps {
  adminToken: string;
  members: MemberProfile[];
  isOwnerGoogleVerified: boolean;
  actionBusyKey: string | null;
  initialSharedSms?: string;
  onClearSharedSms?: () => void;
  onActivateMatchedMember: (
    member: MemberProfile,
    targetPkg: PackageId,
    orderId: string,
  ) => Promise<boolean>;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

const SAMPLE_SMS_TEMPLATE = `Selcom Pay\n${SELCOM_BUSINESS_NAME}\nMerchant# ${SELCOM_LIPA_NAMBA}\nTZS 30,000.00\nTransID 504-MP261202.2010.K92104\nRef 2001395511\nChannel TanQR (M-Pesa)\nPayer AMINA JUMA (0754***3456)\n02/12/2026 8:10:12 PM`;

function normalizeDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 10) return `255${digits.slice(1)}`;
  if (digits.length === 9 && /^[67]/.test(digits)) return `255${digits}`;
  return digits;
}

function toLocalDigits(phone: string): string {
  const msisdn = normalizeDigits(phone);
  if (msisdn.startsWith('255') && msisdn.length === 12) return `0${msisdn.slice(3)}`;
  return msisdn;
}

function normalizeWords(name: string): string[] {
  return name
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function findBestMemberMatch(
  rec: AdminTillSmsRecord,
  members: MemberProfile[],
): { member: MemberProfile; reason: string } | null {
  if (
    rec.isSimulation ||
    !rec.parsed.isIncomingPayment ||
    !rec.parsed.packageId ||
    (rec.parsed.amount ?? 0) < 20000 ||
    members.length === 0
  ) {
    return null;
  }

  const targetRank = PACKAGE_RANK[rec.parsed.packageId];
  const refNorm = (rec.parsed.receiptCode || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const transNorm = (rec.parsed.transId || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const recordWords = rec.parsed.payerName ? normalizeWords(rec.parsed.payerName) : [];

  const eligible = members.filter(
    (m) => m.activationStatus !== 'active' || PACKAGE_RANK[m.packageId] < targetRank,
  );

  // Prefer unpaid members first, then lower-package upgrades
  const sorted = [...eligible].sort((a, b) => {
    const aUnpaid = a.activationStatus !== 'active' ? 0 : 1;
    const bUnpaid = b.activationStatus !== 'active' ? 0 : 1;
    if (aUnpaid !== bUnpaid) return aUnpaid - bUnpaid;
    return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
  });

  for (const member of sorted) {
    const lastOrderNorm = (member.lastOrderId || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    if (
      lastOrderNorm.length >= 5 &&
      ((refNorm.length >= 5 && lastOrderNorm.includes(refNorm)) ||
        (transNorm.length >= 5 && lastOrderNorm.includes(transNorm)))
    ) {
      return { member, reason: 'Ref / Order ID' };
    }

    const memberMsisdn = normalizeDigits(member.phone);
    if (rec.parsed.payerPhone && memberMsisdn && rec.parsed.payerPhone === memberMsisdn) {
      return { member, reason: 'Namba ya Simu' };
    }

    const memberLocal = toLocalDigits(member.phone);
    if (
      rec.parsed.maskedPhone &&
      memberLocal &&
      memberLocal.startsWith(rec.parsed.maskedPhone.prefixLocal) &&
      memberLocal.endsWith(rec.parsed.maskedPhone.suffix)
    ) {
      return { member, reason: `Simu ${rec.parsed.maskedPhone.raw}` };
    }

    if (recordWords.length >= 2) {
      const memberWords = normalizeWords(member.fullName);
      if (
        memberWords.length >= 2 &&
        memberWords.every((mw) =>
          recordWords.some((rw) => rw === mw || (mw.length >= 4 && rw.startsWith(mw))),
        )
      ) {
        return { member, reason: 'Jina la Payer' };
      }
    }
  }

  return null;
}

export function AdminTillSmsPanel({
  adminToken,
  members,
  isOwnerGoogleVerified,
  actionBusyKey,
  initialSharedSms,
  onClearSharedSms,
  onActivateMatchedMember,
  onNotify,
}: AdminTillSmsPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [setupMode, setSetupMode] = useState<'free' | 'webhook'>('free');
  const [loading, setLoading] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [envLocked, setEnvLocked] = useState(false);
  const [records, setRecords] = useState<AdminTillSmsRecord[]>([]);
  const [showWebhookCredentials, setShowWebhookCredentials] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);

  const [smsText, setSmsText] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const handledShareRef = useRef<string>('');

  const publicOrigin =
    typeof window !== 'undefined'
      ? window.location.origin.replace('://ais-dev-', '://ais-pre-')
      : '';
  const webhookBaseUrl = publicOrigin
    ? `${publicOrigin}/api/till/sms-webhook`
    : '/api/till/sms-webhook';
  const fullWebhookUrl = webhookSecret
    ? `${webhookBaseUrl}?secret=${encodeURIComponent(webhookSecret)}`
    : webhookBaseUrl;

  const fetchSmsState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/till-sms', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as {
        webhookSecret?: string;
        envLocked?: boolean;
        records?: AdminTillSmsRecord[];
      };
      if (data.webhookSecret) setWebhookSecret(data.webhookSecret);
      setEnvLocked(Boolean(data.envLocked));
      if (Array.isArray(data.records)) setRecords(data.records);
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void fetchSmsState();
  }, [fetchSmsState]);

  const ingestRealSms = useCallback(
    async (rawText: string, senderLabel: string, clearInput: boolean) => {
      const clean = rawText.trim();
      if (clean.length < 5) {
        onNotify('err', 'Bandika kwanza ujumbe kamili wa Selcom Pay.');
        return;
      }
      setIngesting(true);
      try {
        const res = await fetch('/api/admin/till-sms/ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ text: clean, sender: senderLabel }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          ingestedCount?: number;
          duplicateCount?: number;
          ingested?: AdminTillSmsRecord[];
          records?: AdminTillSmsRecord[];
          error?: string;
        };
        if (!res.ok) {
          onNotify('err', data.error || 'Imeshindwa kusoma SMS.');
          return;
        }
        if (Array.isArray(data.records)) setRecords(data.records);
        const added = data.ingestedCount ?? 0;
        const dupes = data.duplicateCount ?? 0;
        if (added > 0) {
          if (clearInput) setSmsText('');
          const first = data.ingested?.[0]?.parsed;
          onNotify(
            'ok',
            added === 1 && first?.isIncomingPayment
              ? `Malipo yameingizwa! ${first.amount ? formatTsh(first.amount) : ''} · ${first.payerName || first.network} · Ref: ${first.receiptCode || '-'}`
              : `SMS ${added} zimeingizwa na ziko tayari kuwasha akaunti.${dupes > 0 ? ` (${dupes} zilikuwepo tayari)` : ''}`,
          );
        } else if (dupes > 0) {
          if (clearInput) setSmsText('');
          onNotify('ok', 'SMS hii tayari ipo kwenye orodha.');
        } else {
          onNotify('err', 'SMS haikuonekana kama malipo ya Selcom Pay ya TSh 20,000+.');
        }
      } catch {
        onNotify('err', 'Hitilafu ya mtandao wakati wa kuingiza SMS.');
      } finally {
        setIngesting(false);
      }
    },
    [adminToken, onNotify],
  );

  // Auto-ingest when opened via Android PWA Share Target (Share -> AdsCenter)
  useEffect(() => {
    const shared = initialSharedSms?.trim();
    if (!shared || !adminToken || handledShareRef.current === shared) return;
    handledShareRef.current = shared;
    setExpanded(true);
    void ingestRealSms(shared, 'Android Share', false).finally(() => {
      onClearSharedSms?.();
    });
  }, [adminToken, initialSharedSms, ingestRealSms, onClearSharedSms]);

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip || !clip.trim()) {
        onNotify('err', 'Clipboard haina maandishi yoyote. Copy SMS kwanza kwenye simu au kompyuta.');
        return;
      }
      setSmsText(clip.trim());
      onNotify('ok', 'SMS imebandikwa! Bonyeza "Ingiza & Tambua Malipo".');
    } catch {
      onNotify('err', 'Ruhusu kivinjari kusoma Clipboard au bandika moja kwa moja kwenye kisanduku.');
    }
  };

  const handleRunDemoSms = async () => {
    setIngesting(true);
    try {
      const res = await fetch('/api/admin/till-sms/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          message: smsText.trim() || SAMPLE_SMS_TEMPLATE,
          sender: 'Selcom Pay',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        records?: AdminTillSmsRecord[];
        error?: string;
      };
      if (!res.ok) {
        onNotify('err', data.error || 'Imeshindwa kujaribu SMS.');
        return;
      }
      if (Array.isArray(data.records)) setRecords(data.records);
      onNotify('ok', 'Mfano wa jaribio umeongezwa chini kuona jinsi mfumo unavyosoma.');
    } catch {
      onNotify('err', 'Hitilafu ya mtandao wakati wa jaribio.');
    } finally {
      setIngesting(false);
    }
  };

  const copyText = async (key: string, value: string, toastLabel: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify('ok', `${toastLabel} imenakiliwa.`);
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 2000);
    } catch {
      onNotify('err', 'Imeshindwa kunakili.');
    }
  };

  const handleRotateSecret = async () => {
    if (envLocked) return;
    setRotating(true);
    try {
      const res = await fetch('/api/admin/till-sms/rotate-secret', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        webhookSecret?: string;
      };
      if (res.ok && data.webhookSecret) {
        setWebhookSecret(data.webhookSecret);
        onNotify('ok', 'Ufunguo mpya wa SMS Webhook umetengenezwa.');
      }
    } catch {
      onNotify('err', 'Imeshindwa kubadili ufunguo.');
    } finally {
      setRotating(false);
    }
  };

  const handleToggleRecordStatus = async (id: string, nextStatus: 'unmatched' | 'ignored') => {
    try {
      const res = await fetch('/api/admin/till-sms/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        records?: AdminTillSmsRecord[];
        error?: string;
      };
      if (!res.ok) {
        onNotify('err', data.error || 'Imeshindwa kubadili hali ya SMS.');
        return;
      }
      if (Array.isArray(data.records)) {
        setRecords(data.records);
      }
    } catch {
      onNotify('err', 'Imeshindwa kubadili hali ya SMS.');
    }
  };

  const handleActivateMatch = async (
    rec: AdminTillSmsRecord,
    matchedMember: MemberProfile,
  ) => {
    if (
      rec.isSimulation ||
      !rec.parsed.isIncomingPayment ||
      !rec.parsed.packageId ||
      (rec.parsed.amount ?? 0) < 20000
    ) {
      onNotify('err', 'SMS hii haikidhi kigezo cha malipo kamili (TSh 20,000+ na si jaribio).');
      return;
    }
    const token = rec.parsed.receiptCode || rec.parsed.transId || rec.id;
    const orderId = `TILL_AUTO_${token.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`.slice(0, 64);

    setActivatingId(rec.id);
    try {
      const activated = await onActivateMatchedMember(
        matchedMember,
        rec.parsed.packageId,
        orderId,
      );
      if (!activated) return;

      const claimRes = await fetch('/api/admin/till-sms/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          id: rec.id,
          username: matchedMember.username,
          orderId,
        }),
      });
      const claimData = (await claimRes.json().catch(() => ({}))) as {
        records?: AdminTillSmsRecord[];
        error?: string;
      };
      if (!claimRes.ok) {
        onNotify(
          'err',
          claimData.error || 'Akaunti imewashwa lakini imeshindwa kufunga SMS kwenye foleni.',
        );
        return;
      }
      if (Array.isArray(claimData.records)) {
        setRecords(claimData.records);
      }
    } catch {
      onNotify('err', 'Hitilafu ya mtandao wakati wa kufunga SMS ya malipo.');
    } finally {
      setActivatingId(null);
    }
  };

  const matchedMap = useMemo(() => {
    const map = new Map<string, { member: MemberProfile; reason: string }>();
    for (const rec of records) {
      if (rec.status !== 'unmatched') continue;
      const match = findBestMemberMatch(rec, members);
      if (match) map.set(rec.id, match);
    }
    return map;
  }, [records, members]);

  const unmatchedCount = records.filter((r) => r.status === 'unmatched').length;

  return (
    <section className="rounded-[26px] border border-[#DCE5F4] bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-2xl bg-[#EEF3FC] text-[#155EEF]">
            <Smartphone className="size-5" aria-hidden="true" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-extrabold text-[#0A192F]">
                Malipo ya Simu · Lipa Namba {SELCOM_LIPA_NAMBA}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                <Phone className="size-3" aria-hidden="true" />
                {MERCHANT_SMS_PHONE}
              </span>
              <span className="rounded-lg bg-[#EEF3FC] px-2 py-0.5 text-[11px] font-bold text-[#155EEF]">
                {unmatchedCount} Tayari · {records.length} Jumla
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Inafanya kazi bure kabisa bila app za kulipia: bandika SMS 1 au nyingi, au Share kutoka
              Samsung Messages moja kwa moja kwenda AdsCenter.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <OneUITabButton
            pressScale={0.935}
            swellScale={1.045}
            type="button"
            disabled={loading}
            onClick={() => void fetchSmsState()}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#D5E0F0] bg-[#F8FAFD] px-3 text-xs font-bold text-[#0A192F] transition-colors hover:bg-slate-100"
          >
            <RefreshCw className={`size-3.5 text-[#155EEF] ${loading ? 'animate-spin' : ''}`} />
            <span>Onyesha Upya</span>
          </OneUITabButton>

          <OneUITabButton
            pressScale={0.935}
            swellScale={1.045}
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex min-h-9 items-center gap-1 rounded-xl bg-[#0A1931] px-3 text-xs font-bold text-white transition-colors hover:bg-[#155EEF]"
          >
            <span>{expanded ? 'Funga Maelezo' : 'Fungua Malipo SMS'}</span>
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </OneUITabButton>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={OS_SPRING_SOFT}
            className="overflow-hidden"
          >
            <div className="mt-5 grid gap-5 lg:grid-cols-12">
              {/* Left: Zero-App Free Mode + Optional Webhook Tab */}
              <div className="space-y-3 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-4 lg:col-span-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-display text-xs font-extrabold uppercase tracking-wide text-[#0A192F]">
                    1. Njia ya Kuunganisha Simu
                  </p>
                  <div className="inline-flex rounded-xl bg-white p-0.5 ring-1 ring-slate-200">
                    <OneUITabButton
                      pressScale={0.925}
                      swellScale={1.05}
                      type="button"
                      onClick={() => setSetupMode('webhook')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        setupMode === 'webhook'
                          ? 'bg-[#0A1931] text-white'
                          : 'text-slate-600 hover:text-[#0A192F]'
                      }`}
                    >
                      Otomatiki 24/7 (APK)
                    </OneUITabButton>
                    <OneUITabButton
                      pressScale={0.925}
                      swellScale={1.05}
                      type="button"
                      onClick={() => setSetupMode('free')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        setupMode === 'free'
                          ? 'bg-[#0A1931] text-white'
                          : 'text-slate-600 hover:text-[#0A192F]'
                      }`}
                    >
                      Bandika / Share
                    </OneUITabButton>
                  </div>
                </div>

                {setupMode === 'free' ? (
                  <div className="space-y-2.5">
                    <div className="rounded-xl bg-emerald-50/90 p-3 text-[11px] leading-relaxed text-emerald-950 ring-1 ring-emerald-200/80">
                      <p className="font-extrabold text-emerald-900">
                        Huhitaji kulipia "SMS Forwarder" wala kuweka APK zozote!
                      </p>
                      <p className="mt-1 text-emerald-900/90">
                        Kwa kuwa Selcom API bado haijafunguliwa, mfumo huu unafanya kazi leo hii bure
                        kwenye Samsung S22 yako kwa njia hizi 3 rahisi:
                      </p>
                    </div>

                    <ol className="space-y-2 rounded-xl bg-white p-3 text-[11px] leading-relaxed text-slate-700 ring-1 ring-slate-200/70">
                      <li className="flex gap-2">
                        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[#EEF3FC] font-mono text-[10px] font-extrabold text-[#155EEF]">
                          1
                        </span>
                        <div>
                          <strong>Copy &amp; Bandika (Sekunde 2):</strong> Kwenye SMS zako za Selcom Pay,
                          nakili SMS 1 au hata <strong>meseji 10 kwa mkupuo</strong>, bonyeza{' '}
                          <em>Bandika Kutoka Clipboard</em> kulia, kisha <em>Ingiza &amp; Tambua</em>.
                        </div>
                      </li>
                      <li className="flex gap-2">
                        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[#EEF3FC] font-mono text-[10px] font-extrabold text-[#155EEF]">
                          2
                        </span>
                        <div>
                          <strong className="inline-flex items-center gap-1">
                            <Share2 className="size-3 text-[#155EEF]" /> Share Moja kwa Moja (S22):
                          </strong>{' '}
                          Install AdsCenter kwenye Chrome (<em>Add to Home screen</em>). Kisha kwenye
                          Samsung Messages bonyeza SMS ya malipo &rarr; <strong>Share &rarr; AdsCenter</strong>{' '}
                          itaingia hapa yenyewe!
                        </div>
                      </li>
                      <li className="flex gap-2">
                        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[#EEF3FC] font-mono text-[10px] font-extrabold text-[#155EEF]">
                          3
                        </span>
                        <div>
                          <strong>Kompyuta:</strong> Fungua{' '}
                          <span className="font-mono font-semibold text-[#0A192F]">
                            messages.google.com/web
                          </span>{' '}
                          kwenye kompyuta ku-copy SMS kwa urahisi zaidi ukiwa unafanyia kazi Admin.
                        </div>
                      </li>
                    </ol>

                    <div className="rounded-xl bg-[#EEF3FC]/70 p-2.5 text-[11px] leading-relaxed text-[#0A1931]">
                      <strong>Faida:</strong> Ukishaingiza SMS hapa, mfumo unalinganisha jina la Payer,
                      namba iliyofichwa (<span className="font-mono">0698***9985</span>), au Ref —
                      mteja akibonyeza <em>Nimeshalipa</em> anawashwa papo hapo, au wewe unamwasha kwa
                      kitufe kimoja tu.
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="rounded-xl bg-emerald-50/90 p-2.5 text-[11px] leading-relaxed text-emerald-950 ring-1 ring-emerald-200/80">
                      <p className="font-extrabold text-emerald-900">
                        App ya Android ya Otomatiki 24/7 (Bure Kabisa):
                      </p>
                      <p className="mt-1 text-emerald-900/95">
                        Pakua App yako binafsi ya kusoma SMS za malipo na kuzituma kwenye mfumo huu
                        moja kwa moja, kisha weka <em>URL Kamili</em> hapo chini:
                      </p>
                      <div className="mt-2">
                        <a
                          href="https://github.com/nextwavesystz/adscenter/releases/download/sms-relay-latest/AdsCenter-SMS-Relay.apk"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs transition hover:bg-emerald-800"
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                          <span>Pakua AdsCenter-SMS-Relay.apk (Bure)</span>
                        </a>
                      </div>
                      <p className="mt-2 text-[10px] leading-relaxed text-emerald-900/90">
                        <strong>Kama Play Protect ikizuia kuinstall:</strong> Fungua{' '}
                        <em>Play Store &rarr; Profile &rarr; Play Protect &rarr; Settings &rarr; Zima &ldquo;Scan apps with Play Protect&rdquo;</em>{' '}
                        kwa muda &rarr; Install APK &rarr; kisha uiwashe tena. Au tumia app ya Play Store kama{' '}
                        <strong>MacroDroid / Automate</strong> kutuma SMS kwenda <em>URL Kamili</em> chini.
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="grid size-7 place-items-center rounded-lg bg-slate-100 text-slate-600">
                            <Lock className="size-3.5" aria-hidden="true" />
                          </span>
                          <div>
                            <p className="text-[11px] font-extrabold text-[#0A192F]">
                              Webhook URL &amp; Secret Key (Zimefichwa)
                            </p>
                            <p className="text-[10px] text-slate-500">
                              Zimefungwa kwa ulinzi ili zisiguzwe au kubadilishwa kwa bahati mbaya.
                            </p>
                          </div>
                        </div>

                        <OneUITabButton
                          pressScale={0.93}
                          swellScale={1.045}
                          type="button"
                          onClick={() => {
                            setShowWebhookCredentials((v) => !v);
                            setConfirmRotate(false);
                          }}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700 transition-colors hover:bg-slate-100"
                        >
                          {showWebhookCredentials ? (
                            <EyeOff className="size-3" aria-hidden="true" />
                          ) : (
                            <Eye className="size-3" aria-hidden="true" />
                          )}
                          <span>{showWebhookCredentials ? 'Ficha' : 'Onyesha'}</span>
                        </OneUITabButton>
                      </div>

                      {showWebhookCredentials && (
                        <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
                          <div className="rounded-xl bg-[#F8FAFD] p-2.5 ring-1 ring-slate-200/80">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-500">
                                Webhook URL (Read-Only)
                              </span>
                              <OneUITabButton
                                pressScale={0.925}
                                swellScale={1.05}
                                type="button"
                                onClick={() => void copyText('url', webhookBaseUrl, 'Webhook URL')}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#EEF3FC] px-2 py-1 text-[11px] font-bold text-[#155EEF]"
                              >
                                {copiedKey === 'url' ? (
                                  <Check className="size-3" />
                                ) : (
                                  <Copy className="size-3" />
                                )}
                                <span>Nakili</span>
                              </OneUITabButton>
                            </div>
                            <p className="mt-1 select-none truncate font-mono text-[11px] font-semibold text-[#0A192F]">
                              {webhookBaseUrl}
                            </p>
                          </div>

                          <div className="rounded-xl bg-[#F8FAFD] p-2.5 ring-1 ring-slate-200/80">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-500">
                                Secret Key (Header: X-SMS-Secret)
                              </span>
                              <div className="flex items-center gap-1.5">
                                <OneUITabButton
                                  pressScale={0.925}
                                  swellScale={1.05}
                                  type="button"
                                  onClick={() => setShowSecret((v) => !v)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 px-2 py-1 text-[11px] font-bold text-slate-700"
                                >
                                  {showSecret ? (
                                    <EyeOff className="size-3" />
                                  ) : (
                                    <Eye className="size-3" />
                                  )}
                                  <span>{showSecret ? 'Ficha' : 'Onyesha'}</span>
                                </OneUITabButton>
                                <OneUITabButton
                                  pressScale={0.925}
                                  swellScale={1.05}
                                  type="button"
                                  onClick={() => void copyText('secret', webhookSecret, 'Secret Key')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#EEF3FC] px-2 py-1 text-[11px] font-bold text-[#155EEF]"
                                >
                                  {copiedKey === 'secret' ? (
                                    <Check className="size-3" />
                                  ) : (
                                    <Copy className="size-3" />
                                  )}
                                  <span>Nakili</span>
                                </OneUITabButton>
                                {!envLocked && !confirmRotate && (
                                  <OneUITabButton
                                    pressScale={0.925}
                                    swellScale={1.05}
                                    type="button"
                                    onClick={() => setConfirmRotate(true)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                                  >
                                    <span>Badili</span>
                                  </OneUITabButton>
                                )}
                              </div>
                            </div>
                            <p className="mt-1 select-none truncate font-mono text-[11px] font-semibold text-[#0A192F]">
                              {showSecret ? webhookSecret : '••••••••••••••••••••••••••••••••'}
                            </p>
                            {!envLocked && confirmRotate && (
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] text-amber-900">
                                <span className="font-semibold">
                                  Una uhakika unataka kubadili Secret Key?
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRotate(false)}
                                    className="rounded bg-white px-2 py-0.5 font-bold text-slate-700 ring-1 ring-amber-200"
                                  >
                                    Hapana
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rotating}
                                    onClick={() => {
                                      setConfirmRotate(false);
                                      void handleRotateSecret();
                                    }}
                                    className="rounded bg-amber-700 px-2 py-0.5 font-bold text-white"
                                  >
                                    {rotating ? '...' : 'Ndio, Badili'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="rounded-xl bg-[#F8FAFD] p-2.5 ring-1 ring-slate-200/80">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-500">
                                URL Kamili (Yenye Secret)
                              </span>
                              <OneUITabButton
                                pressScale={0.925}
                                swellScale={1.05}
                                type="button"
                                onClick={() =>
                                  void copyText('full', fullWebhookUrl, 'Full Webhook URL')
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-[#EEF3FC] px-2 py-1 text-[11px] font-bold text-[#155EEF]"
                              >
                                {copiedKey === 'full' ? (
                                  <Check className="size-3" />
                                ) : (
                                  <Copy className="size-3" />
                                )}
                                <span>Nakili</span>
                              </OneUITabButton>
                            </div>
                            <p className="mt-1 select-none truncate font-mono text-[11px] text-slate-600">
                              {showSecret ? fullWebhookUrl : `${webhookBaseUrl}?secret=••••••••`}
                            </p>
                          </div>

                          {!envLocked &&
                            typeof window !== 'undefined' &&
                            !window.location.hostname.includes('localhost') &&
                            !window.location.hostname.includes('run.app') && (
                              <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-900">
                                <strong>Muhimu (Vercel):</strong> Nakili <em>Secret Key</em> hapo
                                juu uiweke kama{' '}
                                <span className="font-mono font-bold">SMS_WEBHOOK_SECRET</span>{' '}
                                kwenye Vercel Environment Variables kisha Redeploy ili isibadilike
                                seva ikiamka upya.
                              </div>
                            )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Live Bulk SMS Paste + Matched Member 1-Click Activation */}
              <div className="space-y-3 rounded-2xl border border-[#E4EAF3] bg-[#F8FAFD] p-4 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-display text-xs font-extrabold uppercase tracking-wide text-[#0A192F]">
                    2. Ingiza SMS za Selcom Pay (1 au Nyingi)
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <OneUITabButton
                      pressScale={0.93}
                      swellScale={1.048}
                      type="button"
                      onClick={() => void handlePasteFromClipboard()}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs transition-colors hover:bg-emerald-700"
                    >
                      <ClipboardPaste className="size-3.5" aria-hidden="true" />
                      <span>Bandika Kutoka Clipboard</span>
                    </OneUITabButton>
                    <OneUITabButton
                      pressScale={0.93}
                      swellScale={1.048}
                      type="button"
                      onClick={() => setSmsText(SAMPLE_SMS_TEMPLATE)}
                      className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 transition-colors hover:bg-slate-100"
                    >
                      Weka Mfano
                    </OneUITabButton>
                  </div>
                </div>

                <div className="space-y-2">
                  <textarea
                    rows={4}
                    value={smsText}
                    onChange={(e) => setSmsText(e.target.value)}
                    placeholder={`Bandika hapa SMS 1 au nyingi za Selcom Pay...\nMfano:\nSelcom Pay\n${SELCOM_BUSINESS_NAME}\nMerchant# ${SELCOM_LIPA_NAMBA}\nTZS 30,000.00\nRef 2001384642\nPayer NOAH MBARUKU (0698***9985)`}
                    className="w-full rounded-xl border border-[#D5E0F0] bg-white p-2.5 font-mono text-[11px] text-[#0A192F] outline-none focus:border-[#155EEF]"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <OneUITabButton
                      pressScale={0.94}
                      swellScale={1.038}
                      type="button"
                      disabled={ingesting || smsText.trim().length < 5}
                      onClick={() => void ingestRealSms(smsText, 'Admin Simu', true)}
                      className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#155EEF] px-4 text-xs font-extrabold text-white transition-colors hover:bg-[#1049C5] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ingesting ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="size-3.5" aria-hidden="true" />
                      )}
                      <span>Ingiza &amp; Tambua Malipo</span>
                    </OneUITabButton>

                    {smsText.trim().length >= 5 && (
                      <OneUITabButton
                        pressScale={0.935}
                        swellScale={1.045}
                        type="button"
                        disabled={ingesting}
                        onClick={() => void handleRunDemoSms()}
                        className="inline-flex min-h-10 items-center justify-center gap-1 rounded-xl border border-[#D5E0F0] bg-white px-3 text-[11px] font-bold text-slate-600 transition-colors hover:bg-slate-50"
                      >
                        <Sparkles className="size-3.5 text-purple-600" aria-hidden="true" />
                        <span>Jaribio Tu</span>
                      </OneUITabButton>
                    )}
                  </div>
                </div>

                <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
                  {records.length === 0 ? (
                    <div className="rounded-xl bg-white p-4 text-center text-xs text-slate-500 ring-1 ring-slate-200/70">
                      <MessageSquareText className="mx-auto mb-1.5 size-5 text-slate-400" />
                      Bado hakuna SMS ya malipo iliyoingizwa. Nakili SMS ya Selcom Pay kutoka simu
                      yako ubonyeze <strong>Bandika Kutoka Clipboard</strong> hapo juu.
                    </div>
                  ) : (
                    records.slice(0, 20).map((rec) => {
                      const matched = matchedMap.get(rec.id);
                      const isRowBusy =
                        activatingId === rec.id ||
                        (matched &&
                          rec.parsed.packageId &&
                          actionBusyKey === `member-${matched.member.uid}-${rec.parsed.packageId}`);

                      return (
                        <LiveSpringCard
                          key={rec.id}
                          jiggleIntensity="soft"
                          className="rounded-xl bg-white p-3 text-xs ring-1 ring-slate-200/80"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-extrabold text-[#0A192F]">
                                {rec.parsed.amount ? formatTsh(rec.parsed.amount) : 'Kiasi ?'}
                              </span>
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                                {rec.parsed.network}
                              </span>
                              {rec.parsed.payerName && (
                                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                                  Payer: {rec.parsed.payerName}
                                </span>
                              )}
                              {rec.parsed.receiptCode && (
                                <span className="rounded-md bg-[#EEF3FC] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#155EEF]">
                                  Ref: {rec.parsed.receiptCode}
                                </span>
                              )}
                              {(rec.parsed.payerPhone || rec.parsed.maskedPhone?.raw) && (
                                <span className="font-mono text-[10px] font-semibold text-slate-600">
                                  {rec.parsed.payerPhone
                                    ? `+${rec.parsed.payerPhone}`
                                    : rec.parsed.maskedPhone?.raw}
                                </span>
                              )}
                              {rec.isSimulation && (
                                <span className="rounded-md bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700">
                                  Jaribio
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {rec.status === 'claimed' ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  <CheckCircle2 className="size-3" />
                                  Imemwasha @{rec.claimedByUsername}
                                </span>
                              ) : rec.status === 'unmatched' ? (
                                <>
                                  <span className="rounded-md bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                                    Tayari
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleRecordStatus(rec.id, 'ignored')}
                                    className="text-[10px] font-bold text-slate-400 hover:text-slate-700"
                                  >
                                    Puuza
                                  </button>
                                </>
                              ) : (
                                <>
                                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                                    Imepuuzwa
                                  </span>
                                  {!rec.isSimulation &&
                                  rec.parsed.isIncomingPayment &&
                                  (rec.parsed.amount ?? 0) >= 20000 ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleRecordStatus(rec.id, 'unmatched')}
                                      className="text-[10px] font-bold text-[#155EEF] hover:underline"
                                    >
                                      Rudisha
                                    </button>
                                  ) : (
                                    <span className="text-[10px] font-semibold text-slate-400">
                                      {rec.isSimulation ? 'Jaribio' : 'Chini ya 20,000/='}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          </div>

                          {/* Matched waiting member 1-click activation bar */}
                          {matched &&
                            rec.status === 'unmatched' &&
                            !rec.isSimulation &&
                            rec.parsed.packageId &&
                            (rec.parsed.amount ?? 0) >= 20000 && (
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 ring-1 ring-emerald-200/80">
                              <div className="text-[11px] text-emerald-950">
                                <span className="font-bold text-emerald-800">
                                  Imelingana ({matched.reason}):
                                </span>{' '}
                                <span className="font-mono font-extrabold">
                                  @{matched.member.username}
                                </span>{' '}
                                <span className="text-emerald-900">({matched.member.fullName})</span>
                              </div>
                              {isOwnerGoogleVerified ? (
                                <OneUITabButton
                                  pressScale={0.93}
                                  swellScale={1.048}
                                  type="button"
                                  disabled={Boolean(isRowBusy)}
                                  onClick={() => void handleActivateMatch(rec, matched.member)}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-extrabold text-white transition-colors hover:bg-emerald-800 disabled:opacity-60"
                                >
                                  {isRowBusy ? (
                                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <UserCheck className="size-3.5" aria-hidden="true" />
                                  )}
                                  <span>Washa &amp; Tuma Kamisheni</span>
                                </OneUITabButton>
                              ) : (
                                <span className="text-[10px] font-bold text-amber-800">
                                  Thibitisha Google hapo chini kuwasha
                                </span>
                              )}
                            </div>
                          )}

                          <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-[11px] leading-relaxed text-slate-600">
                            {rec.rawMessage}
                          </p>
                        </LiveSpringCard>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
