import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';

interface WebkitDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface LockableOrientation extends ScreenOrientation {
  lock?: (orientation: string) => Promise<void>;
}

export interface FullscreenControls {
  isFullscreen: boolean;
  isSupported: boolean;
  enterFullscreen: (lockLandscape?: boolean) => void;
  exitFullscreen: () => void;
  toggleFullscreen: (lockLandscape?: boolean) => void;
}

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as WebkitDocument;
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function checkFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  const root = document.documentElement as WebkitElement;
  return Boolean(
    document.fullscreenEnabled ||
      doc.webkitFullscreenEnabled ||
      root.requestFullscreen ||
      root.webkitRequestFullscreen
  );
}

function tryLockLandscape(): void {
  try {
    const orientation = window.screen?.orientation as LockableOrientation | undefined;
    const maybePromise = orientation?.lock?.('landscape');
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch(() => {
        // Unsupported on iOS Safari / desktop browsers — ignore safely
      });
    }
  } catch {
    // Ignore unsupported orientation lock errors
  }
}

function tryUnlockOrientation(): void {
  try {
    const orientation = window.screen?.orientation as LockableOrientation | undefined;
    orientation?.unlock?.();
  } catch {
    // Ignore unsupported orientation unlock errors
  }
}

export function useFullscreen(
  containerRef?: RefObject<HTMLElement | null>
): FullscreenControls {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(getFullscreenElement()));
  const [isSupported] = useState<boolean>(() => checkFullscreenSupported());

  useEffect(() => {
    const handleFullscreenChange = () => {
      const active = Boolean(getFullscreenElement());
      setIsFullscreen(active);
      if (!active) {
        tryUnlockOrientation();
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  const enterFullscreen = useCallback(
    (lockLandscape: boolean = true) => {
      const target = (containerRef?.current ?? document.documentElement) as WebkitElement;
      if (!target) return;

      try {
        if (!getFullscreenElement()) {
          if (typeof target.requestFullscreen === 'function') {
            const maybePromise = target.requestFullscreen();
            if (maybePromise && typeof maybePromise.catch === 'function') {
              maybePromise.catch(() => {});
            }
          } else if (typeof target.webkitRequestFullscreen === 'function') {
            const maybePromise = target.webkitRequestFullscreen();
            if (maybePromise && typeof maybePromise.catch === 'function') {
              maybePromise.catch(() => {});
            }
          }
        }
      } catch {
        // Fullscreen may be blocked if browser denies gesture or unsupported
      }

      if (lockLandscape) {
        tryLockLandscape();
      }
    },
    [containerRef]
  );

  const exitFullscreen = useCallback(() => {
    try {
      if (getFullscreenElement()) {
        const doc = document as WebkitDocument;
        if (typeof document.exitFullscreen === 'function') {
          const maybePromise = document.exitFullscreen();
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          const maybePromise = doc.webkitExitFullscreen();
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        }
      }
    } catch {
      // Ignore exit errors
    } finally {
      tryUnlockOrientation();
    }
  }, []);

  const toggleFullscreen = useCallback(
    (lockLandscape: boolean = true) => {
      if (getFullscreenElement()) {
        exitFullscreen();
      } else {
        enterFullscreen(lockLandscape);
      }
    },
    [enterFullscreen, exitFullscreen]
  );

  return useMemo(
    () => ({
      isFullscreen,
      isSupported,
      enterFullscreen,
      exitFullscreen,
      toggleFullscreen,
    }),
    [isFullscreen, isSupported, enterFullscreen, exitFullscreen, toggleFullscreen]
  );
}
