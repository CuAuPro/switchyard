import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, Routes } from '@angular/router';
import { AuthService } from './core/services/auth.service';
import { SetupService } from './core/services/setup.service';
import { LoginPageComponent } from './pages/login/login.page';
import { SetupPageComponent } from './pages/setup/setup.page';

export function consoleReturnUrl(value: string | null) {
  return value && /^\/(apps(?:\/|\?|$)|system(?:\?|$))/.test(value)
    ? value
    : '/apps';
}

const entry = (page: 'apps' | 'login' | 'setup', url: string) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const setup = inject(SetupService);
  return setup
    .loadStatus()
    .then((initialized) => {
      if (!initialized)
        return page === 'setup' || router.createUrlTree(['/setup']);
      if (!auth.token())
        return (
          page === 'login' ||
          router.createUrlTree(['/login'], { queryParams: { returnUrl: url } })
        );
      return page === 'apps' || router.createUrlTree(['/apps']);
    })
    .catch(() =>
      router.createUrlTree(['/unavailable'], {
        queryParams: { returnUrl: url },
      }),
    );
};

@Component({
  selector: 'app-unavailable',
  template: `
    <main class="entry-shell">
      <section class="entry-card">
        <span class="entry-brand">Switchyard</span>
        <h1>Can’t reach Switchyard</h1>
        <p>Check that the backend is running, then try again.</p>
        @if (error()) {
          <p class="feedback" role="alert">The backend is still unavailable.</p>
        }
        <button
          class="primary"
          type="button"
          [disabled]="waiting()"
          (click)="retry()"
        >
          {{ waiting() ? 'Connecting…' : 'Try again' }}
        </button>
      </section>
    </main>
  `,
})
export class UnavailablePage {
  private setup = inject(SetupService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly waiting = signal(false);
  readonly error = signal(false);
  async retry() {
    this.waiting.set(true);
    this.error.set(false);
    try {
      await this.setup.loadStatus(true);
      await this.router.navigateByUrl(
        consoleReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl')),
      );
    } catch {
      this.error.set(true);
    } finally {
      this.waiting.set(false);
    }
  }
}

const authGuard = (_route: unknown, state: { url: string }) =>
  entry('apps', state.url);
export const routes: Routes = [
  { path: '', redirectTo: 'apps', pathMatch: 'full' },
  { path: 'dashboard', redirectTo: 'apps', pathMatch: 'full' },
  {
    path: 'login',
    component: LoginPageComponent,
    canActivate: [() => entry('login', '/apps')],
  },
  {
    path: 'setup',
    component: SetupPageComponent,
    canActivate: [() => entry('setup', '/apps')],
  },
  { path: 'unavailable', component: UnavailablePage },
  {
    path: '',
    loadComponent: () =>
      import('./pages/workspace/workspace.page').then(
        (page) => page.WorkspacePageComponent,
      ),
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    children: [
      {
        path: 'apps',
        loadComponent: () =>
          import('./pages/apps/apps.page').then(
            (page) => page.AppsPageComponent,
          ),
      },
      {
        path: 'apps/new',
        loadComponent: () =>
          import('./pages/apps/new-app/new-app.page').then(
            (page) => page.NewAppPageComponent,
          ),
      },
      {
        path: 'apps/:id',
        loadComponent: () =>
          import('./pages/apps/app-detail/app-detail.page').then(
            (page) => page.AppDetailPageComponent,
          ),
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./pages/apps/app-detail/overview/overview.page').then(
                (page) => page.AppOverviewPageComponent,
              ),
          },
          {
            path: 'history',
            loadComponent: () =>
              import('./pages/apps/app-detail/history/history.page').then(
                (page) => page.AppHistoryPageComponent,
              ),
          },
          {
            path: 'logs',
            loadComponent: () =>
              import('./pages/apps/app-detail/logs/logs.page').then(
                (page) => page.AppLogsPageComponent,
              ),
          },
          {
            path: 'settings',
            loadComponent: () =>
              import('./pages/apps/app-detail/settings/settings.page').then(
                (page) => page.AppSettingsPageComponent,
              ),
          },
          { path: '**', redirectTo: '' },
        ],
      },
      {
        path: 'system',
        loadComponent: () =>
          import('./pages/system/system.page').then(
            (page) => page.SystemPageComponent,
          ),
      },
    ],
  },
  { path: '**', redirectTo: 'apps' },
];
