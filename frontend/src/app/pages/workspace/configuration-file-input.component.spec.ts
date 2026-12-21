import { TestBed } from '@angular/core/testing';
import { ConfigurationFileInputComponent } from './configuration-file-input.component';

describe('ConfigurationFileInputComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ConfigurationFileInputComponent],
    }).compileComponents();
  });

  function setup() {
    const fixture = TestBed.createComponent(ConfigurationFileInputComponent);
    fixture.detectChanges();
    const emitted = jasmine.createSpy('valueChange');
    fixture.componentInstance.valueChange.subscribe(emitted);
    const upload = spyOn(fixture.componentInstance, 'upload').and.callThrough();
    const input = fixture.nativeElement.querySelector(
      'input[type=file]',
    ) as HTMLInputElement;
    const choose = (file: File) => {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return upload.calls.mostRecent().returnValue;
    };
    return {
      fixture,
      component: fixture.componentInstance,
      emitted,
      input,
      choose,
    };
  }

  it('loads a chosen file into the editable draft without submitting a form', async () => {
    const { fixture, component, emitted, input, choose } = setup();
    const text = '# Comment\nKEY="value"\n';
    await choose(new File([text], '.env'));
    await fixture.whenStable();
    expect(emitted).toHaveBeenCalledOnceWith(text);
    fixture.componentRef.setInput('value', emitted.calls.mostRecent().args[0]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').value).toBe(text);
    expect(component.loading()).toBeFalse();
    expect(input.value).toBe('');
  });

  it('preserves the current draft and shows a line-number error for an invalid upload', async () => {
    const { fixture, component, emitted, choose } = setup();
    fixture.componentRef.setInput('value', 'KEEP=current');
    await choose(new File(['# Comment\ninvalid secret-value'], '.env'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(emitted).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('textarea').value).toBe(
      'KEEP=current',
    );
    expect(component.error()).toContain('line 2');
    expect(
      fixture.nativeElement.querySelector('[role=alert]').textContent,
    ).not.toContain('secret-value');
  });

  it('disables both entry methods for a running or unavailable slot', async () => {
    const { fixture, emitted, choose } = setup();
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').disabled).toBeTrue();
    expect(fixture.nativeElement.querySelector('input').disabled).toBeTrue();
    await choose(new File(['KEY=value'], '.env'));
    await fixture.whenStable();
    expect(emitted).not.toHaveBeenCalled();
  });

  it('does not apply an upload to a different app or slot after an asynchronous read', async () => {
    const { fixture, component, emitted } = setup();
    fixture.componentRef.setInput('context', 'app:slot-a');
    let finish!: (text: string) => void;
    const file = {
      size: 10,
      text: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    };
    const input = { files: [file], value: 'chosen' };
    const upload = component.upload({ target: input } as unknown as Event);
    expect(component.loading()).toBeTrue();
    fixture.componentRef.setInput('context', 'app:slot-b');
    finish('KEY=value');
    await upload;
    expect(emitted).not.toHaveBeenCalled();
    expect(component.loading()).toBeFalse();
    expect(input.value).toBe('');
  });

  it('does not emit file contents after navigating away', async () => {
    const { fixture, component, emitted } = setup();
    let finish!: (text: string) => void;
    const file = {
      size: 10,
      text: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    };
    const input = { files: [file], value: 'chosen' };
    const upload = component.upload({ target: input } as unknown as Event);
    fixture.destroy();
    finish('KEY=value');
    await upload;
    expect(emitted).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  it('switches between Paste and Upload without losing draft text', () => {
    const { fixture, emitted } = setup();
    fixture.componentRef.setInput('value', '# Keep this\nKEY=draft');
    fixture.detectChanges();
    const buttons = fixture.nativeElement.querySelectorAll(
      '.mode-switch button',
    );
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    buttons[1].click();
    fixture.detectChanges();
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    expect(fixture.nativeElement.querySelector('.choose-file')).not.toBeNull();
    buttons[0].click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').value).toBe(
      '# Keep this\nKEY=draft',
    );
    expect(emitted).not.toHaveBeenCalled();
  });

  it('shows the uploaded file and opens its contents with Review & edit', async () => {
    const { fixture, component, emitted, choose } = setup();
    component.selectMode('upload');
    fixture.detectChanges();
    await choose(new File(['# Settings\nKEY=value'], '.env.staging'));
    fixture.componentRef.setInput('value', emitted.calls.mostRecent().args[0]);
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('.file-summary').textContent,
    ).toContain('.env.staging');
    expect(
      fixture.nativeElement.querySelector('.file-summary').textContent,
    ).toContain('1 variable loaded');
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    fixture.nativeElement.querySelector('.review-button').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').value).toBe(
      '# Settings\nKEY=value',
    );
  });

  it('accepts a dropped file and clears the drag highlight', async () => {
    const { fixture, component, emitted } = setup();
    component.selectMode('upload');
    fixture.detectChanges();
    const transfer = new DataTransfer();
    transfer.items.add(new File(['KEY=dropped'], '.env'));
    const drop = spyOn(component, 'drop').and.callThrough();
    const panel = fixture.nativeElement.querySelector('.upload-panel');
    panel.dispatchEvent(
      new DragEvent('dragover', { dataTransfer: transfer, cancelable: true }),
    );
    fixture.detectChanges();
    expect(panel.classList.contains('dragging')).toBeTrue();
    panel.dispatchEvent(
      new DragEvent('drop', { dataTransfer: transfer, cancelable: true }),
    );
    await drop.calls.mostRecent().returnValue;
    fixture.detectChanges();
    expect(emitted).toHaveBeenCalledOnceWith('KEY=dropped');
    expect(panel.classList.contains('dragging')).toBeFalse();
  });

  it('rejects multiple dropped files without replacing the draft', async () => {
    const { component, emitted } = setup();
    const transfer = new DataTransfer();
    transfer.items.add(new File(['A=one'], '.env'));
    transfer.items.add(new File(['B=two'], '.env.local'));
    await component.drop(new DragEvent('drop', { dataTransfer: transfer }));
    expect(emitted).not.toHaveBeenCalled();
    expect(component.error()).toContain('one .env file');
  });

  it('loads Compose YAML with its formatting intact and offers the same review flow', async () => {
    const { fixture, component, emitted, choose, input } = setup();
    fixture.componentRef.setInput('kind', 'compose');
    fixture.componentRef.setInput('label', 'Compose YAML');
    component.selectMode('upload');
    fixture.detectChanges();
    const yaml =
      '# Deployment\nservices:\n  app:\n    image: example/app:1.0\n    expose: [8080]\n';
    expect(input.accept).toContain('.yaml');
    expect(
      fixture.nativeElement.querySelector('.choose-file').textContent,
    ).toContain('Compose file');
    await choose(new File([yaml], 'docker-compose.yml'));
    fixture.componentRef.setInput('value', emitted.calls.mostRecent().args[0]);
    fixture.detectChanges();
    expect(emitted).toHaveBeenCalledOnceWith(yaml);
    expect(
      fixture.nativeElement.querySelector('.file-summary').textContent,
    ).toContain('5 lines loaded');
    fixture.nativeElement.querySelector('.review-button').click();
    fixture.detectChanges();
    const textarea = fixture.nativeElement.querySelector('textarea');
    expect(textarea.value).toBe(yaml);
    expect(textarea.getAttribute('aria-label')).toBe('Compose YAML');
  });

  it('rejects empty or oversized Compose files without changing the existing draft', async () => {
    const { fixture, component, emitted, choose } = setup();
    fixture.componentRef.setInput('kind', 'compose');
    fixture.componentRef.setInput('value', 'services: {}');
    await choose(new File(['  \n'], 'compose.yaml'));
    expect(component.error()).toContain('containing YAML');
    expect(emitted).not.toHaveBeenCalled();
    await choose(new File(['x'.repeat(65537)], 'compose.yaml'));
    expect(component.error()).toContain('Compose file under 64 KB');
    expect(emitted).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').value).toBe(
      'services: {}',
    );
  });

  it('requires Compose text in paste mode when requested by the containing form', () => {
    const { fixture } = setup();
    fixture.componentRef.setInput('kind', 'compose');
    fixture.componentRef.setInput('required', true);
    fixture.detectChanges();
    const textarea = fixture.nativeElement.querySelector(
      'textarea',
    ) as HTMLTextAreaElement;
    expect(textarea.checkValidity()).toBeFalse();
    fixture.componentRef.setInput('value', 'services: {}');
    fixture.detectChanges();
    expect(textarea.checkValidity()).toBeTrue();
  });
});
