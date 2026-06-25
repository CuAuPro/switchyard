import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { SetupService } from '../services/setup.service';

export const setupGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const setup = inject(SetupService);

  const initialized = await setup.loadStatus();
  if (!initialized) {
    return true;
  }

  if (auth.token()) {
    return router.createUrlTree(['/dashboard']);
  }

  return router.createUrlTree(['/login']);
};
