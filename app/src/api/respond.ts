// One way to build API answers, so every resolver and action fails the same readable way.
import type { ApiError, ApiResponse, ErrorCode } from './contract';

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['RATE_LIMITED', 'JOB_RUNNING', 'INTERNAL', 'NOT_SYNCED']);

export const ok = <T>(data: T): ApiResponse<T> => ({ ok: true, data });

export const fail = <T = never>(code: ErrorCode, message: string, extra: Partial<ApiError> = {}): ApiResponse<T> => ({
  ok: false,
  error: { code, message, retryable: RETRYABLE.has(code), ...extra },
});

export const notConfigured = <T = never>(what: string): ApiResponse<T> =>
  fail<T>('NOT_CONFIGURED', `${what} is not built yet.`);
