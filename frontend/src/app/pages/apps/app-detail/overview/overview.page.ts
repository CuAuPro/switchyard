import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ResourceMetrics,
  Resources,
} from '../../../../core/models/resources.model';
import { ApiService } from '../../../../core/services/api.service';
import { ResourceTrendComponent } from '../../../../shared/components/resource-trend/resource-trend.component';
import {
  bytes,
  canDeployToSlot,
  cpuUsage,
  containerLabel,
  containerTone,
  healthTone,
  healthLabel,
  memoryUsage,
  slotLabel,
} from '../../../workspace/app-display';
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-overview',
  imports: [RouterLink, TitleCasePipe, DatePipe, ResourceTrendComponent],
  templateUrl: './overview.page.html',
  styleUrl: './overview.page.scss',
})
export class AppOverviewPageComponent {
  readonly app = inject(AppDetailState);
  private readonly api = inject(ApiService);
  readonly service = this.app.service;
  readonly busy = this.app.actions.busy;
  readonly canOperate = this.app.actions.canOperate;
  readonly pending = this.app.pending;
  readonly resources = signal<ResourceMetrics | null>(null);
  readonly resourcesError = signal('');
  private resourcesLoadingFor = '';
  private resourcesRequest = 0;
  readonly canDeployToSlot = canDeployToSlot;
  readonly slotLabel = slotLabel;
  readonly healthLabel = healthLabel;
  readonly containerLabel = containerLabel;
  readonly containerTone = containerTone;
  readonly healthTone = healthTone;
  readonly cpuUsage = cpuUsage;
  readonly bytes = bytes;
  readonly memoryUsage = memoryUsage;
  readonly openRelease = this.app.openRelease.bind(this.app);
  readonly isPromotable = this.app.isPromotable.bind(this.app);
  readonly confirmPromotion = this.app.confirmPromotion.bind(this.app);
  readonly slotAction = this.app.slotAction.bind(this.app);
  constructor() {
    effect(() => {
      this.app.id();
      this.resources.set(null);
      this.resourcesError.set('');
      void this.loadResources();
    });
    const timer = setInterval(() => {
      if (!document.hidden) void this.loadResources();
    }, 10000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.resourcesRequest++;
    });
  }
  async loadResources() {
    const id = this.app.id();
    if (!id || this.resourcesLoadingFor === id) return;
    this.resourcesLoadingFor = id;
    const request = ++this.resourcesRequest;
    try {
      const sample = await this.api.request<ResourceMetrics>(
        this.app.path() + '/resources',
      );
      if (request === this.resourcesRequest && id === this.app.id()) {
        this.resources.set(sample);
        this.resourcesError.set('');
      }
    } catch {
      if (request === this.resourcesRequest && id === this.app.id())
        this.resourcesError.set('Resource metrics unavailable');
    } finally {
      if (request === this.resourcesRequest) this.resourcesLoadingFor = '';
    }
  }

  slotResources(id: string) {
    return this.resources()?.slots.find((slot) => slot.environmentId === id);
  }

  resourceTrend(id: string, key: keyof Resources) {
    return (this.resources()?.history ?? []).map((sample) => ({
      timestamp: sample.timestamp,
      value:
        sample.slots.find((slot) => slot.environmentId === id)?.[key] ?? null,
    }));
  }
}
