export type WorkFile = { path: string; at: number }

declare module 'claude-code' {
  interface PluginState {
    'work-files': { files: Shaped<WorkFile[]>; all: Shaped<WorkFile[]>; expanded: boolean }
  }
}
