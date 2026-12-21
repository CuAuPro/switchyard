import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  Service,
  ServiceEnvironment,
} from '../../../core/models/service.model';
import { ApiService } from '../../../core/services/api.service';
import { RealtimeService } from '../../../core/services/realtime.service';
import { canDeployToSlot, operationLabel, slotLabel } from '../../workspace/app-display';
import { PageLoader } from '../../workspace/page-loader.service';
import { WorkspaceActions } from '../../workspace/workspace-actions.service';

@Injectable()
export class AppDetailState {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly realtime = inject(RealtimeService);
  readonly actions = inject(WorkspaceActions);
  readonly loader = inject(PageLoader);
  readonly id = signal('');
  readonly service = signal<Service | null>(null);
  readonly live = computed(() =>
    this.service()?.environments.find((slot) => slot.isActive),
  );
  readonly preview = computed<ServiceEnvironment | undefined>(() => {
    const slots =
      this.service()?.environments.filter((slot) => !slot.isActive) ?? [];
    return slots.find((slot) => slot.revision) ?? slots[0];
  });
  readonly pending = computed(() =>
    this.service()?.operations.find(
      (operation) => operation.status === 'pending',
    ),
  );
  readonly latest = computed(() => this.service()?.operations[0]);
  readonly releaseSlot = signal<ServiceEnvironment | null>(null);
  readonly slotLabel = slotLabel;
  readonly operationLabel = operationLabel;

  constructor() {
    this.loader.watch(
      () => this.api.request<Service>(this.path()),
      (app) => this.service.set(app),
      { poll: () => this.realtime.state() !== 'live' || !!this.pending() },
    );
  }
  open(id: string) {
    if (id !== this.id()) {
      this.id.set(id);
      this.service.set(null);
      this.releaseSlot.set(null);
      this.loader.loading.set(true);
    }
    void this.refresh();
  }
  path() {
    return '/services/' + encodeURIComponent(this.id());
  }
  refresh() {
    return this.loader.refresh();
  }
  openRelease(slot = this.preview()) {
    if (slot && canDeployToSlot(slot)) this.releaseSlot.set(slot);
  }
  private readinessIsFresh(slot: ServiceEnvironment) {
    return Boolean(
      slot.lastCheckAt &&
      Date.now() - Date.parse(slot.lastCheckAt) <=
        (this.service()?.healthFreshnessMs ?? 60000),
    );
  }

  isPromotable(slot: ServiceEnvironment) {
    return (
      slot.containerState === 'running' &&
      !slot.isActive &&
      !['unhealthy', 'degraded'].includes(slot.status) &&
      (this.service()?.healthCheckMode !== 'endpoint' ||
        (slot.status === 'healthy' && this.readinessIsFresh(slot)))
    );
  }

  confirmPromotion(slot: ServiceEnvironment) {
    const live = this.live();
    const ready = slot.status === 'healthy' && this.readinessIsFresh(slot);
    this.actions.confirmation.set({
      title: 'Route traffic to ' + this.slotLabel(slot.label) + '?',
      description: `${live ? this.slotLabel(live.label) + ' (' + (live.revision ?? 'current release') + ')' : 'No live release'} → ${this.slotLabel(slot.label)} (${slot.revision ?? 'running release'}).${ready ? '' : ' Readiness is unverified.'}`,
      label: ready ? 'Route traffic' : 'Route with unverified readiness',
      run: async () => {
        await this.api.request(this.path() + '/switch', 'POST', {
          toLabel: slot.label,
          allowUnverified: !ready,
        });
        this.actions.feedback.set('Caddy confirmed the traffic switch.');
        await this.refresh();
      },
    });
  }

  slotAction(slot: ServiceEnvironment, action: 'start' | 'stop' | 'remove') {
    const app = this.service();
    const path =
      this.path() + '/environments/' + encodeURIComponent(slot.label);
    const productionStop = action === 'stop' && slot.isActive;
    const label =
      action === 'start' && slot.containerState === 'missing'
        ? 'Recreate container'
        : this.operationLabel(action);
    const execute = async (confirmProductionStop = false) => {
      await this.api.request(
        action === 'remove' ? path : path + '/' + action,
        action === 'remove' ? 'DELETE' : 'POST',
        confirmProductionStop ? { confirmProductionStop: true } : undefined,
      );
      await this.refresh();
    };
    this.actions.confirmation.set({
      title: `${label}?`,
      description: `This affects ${app?.name}, ${this.slotLabel(slot.label)}.`,
      label,
      danger: action === 'remove',
      run: async () => {
        if (!productionStop) return execute();
        this.actions.confirmation.set({
          title: 'Stop production?',
          description: `${app?.name}, ${this.slotLabel(slot.label)} is receiving production traffic. Stopping it can interrupt live requests. This action does not switch Caddy traffic. Start the slot or route traffic to a healthy slot to restore service.${app?.autoFailover ? ' Automatic failover is enabled and may switch traffic afterward.' : ''}`,
          label: 'Stop production',
          danger: true,
          run: () => execute(true),
        });
      },
    });
  }

  deleteApp() {
    this.actions.confirmation.set({
      title: 'Delete ' + this.service()?.name + '?',
      description:
        'This removes both managed slots, their routes, and this app’s history.',
      label: 'Delete app',
      danger: true,
      run: async () => {
        await this.api.request(this.path(), 'DELETE');
        await this.router.navigate(['/apps']);
      },
    });
  }

  async retryRelease() {
    await this.actions.run(async () => {
      await this.api.request(this.path() + '/deployments/retry', 'POST');
      await this.refresh();
    });
  }

  async reconcile() {
    await this.actions.run(async () => {
      await this.api.request('/system/routing/reconcile', 'POST');
      this.actions.feedback.set('Caddy confirmed the saved routes.');
      await this.refresh();
    });
  }
}
