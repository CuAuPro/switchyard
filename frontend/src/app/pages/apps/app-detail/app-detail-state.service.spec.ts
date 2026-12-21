import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiService } from '../../../core/services/api.service';
import { RealtimeService } from '../../../core/services/realtime.service';
import {
  Service,
  ServiceEnvironment,
} from '../../../core/models/service.model';
import { PageLoader } from '../../workspace/page-loader.service';
import {
  Confirmation,
  WorkspaceActions,
} from '../../workspace/workspace-actions.service';
import { AppDetailState } from './app-detail-state.service';

describe('AppDetailState slot confirmations', () => {
  const api = { request: jasmine.createSpy().and.resolveTo({}) };
  const loader = {
    watch: jasmine.createSpy(),
    refresh: jasmine.createSpy().and.resolveTo(),
    loading: signal(false),
  };
  const actions = {
    confirmation: signal<Confirmation | null>(null),
    feedback: signal(''),
  };
  let state: AppDetailState;
  const slot = (isActive: boolean) =>
    ({
      id: 'a',
      label: 'slot-a',
      isActive,
      containerState: 'running',
    }) as ServiceEnvironment;
  beforeEach(() => {
    api.request.calls.reset();
    loader.refresh.calls.reset();
    actions.confirmation.set(null);
    TestBed.configureTestingModule({
      providers: [
        AppDetailState,
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: {} },
        { provide: RealtimeService, useValue: { state: () => 'live' } },
        { provide: PageLoader, useValue: loader },
        { provide: WorkspaceActions, useValue: actions },
      ],
    });
    state = TestBed.inject(AppDetailState);
    state.id.set('orders');
    state.service.set({ name: 'Orders', autoFailover: false } as Service);
  });

  it('opens the deployment dialog for stopped production only', () => {
    const production = { ...slot(true), containerState: 'stopped' } as ServiceEnvironment;
    state.openRelease(production);
    expect(state.releaseSlot()).toBe(production);
    state.releaseSlot.set(null);
    state.openRelease(slot(true));
    expect(state.releaseSlot()).toBeNull();
  });

  it('requires a separate danger confirmation before stopping production', async () => {
    state.slotAction(slot(true), 'stop');
    const initial = actions.confirmation()!;
    expect(initial.danger).toBeFalse();
    expect(api.request).not.toHaveBeenCalled();
    await initial.run();
    const danger = actions.confirmation()!;
    expect(danger).not.toBe(initial);
    expect(danger.danger).toBeTrue();
    expect(danger.title).toBe('Stop production?');
    expect(danger.description).toContain('does not switch Caddy');
    expect(api.request).not.toHaveBeenCalled();
    await danger.run();
    expect(api.request).toHaveBeenCalledOnceWith(
      '/services/orders/environments/slot-a/stop',
      'POST',
      { confirmProductionStop: true },
    );
    expect(loader.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not stop production when the danger warning is cancelled', async () => {
    state.slotAction(slot(true), 'stop');
    await actions.confirmation()!.run();
    actions.confirmation.set(null);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('keeps the normal confirmation for stopping staging', async () => {
    state.slotAction(slot(false), 'stop');
    await actions.confirmation()!.run();
    expect(api.request).toHaveBeenCalledOnceWith(
      '/services/orders/environments/slot-a/stop',
      'POST',
      undefined,
    );
  });

  it('offers recreation of an absent container using the saved slot', async () => {
    state.slotAction({ ...slot(false), containerState: 'missing' }, 'start');
    expect(actions.confirmation()!.label).toBe('Recreate container');
    await actions.confirmation()!.run();
    expect(api.request).toHaveBeenCalledOnceWith(
      '/services/orders/environments/slot-a/start',
      'POST',
      undefined,
    );
  });
});
