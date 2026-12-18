import { TitleCasePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import {
  appStatus,
  needsAttention,
  operationLabel,
} from '../../workspace/app-display';
import { PageLoader } from '../../workspace/page-loader.service';
import { PageStatusComponent } from '../../workspace/page-status.component';
import { WorkspaceActions } from '../../workspace/workspace-actions.service';
import { AppDetailState } from './app-detail-state.service';
import { DeployReleaseComponent } from './deploy-release/deploy-release.component';

@Component({
  selector: 'app-detail',
  imports: [
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TitleCasePipe,
    PageStatusComponent,
    DeployReleaseComponent,
  ],
  providers: [PageLoader, AppDetailState],
  templateUrl: './app-detail.page.html',
  styleUrl: './app-detail.page.scss',
})
export class AppDetailPageComponent {
  readonly state = inject(AppDetailState);
  readonly actions = inject(WorkspaceActions);
  readonly appStatus = appStatus;
  readonly needsAttention = needsAttention;
  readonly operationLabel = operationLabel;
  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => this.state.open(params.get('id')!));
  }
}
