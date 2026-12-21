import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ServiceEnvironment } from '../../../../core/models/service.model';
import { ApiService } from '../../../../core/services/api.service';
import { AppDetailState } from '../app-detail-state.service';
import { DeployReleaseComponent } from './deploy-release.component';

describe('deployment source prefill', () => {
  const slot = (label: string) => ({ id: label, label, runtimeKind: 'docker-compose', isActive: false, appPort: 8080 }) as ServiceEnvironment;
  let state: any;
  let api: { request: jasmine.Spy };
  beforeEach(async () => {
    state = {
      id: signal('app'), releaseSlot: signal<ServiceEnvironment | null>(null), pending: signal(null),
      actions: { busy: signal(false), error: signal(''), run: (fn: () => Promise<void>) => fn() },
      path: () => '/services/app', refresh: jasmine.createSpy().and.resolveTo(),
    };
    api = { request: jasmine.createSpy().and.resolveTo({ composeYaml: 'services: { app: { image: "example/app:2", expose: [8080] } }', dockerImage: null, appPort: 8080 }) };
    await TestBed.configureTestingModule({
      imports: [DeployReleaseComponent], providers: [{ provide: AppDetailState, useValue: state }, { provide: ApiService, useValue: api }],
    }).compileComponents();
  });

  it('loads the selected slot YAML after a fresh page load and submits the edited revision', async () => {
    const fixture = TestBed.createComponent(DeployReleaseComponent);
    state.releaseSlot.set(slot('slot-a'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(api.request).toHaveBeenCalledWith('/services/app/environments/slot-a/release-source');
    expect(fixture.componentInstance.release.yaml).toContain('example/app:2');
    fixture.componentInstance.release.yaml = 'edited YAML';
    fixture.componentInstance.release.version = 'My release';
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance.release.yaml).toBe('edited YAML');
    await fixture.componentInstance.deploy();
    expect(api.request).toHaveBeenCalledWith('/services/app/deployments', 'POST', jasmine.objectContaining({ environmentLabel: 'slot-a', composeYaml: 'edited YAML', version: 'My release' }));
  });

  it('ignores a delayed response for a previously selected slot', async () => {
    let resolveA!: (value: any) => void;
    api.request.and.callFake((path: string) => path.includes('slot-a') ? new Promise(resolve => resolveA = resolve) : Promise.resolve({ composeYaml: 'slot B YAML', dockerImage: null, appPort: 8080 }));
    const fixture = TestBed.createComponent(DeployReleaseComponent);
    state.releaseSlot.set(slot('slot-a'));
    fixture.detectChanges();
    expect(fixture.componentInstance.sourceLoading).toBeTrue();
    state.releaseSlot.set(slot('slot-b'));
    fixture.detectChanges();
    await fixture.whenStable();
    resolveA({ composeYaml: 'old slot A YAML', dockerImage: null, appPort: 8080 });
    await fixture.whenStable();
    expect(fixture.componentInstance.release.yaml).toBe('slot B YAML');
  });

  it('blocks submission while the current source is loading', async () => {
    api.request.and.returnValue(new Promise(() => {}));
    const fixture = TestBed.createComponent(DeployReleaseComponent);
    state.releaseSlot.set(slot('slot-a'));
    fixture.detectChanges();
    await fixture.componentInstance.deploy();
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('button[type="submit"]').disabled).toBeTrue();
    fixture.componentInstance.closeRelease();
    expect(fixture.componentInstance.sourceLoading).toBeFalse();
  });
});
