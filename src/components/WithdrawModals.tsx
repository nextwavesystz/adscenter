import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronDown, Clock3, Loader2, Receipt, Volume2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { formatTsh, MIN_WITHDRAW_TSH } from '../constants/config';
import { getPackageById } from '../constants/packages';
import {
  getMaxWithdrawablePayout,
  getPayoutWithFeeOnTop,
  getWithdrawBreakdown,
  WITHDRAW_FEE_TIERS,
} from '../constants/withdrawFees';
import type { MemberProfile } from '../hooks/useMemberSession';
import { useOriginSheet } from '../hooks/useOriginSheet';
import {
  loadVoiceTutorialUrl,
  useVoiceTutorial,
  type VoiceTutorialScript,
} from '../hooks/useVoiceTutorial';
import type { WithdrawRecord } from '../hooks/useWallet';
import {
  OS_EASE,
  OS_SPRING_CONTROL,
  OS_SPRING_ORIGIN,
  OS_SPRING_SOFT,
  OS_TAP,
  OS_TAP_SUBTLE,
  type ModalOriginPoint,
} from '../utils/motion';
import { OriginReturnPulse } from './OriginReturnPulse';
import { VoiceTutorialBanner } from './VoiceTutorialBanner';

const WITHDRAW_INACTIVE_VOICE: VoiceTutorialScript = {
  id: 'withdraw-inactive-account',
  title: 'Mwongozo · Washa Akaunti Kupokea Pesa',
  speechText:
    'Samahani, akaunti yako bado haijawashwa. <breath> Unapaswa kulipia package yako kwanza ili malipo yako yasipotee, <breath> na namba yako ya kupokelea pesa isomwe na kutambulika kwenye mfumo wetu wa malipo, <breath> ndipo uweze kupokea pesa zako ulizokusanya kwa kuangalia video za matangazo. <breath> Bonyeza Kamilisha Malipo Sasa hapa chini kuchagua package na kulipia.',
  audioUrl: '/audio/withdraw-inactive-account.mp3',
};

interface WithdrawModalProps {
  open: boolean;
  originPoint?: ModalOriginPoint | null;
  balance: number;
  videoProfit?: number;
  withdrawalsLoaded?: boolean;
  withdrawableCommission?: number;
  pendingReferralWithdrawalsSum?: number;
  registeredAccount?: MemberProfile | null;
  onClose: () => void;
  onRecordAttempt: (amount: number) => Promise<void> | void;
  onOpenRegister: (origin?: ModalOriginPoint | null) => void;
}

