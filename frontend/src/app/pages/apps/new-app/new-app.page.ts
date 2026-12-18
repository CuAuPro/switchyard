import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  HealthCheckMode,
  RuntimeKind,
  Service,
} from '../../../core/models/service.model';
import { ApiService } from '../../../core/services/api.service';
import { ReleaseDraftsService } from '../../../core/services/release-drafts.service';
import { parseVariables } from '../../workspace/environment-variables';
import { WorkspaceActions } from '../../workspace/workspace-actions.service';
type Review = { name: string; routes: { live: string; preview: string }[] };

@Component({
  selector: 'app-new-app',
  imports: [FormsModule, RouterLink],
  templateUrl: './new-app.page.html',
  styleUrl: './new-app.page.scss',
})
export class NewAppPageComponent {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly releaseDrafts = inject(ReleaseDraftsService);
  readonly actions = inject(WorkspaceActions);
  readonly canOperate = this.actions.canOperate;
  readonly busy = this.actions.busy;
  readonly review = signal<Review | null>(null);
  private draftId?: string;
  draft = {
    name: '',
    description: '',
    runtime: 'docker' as RuntimeKind,
    image: '',
    port: 4000,
    yaml: '',
    healthMode: 'container' as HealthCheckMode,
    healthPath: '',
    registryHost: '',
    registryUser: '',
    registryPassword: '',
    variables: '',
  };
  private draftPayload() {
    const app = this.draft;
    const workload =
      app.runtime === 'docker'
        ? { dockerImage: app.image.trim(), appPort: app.port }
        : { composeYaml: app.yaml };
    return {
      name: app.name,
      description: app.description,
      healthCheckMode: app.healthMode,
      healthEndpoint:
        app.healthMode === 'endpoint' ? app.healthPath : undefined,
      registryHost: app.registryHost || undefined,
      registryUsername: app.registryUser || undefined,
      registryPassword: app.registryPassword || undefined,
      environments: ['slot-a', 'slot-b'].map((label) => ({
        label,
        runtimeKind: app.runtime,
        ...workload,
        envVars: parseVariables(app.variables),
      })),
    };
  }

  async createApp() {
    await this.actions.run(async () => {
      const payload = this.draftPayload();
      if (!this.review()) {
        this.review.set(
          await this.api.request<Review>(
            '/services/preflight',
            'POST',
            payload,
          ),
        );
        return;
      }
      if (!this.draftId)
        this.draftId = (
          await this.api.request<Service>('/services', 'POST', payload)
        ).id;
      this.releaseDrafts.remember(this.draftId, {
        version: '',
        image: this.draft.image,
        yaml: this.draft.yaml,
        port: this.draft.port,
      });
      await this.api.request(
        '/services/' + encodeURIComponent(this.draftId) + '/deployments',
        'POST',
        {
          environmentLabel: 'slot-a',
          bothSlots: true,
          dockerImage:
            this.draft.runtime === 'docker'
              ? this.draft.image.trim()
              : undefined,
          composeYaml:
            this.draft.runtime === 'docker-compose'
              ? this.draft.yaml
              : undefined,
        },
      );
      await this.router.navigate(['/apps', this.draftId]);
    });
  }
  async uploadCompose(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 64 * 1024) {
      this.actions.error.set('Select a Compose file under 64 KB.');
      return;
    }
    await this.actions.run(async () => {
      this.draft.yaml = await file.text();
      this.review.set(null);
    });
  }
}
