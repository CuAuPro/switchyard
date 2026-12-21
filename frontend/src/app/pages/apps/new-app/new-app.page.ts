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
import { ConfigurationFileInputComponent } from '../../workspace/configuration-file-input.component';
import { hasComposeHealthcheck } from '../../workspace/compose-health';
import { WorkspaceActions } from '../../workspace/workspace-actions.service';
type Review = { name: string; routes: { live: string; preview: string }[] };

@Component({
  selector: 'app-new-app',
  imports: [FormsModule, RouterLink, ConfigurationFileInputComponent],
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
  variablesLoading = false;
  composeLoading = false;
  draft = {
    name: '',
    hostname: '',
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
    publishHostPorts: false,
  };
  private detectedYaml = '';
  private detectedHealthcheck = false;
  get composeHasHealthcheck() {
    if (this.draft.runtime !== 'docker-compose') return false;
    if (this.draft.yaml !== this.detectedYaml) {
      this.detectedYaml = this.draft.yaml;
      this.detectedHealthcheck = hasComposeHealthcheck(this.draft.yaml);
    }
    return this.detectedHealthcheck;
  }
  get healthMode(): HealthCheckMode {
    return this.composeHasHealthcheck ? 'container' : this.draft.healthMode;
  }
  private draftPayload() {
    const app = this.draft;
    const workload =
      app.runtime === 'docker'
        ? { dockerImage: app.image.trim(), appPort: app.port }
        : { composeYaml: app.yaml };
    return {
      name: app.name,
      hostname: app.hostname,
      description: app.description,
      healthCheckMode: this.healthMode,
      healthEndpoint:
        this.healthMode === 'endpoint' ? app.healthPath : undefined,
      registryHost: app.registryHost || undefined,
      registryUsername: app.registryUser || undefined,
      registryPassword: app.registryPassword || undefined,
      environments: ['slot-a', 'slot-b'].map((label) => ({
        label,
        runtimeKind: app.runtime,
        ...workload,
        envVars: parseVariables(app.variables),
        publishHostPorts: app.runtime === 'docker' && app.publishHostPorts,
      })),
    };
  }

  async createApp() {
    if (this.variablesLoading || this.composeLoading) return;
    if (this.draft.runtime === 'docker-compose' && !this.draft.yaml.trim()) {
      this.actions.error.set('Paste or upload Compose YAML.');
      return;
    }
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
}
