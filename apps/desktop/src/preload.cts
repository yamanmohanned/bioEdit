/**
 * The only bridge between the page and the application. It exposes three functions. There is no Node, no file system and
 * no path access in the page; channel names are checked again by the main process against the contract allowlist.
 */
import electron = require('electron');

const { contextBridge, ipcRenderer, webUtils } = electron;

type Listener = (e: unknown) => void;

contextBridge.exposeInMainWorld('studio', {
  invoke: (channel: string, payload?: unknown): Promise<unknown> => ipcRenderer.invoke('studio:invoke', String(channel), payload ?? {}),
  onEvent: (cb: Listener): (() => void) => {
    const h = (_e: unknown, data: unknown) => cb(data);
    ipcRenderer.on('studio:event', h);
    return () => ipcRenderer.removeListener('studio:event', h);
  },
  /** The shell asks the page to save its view (selection, scroll) before the program exits. */
  onFlush: (cb: () => Promise<void>): void => {
    ipcRenderer.on('studio:flush', () => {
      void Promise.resolve(cb()).catch(() => undefined).finally(() => ipcRenderer.send('studio:flushed'));
    });
  },
  grantDroppedFile: (file: File): Promise<unknown> => {
    let path = '';
    try {
      path = webUtils.getPathForFile(file);
    } catch {
      path = '';
    }
    return ipcRenderer.invoke('studio:drop', path);
  },
});
