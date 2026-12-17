import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';

import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-login-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './login.page.html',
})
export class LoginPageComponent {
  private fb = inject(FormBuilder);
  private auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  loading = false;
  error: string | null = null;
  info =
    this.route.snapshot.queryParamMap.get('reason') === 'expired'
      ? 'Your session expired. Sign in again to continue.'
      : null;

  loginForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  submit() {
    if (this.loginForm.invalid || this.loading) return;
    this.loading = true;
    this.error = null;
    const { email, password } = this.loginForm.getRawValue();
    this.auth.login(email, password).subscribe({
      next: () => {
        const target = this.route.snapshot.queryParamMap.get('returnUrl');
        void this.router.navigateByUrl(target && /^\/(apps(?:\/|\?|$)|system(?:\?|$))/.test(target) ? target : '/apps');
      },
      error: (error: unknown) => {
        this.error = error instanceof Error ? 'Unable to connect. Check the backend and try again.' : 'Check your email and password.';
        this.loading = false;
      },
    });
  }
}
