import type { AppError, ChannelName, PushEvent, Request, Result } from '@seqstudio/contracts';

/** The narrow bridge exposed by the preload script. No other privileged API reaches the page. */
export interface StudioBridge {
  invoke(channel: ChannelName, payload?: unknown): Promise<Result<unknown>>;
  onEvent(cb: (e: PushEvent) => void): () => void;
  /** Called before the program exits so the page can save its view. */
  onFlush?(cb: () => Promise<void>): void;
  /** Turns a dropped file into a scoped grant. The page never receives the file path. */
  grantDroppedFile(file: File): Promise<Result<unknown>>;
}

declare global {
  interface Window {
    studio?: StudioBridge;
  }
}

export class ApiError extends Error {
  constructor(readonly error: AppError) {
    super(error.message);
  }
}

export function bridge(): StudioBridge {
  if (!window.studio) throw new Error('This page must run inside Sequence Studio.');
  return window.studio;
}

export async function api<T, C extends ChannelName = ChannelName>(channel: C, payload?: Partial<Request<C>> | Record<string, unknown>): Promise<T> {
  const r = await bridge().invoke(channel, payload ?? {});
  if (!r.ok) throw new ApiError(r.error);
  return r.data as T;
}
