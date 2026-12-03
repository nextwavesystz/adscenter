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
