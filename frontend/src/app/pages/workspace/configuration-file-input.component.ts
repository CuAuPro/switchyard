import {
  Component,
  DestroyRef,
  inject,
  effect,
  computed,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { parseVariables, readVariablesFile } from './environment-variables';

@Component({
  selector: 'app-configuration-file-input',
  templateUrl: './configuration-file-input.component.html',
  styleUrl: './configuration-file-input.component.scss',
})
export class ConfigurationFileInputComponent {
  private readonly destroyRef = inject(DestroyRef);
  readonly value = input('');
  readonly valueChange = output<string>();
  readonly label = input('Environment variables');
  readonly kind = input<'env' | 'compose'>('env');
  readonly required = input(false);
  readonly format = computed(() =>
    this.kind() === 'compose'
      ? {
          accept: '.yml,.yaml,text/yaml,application/yaml,text/plain',
          inputLabel: 'Choose a Compose YAML file',
          modeLabel: 'Compose YAML input method',
          fieldName: 'compose',
          placeholder:
            'services:\n  app:\n    image: registry.example.com/app:1.0\n    expose: [8080]',
          pasteHelp: 'Paste your Compose YAML, including any comments.',
          dropTitle: 'Drop your Compose file here',
          fileTypes: '.yml or .yaml files',
          oneFileError: 'Choose one Compose file at a time.',
          readError: 'Could not read the Compose file.',
        }
      : {
          accept:
            '.env,.env.local,.env.production,.env.staging,.txt,text/plain',
          inputLabel: 'Choose an environment file',
          modeLabel: 'Environment variable input method',
          fieldName: 'variables',
          placeholder: '# Application settings\nNODE_ENV=production\nKEY=value',
          pasteHelp:
            'Paste your .env contents. Comments and quoted values are supported.',
          dropTitle: 'Drop your .env file here',
          fileTypes: '.env files',
          oneFileError: 'Choose one .env file at a time.',
          readError: 'Could not read the .env file.',
        },
  );
  readonly rows = input(5);
  readonly disabled = input(false);
  readonly context = input('');
  readonly loading = model(false);
  readonly error = signal('');
  readonly mode = signal<'paste' | 'upload'>('paste');
  readonly dragging = signal(false);
  readonly fileInfo = signal<{
    name: string;
    size: string;
    summary: string;
  } | null>(null);

  constructor() {
    effect(() => {
      this.context();
      this.error.set('');
      this.fileInfo.set(null);
      this.dragging.set(false);
    });
  }

  selectMode(mode: 'paste' | 'upload') {
    if (!this.disabled() && !this.loading()) this.mode.set(mode);
  }

  dragOver(event: DragEvent) {
    event.preventDefault();
    if (!this.disabled() && !this.loading()) {
      this.dragging.set(true);
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    }
  }

  async drop(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    if (this.disabled() || this.loading()) return;
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    if (files.length !== 1) {
      this.error.set(this.format().oneFileError);
      return;
    }
    await this.loadFile(files[0]);
  }

  edit(value: string) {
    this.error.set('');
    this.fileInfo.set(null);
    this.valueChange.emit(value);
  }

  async upload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || this.disabled() || this.loading()) return;
    try {
      await this.loadFile(file);
    } finally {
      input.value = '';
    }
  }

  private async loadFile(file: File) {
    const context = this.context();
    this.error.set('');
    this.loading.set(true);
    try {
      let text: string;
      if (this.kind() === 'compose') {
        if (file.size > 64 * 1024)
          throw new Error('Select a Compose file under 64 KB.');
        text = await file.text();
        if (!text.trim())
          throw new Error('Select a Compose file containing YAML.');
      } else {
        text = await readVariablesFile(file);
      }
      // Do not put an upload into a different slot if selection changed while reading.
      if (
        !this.destroyRef.destroyed &&
        !this.disabled() &&
        context === this.context()
      ) {
        const count =
          this.kind() === 'compose'
            ? text.trimEnd().split(/\r?\n/).length
            : Object.keys(parseVariables(text)).length;
        const unit = this.kind() === 'compose' ? 'line' : 'variable';
        this.fileInfo.set({
          name: file.name,
          size:
            file.size < 1024
              ? `${file.size} B`
              : `${(file.size / 1024).toFixed(1)} KB`,
          summary: `${count} ${unit}${count === 1 ? '' : 's'} loaded`,
        });
        this.valueChange.emit(text);
      }
    } catch (error) {
      if (!this.destroyRef.destroyed && context === this.context()) {
        this.error.set(
          error instanceof Error ? error.message : this.format().readError,
        );
      }
    } finally {
      if (!this.destroyRef.destroyed) this.loading.set(false);
    }
  }
}
