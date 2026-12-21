import { TitleCasePipe } from '@angular/common';
import { Component, effect, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  HealthCheckMode,
  Service,
} from '../../../../core/models/service.model';
import { ApiService } from '../../../../core/services/api.service';
import { slotLabel } from '../../../workspace/app-display';
import { parseVariables } from '../../../workspace/environment-variables';
import { ConfigurationFileInputComponent } from '../../../workspace/configuration-file-input.component';
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-settings',
  imports: [FormsModule, TitleCasePipe, ConfigurationFileInputComponent],
  templateUrl: './settings.page.html',
  styleUrl: './settings.page.scss',
})
export class AppSettingsPageComponent {
  readonly app = inject(AppDetailState);
  private readonly api = inject(ApiService);
  readonly service = this.app.service;
  readonly busy = this.app.actions.busy;
  readonly canOperate = this.app.actions.canOperate;
  readonly pending = this.app.pending;
  readonly slotLabel = slotLabel;
  readonly deleteApp = this.app.deleteApp.bind(this.app);
  settings = {
    hostname: '',
    description: '',
    healthMode: 'container' as HealthCheckMode,
    healthPath: '',
    autoFailover: false,
    registryHost: '',
    registryUser: '',
    registryPassword: '',
  };
  slotSettings = {
    slot: 'slot-a',
    variables: '',
    remove: [] as string[],
    publishHostPorts: false,
  };
  variablesLoading = false;
  get composeHasHealthcheck() {
    return this.service()?.composeHasHealthcheck ?? false;
  }
  get healthMode(): HealthCheckMode {
    return this.composeHasHealthcheck ? 'container' : this.settings.healthMode;
  }
  private populatedId = '';
  constructor() {
    effect(() => {
      const app = this.service();
      if (app && app.id !== this.populatedId) {
        this.populateSettings(app);
        this.slotSettings = {
          slot: 'slot-a',
          variables: '',
          remove: [],
          publishHostPorts:
            app.environments.find((slot) => slot.label === 'slot-a')
              ?.publishHostPorts ?? false,
        };
        this.populatedId = app.id;
      }
    });
  }
  private populateSettings(app: Service) {
    this.settings = {
      hostname: app.hostname ?? '',
      description: app.description ?? '',
      healthMode: app.healthCheckMode ?? 'container',
      healthPath: app.healthEndpoint ?? '',
      autoFailover: app.autoFailover,
      registryHost: app.registryHost ?? '',
      registryUser: '',
      registryPassword: '',
    };
  }

  async saveSettings(clearRegistry = false) {
    await this.app.actions.run(async () => {
      const saved = await this.api.request<Service>(this.app.path(), 'PATCH', {
        hostname: this.settings.hostname,
        description: this.settings.description,
        healthCheckMode: this.healthMode,
        healthEndpoint:
          this.healthMode === 'endpoint' ? this.settings.healthPath : undefined,
        autoFailover:
          this.healthMode === 'disabled' ? false : this.settings.autoFailover,
        registryHost: this.settings.registryHost,
        registryUsername: clearRegistry
          ? ''
          : this.settings.registryUser || undefined,
        registryPassword: clearRegistry
          ? ''
          : this.settings.registryPassword || undefined,
      });
      this.service.set(saved);
      this.populateSettings(saved);
      this.app.actions.feedback.set('Settings saved.');
    });
  }

  get hostnamePreview() {
    const hostname = this.settings.hostname.trim().toLowerCase().replace(/\.$/, '');
    if (!hostname) return [];
    const [first, ...rest] = hostname.split('.');
    const hosts = new Set<string>();
    for (const slot of this.service()?.environments ?? []) {
      const routes = slot.composeRoutes ?? [];
      if (routes.length > 1) for (const route of routes) {
        const endpoint = route.serviceName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
        hosts.add([`${first}--${endpoint}`, ...rest].join('.'));
      } else hosts.add(hostname);
    }
    if (!hosts.size) hosts.add(hostname);
    return [...hosts].map(production => ({ production, staging: `staging-${production}` }));
  }

  settingsSlot() {
    return this.service()?.environments.find(
      (slot) => slot.label === this.slotSettings.slot,
    );
  }

  selectSlot(label: string) {
    this.slotSettings.slot = label;
    this.slotSettings.remove = [];
    this.slotSettings.publishHostPorts =
      this.settingsSlot()?.publishHostPorts ?? false;
  }

  async saveNetworking() {
    const label = this.slotSettings.slot;
    const publishHostPorts = this.slotSettings.publishHostPorts;
    await this.app.actions.run(async () => {
      const updated = await this.api.request<Service>(
        this.app.path(),
        'PATCH',
        {
          environments: [{ label, publishHostPorts }],
        },
      );
      this.service.set(updated);
      this.app.actions.feedback.set(
        'Port setting saved. Recreate or redeploy the slot to apply it.',
      );
    });
  }

  toggleKey(key: string, checked: boolean) {
    this.slotSettings.remove = checked
      ? [...this.slotSettings.remove, key]
      : this.slotSettings.remove.filter((item) => item !== key);
  }

  async saveVariables() {
    if (this.variablesLoading) return;
    await this.app.actions.run(async () => {
      const updated = await this.api.request<Service>(
        this.app.path(),
        'PATCH',
        {
          environments: [
            {
              label: this.slotSettings.slot,
              envVars: parseVariables(this.slotSettings.variables),
              removeEnvVars: this.slotSettings.remove,
            },
          ],
        },
      );
      this.service.set(updated);
      this.slotSettings.variables = '';
      this.slotSettings.remove = [];
      this.app.actions.feedback.set('Environment variables saved.');
    });
  }
}
