export const OS_EASE = [0.32, 0.72, 0, 1] as const;
export const ONEUI_EASE = [0.22, 1, 0.36, 1] as const;

/** Samsung One UI / flagship smooth full-screen transition spring */
export const OS_SPRING_PAGE = {
  type: 'spring' as const,
  stiffness: 290,
  damping: 27,
  mass: 0.9,
};

/** Modal & sheet spring */
export const OS_SPRING_SHEET = {
  type: 'spring' as const,
  stiffness: 330,
  damping: 30,
  mass: 0.88,
};

/** Icon-to-window & close-to-origin spring */
export const OS_SPRING_ORIGIN = {
  type: 'spring' as const,
  stiffness: 390,
  damping: 32,
  mass: 0.82,
};

/** Samsung One UI 9.5 sliding tab indicator & segmented pill spring */
export const OS_SPRING_CONTROL = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 20,
  mass: 0.78,
};

/** Samsung One UI 9.5 plush elastic swell ("linavimba") spring */
export const OS_SPRING_ELASTIC = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 16,
  mass: 0.85,
};

/** Samsung One UI 9.5 fluid scroll-entrance & list glide spring */
export const OS_SPRING_SOFT = {
  type: 'spring' as const,
  stiffness: 250,
  damping: 21,
  mass: 0.88,
};

/** Top Banner notification spring */
export const OS_SPRING_TOAST = {
  type: 'spring' as const,
  stiffness: 330,
  damping: 22,
  mass: 0.82,
};

export const OS_TAP = { scale: 0.945 };
export const OS_TAP_SUBTLE = { scale: 0.968 };
export const OS_TAP_ELASTIC = { scale: 0.932 };
export const OS_HOVER_LIFT = { y: -3, scale: 1.012 };

export function triggerHapticTap(ms = 8): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore environments where vibration is blocked
    }
  }
}

export interface ModalOriginPoint {
  x: number;
  y: number;
}

export function captureOriginPoint(
  event?: { currentTarget?: EventTarget | null } | null,
): ModalOriginPoint | null {
  if (typeof window === 'undefined') return null;
  const el = event?.currentTarget;
  if (el && el instanceof Element) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
      };
    }
  }
  return null;
}

export function computeOriginDelta(
  origin: ModalOriginPoint | null | undefined,
  sheetRect?: { left: number; top: number; width: number; height: number } | null,
  isBottomSheet = true,
): { x: number; y: number } {
  if (typeof window === 'undefined' || !origin) {
    return { x: 0, y: isBottomSheet ? 32 : 18 };
  }
  const restX =
    sheetRect && sheetRect.width > 0
      ? sheetRect.left + sheetRect.width / 2
      : window.innerWidth / 2;
  const restY =
    sheetRect && sheetRect.height > 0
      ? sheetRect.top + sheetRect.height / 2
      : window.innerWidth < 640 && isBottomSheet
        ? window.innerHeight * 0.58
        : window.innerHeight * 0.5;
  return {
    x: Math.round(origin.x - restX),
    y: Math.round(origin.y - restY),
  };
}

