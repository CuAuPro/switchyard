import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { RealtimeService } from '../../core/services/realtime.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspacePageComponent } from './workspace.page';

describe('workspace notifications', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [WorkspacePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { role: signal('admin'), logout: jasmine.createSpy() },
        },
        {
          provide: RealtimeService,
          useValue: {
            state: signal('live'),
            connect: jasmine.createSpy(),
            disconnect: jasmine.createSpy(),
          },
        },
        {
          provide: ThemeService,
          useValue: { theme: signal('light'), setTheme: jasmine.createSpy() },
        },
      ],
    }).compileComponents();
  });
  afterEach(() => window.scrollTo(0, 0));

  it('keeps an error visible inside the viewport after scrolling down a long page', () => {
    const fixture = TestBed.createComponent(WorkspacePageComponent);
    fixture.nativeElement.style.minHeight = '220vh';
    fixture.componentInstance.actions.error.set(
      'Configure the shared Docker network.',
    );
    fixture.detectChanges();
    const stack = fixture.nativeElement.querySelector(
      '.toast-stack',
    ) as HTMLElement;
    const before = stack.getBoundingClientRect();
    window.scrollTo(0, window.innerHeight);
    expect(window.scrollY).toBeGreaterThan(0);
    const after = stack.getBoundingClientRect();
    expect(after.top).toBeGreaterThanOrEqual(0);
    expect(after.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(after.right).toBeLessThanOrEqual(window.innerWidth);
    expect(after.bottom).toBeCloseTo(before.bottom, 0);
  });

  it('allows dismissing both errors and success notifications without affecting page controls', () => {
    const fixture = TestBed.createComponent(WorkspacePageComponent);
    const actions = fixture.componentInstance.actions;
    actions.error.set('Example error');
    actions.feedback.set('Saved successfully');
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[role=alert]').textContent,
    ).toContain('Example error');
    fixture.nativeElement.querySelector('[aria-label="Dismiss error"]').click();
    fixture.detectChanges();
    expect(actions.error()).toBe('');
    expect(fixture.nativeElement.querySelector('[role=alert]')).toBeNull();
    fixture.nativeElement
      .querySelector('[aria-label="Dismiss notification"]')
      .click();
    fixture.detectChanges();
    expect(actions.feedback()).toBe('');
    expect(fixture.nativeElement.querySelector('.toast')).toBeNull();
  });
});
