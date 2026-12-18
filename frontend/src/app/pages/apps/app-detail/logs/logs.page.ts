import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  ApiService,
  ContainerLogRecord,
} from '../../../../core/services/api.service';
import { slotLabel } from '../../../workspace/app-display';
import { errorMessage } from '../../../workspace/workspace-actions.service';
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-logs',
  imports: [FormsModule, DatePipe],
  templateUrl: './logs.page.html',
  styleUrl: './logs.page.scss',
})
export class AppLogsPageComponent {
  readonly app = inject(AppDetailState);
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  readonly service = this.app.service;
  readonly slotLabel = slotLabel;
  readonly lines = signal<ContainerLogRecord[]>([]);
  readonly logState = signal('Idle');
  readonly logError = signal('');
  readonly logSearch = signal('');
  readonly logComponent = signal('');
  readonly logSlot = signal('');
  readonly logTail = signal(100);
  readonly logComponents = computed(() =>
    [...new Set(this.lines().map((line) => line.app))].sort(),
  );
  readonly visibleLines = computed(() =>
    this.lines().filter(
      (line) =>
        (!this.logComponent() || line.app === this.logComponent()) &&
        `${line.app} ${line.message}`
          .toLowerCase()
          .includes(this.logSearch().trim().toLowerCase()),
    ),
  );
  private logAbort?: AbortController;
  @ViewChild('logOutput') private logOutput?: ElementRef<HTMLDivElement>;
  private openedId = '';
  constructor() {
    effect(() => {
      const app = this.service();
      if (app && app.id !== this.openedId) {
        this.openedId = app.id;
        const selected = this.route.snapshot.queryParamMap.get('slot');
        untracked(() =>
          this.selectLogSlot(
            app.environments.find((slot) => slot.label === selected)?.label ??
              app.environments.find((slot) => slot.isActive)?.label ??
              app.environments[0]?.label ??
              '',
          ),
        );
      }
    });
    inject(DestroyRef).onDestroy(() => this.closeLogStream());
  }
  selectLogSlot(label: string) {
    this.logSlot.set(label);
    this.lines.set([]);
    this.logComponent.set('');
    this.followLogs();
  }

  closeLogStream() {
    this.logAbort?.abort();
    this.logAbort = undefined;
  }

  pauseLogs() {
    this.closeLogStream();
    this.logState.set('Paused');
  }

  followLogs() {
    this.closeLogStream();
    const label = this.logSlot();
    if (!label) return;
    const controller = new AbortController();
    this.logAbort = controller;
    this.logState.set('Connecting');
    this.logError.set('');
    const path =
      this.app.path() +
      '/environments/' +
      encodeURIComponent(label) +
      '/logs?tail=' +
      this.logTail();
    void this.api
      .streamLogs(path, controller.signal, (line) => {
        if (controller.signal.aborted) return;
        this.logState.set('Following');
        const output = this.logOutput?.nativeElement;
        const followsTail =
          output &&
          output.scrollHeight - output.scrollTop - output.clientHeight < 48;
        this.lines.update((items) =>
          items.some(
            (item) =>
              item.timestamp === line.timestamp &&
              item.app === line.app &&
              item.message === line.message,
          )
            ? items
            : [...items, line].slice(-1500),
        );
        if (followsTail)
          requestAnimationFrame(() => {
            output.scrollTop = output.scrollHeight;
          });
        if (line.error) this.logError.set(line.message);
      })
      .then(() => {
        if (!controller.signal.aborted) this.logState.set('Disconnected');
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          this.logState.set('Disconnected');
          this.logError.set(errorMessage(error));
        }
      });
  }

  private logText() {
    return this.visibleLines()
      .map((line) => `[${line.timestamp}] [${line.app}] ${line.message}`)
      .join('\n');
  }

  async copyLogs() {
    await this.app.actions.run(async () => {
      await navigator.clipboard.writeText(this.logText());
      this.app.actions.feedback.set('Logs copied.');
    });
  }

  downloadLogs() {
    const url = URL.createObjectURL(
      new Blob([this.logText()], { type: 'text/plain' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${this.service()?.name}-${this.logSlot()}.log`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
