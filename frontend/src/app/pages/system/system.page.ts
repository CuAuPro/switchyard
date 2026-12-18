import { DatePipe, DecimalPipe, TitleCasePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/services/api.service';
import { SystemStats } from '../../rest-api';
import { slotLabel } from '../workspace/app-display';
import { PageLoader } from '../workspace/page-loader.service';
import { PageStatusComponent } from '../workspace/page-status.component';

@Component({
  selector: 'app-system',
  imports: [
    RouterLink,
    DatePipe,
    DecimalPipe,
    TitleCasePipe,
    PageStatusComponent,
  ],
  providers: [PageLoader],
  templateUrl: './system.page.html',
  styleUrl: './system.page.scss',
})
export class SystemPageComponent {
  private readonly api = inject(ApiService);
  readonly loader = inject(PageLoader);
  readonly stats = signal<SystemStats | null>(null);
  readonly slotLabel = slotLabel;
  constructor() {
    this.loader.watch(
      () => this.api.request<SystemStats>('/system/stats'),
      (stats) => this.stats.set(stats),
      { events: false, poll: () => true },
    );
    void this.refresh();
  }
  refresh() {
    return this.loader.refresh();
  }
}
