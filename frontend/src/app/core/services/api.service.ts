import { Injectable, inject } from '@angular/core';
import { appEnv } from '../config/app-env';
import { AuthService } from './auth.service';

export type ContainerLogRecord = {
  timestamp: string;
  slot: string;
  app: string;
  message: string;
  source?: 'stdout' | 'system';
  error?: boolean;
};

@Injectable({ providedIn: 'root' })
export class ApiService {
  private auth = inject(AuthService);

  private async fetch(path: string, method: string, body?: unknown, signal?: AbortSignal) {
    const headers = new Headers();
    const token = this.auth.token();
    if (token) headers.set('Authorization', 'Bearer ' + token);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const response = await fetch(appEnv.apiBaseUrl + path, {
      method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401) void this.auth.expireSession();
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message ?? 'Request failed (' + response.status + ').');
    }
    return response;
  }

  async request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    return (await this.fetch(path, method, body)).json() as Promise<T>;
  }

  async streamLogs(path: string, signal: AbortSignal, receive: (line: ContainerLogRecord) => void) {
    const response = await this.fetch(path, 'GET', undefined, signal);
    if (!response.body) throw new Error('Log streaming is unavailable.');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) if (line.trim()) receive(JSON.parse(line) as ContainerLogRecord);
      }
      if (buffer.trim()) receive(JSON.parse(buffer) as ContainerLogRecord);
    } finally {
      reader.releaseLock();
    }
  }
}
