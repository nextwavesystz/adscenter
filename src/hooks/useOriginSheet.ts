import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModalOriginPoint } from '../utils/motion';

interface UseOriginSheetOptions {
  isBottomSheet?: boolean;
  bottomPaddingPx?: number;
  estimatedMobileCenterRatio?: number;
}

function estimateDelta(
  origin: ModalOriginPoint | null | undefined,
  isBottomSheet: boolean,
  bottomPaddingPx: number,
  estimatedMobileCenterRatio: number,
): { x: number; y: number } {
  if (typeof window === 'undefined' || !origin) {
    return { x: 0, y: isBottomSheet ? 28 : 16 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const restX = vw / 2;
  const restY =
    vw < 640 && isBottomSheet
      ? vh * estimatedMobileCenterRatio - bottomPaddingPx / 2
      : vh * 0.5;
  return {
    x: Math.round(origin.x - restX),
    y: Math.round(origin.y - restY),
  };
}

export function useOriginSheet(
  open: boolean,
  origin: ModalOriginPoint | null | undefined,
  options: UseOriginSheetOptions = {},
) {
  const {
    isBottomSheet = true,
    bottomPaddingPx = 0,
    estimatedMobileCenterRatio = 0.56,
  } = options;

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const activeOriginRef = useRef<ModalOriginPoint | null>(origin ?? null);
  if (open && origin) {
    activeOriginRef.current = origin;
  }

  const effectiveOrigin = open ? (origin ?? activeOriginRef.current) : activeOriginRef.current;

  const [measuredDelta, setMeasuredDelta] = useState<{ x: number; y: number }>(() =>
    estimateDelta(effectiveOrigin, isBottomSheet, bottomPaddingPx, estimatedMobileCenterRatio),
  );

  // Also show a brief landing pulse ring right at the origin coordinate upon close
  const [closingPulseOrigin, setClosingPulseOrigin] = useState<ModalOriginPoint | null>(null);
  const wasOpenRef = useRef(open);

  useEffect(() => {
    if (wasOpenRef.current && !open && activeOriginRef.current) {
      const target = activeOriginRef.current;
      const showTimer = window.setTimeout(() => {
        setClosingPulseOrigin(target);
      }, 140);
      const hideTimer = window.setTimeout(() => {
        setClosingPulseOrigin(null);
      }, 520);
      wasOpenRef.current = open;
      return () => {
        window.clearTimeout(showTimer);
        window.clearTimeout(hideTimer);
      };
    }
    if (open) {
      setClosingPulseOrigin(null);
    }
    wasOpenRef.current = open;
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const pt = origin ?? activeOriginRef.current;
    const el = sheetRef.current;
    if (!pt || typeof window === 'undefined') {
      const fallback = estimateDelta(
        null,
        isBottomSheet,
        bottomPaddingPx,
        estimatedMobileCenterRatio,
      );
      setMeasuredDelta((prev) =>
        prev.x === fallback.x && prev.y === fallback.y ? prev : fallback,
      );
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const height = el?.offsetHeight || vh * 0.68;
    const restX = vw / 2;
    const restY =
      vw < 640 && isBottomSheet ? vh - bottomPaddingPx - height / 2 : vh * 0.5;
    const nextX = Math.round(pt.x - restX);
    const nextY = Math.round(pt.y - restY);

    setMeasuredDelta((prev) =>
      prev.x === nextX && prev.y === nextY ? prev : { x: nextX, y: nextY },
    );
  }, [open, origin, isBottomSheet, bottomPaddingPx, estimatedMobileCenterRatio]);

  const initialDelta = open
    ? estimateDelta(
        effectiveOrigin,
        isBottomSheet,
        bottomPaddingPx,
        estimatedMobileCenterRatio,
      )
    : measuredDelta;

  return {
    sheetRef,
    hasOrigin: Boolean(effectiveOrigin),
    initialDelta,
    exitDelta: measuredDelta,
    closingPulseOrigin,
  };
}
