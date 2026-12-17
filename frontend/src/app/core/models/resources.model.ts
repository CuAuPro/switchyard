export interface Resources {
  cpuPercent: number | null;
  memoryBytes: number | null;
  memoryLimitBytes: number | null;
  networkRxBytesPerSecond: number | null;
  networkTxBytesPerSecond: number | null;
  diskReadBytesPerSecond: number | null;
  diskWriteBytesPerSecond: number | null;
}

export interface ContainerMetrics extends Resources {
  id: string;
  name: string;
  service: string;
  state: string;
}

export interface SlotMetrics extends Resources {
  environmentId: string;
  label: string;
  containers: ContainerMetrics[];
}

export interface ResourceMetrics {
  timestamp: string;
  slots: SlotMetrics[];
  history: { timestamp: string; slots: (Resources & { environmentId: string })[] }[];
}
