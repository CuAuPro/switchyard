declare global {
  interface Window {
    monaco?: typeof import('monaco-editor');
    require?: {
      (dependencies: string[], callback: () => void, errorCallback?: (error: unknown) => void): void;
      config(config: { paths: Record<string, string> }): void;
    };
  }
}

export {};
