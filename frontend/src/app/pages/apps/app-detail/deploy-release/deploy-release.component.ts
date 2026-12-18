import {
  Component,
  ElementRef,
  ViewChild,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../../../core/services/api.service';
import { ReleaseDraftsService } from '../../../../core/services/release-drafts.service';
import { slotLabel } from '../../../workspace/app-display';
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-deploy-release',
  imports: [FormsModule],
  templateUrl: './deploy-release.component.html',
  styleUrl: './deploy-release.component.scss',
})
export class DeployReleaseComponent {
  readonly app = inject(AppDetailState);
  private readonly api = inject(ApiService);
  private readonly releaseDrafts = inject(ReleaseDraftsService);
  readonly releaseSlot = this.app.releaseSlot;
  readonly busy = this.app.actions.busy;
  readonly error = this.app.actions.error;
  readonly pending = this.app.pending;
  readonly slotLabel = slotLabel;
  @ViewChild('releaseDialog')
  private releaseDialog?: ElementRef<HTMLDialogElement>;
  release = { version: '', image: '', yaml: '', port: null as number | null };
  constructor() {
    effect(() => {
      const id = this.app.id();
      this.release = this.releaseDrafts.get(id) ?? {
        version: '',
        image: '',
        yaml: '',
        port: null,
      };
    });
    effect(() => {
      const slot = this.releaseSlot();
      if (slot) {
        untracked(() => {
          this.release.port = slot.appPort ?? 4000;
        });
        this.releaseDialog?.nativeElement.showModal();
      } else this.releaseDialog?.nativeElement.close();
    });
  }
  closeRelease() {
    this.app.releaseSlot.set(null);
  }
  async uploadCompose(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 64 * 1024) {
      this.error.set('Select a Compose file under 64 KB.');
      return;
    }
    await this.app.actions.run(async () => {
      this.release.yaml = await file.text();
    });
  }
  async deploy() {
    const preview = this.releaseSlot();
    if (!preview || preview.isActive) return;
    await this.app.actions.run(async () => {
      this.releaseDrafts.remember(this.app.id(), this.release);
      await this.api.request(this.app.path() + '/deployments', 'POST', {
        environmentLabel: preview.label,
        version: this.release.version.trim() || undefined,
        dockerImage:
          preview.runtimeKind === 'docker-compose'
            ? undefined
            : this.release.image.trim(),
        composeYaml:
          preview.runtimeKind === 'docker-compose'
            ? this.release.yaml
            : undefined,
        appPort:
          preview.runtimeKind === 'docker-compose'
            ? undefined
            : (this.release.port ?? undefined),
      });
      this.closeRelease();
      await this.app.refresh();
    });
  }
}
