import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { SetupService } from '../services/setup.service';

export const dashboardGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const setup = inject(SetupService);

  const initialized = await setup.loadStatus();
  if (!initialized) {
    return router.createUrlTree(['/setup']);
  }

  if (auth.token()) {
    return true;
  }

  return router.createUrlTree(['/login']);
};
