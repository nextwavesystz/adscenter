import { AlertCircle, ArrowUpRight, CheckCircle2, Clock3, Loader2, Receipt, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { formatTsh } from '../constants/config';
import { getPackageById } from '../constants/packages';
import type { WithdrawRecord } from '../hooks/useWallet';
import type { MemberProfile } from '../hooks/useMemberSession';
import {
  OS_EASE,
  OS_SPRING_CONTROL,
  OS_SPRING_SHEET,
  OS_SPRING_SOFT,
  OS_TAP,
  OS_TAP_SUBTLE,
} from '../utils/motion';

interface WithdrawModalProps {
  open: boolean;
  balance: number;
  withdrawableCommission?: number;
  registeredAccount?: MemberProfile | null;
  onClose: () => void;
  onRecordAttempt: (amount: number) => void;
  onOpenRegister: () => void;
}

export function WithdrawModal({
  open,
  balance,
  withdrawableCommission = 0,
  registeredAccount,
  onClose,
  onRecordAttempt,
  onOpenRegister,
}: WithdrawModalProps) {
  const [step, setStep] = useState<'input' | 'processing' | 'warning'>('input');
  const [amountInput, setAmountInput] = useState('');
  const [submittedAmount, setSubmittedAmount] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setStep('input');
      setAmountInput(balance > 0 ? String(balance) : '');
      setSubmittedAmount(0);
    }
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [open, balance]);

  const numericAmount = Number(amountInput);
  const canSubmit = Number.isFinite(numericAmount) && numericAmount > 0;
  const isCommissionBacked =
    registeredAccount?.activationStatus === 'active' &&
    submittedAmount > 0 &&
    withdrawableCommission >= submittedAmount;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmittedAmount(numericAmount);
    onRecordAttempt(numericAmount);
    setStep('processing');
    timerRef.current = window.setTimeout(() => {
      setStep('warning');
    }, 3200);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: OS_EASE }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#061124]/70 p-3 backdrop-blur-md sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="withdraw-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 26, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={OS_SPRING_SHEET}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-[26px] border border-[#D5E0F0] bg-white text-[#0A192F] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E5ECF6] px-5 py-4">
              <h2 id="withdraw-modal-title" className="font-display text-lg font-bold">
                Toa Pesa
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

            <div className="p-5">
              {step === 'input' && (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="flex items-center justify-between rounded-2xl border border-[#D5E0F0] bg-[#F4F7FC] px-4 py-3">
                    <span className="text-xs font-medium text-slate-600">Salio ulilonalo</span>
                    <span className="font-mono text-base font-bold text-[#155EEF] tabular-nums">
                      {formatTsh(balance)}
                    </span>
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
                        min={1}
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        placeholder="0"
                        className="w-full min-w-0 bg-transparent text-right font-mono text-3xl font-bold tracking-tight text-[#0A192F] outline-none tabular-nums placeholder:text-slate-300"
                        autoFocus
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {[10000, 25000, 50000].map((preset) => (
                      <motion.button
                        whileTap={OS_TAP_SUBTLE}
                        transition={OS_SPRING_CONTROL}
                        key={preset}
                        type="button"
                        onClick={() => setAmountInput(String(preset))}
                        className="transform-gpu rounded-xl border border-[#D5E0F0] bg-[#F4F7FC] py-2 font-mono text-xs font-semibold text-[#0A192F] transition-colors hover:border-[#9AB3DA] hover:bg-[#E7EEF9] tabular-nums"
                      >
                        {(preset / 1000).toFixed(0)}k
                      </motion.button>
                    ))}
                    <motion.button
                      whileTap={OS_TAP_SUBTLE}
                      transition={OS_SPRING_CONTROL}
                      type="button"
                      disabled={balance <= 0}
                      onClick={() => setAmountInput(String(balance))}
                      className="transform-gpu rounded-xl border border-[#D5E0F0] bg-[#F4F7FC] py-2 text-xs font-semibold text-[#0A192F] transition-colors hover:border-[#9AB3DA] hover:bg-[#E7EEF9] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Zote
                    </motion.button>
                  </div>

                  <motion.button
                    whileTap={OS_TAP}
                    transition={OS_SPRING_CONTROL}
                    type="submit"
                    disabled={!canSubmit}
                    className="transform-gpu flex min-h-12 w-full items-center justify-center rounded-2xl bg-[#155EEF] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1049C5] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Toa Pesa Sasa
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
                    Inachakata malipo yako...
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Tafadhali subiri kidogo, tunakagua namba yako ya kupokelea malipo.
                  </p>
                </motion.div>
              )}

              {step === 'warning' && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={OS_SPRING_SOFT}
                  className="flex flex-col items-center py-3 text-center"
                >
                  <div
                    className={`grid size-14 place-items-center rounded-full ${
                      isCommissionBacked
                        ? 'bg-emerald-100 text-emerald-600'
                        : registeredAccount
                          ? 'bg-blue-100 text-[#155EEF]'
                          : 'bg-red-100 text-red-600'
                    }`}
                  >
                    {isCommissionBacked ? (
                      <CheckCircle2 className="size-8" aria-hidden="true" />
                    ) : registeredAccount ? (
                      <Clock3 className="size-8" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="size-8" aria-hidden="true" />
                    )}
                  </div>
                  {registeredAccount ? (
                    <>
                      <h3 className="mt-4 font-display text-lg font-bold text-[#0A192F]">
                        {registeredAccount.activationStatus === 'active'
                          ? isCommissionBacked
                            ? 'Ombi la Malipo Limepokelewa!'
                            : 'Ombi Limewasilishwa Kwa Ukaguzi'
                          : 'Kamilisha Malipo ya Kuwasha Akaunti'}
                      </h3>
                      <p className="mt-2 text-sm leading-relaxed text-slate-700">
                        Namba iliyosajiliwa:{' '}
                        <strong className="font-mono text-[#0A192F]">
                          +{registeredAccount.phone}
                        </strong>{' '}
                        ({getPackageById(registeredAccount.packageId).name} ·{' '}
                        TSh {getPackageById(registeredAccount.packageId).priceTsh.toLocaleString('en-US')}/=).{' '}
                        {registeredAccount.activationStatus === 'active'
                          ? isCommissionBacked
                            ? 'Malipo yako yanatumwa kwenye namba yako ya simu.'
                            : 'Ombi lako lipo kwenye uhakiki wa kawaida wa mfumo kabla ya kutumwa.'
                          : 'Kamilisha malipo ya package yako ili kupokea pesa zako.'}
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="mt-4 font-display text-lg font-bold text-red-700">
                        Jisajili kuweka namba ya malipo!
                      </h3>
                      <p className="mt-2 text-sm leading-relaxed text-slate-700">
                        Ili malipo yako yasipotee, unapaswa kufungua account na kuweka namba yako ya
                        simu ambayo itatumika kupokea pesa, kisha uchague package moja kati ya tatu:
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
                    onClick={() => {
                      onClose();
                      onOpenRegister();
                    }}
                    className="transform-gpu mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#155EEF] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1049C5]"
                  >
                    <span>
                      {registeredAccount
                        ? registeredAccount.activationStatus === 'active'
                          ? 'Angalia Akaunti Yako'
                          : 'Kamilisha Malipo / Chagua Package'
                        : 'Fungua Account Sasa'}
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
  );
}

interface WithdrawHistoryModalProps {
  open: boolean;
  records: WithdrawRecord[];
  registeredAccount?: MemberProfile | null;
  onClose: () => void;
  onOpenRegister: () => void;
}

export function WithdrawHistoryModal({
  open,
  records,
  registeredAccount,
  onClose,
  onOpenRegister,
}: WithdrawHistoryModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: OS_EASE }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#061124]/70 p-3 backdrop-blur-md sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, y: 26, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={OS_SPRING_SHEET}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-full max-w-md overflow-hidden rounded-[26px] border border-[#D5E0F0] bg-white text-[#0A192F] shadow-2xl"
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
                  {records.map((rec) => (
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
                          <dt className="text-slate-500">Kiasi</dt>
                          <dd className="font-mono font-bold text-[#0A192F] tabular-nums">
                            {formatTsh(rec.amount)}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-slate-500">Tarehe</dt>
                          <dd className="font-medium text-slate-700 tabular-nums">
                            {new Date(rec.date).toLocaleString('sw-TZ')}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-slate-500">Hali</dt>
                          <dd className="font-bold text-amber-700">
                            {rec.status === 'approved' ? 'Imekamilika' : 'Inasubiri (Pending)'}
                          </dd>
                        </div>
                      </dl>

                      {rec.status !== 'approved' && (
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
                            onClick={() => {
                              onClose();
                              onOpenRegister();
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
                  ))}
                </ul>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
