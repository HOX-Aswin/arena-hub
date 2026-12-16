import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useViewPerspective } from '../hooks/useViewPerspective';

interface PerspectiveStageProps {
  render2D: () => ReactNode;
  render3D: () => ReactNode;
  overlay?: ReactNode;
  className?: string;
}

interface BoundaryProps {
  onFail: () => void;
  fallback: () => ReactNode;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

class WebGLSafetyBoundary extends Component<BoundaryProps, BoundaryState> {
  public state: BoundaryState = { failed: false };

  public static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  public componentDidCatch(_err: Error, _info: ErrorInfo): void {
    this.props.onFail();
  }

  public render(): ReactNode {
    if (this.state.failed) {
      return this.props.fallback();
    }
    return this.props.children;
  }
}

/**
 * Dual-renderer wrapper mounting either the Semi-3D Three.js stage or
 * classic 2D Canvas/SVG stage while preserving shared controls & server sync.
 */
export function PerspectiveStage({
  render2D,
  render3D,
  overlay,
  className = 'relative h-full w-full overflow-hidden',
}: PerspectiveStageProps) {
  const { effectivePerspective, reportWebGLFailure } = useViewPerspective();

  return (
    <div className={className}>
      {effectivePerspective === '3d' ? (
        <WebGLSafetyBoundary onFail={reportWebGLFailure} fallback={render2D}>
          {render3D()}
        </WebGLSafetyBoundary>
      ) : (
        render2D()
      )}
      {overlay}
    </div>
  );
}
