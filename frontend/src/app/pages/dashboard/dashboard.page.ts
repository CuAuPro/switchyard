import { DatePipe, DecimalPipe, TitleCasePipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { auditTime } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { ApiService, ContainerLogRecord } from '../../core/services/api.service';
import { RealtimeService } from '../../core/services/realtime.service';
import { ReleaseDraftsService } from '../../core/services/release-drafts.service';
import { ThemeService } from '../../core/services/theme.service';
import { HealthCheckMode, RuntimeKind, Service, ServiceEnvironment } from '../../core/models/service.model';
import type { SystemStats } from '../../rest-api';
import type { ResourceMetrics, Resources } from '../../core/models/resources.model';
import { ResourceTrendComponent } from '../../shared/components/resource-trend/resource-trend.component';

type Screen = 'apps' | 'new' | 'app' | 'system';
type Tab = 'overview' | 'history' | 'logs' | 'settings';
type Review = { name: string; routes: { live: string; preview: string }[] };
type Confirmation = {
  title: string; description: string; label: string;
  run: () => Promise<void>; danger?: boolean;
};

@Component({
  selector: 'app-dashboard',
  imports: [DatePipe, DecimalPipe, TitleCasePipe, FormsModule, RouterLink, RouterLinkActive, ResourceTrendComponent],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
})
export class DashboardPageComponent implements OnInit {
  readonly auth = inject(AuthService);
  readonly realtime = inject(RealtimeService);
  readonly theme = inject(ThemeService);
  private api = inject(ApiService);
  private releaseDrafts = inject(ReleaseDraftsService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroy = inject(DestroyRef);
  @ViewChild('releaseDialog') private releaseDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private dialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('logOutput') private logOutput?: ElementRef<HTMLDivElement>;

  screen: Screen = this.route.snapshot.data['screen'] ?? 'apps';
  readonly tab = signal<Tab>('overview');
  readonly apps = signal<Service[]>([]);
  readonly service = signal<Service | null>(null);
  readonly stats = signal<SystemStats | null>(null);
  readonly resources = signal<ResourceMetrics | null>(null);
  readonly resourcesError = signal('');
  private resourcesLoading = false;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly feedback = signal('');
  readonly stale = signal(false);
  readonly query = signal('');
  readonly review = signal<Review | null>(null);
  readonly confirmation = signal<Confirmation | null>(null);
  readonly canOperate = computed(() => ['admin', 'operator'].includes(this.auth.role() ?? 'viewer'));
  readonly visibleApps = computed(() =>
    this.apps().filter((app) => app.name.toLowerCase().includes(this.query().trim().toLowerCase()))
      .sort((left, right) => Number(this.needsAttention(right)) - Number(this.needsAttention(left)) || left.name.localeCompare(right.name)),
  );
  readonly live = computed(() => this.service()?.environments.find((slot) => slot.isActive));
  readonly preview = computed<ServiceEnvironment | undefined>(() => {
    const slots = this.service()?.environments.filter((slot) => !slot.isActive) ?? [];
    return slots.find((slot) => slot.revision) ?? slots[0];
  });
  readonly pending = computed(() => this.service()?.operations.find((operation) => operation.status === 'pending'));
  readonly latest = computed(() => this.service()?.operations[0]);
  readonly historyFilter = signal('all');
  readonly history = computed(() => {
    const app = this.service();
    if (!app) return [];
    return [
      ...app.operations.map((operation) => ({
        id: operation.id, type: 'operations', message: this.operationLabel(operation.kind) + (operation.slot ? ' · ' + this.slotLabel(operation.slot) : ''),
        detail: operation.error ?? operation.step, state: operation.status, date: operation.createdAt,
      })),
      ...app.deployments.map((deployment) => ({
        id: deployment.id, type: 'releases', message: deployment.version, detail: deployment.dockerImage ?? 'Docker Compose',
        state: deployment.status, date: deployment.createdAt,
      })),
      ...app.activities.map((activity) => ({
        id: activity.id, type: 'activity', message: activity.message, detail: activity.environmentLabel ?? '',
        state: '', date: activity.createdAt,
      })),
    ].filter((entry) => this.historyFilter() === 'all' || this.historyFilter() === entry.type)
      .sort((left, right) => right.date.localeCompare(left.date));
  });

  draft = {
    name: '', description: '', runtime: 'docker' as RuntimeKind, image: '', port: 4000, yaml: '',
    healthMode: 'container' as HealthCheckMode, healthPath: '', registryHost: '', registryUser: '',
    registryPassword: '', variables: '',
  };
  private draftId?: string;
  readonly releaseSlot = signal<ServiceEnvironment | null>(null);
  release = { version: '', image: '', yaml: '', port: null as number | null };
  settings = { description: '', healthMode: 'container' as HealthCheckMode, healthPath: '',
    autoFailover: false, registryHost: '', registryUser: '', registryPassword: '' };
  slotSettings = { slot: 'slot-a', variables: '', remove: [] as string[] };

  readonly lines = signal<ContainerLogRecord[]>([]);
  readonly logState = signal('Idle');
  readonly logError = signal('');
  readonly logSearch = signal('');
  readonly logComponent = signal('');
  readonly logSlot = signal('');
  readonly logTail = signal(100);
  readonly logComponents = computed(() => [...new Set(this.lines().map((line) => line.app))].sort());
  readonly visibleLines = computed(() => this.lines().filter((line) =>
    (!this.logComponent() || line.app === this.logComponent()) &&
    `${line.app} ${line.message}`.toLowerCase().includes(this.logSearch().trim().toLowerCase())));
  private logAbort?: AbortController;
  private refreshTimer?: ReturnType<typeof setInterval>;
  private resourcesTimer?: ReturnType<typeof setInterval>;
  private request = 0;
  private appId = '';

  constructor() {
    effect((onCleanup) => {
      const error = this.error();
      const feedback = this.feedback();
      if (!error && !feedback) return;
      const timer = setTimeout(() => {
        this.error.set('');
        this.feedback.set('');
      }, 5000);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnInit() {
    const wentOffline = () => {
      this.realtime.disconnect();
      this.stale.set(true);
    };
    const cameOnline = () => {
      this.realtime.connect();
      void this.refresh();
    };
    window.addEventListener('offline', wentOffline);
    window.addEventListener('online', cameOnline);
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((params) => {
      const id = params.get('id') ?? '';
      if (id !== this.appId) {
        this.appId = id;
        this.service.set(null);
        this.resources.set(null);
        this.resourcesError.set('');
        this.release = this.releaseDrafts.get(id) ?? { version: '', image: '', yaml: '', port: null };
        this.closeRelease();
      }
      const tab = params.get('tab') as Tab | null;
      this.tab.set(tab && ['history', 'logs', 'settings'].includes(tab) ? tab : 'overview');
      this.closeLogStream();
      if (this.tab() === 'logs') this.logSlot.set('');
      void this.refresh();
      if (this.screen === 'app' && this.tab() === 'overview') void this.loadResources();
    });
    this.realtime.events$.pipe(auditTime(350), takeUntilDestroyed(this.destroy)).subscribe(() => {
      if (this.screen === 'app' || this.screen === 'apps') void this.refresh();
    });
    this.realtime.connect();
    this.resourcesTimer = setInterval(() => {
      if (!document.hidden && this.screen === 'app' && this.tab() === 'overview') void this.loadResources();
    }, 10000);
    this.refreshTimer = setInterval(() => {
      if (!document.hidden && (this.screen === 'system' || this.realtime.state() !== 'live' || this.pending())) void this.refresh();
    }, 5000);
    this.destroy.onDestroy(() => {
      this.request++;
      clearInterval(this.refreshTimer);
      clearInterval(this.resourcesTimer);
      this.closeLogStream();
      window.removeEventListener('offline', wentOffline);
      window.removeEventListener('online', cameOnline);
    });
  }

  async refresh() {
    const current = ++this.request;
    try {
      if (this.screen === 'app') {
        const app = await this.api.request<Service>(this.appPath());
        if (current !== this.request) return;
        const first = !this.service();
        this.service.set(app);
        if (first) this.populateSettings(app);
        if (this.tab() === 'logs' && !this.logSlot()) {
          const selected = this.route.snapshot.queryParamMap.get('slot');
          this.selectLogSlot(app.environments.find((slot) => slot.label === selected)?.label
            ?? app.environments.find((slot) => slot.isActive)?.label ?? app.environments[0]?.label ?? '');
        }
      } else if (this.screen === 'apps') {
        const apps = await this.api.request<Service[]>('/services');
        if (current !== this.request) return;
        this.apps.set(apps);
      } else if (this.screen === 'system') {
        const stats = await this.api.request<SystemStats>('/system/stats');
        if (current !== this.request) return;
        this.stats.set(stats);
      }
      if (current === this.request && this.stale()) {
        this.stale.set(false);
        this.error.set('');
      }
    } catch (error) {
      if (current === this.request) {
        this.stale.set(true);
        this.error.set(this.errorMessage(error));
      }
    } finally {
      if (current === this.request) this.loading.set(false);
    }
  }

  private appPath() { return '/services/' + encodeURIComponent(this.appId); }

  async loadResources() {
    if (this.resourcesLoading || !this.appId) return;
    this.resourcesLoading = true;
    const id = this.appId;
    try {
      const sample = await this.api.request<ResourceMetrics>(this.appPath() + '/resources');
      if (id === this.appId) {
        this.resources.set(sample);
        this.resourcesError.set('');
      }
    } catch {
      if (id === this.appId) this.resourcesError.set('Resource metrics unavailable');
    } finally {
      this.resourcesLoading = false;
    }
  }

  slotResources(id: string) { return this.resources()?.slots.find((slot) => slot.environmentId === id); }
  resourceTrend(id: string, key: keyof Resources) {
    return (this.resources()?.history ?? []).map((sample) => ({
      timestamp: sample.timestamp,
      value: sample.slots.find((slot) => slot.environmentId === id)?.[key] ?? null,
    }));
  }
  cpuUsage(value: number | null) { return value === null ? '—' : value.toFixed(1) + '%'; }
  bytes(value: number | null, rate = false) {
    if (value === null) return '—';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    const exponent = Math.min(4, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)));
    return (value / 1024 ** exponent).toFixed(exponent ? 1 : 0) + ' ' + units[exponent] + (rate ? '/s' : '');
  }
  memoryUsage(value: Resources) {
    return value.memoryBytes === null ? '—' : this.bytes(value.memoryBytes) + ' / ' + this.bytes(value.memoryLimitBytes);
  }
  private errorMessage(error: unknown) { return error instanceof Error ? error.message : 'Something went wrong. Try again.'; }
  private async act(action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.feedback.set('');
    try { await action(); }
    catch (error) { this.error.set(this.errorMessage(error)); }
    finally { this.busy.set(false); }
  }

  private variables(text: string) {
    return Object.fromEntries(text.split(/\r?\n/).flatMap((line) => {
      if (!line.trim()) return [];
      const match = /^([a-zA-Z_][a-zA-Z0-9_]*)=(.*)$/.exec(line);
      if (!match) throw new Error('Use KEY=value for each environment variable.');
      return [[match[1], match[2]]];
    }));
  }

  private draftPayload() {
    const app = this.draft;
    const workload = app.runtime === 'docker'
      ? { dockerImage: app.image.trim(), appPort: app.port }
      : { composeYaml: app.yaml };
    return {
      name: app.name, description: app.description,
      healthCheckMode: app.healthMode, healthEndpoint: app.healthMode === 'endpoint' ? app.healthPath : undefined,
      registryHost: app.registryHost || undefined, registryUsername: app.registryUser || undefined,
      registryPassword: app.registryPassword || undefined,
      environments: ['slot-a', 'slot-b'].map((label) => ({
        label, runtimeKind: app.runtime, ...workload, envVars: this.variables(app.variables),
      })),
    };
  }

  async createApp() {
    await this.act(async () => {
      const payload = this.draftPayload();
      if (!this.review()) {
        this.review.set(await this.api.request<Review>('/services/preflight', 'POST', payload));
        return;
      }
      if (!this.draftId) this.draftId = (await this.api.request<Service>('/services', 'POST', payload)).id;
      this.releaseDrafts.remember(this.draftId, {
        version: '', image: this.draft.image, yaml: this.draft.yaml, port: this.draft.port,
      });
      await this.api.request('/services/' + encodeURIComponent(this.draftId) + '/deployments', 'POST', {
        environmentLabel: 'slot-a', bothSlots: true,
        dockerImage: this.draft.runtime === 'docker' ? this.draft.image.trim() : undefined,
        composeYaml: this.draft.runtime === 'docker-compose' ? this.draft.yaml : undefined,
      });
      await this.router.navigate(['/apps', this.draftId]);
    });
  }

  async uploadCompose(event: Event, target: 'draft' | 'release') {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 64 * 1024) { this.error.set('Select a Compose file under 64 KB.'); return; }
    await this.act(async () => {
      this[target].yaml = await file.text();
      if (target === 'draft') this.review.set(null);
    });
  }

  async deploy() {
    const preview = this.releaseSlot();
    if (!preview || preview.isActive) return;
    await this.act(async () => {
      this.releaseDrafts.remember(this.appId, this.release);
      await this.api.request(this.appPath() + '/deployments', 'POST', {
        environmentLabel: preview.label, version: this.release.version.trim() || undefined,
        dockerImage: preview.runtimeKind === 'docker-compose' ? undefined : this.release.image.trim(),
        composeYaml: preview.runtimeKind === 'docker-compose' ? this.release.yaml : undefined,
        appPort: preview.runtimeKind === 'docker-compose' ? undefined : this.release.port ?? undefined,
      });
      this.closeRelease();
      await this.refresh();
    });
  }

  openRelease(slot = this.preview()) {
    if (!slot || slot.isActive) return;
    this.release.port = slot.appPort ?? 4000;
    this.releaseSlot.set(slot);
    this.releaseDialog?.nativeElement.showModal();
  }

  closeRelease() {
    this.releaseDialog?.nativeElement.close();
    this.releaseSlot.set(null);
  }

  async retryRelease() {
    await this.act(async () => {
      await this.api.request(this.appPath() + '/deployments/retry', 'POST');
      await this.refresh();
    });
  }

  slotLabel(label?: string | null) { return label === 'slot-a' ? 'Slot A' : label === 'slot-b' ? 'Slot B' : 'App'; }
  healthLabel(slot: ServiceEnvironment) {
    if (slot.containerState === 'unknown') return 'Runtime unreachable';
    if (slot.containerState !== 'running') return 'Not running';
    return slot.status === 'unknown' ? 'Unverified' : slot.status;
  }
  operationLabel(kind: string) {
    return ({ deploy: 'Deploy', promote: 'Switch traffic', start: 'Start slot', stop: 'Stop slot',
      remove: 'Remove container', delete: 'Delete app' } as Record<string, string>)[kind] ?? kind;
  }
  needsAttention(app: Service) {
    return app.routingStatus === 'uncertain' || app.environments.some((slot) =>
      slot.isActive && (slot.containerState !== 'running' || slot.status === 'unhealthy')) || app.operations[0]?.status === 'failed';
  }
  appPreview(app: Service) {
    const slots = app.environments.filter((slot) => !slot.isActive);
    const preview = slots.find((slot) => slot.revision) ?? slots[0];
    return preview ? this.healthLabel(preview) : '—';
  }
  appRevision(app: Service) { return app.environments.find((slot) => slot.isActive)?.revision ?? '—'; }
  appStatus(app: Service) {
    if (app.routingStatus === 'uncertain') return 'Routing uncertain';
    if (app.operations[0]?.status === 'pending') return 'In progress';
    if (app.operations[0]?.status === 'failed') return this.operationLabel(app.operations[0].kind) + ' failed';
    if (this.needsAttention(app)) return 'Needs attention';
    return app.environments.some((slot) => slot.isActive) ? 'Live' : 'Awaiting promotion';
  }

  private readinessIsFresh(slot: ServiceEnvironment) {
    return Boolean(slot.lastCheckAt && Date.now() - Date.parse(slot.lastCheckAt) <= (this.service()?.healthFreshnessMs ?? 60000));
  }

  isPromotable(slot: ServiceEnvironment) {
    return slot.containerState === 'running' && !slot.isActive && !['unhealthy', 'degraded'].includes(slot.status) &&
      (this.service()?.healthCheckMode !== 'endpoint' || (slot.status === 'healthy' && this.readinessIsFresh(slot)));
  }

  confirmPromotion(slot: ServiceEnvironment) {
    const live = this.live();
    const ready = slot.status === 'healthy' && this.readinessIsFresh(slot);
    this.openConfirmation({
      title: 'Route traffic to ' + this.slotLabel(slot.label) + '?',
      description: `${live ? this.slotLabel(live.label) + ' (' + (live.revision ?? 'current release') + ')' : 'No live release'} → ${this.slotLabel(slot.label)} (${slot.revision ?? 'running release'}).${ready ? '' : ' Readiness is unverified.'}`,
      label: ready ? 'Route traffic' : 'Route with unverified readiness',
      run: async () => {
        await this.api.request(this.appPath() + '/switch', 'POST', { toLabel: slot.label, allowUnverified: !ready });
        this.feedback.set('Caddy confirmed the traffic switch.');
        await this.refresh();
      },
    });
  }

  slotAction(slot: ServiceEnvironment, action: 'start' | 'stop' | 'remove') {
    this.openConfirmation({
      title: `${this.operationLabel(action)}?`,
      description: `This affects ${this.service()?.name}, ${this.slotLabel(slot.label)}.`,
      label: this.operationLabel(action), danger: action === 'remove',
      run: async () => {
        const path = this.appPath() + '/environments/' + encodeURIComponent(slot.label);
        await this.api.request(action === 'remove' ? path : path + '/' + action, action === 'remove' ? 'DELETE' : 'POST');
        await this.refresh();
      },
    });
  }

  deleteApp() {
    this.openConfirmation({
      title: 'Delete ' + this.service()?.name + '?',
      description: 'This removes both managed slots, their routes, and this app’s history.',
      label: 'Delete app', danger: true,
      run: async () => {
        await this.api.request(this.appPath(), 'DELETE');
        await this.router.navigate(['/apps']);
      },
    });
  }

  private openConfirmation(confirmation: Confirmation) {
    this.confirmation.set(confirmation);
    this.dialog?.nativeElement.showModal();
  }
  closeConfirmation() { this.dialog?.nativeElement.close(); }
  async confirmAction() {
    const confirmation = this.confirmation();
    this.closeConfirmation();
    if (confirmation) await this.act(confirmation.run);
  }

  private populateSettings(app: Service) {
    this.settings = { description: app.description ?? '', healthMode: app.healthCheckMode ?? 'container',
      healthPath: app.healthEndpoint ?? '', autoFailover: app.autoFailover, registryHost: app.registryHost ?? '',
      registryUser: '', registryPassword: '' };
  }
  async saveSettings(clearRegistry = false) {
    await this.act(async () => {
      const saved = await this.api.request<Service>(this.appPath(), 'PATCH', {
        description: this.settings.description, healthCheckMode: this.settings.healthMode,
        healthEndpoint: this.settings.healthMode === 'endpoint' ? this.settings.healthPath : undefined,
        autoFailover: this.settings.healthMode === 'disabled' ? false : this.settings.autoFailover,
        registryHost: this.settings.registryHost, registryUsername: clearRegistry ? '' : this.settings.registryUser || undefined,
        registryPassword: clearRegistry ? '' : this.settings.registryPassword || undefined,
      });
      this.service.set(saved);
      this.populateSettings(saved);
      this.feedback.set('Settings saved.');
    });
  }
  settingsSlot() { return this.service()?.environments.find((slot) => slot.label === this.slotSettings.slot); }
  toggleKey(key: string, checked: boolean) {
    this.slotSettings.remove = checked ? [...this.slotSettings.remove, key] : this.slotSettings.remove.filter((item) => item !== key);
  }
  async saveVariables() {
    await this.act(async () => {
      const updated = await this.api.request<Service>(this.appPath(), 'PATCH', {
        environments: [{ label: this.slotSettings.slot, envVars: this.variables(this.slotSettings.variables),
          removeEnvVars: this.slotSettings.remove }],
      });
      this.service.set(updated);
      this.slotSettings.variables = '';
      this.slotSettings.remove = [];
      this.feedback.set('Environment variables saved.');
    });
  }
  async reconcile() {
    await this.act(async () => {
      await this.api.request('/system/routing/reconcile', 'POST');
      this.feedback.set('Caddy confirmed the saved routes.');
      await this.refresh();
    });
  }

  selectLogSlot(label: string) {
    this.logSlot.set(label);
    this.lines.set([]);
    this.logComponent.set('');
    this.followLogs();
  }
  closeLogStream() { this.logAbort?.abort(); this.logAbort = undefined; }
  pauseLogs() { this.closeLogStream(); this.logState.set('Paused'); }
  followLogs() {
    this.closeLogStream();
    const label = this.logSlot();
    if (!label) return;
    const controller = new AbortController();
    this.logAbort = controller;
    this.logState.set('Connecting');
    this.logError.set('');
    const path = this.appPath() + '/environments/' + encodeURIComponent(label) + '/logs?tail=' + this.logTail();
    void this.api.streamLogs(path, controller.signal, (line) => {
      if (controller.signal.aborted) return;
      this.logState.set('Following');
      const output = this.logOutput?.nativeElement;
      const followsTail = output && output.scrollHeight - output.scrollTop - output.clientHeight < 48;
      this.lines.update((items) => items.some((item) =>
        item.timestamp === line.timestamp && item.app === line.app && item.message === line.message)
        ? items : [...items, line].slice(-1500));
      if (followsTail) requestAnimationFrame(() => { output.scrollTop = output.scrollHeight; });
      if (line.error) this.logError.set(line.message);
    }).then(() => {
      if (!controller.signal.aborted) this.logState.set('Disconnected');
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        this.logState.set('Disconnected');
        this.logError.set(this.errorMessage(error));
      }
    });
  }
  private logText() { return this.visibleLines().map((line) => `[${line.timestamp}] [${line.app}] ${line.message}`).join('\n'); }
  async copyLogs() {
    await this.act(async () => {
      await navigator.clipboard.writeText(this.logText());
      this.feedback.set('Logs copied.');
    });
  }
  downloadLogs() {
    const url = URL.createObjectURL(new Blob([this.logText()], { type: 'text/plain' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${this.service()?.name}-${this.logSlot()}.log`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  toggleTheme() { this.theme.setTheme(this.theme.theme() === 'dark' ? 'light' : 'dark'); }
  logout() { this.realtime.disconnect(); this.auth.logout(); void this.router.navigate(['/login']); }
}
