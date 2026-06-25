import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { Card } from 'primeng/card';
import { Divider } from 'primeng/divider';
import { FloatLabel } from 'primeng/floatlabel';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { Password } from 'primeng/password';

import { AuthService } from '../../core/services/auth.service';
import { SetupService } from '../../core/services/setup.service';

@Component({
  selector: 'app-setup-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, ButtonModule, Card, Divider, FloatLabel, InputText, Message, Password],
  templateUrl: './setup.page.html',
  styleUrl: './setup.page.scss',
})
export class SetupPageComponent {
  private fb = inject(FormBuilder);
  private auth = inject(AuthService);
  private router = inject(Router);
  private setup = inject(SetupService);

  loading = false;
  error: string | null = null;

  setupForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
  });

  submit() {
    if (this.setupForm.invalid || this.loading) {
      return;
    }

    this.loading = true;
    this.error = null;
    const { name, email, password } = this.setupForm.getRawValue();
    this.setup.initialize(name, email, password).subscribe({
      next: (session) => {
        this.auth.setSession(session);
        void this.router.navigate(['/dashboard']);
      },
      error: (error: unknown) => {
        this.error = error instanceof Error ? error.message : 'Unable to initialize Switchyard';
        this.loading = false;
      },
    });
  }
}
