import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { operationLabel, slotLabel } from '../../../workspace/app-display';
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-history',
  imports: [FormsModule, DatePipe, TitleCasePipe],
  templateUrl: './history.page.html',
  styleUrl: './history.page.scss',
})
export class AppHistoryPageComponent {
  readonly service = inject(AppDetailState).service;
  readonly historyFilter = signal('all');
  readonly operationLabel = operationLabel;
  readonly slotLabel = slotLabel;
  readonly history = computed(() => {
    const app = this.service();
    if (!app) return [];
    return [
      ...app.operations.map((operation) => ({
        id: operation.id,
        type: 'operations',
        message:
          this.operationLabel(operation.kind) +
          (operation.slot ? ' · ' + this.slotLabel(operation.slot) : ''),
        detail: operation.error ?? operation.step,
        state: operation.status,
        date: operation.createdAt,
      })),
      ...app.deployments.map((deployment) => ({
        id: deployment.id,
        type: 'releases',
        message: deployment.version,
        detail: deployment.dockerImage ?? 'Docker Compose',
        state: deployment.status,
        date: deployment.createdAt,
      })),
      ...app.activities.map((activity) => ({
        id: activity.id,
        type: 'activity',
        message: activity.message,
        detail: activity.environmentLabel ?? '',
        state: '',
        date: activity.createdAt,
      })),
    ]
      .filter(
        (entry) =>
          this.historyFilter() === 'all' || this.historyFilter() === entry.type,
      )
      .sort((left, right) => right.date.localeCompare(left.date));
  });
}
