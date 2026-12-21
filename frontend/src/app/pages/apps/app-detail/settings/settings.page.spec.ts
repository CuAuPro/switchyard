import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  Service,
  ServiceEnvironment,
} from '../../../../core/models/service.model';
import { ApiService } from '../../../../core/services/api.service';
import { AppDetailState } from '../app-detail-state.service';
import { AppSettingsPageComponent } from './settings.page';

describe('slot host port settings', () => {
  const slot = (
    label: string,
    publishHostPorts = false,
  ): ServiceEnvironment => ({
    id: label,
    label,
    runtimeKind: 'docker',
    targetUrl: 'http://slot:8080',
    isActive: label === 'slot-a',
    containerState: 'running',
    revision: 'v1',
    images: [],
    status: 'healthy',
    hostPort: null,
    appPort: 8080,
    containerName: label,
    publishHostPorts,
  });
  const service = signal<Service | null>(null);
  const api = { request: jasmine.createSpy() };
  const state = {
    service,
    pending: signal(null),
    path: () => '/services/orders',
    deleteApp: jasmine.createSpy(),
    actions: {
      busy: signal(false),
      canOperate: () => true,
      feedback: signal(''),
      run: async (action: () => Promise<void>) => action(),
    },
  };
  beforeEach(async () => {
    api.request.calls.reset();
    service.set({
      id: 'orders',
      name: 'Orders',
      hostname: 'orders.localhost',
      environments: [slot('slot-a'), slot('slot-b', true)],
      autoFailover: false,
      healthFreshnessMs: 60000,
      routingStatus: 'ready',
      routes: [],
      operations: [],
      deployments: [],
      activities: [],
    });
    await TestBed.configureTestingModule({
      imports: [AppSettingsPageComponent],
      providers: [
        { provide: AppDetailState, useValue: state },
        { provide: ApiService, useValue: api },
      ],
    }).compileComponents();
  });
  it('previews and saves an independent hostname while containers are running', async () => {
    const fixture = TestBed.createComponent(AppSettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const page = fixture.componentInstance;
    expect(page.settings.hostname).toBe('orders.localhost');
    page.settings.hostname = 'ui.other-project.net';
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('staging-ui.other-project.net');
    api.request.and.resolveTo({ ...service()!, hostname: 'ui.other-project.net' });
    await page.saveSettings();
    expect(api.request).toHaveBeenCalledOnceWith('/services/orders', 'PATCH', jasmine.objectContaining({ hostname: 'ui.other-project.net' }));
    expect(service()?.hostname).toBe('ui.other-project.net');
  });
  it('shows that existing apps without a hostname need configuration', async () => {
    service.set({ ...service()!, hostname: null });
    const fixture = TestBed.createComponent(AppSettingsPageComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Set a production hostname');
  });

  it('defaults to private access and saves a changed flag without recreating the container', async () => {
    const fixture = TestBed.createComponent(AppSettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector(
      'input[name="publish-host-ports"]',
    ) as HTMLInputElement;
    expect(input.checked).toBeFalse();
    expect(input.disabled).toBeFalse();
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    api.request.and.resolveTo(service());
    await fixture.componentInstance.saveNetworking();
    expect(api.request).toHaveBeenCalledOnceWith('/services/orders', 'PATCH', {
      environments: [{ label: 'slot-a', publishHostPorts: true }],
    });
    expect(state.actions.feedback()).toContain('Recreate or redeploy');
  });
  it('loads the selected slot own setting rather than applying one slot to both', async () => {
    const fixture = TestBed.createComponent(AppSettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentInstance.selectSlot('slot-b');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance.slotSettings.publishHostPorts).toBeTrue();
    expect(
      (
        fixture.nativeElement.querySelector(
          'input[name="publish-host-ports"]',
        ) as HTMLInputElement
      ).checked,
    ).toBeTrue();
    fixture.componentInstance.selectSlot('slot-a');
    expect(fixture.componentInstance.slotSettings.publishHostPorts).toBeFalse();
  });
  it('shows when a legacy container still has a host mapping even with the desired setting disabled', async () => {
    const app = service()!;
    service.set({
      ...app,
      environments: [{ ...app.environments[0], hostPort: 4100 }],
    });
    const fixture = TestBed.createComponent(AppSettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('4100');
    expect(fixture.nativeElement.textContent).toContain(
      'Recreate it to remove',
    );
  });
  it('disables the health selector when the stored Compose YAML contains a healthcheck', async () => {
    service.set({ ...service()!, composeHasHealthcheck: true });
    const fixture = TestBed.createComponent(AppSettingsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const select = fixture.nativeElement.querySelector(
      'select[name="health"]',
    ) as HTMLSelectElement;
    expect(select.disabled).toBeTrue();
    expect(select.value).toBe('container');
    service.set({ ...service()!, composeHasHealthcheck: false });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(select.disabled).toBeFalse();
  });
});
