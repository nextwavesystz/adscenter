export const OS_EASE = [0.32, 0.72, 0, 1] as const;

/** Apple iOS UINavigationController / SwiftUI full-screen transition spring */
export const OS_SPRING_PAGE = {
  type: 'spring' as const,
  stiffness: 300,
  damping: 32,
  mass: 0.9,
};

/** Apple iOS UISheetPresentationController modal & sheet spring */
export const OS_SPRING_SHEET = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 35,
  mass: 0.88,
};

/** Flagship iOS 18 / One UI icon-to-window & close-to-origin spring */
export const OS_SPRING_ORIGIN = {
  type: 'spring' as const,
  stiffness: 410,
  damping: 37,
  mass: 0.8,
};

/** Apple iOS interactiveSpring for instant tactile tap & segmented pills */
export const OS_SPRING_CONTROL = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
  mass: 0.72,
};

/** Fluid iOS gentle card, list & drawer glide */
export const OS_SPRING_SOFT = {
  type: 'spring' as const,
  stiffness: 280,
  damping: 30,
  mass: 0.88,
};

/** Apple iOS Dynamic Island / Top Banner notification spring */
export const OS_SPRING_TOAST = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 33,
  mass: 0.82,
};

export const OS_TAP = { scale: 0.968, opacity: 0.92 };
export const OS_TAP_SUBTLE = { scale: 0.985, opacity: 0.95 };
export const OS_HOVER_LIFT = { y: -2, scale: 1.004 };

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

