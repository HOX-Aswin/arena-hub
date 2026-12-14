import type { InputState } from '@shared/protocol';

export interface DirectionalFlags {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

/**
 * Merges desktop keyboard state and mobile touch joystick/action state
 * into a single deterministic InputState stream without changing the wire protocol.
 */
export class UnifiedInputManager {
  private keyboard: DirectionalFlags = { up: false, down: false, left: false, right: false };
  private touch: DirectionalFlags = { up: false, down: false, left: false, right: false };
  private dashQueued = false;

  public handleKeyDown(code: string, isRepeat: boolean): boolean {
    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keyboard.up = true;
        return true;
      case 'KeyS':
      case 'ArrowDown':
        this.keyboard.down = true;
        return true;
      case 'KeyA':
      case 'ArrowLeft':
        this.keyboard.left = true;
        return true;
      case 'KeyD':
      case 'ArrowRight':
        this.keyboard.right = true;
        return true;
      case 'Space':
      case 'ShiftLeft':
      case 'ShiftRight':
        if (!isRepeat) {
          this.dashQueued = true;
        }
        return true;
      default:
        return false;
    }
  }

  public handleKeyUp(code: string): boolean {
    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keyboard.up = false;
        return true;
      case 'KeyS':
      case 'ArrowDown':
        this.keyboard.down = false;
        return true;
      case 'KeyA':
      case 'ArrowLeft':
        this.keyboard.left = false;
        return true;
      case 'KeyD':
      case 'ArrowRight':
        this.keyboard.right = false;
        return true;
      default:
        return false;
    }
  }

  public setTouchDirection(dir: DirectionalFlags): void {
    this.touch.up = dir.up;
    this.touch.down = dir.down;
    this.touch.left = dir.left;
    this.touch.right = dir.right;
  }

  public triggerDash(): void {
    this.dashQueued = true;
  }

  public clearQueuedDash(): void {
    this.dashQueued = false;
  }

  public consumeTickInput(): Omit<InputState, 'seq'> {
    const dash = this.dashQueued;
    this.dashQueued = false;
    return {
      up: this.keyboard.up || this.touch.up,
      down: this.keyboard.down || this.touch.down,
      left: this.keyboard.left || this.touch.left,
      right: this.keyboard.right || this.touch.right,
      dash,
    };
  }

  public reset(): void {
    this.keyboard = { up: false, down: false, left: false, right: false };
    this.touch = { up: false, down: false, left: false, right: false };
    this.dashQueued = false;
  }
}
