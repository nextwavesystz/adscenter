import { motion, useAnimationControls, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import type { MouseEvent, ReactNode } from 'react';
import { ONEUI_EASE, OS_SPRING_ELASTIC, triggerHapticTap } from '../utils/motion';

interface LiveSpringCardProps extends Omit<HTMLMotionProps<'div'>, 'children'> {
  as?: 'div' | 'article';
  children: ReactNode;
  jiggleIntensity?: 'soft' | 'playful';
  skipNestedInteractive?: boolean;
}

export function LiveSpringCard({
  as = 'div',
  children,
  className = '',
  jiggleIntensity = 'playful',
  skipNestedInteractive = true,
  onClick,
  ...rest
}: LiveSpringCardProps) {
  const controls = useAnimationControls();
  const prefersReducedMotion = useReducedMotion();

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
      return;
    }
    if (skipNestedInteractive && event.target instanceof Element) {
      const nestedInteractive = event.target.closest('button, a, input, select, textarea');
      if (nestedInteractive && nestedInteractive !== event.currentTarget) {
        onClick?.(event);
        return;
      }
    }

    triggerHapticTap(8);

    if (!prefersReducedMotion) {
      // Samsung One UI 9.5 plush cushion-in -> noticeable swell-out ("linavimba") -> silky settle
      const pressScale = jiggleIntensity === 'playful' ? 0.942 : 0.958;
      const swellScale = jiggleIntensity === 'playful' ? 1.036 : 1.024;
      void controls.start({
        scale: [pressScale, swellScale, 0.992, 1],
        transition: {
          duration: 0.48,
          times: [0, 0.38, 0.74, 1],
          ease: ONEUI_EASE,
        },
      });
    }

    onClick?.(event);
  };

  const Component = as === 'article' ? motion.article : motion.div;
  const pressInScale = jiggleIntensity === 'playful' ? 0.946 : 0.962;

  return (
    <Component
      animate={controls}
      whileTap={prefersReducedMotion ? undefined : { scale: pressInScale }}
      transition={OS_SPRING_ELASTIC}
      onClick={handleClick}
      className={`transform-gpu relative cursor-pointer will-change-transform ${className}`}
      {...(rest as Record<string, unknown>)}
    >
      {children}
    </Component>
  );
}
