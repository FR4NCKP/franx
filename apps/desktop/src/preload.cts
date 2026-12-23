import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('franx', {
  call: (op: string, args?: unknown) => ipcRenderer.invoke('franx:api', op, args),
  window: (action: string) => ipcRenderer.invoke('franx:window', action),
  onEvent: (fn: (e: { id: string; type: string; data: unknown }) => void) => { ipcRenderer.on('franx:event', (_e, ev) => fn(ev)); },
  onFullScreen: (fn: (on: boolean) => void) => { ipcRenderer.on('franx:fullscreen', (_e, on: boolean) => fn(on)); },
});
