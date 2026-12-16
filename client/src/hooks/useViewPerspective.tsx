import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type ViewPerspective = '3d' | '2d';

const STORAGE_KEY = 'arena_hub_perspective';

export function detectWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl');
    if (!gl) return false;
    const loseExt = (gl as WebGLRenderingContext).getExtension?.('WEBGL_lose_context');
    loseExt?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function readStoredPerspective(): ViewPerspective {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === '2d' || raw === '3d') return raw;
  } catch {
    // Ignore storage access errors
  }
  return '3d';
}

interface ViewPerspectiveContextValue {
  /** User-selected preference ('3d' | '2d') */
  perspective: ViewPerspective;
  /** Effective perspective after checking WebGL availability */
  effectivePerspective: ViewPerspective;
  webglSupported: boolean;
  setPerspective: (next: ViewPerspective) => void;
  togglePerspective: () => void;
  reportWebGLFailure: () => void;
}

const ViewPerspectiveContext = createContext<ViewPerspectiveContextValue | null>(null);

export function ViewPerspectiveProvider({ children }: { children: ReactNode }) {
  const [perspective, setPerspectiveState] = useState<ViewPerspective>(() =>
    readStoredPerspective()
  );
  const [webglSupported, setWebglSupported] = useState<boolean>(() => detectWebGLSupport());

  useEffect(() => {
    setWebglSupported(detectWebGLSupport());
  }, []);

  const setPerspective = useCallback(
    (next: ViewPerspective) => {
      if (next === '3d' && !webglSupported) {
        setPerspectiveState('2d');
        return;
      }
      setPerspectiveState(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
    },
    [webglSupported]
  );

  const togglePerspective = useCallback(() => {
    setPerspective(perspective === '3d' ? '2d' : '3d');
  }, [perspective, setPerspective]);

  const reportWebGLFailure = useCallback(() => {
    setWebglSupported(false);
    setPerspectiveState('2d');
  }, []);

  const effectivePerspective: ViewPerspective =
    webglSupported && perspective === '3d' ? '3d' : '2d';

  return (
    <ViewPerspectiveContext.Provider
      value={{
        perspective,
        effectivePerspective,
        webglSupported,
        setPerspective,
        togglePerspective,
        reportWebGLFailure,
      }}
    >
      {children}
    </ViewPerspectiveContext.Provider>
  );
}

export function useViewPerspective(): ViewPerspectiveContextValue {
  const ctx = useContext(ViewPerspectiveContext);
  if (!ctx) {
    throw new Error('useViewPerspective must be used within ViewPerspectiveProvider');
  }
  return ctx;
}
