import { Routes } from '@angular/router';
import { dashboardGuard } from './core/guards/dashboard.guard';
import { LoginPageComponent } from './pages/login/login.page';
import { loginGuard } from './core/guards/login.guard';
import { DashboardPageComponent } from './pages/dashboard/dashboard.page';
import { SetupPageComponent } from './pages/setup/setup.page';
import { setupGuard } from './core/guards/setup.guard';

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'setup', component: SetupPageComponent, canActivate: [setupGuard] },
  { path: 'login', component: LoginPageComponent, canActivate: [loginGuard] },
  { path: 'dashboard', component: DashboardPageComponent, canActivate: [dashboardGuard] },
  { path: '**', redirectTo: 'dashboard' },
];
