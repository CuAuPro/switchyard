import { TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Service } from '../../core/models/service.model';
import { ApiService } from '../../core/services/api.service';
import {
  appPreview,
  appRevision,
  appStatus,
  needsAttention,
} from '../workspace/app-display';
import { PageLoader } from '../workspace/page-loader.service';
import { PageStatusComponent } from '../workspace/page-status.component';
import { WorkspaceActions } from '../workspace/workspace-actions.service';

@Component({
  selector: 'app-apps',
  imports: [FormsModule, RouterLink, TitleCasePipe, PageStatusComponent],
  providers: [PageLoader],
  templateUrl: './apps.page.html',
  styleUrl: './apps.page.scss',
})
export class AppsPageComponent {
  private readonly api = inject(ApiService);
  readonly actions = inject(WorkspaceActions);
  readonly loader = inject(PageLoader);
  readonly loading = this.loader.loading;
  readonly stale = this.loader.stale;
  readonly canOperate = this.actions.canOperate;
  readonly apps = signal<Service[]>([]);
  readonly query = signal('');
  readonly visibleApps = computed(() =>
    this.apps()
      .filter((app) =>
        app.name.toLowerCase().includes(this.query().trim().toLowerCase()),
      )
      .sort(
        (left, right) =>
          Number(this.needsAttention(right)) -
            Number(this.needsAttention(left)) ||
          left.name.localeCompare(right.name),
      ),
  );
  readonly appPreview = appPreview;
  readonly appRevision = appRevision;
  readonly appStatus = appStatus;
  readonly needsAttention = needsAttention;
  constructor() {
    this.loader.watch(
      () => this.api.request<Service[]>('/services'),
      (apps) => this.apps.set(apps),
    );
    void this.loader.refresh();
  }
}
