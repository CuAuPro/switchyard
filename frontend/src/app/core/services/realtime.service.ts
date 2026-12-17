import { Injectable, effect, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { appEnv } from '../config/app-env';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private auth = inject(AuthService);
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private notices = new Subject<void>();
  readonly events$ = this.notices.asObservable();
  readonly state = signal<'connecting' | 'live' | 'offline'>('connecting');

  constructor() {
    effect(() => { if (!this.auth.token()) this.disconnect(); });
  }

  connect() {
    const token = this.auth.token();
    if (!token || this.socket) return;
    this.state.set('connecting');
    const socket = new WebSocket(appEnv.wsBaseUrl);
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify({ token }));
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      try {
        if (JSON.parse(event.data).type === 'session.ready') this.state.set('live');
        this.notices.next();
      } catch {
        this.state.set('offline');
      }
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.state.set('offline');
      if (event.code === 1008 && this.auth.token() === token) {
        void this.auth.expireSession();
        return;
      }
      if (this.auth.token()) this.timer = setTimeout(() => this.connect(), 3000);
    };
  }

  disconnect() {
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.state.set('offline');
  }
}
