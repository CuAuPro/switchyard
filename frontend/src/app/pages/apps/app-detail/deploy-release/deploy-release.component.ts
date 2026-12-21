import {
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../../../core/services/api.service';
import { ServiceEnvironment } from '../../../../core/models/service.model';
import { canDeployToSlot, slotLabel } from '../../../workspace/app-display';
import { ConfigurationFileInputComponent } from '../../../workspace/configuration-file-input.component';
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-deploy-release',
  imports: [FormsModule, ConfigurationFileInputComponent],
  templateUrl: './deploy-release.component.html',
  styleUrl: './deploy-release.component.scss',
})
export class DeployReleaseComponent {
  readonly app = inject(AppDetailState);
  private readonly api = inject(ApiService);
  private sourceRequest = 0;
  sourceLoading = false;
  readonly releaseSlot = this.app.releaseSlot;
  readonly busy = this.app.actions.busy;
  readonly error = this.app.actions.error;
  readonly pending = this.app.pending;
  readonly slotLabel = slotLabel;
  @ViewChild('releaseDialog')
  private releaseDialog?: ElementRef<HTMLDialogElement>;
  composeLoading = false;
  release = { version: '', image: '', yaml: '', port: null as number | null };
  constructor() {
    inject(DestroyRef).onDestroy(() => this.sourceRequest++);
    effect(() => {
      const slot = this.releaseSlot();
      const id = this.app.id();
      untracked(() => {
        if (slot) {
          void this.loadSource(slot, id);
          this.releaseDialog?.nativeElement.showModal();
        } else {
          this.sourceRequest++;
          this.sourceLoading = false;
          this.releaseDialog?.nativeElement.close();
        }
      });
    });
  }
  private async loadSource(slot: ServiceEnvironment, id: string) {
    const request = ++this.sourceRequest;
    this.release = { version: '', image: '', yaml: '', port: slot.appPort ?? 4000 };
    this.sourceLoading = true;
    try {
      const source = await this.api.request<{ composeYaml: string | null; dockerImage: string | null; appPort: number | null }>(
        `/services/${encodeURIComponent(id)}/environments/${encodeURIComponent(slot.label)}/release-source`,
      );
      if (request !== this.sourceRequest || this.app.id() !== id || this.releaseSlot()?.id !== slot.id) return;
      this.release = { version: '', image: source.dockerImage ?? '', yaml: source.composeYaml ?? '', port: source.appPort ?? slot.appPort ?? 4000 };
    } catch {
      if (request === this.sourceRequest) this.error.set('Could not load the current release. Paste or upload its configuration to continue.');
    } finally {
      if (request === this.sourceRequest) this.sourceLoading = false;
    }
  }

  closeRelease() {
    this.sourceRequest++;
    this.sourceLoading = false;
    this.composeLoading = false;
    this.app.releaseSlot.set(null);
  }
  async deploy() {
    const preview = this.releaseSlot();
    if (!preview || !canDeployToSlot(preview) || this.composeLoading || this.sourceLoading) return;
    if (preview.runtimeKind === 'docker-compose' && !this.release.yaml.trim()) {
      this.error.set('Paste or upload Compose YAML.');
      return;
    }
    await this.app.actions.run(async () => {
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
