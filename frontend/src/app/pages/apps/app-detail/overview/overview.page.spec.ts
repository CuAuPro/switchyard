import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  Service,
  ServiceEnvironment,
} from '../../../../core/models/service.model';
import { ApiService } from '../../../../core/services/api.service';
import { AppDetailState } from '../app-detail-state.service';
import { AppOverviewPageComponent } from './overview.page';

describe('slot runtime actions', () => {
  const service = signal<Service | null>(null);
  const state = {
    id: signal(''),
    service,
    pending: signal(null),
    actions: { busy: signal(false), canOperate: () => true },
    openRelease: jasmine.createSpy(),
    isPromotable: () => false,
    confirmPromotion: jasmine.createSpy(),
    slotAction: jasmine.createSpy(),
  };
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppOverviewPageComponent],
      providers: [
        provideRouter([]),
        { provide: AppDetailState, useValue: state },
        { provide: ApiService, useValue: {} },
      ],
    }).compileComponents();
  });
  function render(
    containerState: ServiceEnvironment['containerState'],
    isActive = false,
  ) {
    const slot = {
      id: 'slot',
      label: 'slot-b',
      containerState,
      isActive,
      revision: 'v1',
      images: [],
      status: 'unknown',
      targetUrl: 'http://slot:4000',
      hostPort: 4100,
      appPort: 4000,
      containerName: 'orders-slot-b',
    } as ServiceEnvironment;
    service.set({
      id: 'orders',
      name: 'Orders',
      hostname: 'orders.localhost',
      environments: [slot],
      routingStatus: 'ready',
      routes: [],
    } as unknown as Service);
    const fixture = TestBed.createComponent(AppOverviewPageComponent);
    fixture.detectChanges();
    return {
      fixture,
      buttons: [
        ...fixture.nativeElement.querySelectorAll('button'),
      ] as HTMLButtonElement[],
    };
  }
  it('shows an absent container with a recreation action and no remove action', () => {
    const { fixture, buttons } = render('missing');
    expect(fixture.nativeElement.textContent).toContain('Not present');
    expect(
      buttons.some((button) =>
        button.textContent?.includes('Recreate container'),
      ),
    ).toBeTrue();
    expect(
      buttons.some((button) =>
        button.textContent?.includes('Remove container'),
      ),
    ).toBeFalse();
  });
  it('allows stopping a running production slot', () => {
    const { buttons } = render('running', true);
    const stop = buttons.find(
      (button) => button.textContent?.trim() === 'Stop slot',
    )!;
    expect(stop.disabled).toBeFalse();
    stop.click();
    expect(state.slotAction).toHaveBeenCalledWith(
      jasmine.objectContaining({ isActive: true }),
      'stop',
    );
  });
  it('offers Start slot after production is stopped', () => {
    const { fixture, buttons } = render('stopped', true);
    expect(
      buttons.find((button) => button.textContent?.trim() === 'Start slot')
        ?.disabled,
    ).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Receiving live traffic',
    );
  });
  it('enables Deploy for stopped production', () => {
    const { buttons } = render('stopped', true);
    const deploy = buttons.find(button => button.textContent?.trim() === 'Deploy')!;
    expect(deploy.disabled).toBeFalse();
    deploy.click();
    expect(state.openRelease).toHaveBeenCalledWith(jasmine.objectContaining({ isActive: true, containerState: 'stopped' }));
  });
  for (const containerState of ['running', 'unknown', 'missing'] as const) {
    it(`blocks Deploy for ${containerState} production`, () => {
      const { buttons } = render(containerState, true);
      expect(buttons.find(button => button.textContent?.trim() === 'Deploy')!.disabled).toBeTrue();
    });
  }
  it('distinguishes an unreachable runtime from a removed container', () => {
    const { fixture, buttons } = render('unknown');
    expect(fixture.nativeElement.textContent).toContain('Runtime unreachable');
    expect(fixture.nativeElement.textContent).not.toContain('Not present');
    expect(
      buttons.find(
        (button) => button.textContent?.trim() === 'Remove container',
      )?.disabled,
    ).toBeTrue();
  });
});
