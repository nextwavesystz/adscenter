import { AnimatePresence, motion } from 'motion/react';
import { OS_EASE, type ModalOriginPoint } from '../utils/motion';

export function OriginReturnPulse({ origin }: { origin: ModalOriginPoint | null }) {
  return (
    <AnimatePresence>
      {origin && (
        <motion.span
          key={`${origin.x}-${origin.y}`}
          aria-hidden="true"
          initial={{ opacity: 0.72, scale: 1.55 }}
          animate={{ opacity: 0, scale: 0.72 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.34, ease: OS_EASE }}
          style={{ left: origin.x - 22, top: origin.y - 22 }}
          className="pointer-events-none fixed z-[90] size-11 rounded-full border-2 border-sky-400/85 bg-sky-400/18 shadow-[0_0_24px_rgba(56,189,248,0.45)] transform-gpu"
        />
      )}
    </AnimatePresence>
  );
}
