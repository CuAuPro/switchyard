import { Component, inject } from '@angular/core';
import { PageLoader } from './page-loader.service';

@Component({
  selector: 'app-page-status',
  template: `
    @if (loader.stale()) {
      <p class="notice warning" role="status">
        Last known data is shown.
        <button class="inline" type="button" (click)="loader.refresh()">
          Retry
        </button>
      </p>
    }
    @if (loader.loading()) {
      <p class="subdued" role="status">Loading…</p>
    }
  `,
  styleUrl: './page-status.component.scss',
})
export class PageStatusComponent {
  readonly loader = inject(PageLoader);
}
