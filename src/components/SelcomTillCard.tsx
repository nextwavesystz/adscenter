import { Check, Copy, Receipt } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import {
  SELCOM_BUSINESS_NAME,
  SELCOM_LIPA_NAMBA,
  TILL_NETWORK_PROCEDURES,
  type TillNetworkId,
} from '../constants/lipaNamba';
import { OS_SPRING_CONTROL, OS_SPRING_SOFT, OS_TAP, OS_TAP_SUBTLE } from '../utils/motion';
import { NetworkBrandLogo } from './NetworkBrandLogo';

interface SelcomTillCardProps {
  amountTsh: number;
  memberPhoneFormatted: string;
  selectedNetwork: TillNetworkId;
  onSelectNetwork: (network: TillNetworkId) => void;
  highlightedNetwork?: TillNetworkId | null;
  referenceValue: string;
  onReferenceChange: (value: string) => void;
}

export function SelcomTillCard({
  amountTsh,
  memberPhoneFormatted,
  selectedNetwork,
  onSelectNetwork,
  highlightedNetwork = null,
  referenceValue,
  onReferenceChange,
}: SelcomTillCardProps) {
  const [copiedTill, setCopiedTill] = useState(false);

  const activeProcedure =
    TILL_NETWORK_PROCEDURES.find((n) => n.id === selectedNetwork) ?? TILL_NETWORK_PROCEDURES[0];
  const steps = activeProcedure.steps(amountTsh);

  const handleCopyTill = async () => {
    try {
      await navigator.clipboard.writeText(SELCOM_LIPA_NAMBA);
      setCopiedTill(true);
      window.setTimeout(() => setCopiedTill(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="space-y-3">
      {/* Realistic Selcom LIPA Merchant Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <NetworkBrandLogo network="selcom" variant="badge" className="h-9 w-[86px] rounded-xl px-2 py-1.5" />
          <div className="min-w-0">
            <p className="font-mono text-base font-extrabold leading-tight tracking-wide text-[#0A192F] tabular-nums">
              {SELCOM_LIPA_NAMBA}
            </p>
            <p className="truncate text-[11px] font-bold text-[#155EEF]">
              {SELCOM_BUSINESS_NAME} · TSh {amountTsh.toLocaleString('en-US')}/=
            </p>
          </div>
        </div>

        <motion.button
          whileTap={OS_TAP}
          transition={OS_SPRING_CONTROL}
          type="button"
          onClick={() => void handleCopyTill()}
          className="transform-gpu inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#F2F5FA] px-3 text-xs font-bold text-[#0A192F] transition-colors hover:bg-[#E4ECF8]"
        >
          {copiedTill ? (
            <>
              <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
              <span className="text-emerald-700">Imenakiliwa</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5 text-[#155EEF]" aria-hidden="true" />
              <span>Nakili</span>
            </>
          )}
        </motion.button>
      </div>

      {/* 4 Centered Branded Tanzanian Network Selector Tiles */}
      <div>
        <div
          role="tablist"
          aria-label="Chagua mtandao wa kulipia"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {TILL_NETWORK_PROCEDURES.map((net) => {
            const isSelected = net.id === selectedNetwork;
            const isVoiceHighlighted = highlightedNetwork === net.id;
            return (
              <motion.button
                key={net.id}
                whileTap={OS_TAP_SUBTLE}
                transition={OS_SPRING_CONTROL}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={net.label}
                onClick={() => onSelectNetwork(net.id)}
                className={`transform-gpu relative flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl p-1.5 transition-[background-color,box-shadow,color] ${
                  isVoiceHighlighted
                    ? 'z-10 scale-[1.03] bg-white text-[#0A192F] ring-2 ring-[#155EEF] shadow-[0_8px_22px_rgba(21,94,239,0.28)]'
                    : isSelected
                      ? net.activeTabClass
                      : 'bg-[#F6F8FC] text-slate-600 ring-1 ring-slate-200/80 hover:bg-white hover:text-[#0A192F]'
                }`}
              >
                {isVoiceHighlighted && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#155EEF] px-1.5 py-0.5 text-[9px] font-extrabold text-white shadow-xs">
                    Bonyeza Hapa
                  </span>
                )}
                <NetworkBrandLogo network={net.id} variant="tile" className="h-8 w-full px-1 py-1" />
                <span className="max-w-full truncate font-mono text-[10px] font-bold leading-none text-slate-600">
                  {net.ussd}
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* Selected Network Compact Instructions Strip */}
        <motion.div
          key={activeProcedure.id}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={OS_SPRING_SOFT}
          className={`mt-2.5 rounded-2xl bg-[#F9FBFE] p-3 ${activeProcedure.ringClass}`}
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-slate-200/60 pb-1.5">
            <div className="flex items-center gap-2">
              <NetworkBrandLogo network={activeProcedure.id} variant="badge" className="h-6 w-14 px-1.5 py-0.5" />
              <span className="text-xs font-extrabold text-[#0A192F]">
                {activeProcedure.label}
              </span>
            </div>
            <span className="font-mono text-xs font-extrabold text-[#155EEF] tabular-nums">
              {activeProcedure.ussd}
            </span>
          </div>

          <ol className="grid grid-cols-1 gap-x-2 gap-y-1 sm:grid-cols-2">
            {steps.map((stepText, idx) => (
              <li
                key={idx}
                className="flex items-start gap-1.5 text-[11px] leading-snug text-slate-700"
              >
                <span
                  className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full font-mono text-[10px] font-bold ${activeProcedure.stepDotClass}`}
                >
                  {idx + 1}
                </span>
                <span>{stepText}</span>
              </li>
            ))}
          </ol>
        </motion.div>
      </div>

      {/* Confirmation Reference Input */}
      <div className="space-y-1 border-t border-slate-100 pt-2.5">
        <label
          htmlFor="till-ref-input"
          className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-600"
        >
          <span className="inline-flex items-center gap-1 text-[#0A192F]">
            <Receipt className="size-3.5 text-[#155EEF]" aria-hidden="true" />
            Jina au Namba ya Simu Iliyolipia
          </span>
          <span className="font-normal text-slate-400">Hiari ({memberPhoneFormatted})</span>
        </label>
        <input
          id="till-ref-input"
          type="text"
          maxLength={120}
          value={referenceValue}
          onChange={(e) => onReferenceChange(e.target.value)}
          placeholder="Jina au 07XXXXXXXX"
          className="min-h-10 w-full rounded-xl border border-[#DCE5F4] bg-[#F8FAFD] px-3 text-xs font-semibold text-[#0A192F] outline-none transition focus:border-[#155EEF] focus:bg-white"
        />
      </div>
    </div>
  );
}
