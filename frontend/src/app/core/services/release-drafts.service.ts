import { Injectable, effect, inject } from '@angular/core';
import { AuthService } from './auth.service';

export type ReleaseDraft = { version: string; image: string; yaml: string; port: number | null };

@Injectable({ providedIn: 'root' })
export class ReleaseDraftsService {
  private readonly auth = inject(AuthService);
  private readonly drafts = new Map<string, ReleaseDraft>();

  constructor() {
    effect(() => { if (!this.auth.token()) this.drafts.clear(); });
  }

  remember(appId: string, draft: ReleaseDraft) {
    this.drafts.set(appId, { ...draft });
  }

  get(appId: string) {
    const draft = this.drafts.get(appId);
    return draft && { ...draft };
  }
}
