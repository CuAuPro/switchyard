import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { auditTime } from 'rxjs';
import { RealtimeService } from '../../core/services/realtime.service';
import { WorkspaceActions, errorMessage } from './workspace-actions.service';

/** Page-scoped loading, retry, and refresh lifecycle. */
@Injectable()
export class PageLoader {
  private readonly destroy = inject(DestroyRef);
  private readonly realtime = inject(RealtimeService);
  private readonly actions = inject(WorkspaceActions);
  readonly loading = signal(true);
  readonly stale = signal(false);
  private request = 0;
  private load?: () => Promise<unknown>;
  private apply?: (value: unknown) => void;

  watch<T>(
    load: () => Promise<T>,
    apply: (value: T) => void,
    options: { events?: boolean; poll?: () => boolean } = {},
  ) {
    this.load = load;
    this.apply = (value) => apply(value as T);
    if (options.events !== false) {
      this.realtime.events$
        .pipe(auditTime(350), takeUntilDestroyed(this.destroy))
        .subscribe(() => {
          void this.refresh();
        });
    }
    const timer = setInterval(() => {
      if (
        !document.hidden &&
        (options.poll?.() ?? this.realtime.state() !== 'live')
      )
        void this.refresh();
    }, 5000);
    const online = () => {
      void this.refresh();
    };
    const offline = () => this.stale.set(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    this.destroy.onDestroy(() => {
      this.request++;
      clearInterval(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    });
  }

  async refresh() {
    if (!this.load) return;
    const current = ++this.request;
    try {
      const value = await this.load();
      if (current !== this.request) return;
      this.apply?.(value);
      this.stale.set(false);
    } catch (error) {
      if (current === this.request) {
        this.stale.set(true);
        this.actions.error.set(errorMessage(error));
      }
    } finally {
      if (current === this.request) this.loading.set(false);
    }
  }
}