export function WithdrawModal({
  open,
  originPoint,
  balance,
  videoProfit = 0,
  withdrawalsLoaded = true,
  withdrawableCommission = 0,
  pendingReferralWithdrawalsSum = 0,
  registeredAccount,
  onClose,
  onRecordAttempt,
  onOpenRegister,
}: WithdrawModalProps) {
  const [step, setStep] = useState<'input' | 'processing' | 'warning'>('input');
  const [amountInput, setAmountInput] = useState('');
  const [submittedAmount, setSubmittedAmount] = useState(0);
  const [submittedBackedByCommission, setSubmittedBackedByCommission] = useState(false);
  const [showFeeSchedule, setShowFeeSchedule] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const dismissedVoiceRef = useRef(false);

  const voice = useVoiceTutorial();
  const stopVoice = voice.stop;
  const closeVoice = voice.close;
  const playVoice = voice.play;
  const { sheetRef, hasOrigin, initialDelta, exitDelta, closingPulseOrigin } = useOriginSheet(
    open,
    originPoint,
    { isBottomSheet: true, bottomPaddingPx: 12, estimatedMobileCenterRatio: 0.65 },
  );

  const isAccountActive = registeredAccount?.activationStatus === 'active';
  const isSpecialVideoAccess = false;
  const isWithdrawalUnlocked = isAccountActive;
  const isCommissionRestricted = isAccountActive;
  const effectiveWithdrawLimit = isCommissionRestricted
    ? Math.min(balance, withdrawableCommission)
    : balance;
  const maxWithdrawablePayout = getMaxWithdrawablePayout(effectiveWithdrawLimit);

  useEffect(() => {
    if (open) {
      dismissedVoiceRef.current = false;
      setStep('input');
      const initialPayout =
        maxWithdrawablePayout >= MIN_WITHDRAW_TSH
          ? maxWithdrawablePayout
          : !isWithdrawalUnlocked && balance >= MIN_WITHDRAW_TSH
            ? balance
            : 0;
      setAmountInput(initialPayout > 0 ? String(initialPayout) : '');
      setSubmittedAmount(0);
      setSubmittedBackedByCommission(false);
      setShowFeeSchedule(false);
      setSubmitting(false);
      setSubmitError(null);
      if (!isWithdrawalUnlocked) {
        void loadVoiceTutorialUrl(WITHDRAW_INACTIVE_VOICE).catch(() => {});
      }
    } else {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // Stop playback immediately on close; full banner state clears cleanly in onExitComplete (prevents layout jump)
      stopVoice();
    }
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [open, balance, maxWithdrawablePayout, isWithdrawalUnlocked, stopVoice]);

  useEffect(() => {
    if (!open || step !== 'warning' || isWithdrawalUnlocked || dismissedVoiceRef.current) return;
    void playVoice(WITHDRAW_INACTIVE_VOICE);
  }, [open, step, isWithdrawalUnlocked, playVoice]);

  const numericAmount = Number(amountInput);
  const isBelowMinimum =
    Number.isFinite(numericAmount) && numericAmount > 0 && numericAmount < MIN_WITHDRAW_TSH;
  const liveCalc =
    Number.isFinite(numericAmount) && numericAmount >= MIN_WITHDRAW_TSH
      ? getPayoutWithFeeOnTop(numericAmount)
      : null;
  const isExceedingBalance =
    isWithdrawalUnlocked && liveCalc !== null && liveCalc.totalDeducted > balance;
  const isExceedingCommission =
    isCommissionRestricted && liveCalc !== null && liveCalc.totalDeducted > withdrawableCommission;
  const isExceedingLimit = isExceedingBalance || isExceedingCommission;
  const isWaitingForLedger = isCommissionRestricted && !withdrawalsLoaded;
  const canSubmit = liveCalc !== null && !isExceedingLimit && !isWaitingForLedger;
  const submittedBreakdown =
    submittedAmount > 0 ? getPayoutWithFeeOnTop(submittedAmount) : null;
  const isCommissionBacked =
    isAccountActive && submittedBreakdown !== null && submittedBackedByCommission;
  const isSpecialVideoBacked =
    isSpecialVideoAccess && submittedBreakdown !== null && !isCommissionBacked;

  const updateAmountInput = (nextValue: string) => {
    setAmountInput(nextValue);
    setSubmitError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting || !liveCalc) return;
    setSubmitError(null);

    const backedByCommission =
      isAccountActive && withdrawableCommission >= liveCalc.totalDeducted;

    if (isWithdrawalUnlocked) {
      setSubmitting(true);
      try {
        await onRecordAttempt(numericAmount);
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message.trim() : '';
        const friendly =
          rawMessage && !rawMessage.startsWith('{') && !rawMessage.startsWith('Firebase:')
            ? rawMessage
            : 'Imeshindwa kutuma ombi la kutoa pesa kwa sasa. Tafadhali jaribu tena.';
        setSubmitError(friendly);
        return;
      } finally {
        setSubmitting(false);
      }
    } else {
      voice.primeForAutoplay();
      void loadVoiceTutorialUrl(WITHDRAW_INACTIVE_VOICE).catch(() => {});
    }

    setSubmittedBackedByCommission(backedByCommission);
    setSubmittedAmount(numericAmount);
    setStep('processing');
    timerRef.current = window.setTimeout(() => {
      setStep('warning');
    }, 1800);
  };

  return (
    <>
      <audio ref={voice.audioRef} playsInline preload="auto" className="hidden" />
      <OriginReturnPulse origin={closingPulseOrigin} />
      <AnimatePresence onExitComplete={closeVoice}>
        {open && (
          <motion.div
            key="withdraw-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.22, ease: OS_EASE } }}
            transition={{ duration: 0.24, ease: OS_EASE }}
            onClick={onClose}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[#061124]/78 p-3 sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="withdraw-modal-title"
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
              className="transform-gpu will-change-transform w-full max-w-md overflow-hidden rounded-[26px] border border-[#D5E0F0] bg-white text-[#0A192F] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#E5ECF6] px-5 py-4">
                <h2 id="withdraw-modal-title" className="font-display text-lg font-bold">
                  Toa Pesa
                </h2>
                <div className="flex items-center gap-2">
                  {step === 'warning' && !isWithdrawalUnlocked && (
                    <button
                      type="button"
                      onClick={() => {
                        if (voice.isOpen && (voice.status === 'playing' || voice.status === 'loading')) {
                          dismissedVoiceRef.current = true;
                          stopVoice();
                        } else {
                          dismissedVoiceRef.current = false;
                          void playVoice(WITHDRAW_INACTIVE_VOICE);
                        }
                      }}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition ${
                        voice.isOpen && voice.status === 'playing'
                          ? 'bg-[#155EEF] text-white'
                          : 'bg-[#EEF3FA] text-[#155EEF] hover:bg-[#DDE6F4]'
                      }`}
                      aria-label="Sikiliza sauti ya maelezo"
                    >
                      <Volume2
                        className={`size-3.5 ${voice.status === 'playing' ? 'animate-pulse' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Sauti</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="grid size-9 place-items-center rounded-full bg-[#EEF3FA] text-slate-600 transition active:scale-[0.975] hover:bg-[#DDE6F4] hover:text-[#0A192F]"
                    aria-label="Funga"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>

              <div className="max-h-[82vh] overflow-y-auto p-5">
                {step === 'input' && (
                  <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="space-y-2 rounded-2xl border border-[#D5E0F0] bg-[#F4F7FC] px-4 py-3">
                      {isCommissionRestricted ? (
                        <>
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#0A192F]">
                              Salio la Referral (Linalotoka)
                            </span>
                            <span className="font-mono text-base font-extrabold text-emerald-700 tabular-nums">
                              {withdrawalsLoaded ? formatTsh(withdrawableCommission) : 'Inakagua...'}
                            </span>
                          </div>
                          {pendingReferralWithdrawalsSum > 0 && (
                            <p className="text-[11px] font-semibold text-amber-800">
                              Maombi yanayosubiri (Pending): {formatTsh(pendingReferralWithdrawalsSum)} — tayari yamehifadhiwa kwenye kamisheni yako.
                            </p>
                          )}
                          <div className="flex items-center justify-between border-t border-[#DDE6F4] pt-2 text-[11px] text-slate-500">
                            <span>Mapato ya Video (hayatoki)</span>
                            <span className="font-mono font-semibold text-slate-600 tabular-nums">
                              {formatTsh(videoProfit)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Kutoa pesa kunatumia salio la referral pekee — fedha za video hazitoki.
                          </p>
                        </>
                      ) : (
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-slate-600">
                            Mapato uliyokusanya (Video)
                          </span>
                          <span className="font-mono text-base font-bold text-[#155EEF] tabular-nums">
                            {formatTsh(balance)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="withdraw-amount-input"
                        className="block text-xs font-semibold text-[#0A192F]"
                      >
                        Ingiza kiasi unachotaka kutoa (TSh)
                      </label>
                      <div className="mt-1.5 flex items-center gap-2 rounded-2xl border-2 border-[#0A1931] bg-white px-4 py-4 transition focus-within:ring-4 focus-within:ring-blue-500/20">
                        <span className="font-display text-xl font-bold text-slate-400">TSh</span>
                        <input
                          id="withdraw-amount-input"
                          type="number"
                          inputMode="numeric"
                          min={MIN_WITHDRAW_TSH}
                          value={amountInput}
                          onChange={(e) => updateAmountInput(e.target.value)}
                          placeholder={String(MIN_WITHDRAW_TSH)}
                          className="w-full min-w-0 bg-transparent text-right font-mono text-3xl font-bold tracking-tight text-[#0A192F] outline-none tabular-nums placeholder:text-slate-300"
                          autoFocus
                        />
                      </div>
                      <p
                        className={`mt-1.5 text-[11px] font-semibold ${
                          isExceedingLimit
                            ? 'text-rose-700'
                            : isBelowMinimum
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {isExceedingLimit && liveCalc ? (
                          <span>
                            {formatTsh(liveCalc.payoutAmount)} + Transaction Fee ({formatTsh(liveCalc.feeAmount)}) ={' '}
                            <strong>{formatTsh(liveCalc.totalDeducted)}</strong>,{' '}
                            {isExceedingCommission && !isExceedingBalance
                              ? `kinazidi kamisheni yako ya referral inayoweza kutoka (${formatTsh(withdrawableCommission)}).`
                              : `kinazidi salio lako (${formatTsh(balance)}).`}{' '}
                            {maxWithdrawablePayout >= MIN_WITHDRAW_TSH ? (
                              <>
                                Kiwango cha juu unachoweza kutoa ni{' '}
                                <button
                                  type="button"
                                  onClick={() => updateAmountInput(String(maxWithdrawablePayout))}
                                  className="font-extrabold text-[#155EEF] underline hover:text-[#1049C5]"
                                >
                                  {formatTsh(maxWithdrawablePayout)}
                                </button>
                                .
                              </>
                            ) : isCommissionRestricted ? (
                              'Unahitaji angalau TSh 23,000/= za kamisheni ya referral (20,000 + makato 3,000). Alika marafiki zaidi kuongeza kamisheni.'
                            ) : (
                              'Unahitaji angalau TSh 23,000/= kwenye salio (20,000 + makato 3,000).'
                            )}
                          </span>
                        ) : isBelowMinimum ? (
                          `Kiwango cha chini cha kutoa pesa ni TSh ${MIN_WITHDRAW_TSH.toLocaleString('en-US')}/=. Endelea kutazama video au alika marafiki kukamilisha.`
                        ) : (
                          `Kiwango cha chini cha kutoa: TSh ${MIN_WITHDRAW_TSH.toLocaleString('en-US')}/= · Makato hukatwa kwenye salio.`
                        )}
                      </p>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {[MIN_WITHDRAW_TSH, 50000, 100000].map((preset) => (
                        <motion.button
                          whileTap={OS_TAP_SUBTLE}
                          transition={OS_SPRING_CONTROL}
                          key={preset}
                          type="button"
                          onClick={() => updateAmountInput(String(preset))}
                          className="transform-gpu rounded-xl border border-[#D5E0F0] bg-[#F4F7FC] py-2 font-mono text-xs font-semibold text-[#0A192F] transition-colors hover:border-[#9AB3DA] hover:bg-[#E7EEF9] tabular-nums"
                        >
                          {(preset / 1000).toFixed(0)}k
                        </motion.button>
                      ))}
                      <motion.button
                        whileTap={OS_TAP_SUBTLE}
                        transition={OS_SPRING_CONTROL}
                        type="button"
                        disabled={
                          isWithdrawalUnlocked
                            ? maxWithdrawablePayout < MIN_WITHDRAW_TSH
                            : balance <= 0
                        }
                        onClick={() =>
                          updateAmountInput(
                            String(
                              maxWithdrawablePayout >= MIN_WITHDRAW_TSH
                                ? maxWithdrawablePayout
                                : balance,
                            ),
                          )
                        }
                        className="transform-gpu rounded-xl border border-[#D5E0F0] bg-[#F4F7FC] py-2 text-xs font-semibold text-[#0A192F] transition-colors hover:border-[#9AB3DA] hover:bg-[#E7EEF9] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Zote
                      </motion.button>
                    </div>

                    {liveCalc && (
                      <div
                        className={`rounded-2xl border p-3.5 text-xs ${
                          isExceedingLimit
                            ? 'border-rose-200 bg-rose-50/70'
                            : 'border-[#D5E0F0] bg-[#F4F7FC]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#0A192F]">
                            Kiasi unachotoa (Utakachopokea)
                          </span>
                          <span className="font-mono text-sm font-extrabold text-emerald-700 tabular-nums">
                            {formatTsh(liveCalc.payoutAmount)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-amber-800">
                          <span>Transaction Fee (Makato kutoka salio)</span>
                          <span className="font-mono font-bold tabular-nums">
                            + {formatTsh(liveCalc.feeAmount)}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between border-t border-[#D5E0F0] pt-2">
                          <span className="font-semibold text-slate-600">
                            Jumla inayokatwa kwenye salio
                          </span>
                          <span
                            className={`font-mono font-extrabold tabular-nums ${
                              isExceedingLimit ? 'text-rose-700' : 'text-[#0A192F]'
                            }`}
                          >
                            {formatTsh(liveCalc.totalDeducted)}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="rounded-2xl border border-[#E5ECF6] bg-white">
                      <button
                        type="button"
                        onClick={() => setShowFeeSchedule((prev) => !prev)}
                        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-slate-600 transition hover:text-[#0A192F]"
                        aria-expanded={showFeeSchedule}
                      >
                        <span>Ona Viwango vya Transaction Fees (kuanzia 3,000/=)</span>
                        <ChevronDown
                          className={`size-4 transition-transform ${showFeeSchedule ? 'rotate-180' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                      {showFeeSchedule && (
                        <div className="border-t border-[#E5ECF6] px-3.5 py-2.5">
                          <div className="mb-1.5 flex justify-between text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            <span>Kiasi Unachotoa (TSh)</span>
                            <span>Transaction Fee (Salio)</span>
                          </div>
                          <ul className="space-y-1 text-xs">
                            {WITHDRAW_FEE_TIERS.map((tier) => (
                              <li
                                key={tier.label}
                                className="flex items-center justify-between font-mono text-[11px] tabular-nums"
                              >
                                <span className="text-slate-600">{tier.label}</span>
                                <span className="font-bold text-[#0A192F]">
                                  {formatTsh(tier.feeTsh)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {submitError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
                      >
                        <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
                        <span>{submitError}</span>
                      </div>
                    )}

                    <motion.button
                      whileTap={OS_TAP}
                      transition={OS_SPRING_CONTROL}
                      type="submit"
                      disabled={!canSubmit || submitting}
                      className="transform-gpu flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#155EEF] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1049C5] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          <span>Inatuma ombi...</span>
                        </>
                      ) : liveCalc && !isExceedingLimit ? (
                        `Toa ${formatTsh(liveCalc.payoutAmount)} (Katwa ${formatTsh(liveCalc.totalDeducted)})`
                      ) : (
                        'Toa Pesa Sasa'
                      )}
                    </motion.button>
                  </form>
                )}

                {step === 'processing' && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={OS_SPRING_SOFT}
                    className="flex flex-col items-center py-8 text-center"
                  >
                    <Loader2 className="size-12 animate-spin text-[#155EEF]" aria-hidden="true" />
                    <p className="mt-4 font-display text-lg font-bold text-[#0A192F]">
                      Inakagua akaunti yako...
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      Tafadhali subiri kidogo, tunathibitisha usajili wa namba yako kwenye mfumo wa malipo.
                    </p>
                  </motion.div>
                )}

                {step === 'warning' && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={OS_SPRING_SOFT}
                    className="flex flex-col items-center text-center"
                  >
                    {!isWithdrawalUnlocked && (
                      <div className="mb-3.5 w-full text-left">
                        <VoiceTutorialBanner
                          open={voice.isOpen}
                          title={WITHDRAW_INACTIVE_VOICE.title}
                          status={voice.status}
                          error={voice.error}
                          onReplay={() => {
                            dismissedVoiceRef.current = false;
                            voice.replayCurrent();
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
                    )}

                    <div
                      className={`grid size-14 place-items-center rounded-full ${
                        isCommissionBacked || isSpecialVideoBacked
                          ? 'bg-emerald-100 text-emerald-600'
                          : isAccountActive
                            ? 'bg-blue-100 text-[#155EEF]'
                            : 'bg-amber-100 text-red-600 ring-4 ring-amber-200/70'
                      }`}
                    >
                      {isCommissionBacked || isSpecialVideoBacked ? (
                        <CheckCircle2 className="size-8" aria-hidden="true" />
                      ) : isAccountActive ? (
                        <Clock3 className="size-8" aria-hidden="true" />
                      ) : (
                        <AlertCircle className="size-8" aria-hidden="true" />
                      )}
                    </div>

                    {registeredAccount ? (
                      isWithdrawalUnlocked ? (
                        <>
                          {isSpecialVideoBacked && (
                            <span className="mt-3 inline-flex items-center rounded-lg bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-emerald-800">
                              Special Video Access
                            </span>
                          )}
                          <h3 className="mt-3 font-display text-lg font-bold text-[#0A192F]">
                            {isSpecialVideoBacked
                              ? 'Ombi la Video Limepokelewa!'
                              : isCommissionBacked
                                ? 'Ombi la Malipo Limepokelewa!'
                                : 'Ombi Limewasilishwa Kwa Ukaguzi'}
                          </h3>
                          <p className="mt-2 text-sm leading-relaxed text-slate-700">
                            Namba iliyosajiliwa:{' '}
                            <strong className="font-mono text-[#0A192F]">
                              +{registeredAccount.phone}
                            </strong>{' '}
                            ({getPackageById(registeredAccount.packageId).name} ·{' '}
                            TSh {getPackageById(registeredAccount.packageId).priceTsh.toLocaleString('en-US')}/=).{' '}
                            {isSpecialVideoBacked
                              ? 'Ombi lako la salio la video limewasilishwa kwa Admin ili kuthibitishwa (Approve) na litaonekana kwenye Withdraw History.'
                              : isCommissionBacked
                                ? 'Malipo yako yanatumwa kwenye namba yako ya simu.'
                                : 'Ombi lako lipo kwenye uhakiki wa kawaida wa mfumo kabla ya kutumwa.'}
                          </p>
                          {submittedBreakdown && (
                            <div className="mt-3 w-full rounded-2xl border border-[#D5E0F0] bg-[#F4F7FC] p-3.5 text-left text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-[#0A192F]">
                                  Utakachopokea (Mkononi)
                                </span>
                                <span className="font-mono text-sm font-extrabold text-emerald-700 tabular-nums">
                                  {formatTsh(submittedBreakdown.payoutAmount)}
                                </span>
                              </div>
                              <div className="mt-1.5 flex items-center justify-between text-amber-800">
                                <span>Transaction Fee (Kutoka salio)</span>
                                <span className="font-mono font-bold tabular-nums">
                                  + {formatTsh(submittedBreakdown.feeAmount)}
                                </span>
                              </div>
                              <div className="mt-2 flex items-center justify-between border-t border-[#D5E0F0] pt-2 text-slate-600">
                                <span>Jumla iliyokatwa kwenye salio</span>
                                <span className="font-mono font-bold text-[#0A192F] tabular-nums">
                                  {formatTsh(submittedBreakdown.totalDeducted)}
                                </span>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-red-700">
                            <AlertCircle className="size-3.5" aria-hidden="true" />
                            <span>Akaunti Haijawashwa · INACTIVE</span>
                          </div>
                          <h3 className="mt-2.5 font-display text-lg font-bold text-red-700">
                            Lipia Kwanza Ili Namba Yako Itambulike!
                          </h3>

                          <div className="mt-3 w-full rounded-2xl border-2 border-amber-300 bg-amber-50/90 p-3.5 text-left">
                            <div className="flex items-center justify-between gap-2 border-b border-amber-200/80 pb-2">
                              <span className="text-[11px] font-semibold text-amber-900">
                                Namba ya Kupokelea Pesa
                              </span>
                              <span className="font-mono text-xs font-extrabold text-[#0A192F]">
                                +{registeredAccount.phone}
                              </span>
                            </div>
                            <p className="mt-2.5 text-xs leading-relaxed text-amber-950">
                              Akaunti yako (<strong>@{registeredAccount.username}</strong>) bado iko{' '}
                              <strong className="text-red-700">Inactive (Haijawashwa)</strong>. Unapaswa
                              kulipia <strong>{getPackageById(registeredAccount.packageId).name}</strong>{' '}
                              (TSh {getPackageById(registeredAccount.packageId).priceTsh.toLocaleString('en-US')}/=)
                              ili malipo yako yasipotee na{' '}
                              <strong>
                                namba yako isomwe (itambulike) kwenye mfumo wetu wa malipo
                              </strong>{' '}
                              uweze kupokea pesa ulizokusanya kwa kuangalia video za matangazo.
                            </p>
                            {submittedBreakdown && (
                              <p className="mt-2 text-[11px] font-semibold text-amber-900">
                                Unachotoa (Utakachopokea): {formatTsh(submittedBreakdown.payoutAmount)} · Transaction Fee:{' '}
                                +{formatTsh(submittedBreakdown.feeAmount)} · Jumla kutoka salio:{' '}
                                {formatTsh(submittedBreakdown.totalDeducted)}
                              </p>
                            )}
                            <p className="mt-1.5 text-[11px] font-semibold text-emerald-800">
                              Salio lako ({formatTsh(balance)}) limehifadhiwa salama.
                            </p>
                          </div>
                        </>
                      )
                    ) : (
                      <>
                        <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-red-700">
                          <AlertCircle className="size-3.5" aria-hidden="true" />
                          <span>Akaunti Haijawashwa · INACTIVE</span>
                        </div>
                        <h3 className="mt-2.5 font-display text-lg font-bold text-red-700">
                          Fungua &amp; Lipia Ili Namba Yako Itambulike!
                        </h3>
                        <p className="mt-2 text-sm leading-relaxed text-slate-700">
                          Ili malipo yako yasipotee, fungua akaunti na ulipe package yako ili{' '}
                          <strong>namba yako ya kupokelea pesa isomwe kwenye mfumo wetu wa malipo</strong>{' '}
                          uweze kupokea pesa zako za video:
                        </p>

                        <div className="mt-3.5 grid w-full grid-cols-3 gap-2">
                          {[
                            { tier: 'Package 1', price: '20,000/=' },
                            { tier: 'Package 2', price: '30,000/=' },
                            { tier: 'Package 3', price: '50,000/=' },
                          ].map((pkg) => (
                            <div
                              key={pkg.tier}
                              className="rounded-xl border border-[#D5E0F0] bg-[#F4F7FC] px-2 py-2 text-center"
                            >
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                {pkg.tier}
                              </p>
                              <p className="mt-0.5 font-mono text-xs font-extrabold text-[#155EEF] tabular-nums">
                                {pkg.price}
                              </p>
                            </div>
                          ))}
                        </div>
                      </>
                    )}

                    <motion.button
                      whileTap={OS_TAP}
                      transition={OS_SPRING_CONTROL}
                      type="button"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const nextOrigin: ModalOriginPoint = {
                          x: Math.round(rect.left + rect.width / 2),
                          y: Math.round(rect.top + rect.height / 2),
                        };
                        onClose();
                        onOpenRegister(nextOrigin);
                      }}
                      className="transform-gpu mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#155EEF] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1049C5]"
                    >
                      <span>
                        {registeredAccount
                          ? isWithdrawalUnlocked
                            ? 'Angalia Akaunti Yako'
                            : 'Kamilisha Malipo Sasa'
                          : 'Fungua Account & Lipia'}
                      </span>
                      <ArrowUpRight className="size-4" aria-hidden="true" />
                    </motion.button>

                    <motion.button
                      whileTap={OS_TAP}
                      transition={OS_SPRING_CONTROL}
                      type="button"
                      onClick={onClose}
                      className="transform-gpu mt-2.5 flex min-h-11 w-full items-center justify-center rounded-2xl border border-[#D5E0F0] bg-white px-4 py-2.5 text-sm font-semibold text-[#0A192F] transition-colors hover:bg-[#F4F7FC]"
                    >
                      Rudi Nyuma
                    </motion.button>
                  </motion.div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

interface WithdrawHistoryModalProps {
  open: boolean;
  originPoint?: ModalOriginPoint | null;
  records: WithdrawRecord[];
  registeredAccount?: MemberProfile | null;
  onClose: () => void;
  onOpenRegister: (origin?: ModalOriginPoint | null) => void;
}

export function WithdrawHistoryModal({
  open,
  originPoint,
  records,
  registeredAccount,
  onClose,
  onOpenRegister,
}: WithdrawHistoryModalProps) {
  const { sheetRef, hasOrigin, initialDelta, exitDelta, closingPulseOrigin } = useOriginSheet(
    open,
    originPoint,
    { isBottomSheet: true, bottomPaddingPx: 12, estimatedMobileCenterRatio: 0.62 },
  );

  return (
    <>
      <OriginReturnPulse origin={closingPulseOrigin} />
      <AnimatePresence>
        {open && (
          <motion.div
            key="history-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.22, ease: OS_EASE } }}
            transition={{ duration: 0.24, ease: OS_EASE }}
            onClick={onClose}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[#061124]/78 p-3 sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-modal-title"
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
              className="transform-gpu will-change-transform max-h-[85vh] w-full max-w-md overflow-hidden rounded-[26px] border border-[#D5E0F0] bg-white text-[#0A192F] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#E5ECF6] px-5 py-4">
                <h2 id="history-modal-title" className="font-display text-lg font-bold">
                  Withdraw History
                </h2>
                <button
                  type="button"
                  onClick={onClose}
                  className="grid size-9 place-items-center rounded-full bg-[#EEF3FA] text-slate-600 transition active:scale-[0.975] hover:bg-[#DDE6F4] hover:text-[#0A192F]"
                  aria-label="Funga"
                >
                  <X className="size-4" />
                </button>
              </div>

              <div className="max-h-[70vh] overflow-y-auto p-5">
                {records.length === 0 ? (
                  <div className="py-10 text-center">
                    <Receipt className="mx-auto size-10 text-[#A7BDD9]" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium text-[#0A192F]">
                      Bado hujafanya muamala wowote wa kutoa pesa.
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Tazama video za wafanyabiashara ili kuongeza salio lako.
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {records.map((rec) => {
                      const breakdown = getWithdrawBreakdown(rec.amount, rec.fee, rec.netAmount);
                      return (
                        <li
                          key={rec.id}
                          className="rounded-2xl border border-[#D5E0F0] bg-[#F4F7FC] p-4"
                        >
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-2 font-display text-sm font-bold text-[#0A192F]">
                              <Receipt className="size-4 text-[#155EEF]" aria-hidden="true" />
                              <span>Risiti ya Muamala</span>
                            </span>
                            {rec.status === 'approved' ? (
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                <span>Approved</span>
                              </span>
                            ) : rec.status === 'cancelled' ? (
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700">
                                <X className="size-3.5" aria-hidden="true" />
                                <span>Imeghairiwa</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                                <Clock3 className="size-3.5" aria-hidden="true" />
                                <span>Pending</span>
                              </span>
                            )}
                          </div>

                          <dl className="mt-3 space-y-1.5 text-xs">
                            <div className="flex justify-between">
                              <dt className="text-slate-500">Namba ya muamala</dt>
                              <dd className="font-mono font-bold text-[#0A192F] tabular-nums">
                                {rec.id}
                              </dd>
                            </div>
                            <div className="flex justify-between">
                              <dt className="font-bold text-[#0A192F]">Unachopokea (Net)</dt>
                              <dd className="font-mono font-extrabold text-emerald-700 tabular-nums">
                                {formatTsh(breakdown.netAmount)}
                              </dd>
                            </div>
                            <div className="flex justify-between">
                              <dt className="text-slate-500">Transaction Fee (Makato)</dt>
                              <dd className="font-mono font-bold text-amber-800 tabular-nums">
                                + {formatTsh(breakdown.feeAmount)}
                              </dd>
                            </div>
                            <div className="flex justify-between border-t border-[#DCE5F4] pt-1.5">
                              <dt className="text-slate-600">Jumla iliyokatwa salio</dt>
                              <dd className="font-mono font-bold text-[#0A192F] tabular-nums">
                                {formatTsh(breakdown.grossAmount)}
                              </dd>
                            </div>
                            {rec.payoutSource === 'video_special' && (
                              <div className="flex justify-between">
                                <dt className="text-slate-500">Aina ya salio</dt>
                                <dd className="font-semibold text-[#155EEF]">
                                  Video (Special Access)
                                </dd>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <dt className="text-slate-500">Tarehe</dt>
                              <dd className="font-medium text-slate-700 tabular-nums">
                                {new Date(rec.date).toLocaleString('sw-TZ')}
                              </dd>
                            </div>
                            <div className="flex justify-between">
                              <dt className="text-slate-500">Hali</dt>
                              <dd
                                className={`font-bold ${
                                  rec.status === 'approved'
                                    ? 'text-emerald-700'
                                    : rec.status === 'cancelled'
                                      ? 'text-rose-700'
                                      : 'text-amber-700'
                                }`}
                              >
                                {rec.status === 'approved'
                                  ? 'Imekamilika'
                                  : rec.status === 'cancelled'
                                    ? 'Imeghairiwa (Salio Limerudishwa)'
                                    : 'Inasubiri (Pending)'}
                              </dd>
                            </div>
                          </dl>

                          {rec.status === 'pending' && (
                            <div className="mt-3 border-t border-[#D5E0F0] pt-2.5">
                              <p className="text-xs leading-relaxed text-slate-600">
                                {registeredAccount?.activationStatus === 'active'
                                  ? 'Ombi lako lipo kwenye uhakiki wa kawaida wa mfumo kabla ya kutumwa kwenye namba yako.'
                                  : registeredAccount
                                    ? 'Kamilisha malipo ya package yako kwenye akaunti ili kupokea pesa zako.'
                                    : 'Malipo yatakamilika baada ya kufungua account na kuweka namba yako ya kupokelea.'}
                              </p>
                              <button
                                type="button"
                                onClick={(e) => {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  onClose();
                                  onOpenRegister({
                                    x: Math.round(rect.left + rect.width / 2),
                                    y: Math.round(rect.top + rect.height / 2),
                                  });
                                }}
                                className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-[#155EEF] hover:underline"
                              >
                                <span>
                                  {registeredAccount?.activationStatus === 'active'
                                    ? 'Angalia akaunti yako'
                                    : registeredAccount
                                      ? 'Kamilisha malipo sasa'
                                      : 'Fungua account sasa'}
                                </span>
                                <ArrowUpRight className="size-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
