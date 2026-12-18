import {
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  effect,
  inject,
} from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { RealtimeService } from '../../core/services/realtime.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspaceActions } from './workspace-actions.service';

@Component({
  selector: 'app-workspace',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  providers: [WorkspaceActions],
  templateUrl: './workspace.page.html',
  styleUrl: './workspace.page.scss',
})
export class WorkspacePageComponent {
  readonly actions = inject(WorkspaceActions);
  readonly realtime = inject(RealtimeService);
  readonly theme = inject(ThemeService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  @ViewChild('confirmDialog') private dialog?: ElementRef<HTMLDialogElement>;

  constructor() {
    effect(() => {
      if (this.actions.confirmation()) this.dialog?.nativeElement.showModal();
      else this.dialog?.nativeElement.close();
    });
    const online = () => this.realtime.connect();
    const offline = () => this.realtime.disconnect();
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    this.realtime.connect();
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      this.realtime.disconnect();
    });
  }
  toggleTheme() {
    this.theme.setTheme(this.theme.theme() === 'dark' ? 'light' : 'dark');
  }
  logout() {
    this.auth.logout();
    void this.router.navigate(['/login']);
  }
}
