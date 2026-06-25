import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { Fieldset } from 'primeng/fieldset';
import { FloatLabel } from 'primeng/floatlabel';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { SelectButton } from 'primeng/selectbutton';
import { Textarea } from 'primeng/textarea';

import { HealthCheckMode, RuntimeKind } from '../../../core/models/service.model';
import { MonacoYamlEditorComponent } from '../monaco-yaml-editor/monaco-yaml-editor.component';

@Component({
  selector: 'app-app-init-modal',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    ButtonModule,
    Dialog,
    Fieldset,
    FloatLabel,
    InputText,
    Message,
    MonacoYamlEditorComponent,
    SelectButton,
    Textarea,
  ],
  templateUrl: './app-init-modal.component.html',
  styleUrl: './app-init-modal.component.scss',
})
export class AppInitModalComponent {
  @Input({ required: true }) form!: FormGroup;
  @Input() open = false;
  @Input() creating = false;
  @Input() serviceCount = 0;

  @Output() closed = new EventEmitter<void>();
  @Output() submitted = new EventEmitter<void>();
  @Output() runtimeChanged = new EventEmitter<void>();
  @Output() nameChanged = new EventEmitter<void>();
  @Output() composeIdentityChanged = new EventEmitter<void>();
  @Output() healthModeChanged = new EventEmitter<void>();

  readonly runtimeOptions = [
    { label: 'Docker container', value: 'docker' as RuntimeKind },
    { label: 'Docker Compose', value: 'docker-compose' as RuntimeKind },
  ];
  readonly healthModeOptions = [
    { label: 'Endpoint', value: 'endpoint' as HealthCheckMode },
    { label: 'Container', value: 'container' as HealthCheckMode },
    { label: 'Disabled', value: 'disabled' as HealthCheckMode },
  ];

  get title() {
    return this.serviceCount === 0 ? 'Register your first app' : 'Initialize a new app';
  }

  get isCompose() {
    return this.form.get('runtimeKind')?.value === 'docker-compose';
  }

  get showDockerFields() {
    return !this.isCompose;
  }

  get isEndpointHealthMode() {
    return this.form.get('healthCheckMode')?.value === 'endpoint';
  }

  get dialogWidth() {
    return this.isCompose ? 'min(92rem, calc(100vw - 2rem))' : 'min(78rem, calc(100vw - 2rem))';
  }

  readonly sectionsCollapsed = true;

  close() {
    if (this.creating) {
      return;
    }

    this.closed.emit();
  }

  submit() {
    if (this.form.invalid || this.creating) {
      return;
    }

    this.submitted.emit();
  }
}
