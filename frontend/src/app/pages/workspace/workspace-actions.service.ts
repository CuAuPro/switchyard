import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';

export type Confirmation = {
  title: string;
  description: string;
  label: string;
  run: () => Promise<void>;
  danger?: boolean;
};

export function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Try again.';
}

/** Feedback and confirmation state shared only within the signed-in workspace. */
@Injectable()
export class WorkspaceActions {
  private readonly auth = inject(AuthService);
  readonly canOperate = computed(() =>
    ['admin', 'operator'].includes(this.auth.role() ?? 'viewer'),
  );
  readonly busy = signal(false);
  readonly error = signal('');
  readonly feedback = signal('');
  readonly confirmation = signal<Confirmation | null>(null);

  constructor() {
    effect((onCleanup) => {
      if (!this.error() && !this.feedback()) return;
      const timer = setTimeout(() => {
        this.error.set('');
        this.feedback.set('');
      }, 5000);
      onCleanup(() => clearTimeout(timer));
    });
  }

  async run(action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.feedback.set('');
    try {
      await action();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async confirm() {
    const confirmation = this.confirmation();
    this.confirmation.set(null);
    if (confirmation) await this.run(confirmation.run);
  }
}
