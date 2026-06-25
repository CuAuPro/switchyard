import { Component, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { AuthService } from './core/services/auth.service';
import { SetupService } from './core/services/setup.service';
import { SnackbarContainerComponent } from './shared/components/snackbar-container/snackbar-container.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, SnackbarContainerComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  constructor(
    private auth: AuthService,
    private setup: SetupService,
  ) {}

  ngOnInit() {
    void this.setup.loadStatus();
    this.auth.bootstrapSession();
  }
}
