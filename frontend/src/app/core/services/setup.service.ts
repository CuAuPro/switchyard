import { Injectable, signal } from '@angular/core';
import { from, map, tap } from 'rxjs';

import { getApiSetupStatus, postApiSetupInitialize } from '../../rest-api';

type SetupStatusResponse = {
  initialized: boolean;
};

type SetupInitializationResponse = {
  token: string;
  role: 'viewer' | 'operator' | 'admin';
  name: string;
};

@Injectable({ providedIn: 'root' })
export class SetupService {
  initialized = signal<boolean | null>(null);
  private statusRequest?: Promise<boolean>;

  async loadStatus(force = false) {
    if (!force && this.initialized() !== null) {
      return this.initialized()!;
    }

    this.statusRequest ??= getApiSetupStatus({ responseStyle: 'data', throwOnError: true })
      .then((response) => {
        const status = response as unknown as SetupStatusResponse;
        this.initialized.set(status.initialized);
        return status.initialized;
      })
      .finally(() => { this.statusRequest = undefined; });
    return this.statusRequest;
  }

  initialize(name: string, email: string, password: string) {
    return from(
      postApiSetupInitialize({
        body: { name, email, password },
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(
      map((response) => response as unknown as SetupInitializationResponse),
      tap(() => this.initialized.set(true)),
    );
  }
}
