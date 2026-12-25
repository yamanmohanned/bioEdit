import { DomainError } from '@seqstudio/domain';
import { ExportError, SourceMismatchError, SourceMissingError } from '@seqstudio/adapters';
import type { AppError, ErrorCode } from '@seqstudio/contracts';

/** A failure with a code and a next step a person can take. */
export class AppFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly action?: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppFailure';
  }
}

const DOMAIN_ACTIONS: Partial<Record<string, string>> = {
  INVALID_SYMBOL: 'Correct the text and try again. Nothing was changed.',
  GAP_TARGET: 'Insert symbols instead, or select a symbol.',
  NO_GAP_SPACE: 'Add columns instead, or make gap room first.',
  STRATEGY_REQUIRED: 'Choose one of the listed options.',
  COLUMN_NOT_EMPTY: 'Use “leave gaps” instead.',
  STALE_CONTENT: 'Preview the change again against the current content.',
  NOOP: 'Nothing to do.',
  INVALID_FEATURE: 'Correct the feature and try again. Nothing was changed.',
};

/**
 * Test builds may observe unexpected errors (name and stack only, never shown to the person). Production leaves this unset,
 * so nothing is logged and nothing that could carry a path or sequence text leaves the function.
 */
let internalErrorSink: ((e: unknown) => void) | null = null;
export function setInternalErrorSink(fn: ((e: unknown) => void) | null): void {
  internalErrorSink = fn;
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppFailure) {
    return { code: e.code, message: e.message, ...(e.action ? { action: e.action } : {}), ...(e.detail ? { detail: e.detail } : {}) };
  }
  if (e instanceof DomainError) {
    const action = DOMAIN_ACTIONS[e.code];
    return { code: e.code, message: e.message, ...(action ? { action } : {}), detail: { ...e.detail } };
  }
  if (e instanceof SourceMissingError) {
    return {
      code: 'SOURCE_MISSING',
      message: 'The stored copy of the original file is missing.',
      action: 'Use Locate to point to the original file; it is accepted only if its digest matches.',
      detail: { digest: e.digest },
    };
  }
  if (e instanceof SourceMismatchError) {
    return {
      code: 'SOURCE_MISMATCH',
      message: 'The stored copy of the original file no longer matches its digest.',
      action: 'Restore the case from a backup, or locate the original file.',
    };
  }
  if (e instanceof ExportError) {
    const code: ErrorCode = e.code === 'PROTECTED' ? 'IO_ERROR' : (e.code as ErrorCode);
    return { code, message: e.message, ...(e.action ? { action: e.action } : {}) };
  }
  // Never echo unknown error text: it can carry paths or sequence content.
  internalErrorSink?.(e);
  return { code: 'INTERNAL', message: 'Something went wrong inside the application. Your case was not changed.', action: 'Try again. If it repeats, restart the application.' };
}
