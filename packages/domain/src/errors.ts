/** Stable, machine-readable failure codes for domain validation. */
export type DomainErrorCode =
  | 'UNKNOWN_RECORD'
  | 'OUT_OF_RANGE'
  | 'INVALID_SYMBOL'
  | 'GAP_TARGET'
  | 'SYMBOL_TARGET'
  | 'NOOP'
  | 'NO_GAP_SPACE'
  | 'STRATEGY_REQUIRED'
  | 'COLUMN_NOT_EMPTY'
  | 'STALE_CONTENT'
  | 'INVARIANT'
  | 'UNSUPPORTED'
  | 'TOO_LARGE'
  | 'HISTORY'
  | 'BLANK_QUERY'
  | 'BLANK_REPLACEMENT'
  | 'LENGTH_POLICY'
  | 'PROTECTED'
  | 'EMPTY_RECORD'
  | 'ACK_REQUIRED'
  | 'INVALID_FEATURE';

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly detail: Readonly<Record<string, unknown>>;
  constructor(code: DomainErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.detail = detail;
  }
}
