import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiService } from '../../../core/services/api.service';
import { ReleaseDraftsService } from '../../../core/services/release-drafts.service';
import { WorkspaceActions } from '../../workspace/workspace-actions.service';
import { NewAppPageComponent } from './new-app.page';

describe('Compose healthcheck selection', () => {
  const api = {
    request: jasmine.createSpy().and.resolveTo({ name: 'Example', routes: [] }),
  };
  const actions = {
    busy: signal(false),
    canOperate: () => true,
    error: signal(''),
    run: async (action: () => Promise<void>) => action(),
  };
  beforeEach(async () => {
    api.request.calls.reset();
    await TestBed.configureTestingModule({
      imports: [NewAppPageComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: WorkspaceActions, useValue: actions },
        {
          provide: ReleaseDraftsService,
          useValue: { remember: jasmine.createSpy() },
        },
      ],
    }).compileComponents();
  });
  it('requires a full production hostname and includes it in the route review request', async () => {
    const fixture = TestBed.createComponent(NewAppPageComponent);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input[name="hostname"]') as HTMLInputElement;
    expect(input.required).toBeTrue();
    fixture.componentInstance.draft.hostname = 'ui.dashboard.example.com';
    fixture.componentInstance.draft.name = 'Frontend of App';
    await fixture.componentInstance.createApp();
    expect(api.request).toHaveBeenCalledWith('/services/preflight', 'POST', jasmine.objectContaining({ hostname: 'ui.dashboard.example.com', name: 'Frontend of App' }));
  });

  it('locks the dropdown when Compose YAML contains an enabled healthcheck', async () => {
    const fixture = TestBed.createComponent(NewAppPageComponent);
    const page = fixture.componentInstance;
    page.draft.runtime = 'docker-compose';
    page.draft.healthMode = 'disabled';
    page.draft.yaml =
      'services:\n  app:\n    image: example/app\n    expose: [8080]\n    healthcheck:\n      test: [CMD, check]';
    fixture.detectChanges();
    await fixture.whenStable();
    const select = fixture.nativeElement.querySelector(
      'select[name="health"]',
    ) as HTMLSelectElement;
    expect(select.disabled).toBeTrue();
    expect(select.value).toBe('container');
    expect(api.request).not.toHaveBeenCalled();
    await page.createApp();
    expect(api.request).toHaveBeenCalledWith(
      '/services/preflight',
      'POST',
      jasmine.objectContaining({ healthCheckMode: 'container' }),
    );
  });
  it('unlocks the control when the check is removed or explicitly disabled', async () => {
    const fixture = TestBed.createComponent(NewAppPageComponent);
    const page = fixture.componentInstance;
    page.draft.runtime = 'docker-compose';
    for (const yaml of [
      'services: { app: { healthcheck: { disable: true } } }',
      'services: { app: { healthcheck: { test: [NONE] } } }',
      'services: { app: { image: example/app } }',
      'services: [',
    ]) {
      page.draft.yaml = yaml;
      fixture.detectChanges();
      await fixture.whenStable();
      expect(
        (
          fixture.nativeElement.querySelector(
            'select[name="health"]',
          ) as HTMLSelectElement
        ).disabled,
      ).toBeFalse();
    }
  });
});
