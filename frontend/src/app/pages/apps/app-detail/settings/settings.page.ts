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
import { AppDetailState } from '../app-detail-state.service';

@Component({
  selector: 'app-settings',
  imports: [FormsModule, TitleCasePipe],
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
    description: '',
    healthMode: 'container' as HealthCheckMode,
    healthPath: '',
    autoFailover: false,
    registryHost: '',
    registryUser: '',
    registryPassword: '',
  };
  slotSettings = { slot: 'slot-a', variables: '', remove: [] as string[] };
  private populatedId = '';
  constructor() {
    effect(() => {
      const app = this.service();
      if (app && app.id !== this.populatedId) {
        this.populateSettings(app);
        this.slotSettings = { slot: 'slot-a', variables: '', remove: [] };
        this.populatedId = app.id;
      }
    });
  }
  private populateSettings(app: Service) {
    this.settings = {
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
        description: this.settings.description,
        healthCheckMode: this.settings.healthMode,
        healthEndpoint:
          this.settings.healthMode === 'endpoint'
            ? this.settings.healthPath
            : undefined,
        autoFailover:
          this.settings.healthMode === 'disabled'
            ? false
            : this.settings.autoFailover,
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

  settingsSlot() {
    return this.service()?.environments.find(
      (slot) => slot.label === this.slotSettings.slot,
    );
  }

  toggleKey(key: string, checked: boolean) {
    this.slotSettings.remove = checked
      ? [...this.slotSettings.remove, key]
      : this.slotSettings.remove.filter((item) => item !== key);
  }

  async saveVariables() {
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
