import { Injectable, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'switchyard-theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly selectedTheme = signal<ThemeMode>('light');
  readonly theme = this.selectedTheme.asReadonly();

  constructor() {
    const stored = this.readStoredTheme();
    this.applyTheme(stored);
  }

  setTheme(theme: ThemeMode) {
    this.applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore storage write failures and keep the in-memory theme.
    }
  }

  private applyTheme(theme: ThemeMode) {
    this.selectedTheme.set(theme);
    document.documentElement.dataset['theme'] = theme;
  }

  private readStoredTheme(): ThemeMode {
    try {
      const value = localStorage.getItem(STORAGE_KEY);
      return value === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }
}
