import { Injectable } from '@angular/core';
import { from, map, Observable } from 'rxjs';

import { Service } from '../models/service.model';
import { appEnv } from '../config/app-env';
import { AuthService } from './auth.service';
import {
  CreateServiceRequest,
  DeleteApiServicesByServiceIdEnvironmentsByLabelData,
  PostApiServicesByServiceIdDeploymentsData,
  PostApiServicesByServiceIdSwitchData,
  SystemStats,
  deleteApiServicesByServiceIdEnvironmentsByLabel,
  UpdateServiceRequest,
  deleteApiServicesByServiceId,
  getApiSystemStats,
  getApiServices,
  patchApiServicesByServiceId,
  postApiServices,
  postApiServicesByServiceIdDeployments,
  postApiServicesByServiceIdEnvironmentsByLabelStart,
  postApiServicesByServiceIdEnvironmentsByLabelStop,
  postApiServicesByServiceIdSwitch,
} from '../../rest-api';

export type CreateServicePayload = CreateServiceRequest;
export type UpdateServicePayload = UpdateServiceRequest;
export type SystemStatsPayload = SystemStats;
export type ContainerLogRecord = {
  timestamp: string;
  slot: string;
  app: string;
  message: string;
  source?: 'stdout' | 'system';
  error?: boolean;
};

@Injectable({ providedIn: 'root' })
export class ApiService {
  constructor(private auth: AuthService) {}

  async streamEnvironmentLogs(
    serviceId: string,
    label: string,
    tail: 100 | 500 | 1000,
    signal: AbortSignal,
    onRecord: (record: ContainerLogRecord) => void,
  ): Promise<void> {
    const token = this.auth.token();
    const response = await fetch(
      `${appEnv.apiBaseUrl}/services/${encodeURIComponent(serviceId)}/environments/${encodeURIComponent(label)}/logs?tail=${tail}&follow=true`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal },
    );
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.message || `Unable to load logs (${response.status})`);
    }
    if (!response.body) throw new Error('Log stream is unavailable in this browser.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (!line) continue;
        try {
          onRecord(JSON.parse(line) as ContainerLogRecord);
        } catch {
          // Ignore malformed records so a single bad line does not end the live view.
        }
      }
      if (done) break;
    }
    if (buffer.trim()) onRecord(JSON.parse(buffer) as ContainerLogRecord);
  }

  getServices(): Observable<Service[]> {
    return from(
      getApiServices({
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service[]));
  }

  getSystemStats(): Observable<SystemStatsPayload> {
    return from(
      getApiSystemStats({
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as SystemStatsPayload));
  }

  createService(payload: CreateServicePayload) {
    return from(
      postApiServices({
        body: payload,
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service));
  }

  updateService(serviceId: string, payload: UpdateServicePayload) {
    return from(
      patchApiServicesByServiceId({
        path: { serviceId },
        body: payload,
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service));
  }

  deploy(serviceId: string, payload: PostApiServicesByServiceIdDeploymentsData['body']) {
    return from(
      postApiServicesByServiceIdDeployments({
        path: { serviceId },
        body: payload,
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    );
  }

  switch(serviceId: string, payload: PostApiServicesByServiceIdSwitchData['body']) {
    return from(
      postApiServicesByServiceIdSwitch({
        path: { serviceId },
        body: payload,
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service));
  }

  startEnvironment(serviceId: string, label: string) {
    return from(
      postApiServicesByServiceIdEnvironmentsByLabelStart({
        path: { serviceId, label },
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service));
  }

  stopEnvironment(serviceId: string, label: string) {
    return from(
      postApiServicesByServiceIdEnvironmentsByLabelStop({
        path: { serviceId, label },
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service));
  }

  removeEnvironment(serviceId: string, label: string) {
    return from(
      deleteApiServicesByServiceIdEnvironmentsByLabel({
        path: { serviceId, label } satisfies DeleteApiServicesByServiceIdEnvironmentsByLabelData['path'],
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as Service));
  }

  deleteService(serviceId: string) {
    return from(
      deleteApiServicesByServiceId({
        path: { serviceId },
        responseStyle: 'data' as const,
        throwOnError: true as const,
      }),
    ).pipe(map((data) => data as unknown as { success: boolean }));
  }
}
