import type { Resources } from '../../core/models/resources.model';
import { Service, ServiceEnvironment } from '../../core/models/service.model';

export function slotLabel(label?: string | null) {
  return label === 'slot-a' ? 'Slot A' : label === 'slot-b' ? 'Slot B' : 'App';
}

export function containerLabel(slot: ServiceEnvironment) {
  return {
    running: 'Running',
    stopped: 'Stopped',
    missing: 'Not present',
    unknown: 'Runtime unreachable',
  }[slot.containerState];
}

export function healthLabel(slot: ServiceEnvironment) {
  if (slot.containerState === 'missing') return 'No container';
  if (slot.containerState === 'unknown') return 'Runtime unreachable';
  if (slot.containerState !== 'running') return 'Not running';
  return slot.status === 'unknown' ? 'Unverified' : slot.status;
}

export function operationLabel(kind: string) {
  return (
    (
      {
        deploy: 'Deploy',
        configure: 'Update app settings',
        promote: 'Switch traffic',
        start: 'Start slot',
        stop: 'Stop slot',
        remove: 'Remove container',
        delete: 'Delete app',
      } as Record<string, string>
    )[kind] ?? kind
  );
}

export function needsAttention(app: Service) {
  return (
    app.routingStatus === 'uncertain' ||
    app.environments.some(
      (slot) =>
        slot.isActive &&
        (slot.containerState !== 'running' || slot.status === 'unhealthy'),
    ) ||
    app.operations[0]?.status === 'failed'
  );
}

export function appPreview(app: Service) {
  const slots = app.environments.filter((slot) => !slot.isActive);
  const preview = slots.find((slot) => slot.revision) ?? slots[0];
  return preview ? healthLabel(preview) : '—';
}

export function appRevision(app: Service) {
  return app.environments.find((slot) => slot.isActive)?.revision ?? '—';
}

export function appStatus(app: Service) {
  if (app.routingStatus === 'uncertain') return 'Routing uncertain';
  if (app.operations[0]?.status === 'pending') return 'In progress';
  if (app.operations[0]?.status === 'failed')
    return operationLabel(app.operations[0].kind) + ' failed';
  if (needsAttention(app)) return 'Needs attention';
  return app.environments.some((slot) => slot.isActive)
    ? 'Live'
    : 'Awaiting promotion';
}

export function cpuUsage(value: number | null) {
  return value === null ? '—' : value.toFixed(1) + '%';
}

export function bytes(value: number | null, rate = false) {
  if (value === null) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const exponent = Math.min(
    4,
    Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)),
  );
  return (
    (value / 1024 ** exponent).toFixed(exponent ? 1 : 0) +
    ' ' +
    units[exponent] +
    (rate ? '/s' : '')
  );
}

export function memoryUsage(value: Resources) {
  return value.memoryBytes === null
    ? '—'
    : bytes(value.memoryBytes) + ' / ' + bytes(value.memoryLimitBytes);
}

export function canDeployToSlot(slot: ServiceEnvironment) {
  return !slot.isActive || slot.containerState === 'stopped';
}

export function containerTone(slot: ServiceEnvironment) {
  return { running: 'green', stopped: 'red', missing: 'gray', unknown: 'amber' }[slot.containerState];
}

export function healthTone(slot: ServiceEnvironment) {
  if (slot.containerState !== 'running') return containerTone(slot);
  return { healthy: 'green', unhealthy: 'red', degraded: 'amber', draining: 'amber', unknown: 'amber' }[slot.status];
}
