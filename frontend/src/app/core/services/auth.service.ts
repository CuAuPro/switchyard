import { Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { from, tap } from 'rxjs';

import { appEnv } from '../config/app-env';
import { client } from '../../rest-api/client.gen';
import { getApiAuthMe, postApiAuthLogin } from '../../rest-api';

type Role = 'viewer' | 'operator' | 'admin';

type LoginResponse = {
  token: string;
  role: Role;
  name: string;
};

type ProfileResponse = {
  id: string;
  email: string;
  name: string;
  role: Role;
};

type StoredSession = {
  token: string;
  role: Role;
  name: string;
};

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly storageKey = 'switchyard_session';
  private readonly loginPath = '/login';
  private readonly loginApiPath = '/api/auth/login';
  private profileLoaded = false;

  token = signal<string | null>(null);
  role = signal<Role | null>(null);
  name = signal<string | null>(null);

  constructor(private router: Router) {
    const apiHost = appEnv.apiBaseUrl.replace(/\/api$/, '');
    client.setConfig({
      baseUrl: apiHost,
      auth: () => this.token() ?? undefined,
    });
    client.interceptors.error.use((error, response, request) => {
      if (response?.status === 401 && this.shouldHandleUnauthorized(request)) {
        void this.expireSession();
      }

      return error;
    });

    const session = this.getStoredSession();
    if (session) {
      this.token.set(session.token);
      this.role.set(session.role);
      this.name.set(session.name);
    }
  }

  login(email: string, password: string) {
    return from(
      postApiAuthLogin({
        body: { email, password },
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(
      tap((res) => this.setSession(res as unknown as LoginResponse)),
    );
  }

  setSession(session: LoginResponse) {
    this.token.set(session.token);
    this.role.set(session.role);
    this.name.set(session.name);
    this.profileLoaded = true;
    this.persistSession({ token: session.token, role: session.role, name: session.name });
  }

  logout() {
    localStorage.removeItem(this.storageKey);
    this.token.set(null);
    this.role.set(null);
    this.name.set(null);
    this.profileLoaded = false;
  }

  bootstrapSession() {
    if (!this.token() || this.profileLoaded) {
      return;
    }

    from(
      getApiAuthMe({
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).subscribe({
      next: (profile) => {
        const data = profile as unknown as ProfileResponse;
        this.role.set(data.role);
        this.name.set(data.name);
        this.profileLoaded = true;
        this.persistSession({ token: this.token()!, role: data.role, name: data.name });
      },
      error: () => { /* The interceptor handles expired sessions. */ },
    });
  }

  private getStoredSession(): StoredSession | null {
    const raw = localStorage.getItem(this.storageKey);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredSession;
    } catch {
      localStorage.removeItem(this.storageKey);
      return null;
    }
  }

  private persistSession(session: StoredSession) {
    localStorage.setItem(this.storageKey, JSON.stringify(session));
  }

  private shouldHandleUnauthorized(request: Request) {
    if (!this.token()) {
      return false;
    }

    const path = new URL(request.url).pathname;
    if (path.endsWith(this.loginApiPath)) {
      return false;
    }

    return this.router.url !== this.loginPath;
  }

  async expireSession() {
    if (!this.token()) return;
    const returnUrl = this.router.url;
    this.logout();
    await this.router.navigate([this.loginPath], {
      queryParams: { reason: 'expired', returnUrl },
      replaceUrl: true,
    });
  }
}
