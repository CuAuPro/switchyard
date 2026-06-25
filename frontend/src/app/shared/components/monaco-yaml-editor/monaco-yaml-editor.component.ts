import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  effect,
  forwardRef,
  Input,
  NgZone,
  OnDestroy,
  ViewChild,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import type * as MonacoNamespace from 'monaco-editor';
import { ThemeService } from '../../../core/services/theme.service';

type MonacoApi = typeof MonacoNamespace;
type MonacoLoader = {
  (dependencies: string[], callback: () => void, errorCallback?: (error: unknown) => void): void;
  config(config: { paths: Record<string, string> }): void;
};

let monacoLoader: Promise<MonacoApi> | null = null;
let monacoCssLoaded = false;

function monacoAssetUrl(path: string) {
  return new URL(`assets/monaco/vs/${path}`, document.baseURI).toString();
}

function monacoBasePath() {
  return monacoAssetUrl('').replace(/\/$/, '');
}

function getMonacoRequire(): MonacoLoader | undefined {
  const candidate = (globalThis as typeof globalThis & { require?: unknown }).require;
  if (!candidate || typeof candidate !== 'function') {
    return undefined;
  }

  const amdCandidate = candidate as { config?: unknown };
  if (typeof amdCandidate.config !== 'function') {
    return undefined;
  }

  return candidate as unknown as MonacoLoader;
}

function ensureMonacoCss() {
  if (monacoCssLoaded || document.querySelector('link[data-monaco-editor="true"]')) {
    monacoCssLoaded = true;
    return;
  }

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = monacoAssetUrl('editor/editor.main.css');
  link.dataset['monacoEditor'] = 'true';
  document.head.appendChild(link);
  monacoCssLoaded = true;
}

function ensureMonacoLoaderScript() {
  return new Promise<void>((resolve, reject) => {
    if (getMonacoRequire()) {
      resolve();
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>('script[data-monaco-loader="true"]');
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(), { once: true });
      existingScript.addEventListener('error', () => reject(new Error('Failed to load Monaco loader')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = monacoAssetUrl('loader.js');
    script.async = true;
    script.dataset['monacoLoader'] = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Monaco loader'));
    document.head.appendChild(script);
  });
}

async function loadMonaco() {
  if (!monacoLoader) {
    monacoLoader = (async () => {
      ensureMonacoCss();
      await ensureMonacoLoaderScript();
      const monacoRequire = getMonacoRequire();
      if (!monacoRequire) {
        throw new Error('Monaco loader is unavailable');
      }

      monacoRequire.config({
        paths: {
          vs: monacoBasePath(),
        },
      });

      return new Promise<MonacoApi>((resolve, reject) => {
        monacoRequire(
          ['vs/editor/editor.main', 'vs/basic-languages/monaco.contribution'],
          () => {
            if (!window.monaco) {
              reject(new Error('Monaco did not initialize'));
              return;
            }

            resolve(window.monaco as MonacoApi);
          },
          reject,
        );
      });
    })();
  }

  return monacoLoader;
}

@Component({
  selector: 'app-monaco-yaml-editor',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './monaco-yaml-editor.component.html',
  styleUrl: './monaco-yaml-editor.component.scss',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => MonacoYamlEditorComponent),
      multi: true,
    },
  ],
})
export class MonacoYamlEditorComponent implements AfterViewInit, OnDestroy, ControlValueAccessor {
  @ViewChild('editorHost', { static: true }) private editorHost!: ElementRef<HTMLDivElement>;

  @Input() height = '24rem';
  @Input() readOnly = false;
  @Input() ariaLabel = 'YAML editor';

  private editor: MonacoNamespace.editor.IStandaloneCodeEditor | null = null;
  private model: MonacoNamespace.editor.ITextModel | null = null;
  private currentValue = '';
  private onChange: (value: string) => void = () => undefined;
  private onTouched: () => void = () => undefined;
  private destroyed = false;

  constructor(
    private zone: NgZone,
    private theme: ThemeService,
  ) {
    effect(() => {
      const mode = this.theme.theme();
      window.monaco?.editor.setTheme(mode === 'dark' ? 'vs-dark' : 'vs');
    });
  }

  async ngAfterViewInit() {
    const monaco = await loadMonaco();
    if (this.destroyed) {
      return;
    }

    this.model = monaco.editor.createModel(this.currentValue, 'yaml');
    this.editor = monaco.editor.create(this.editorHost.nativeElement, {
      model: this.model,
      readOnly: this.readOnly,
      minimap: { enabled: false },
      lineNumbers: 'on',
      wordWrap: 'off',
      scrollBeyondLastLine: false,
      automaticLayout: true,
      scrollbar: {
        horizontal: 'visible',
        vertical: 'visible',
        alwaysConsumeMouseWheel: false,
      },
      overviewRulerLanes: 0,
      renderLineHighlight: 'line',
      tabSize: 2,
      fontSize: 13,
      fontFamily: 'Cascadia Code, Fira Code, Consolas, monospace',
      ariaLabel: this.ariaLabel,
      padding: { top: 12, bottom: 12 },
      theme: this.theme.theme() === 'dark' ? 'vs-dark' : 'vs',
    });

    this.editor.onDidBlurEditorText(() => this.zone.run(() => this.onTouched()));
    this.editor.onDidChangeModelContent(() => {
      const nextValue = this.editor?.getValue() ?? '';
      if (nextValue === this.currentValue) {
        return;
      }

      this.zone.run(() => {
        this.currentValue = nextValue;
        this.onChange(nextValue);
      });
    });
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.editor?.dispose();
    this.model?.dispose();
  }

  writeValue(value: string | null): void {
    this.currentValue = value ?? '';
    if (this.editor && this.editor.getValue() !== this.currentValue) {
      this.editor.setValue(this.currentValue);
    }
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.readOnly = isDisabled;
    this.editor?.updateOptions({ readOnly: isDisabled });
  }
}
