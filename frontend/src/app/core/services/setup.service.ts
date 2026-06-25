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

  async loadStatus(force = false) {
    if (!force && this.initialized() !== null) {
      return this.initialized()!;
    }

    const response = (await getApiSetupStatus({
      responseStyle: 'data' as const,
      throwOnError: true as const,
    })) as unknown as SetupStatusResponse;
    this.initialized.set(response.initialized);
    return response.initialized;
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
