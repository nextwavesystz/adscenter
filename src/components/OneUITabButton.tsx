import { motion, useAnimationControls, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import type { MouseEvent, ReactNode } from 'react';
import { ONEUI_EASE, OS_SPRING_ELASTIC, triggerHapticTap } from '../utils/motion';

interface OneUITabButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  children: ReactNode;
  hapticMs?: number;
  swellScale?: number;
  pressScale?: number;
}

export function OneUITabButton({
  children,
  className = '',
  hapticMs = 7,
  swellScale = 1.058,
  pressScale = 0.915,
  onClick,
  ...rest
}: OneUITabButtonProps) {
  const controls = useAnimationControls();
  const prefersReducedMotion = useReducedMotion();

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    triggerHapticTap(hapticMs);

    if (!prefersReducedMotion) {
      void controls.start({
        scale: [pressScale, swellScale, 0.99, 1],
        transition: {
          duration: 0.44,
          times: [0, 0.36, 0.72, 1],
          ease: ONEUI_EASE,
        },
      });
    }

    onClick?.(event);
  };

  return (
    <motion.button
      animate={controls}
      whileTap={prefersReducedMotion ? undefined : { scale: pressScale }}
      transition={OS_SPRING_ELASTIC}
      onClick={handleClick}
      className={`transform-gpu relative will-change-transform ${className}`}
      {...rest}
    >
      {children}
    </motion.button>
  );
}
