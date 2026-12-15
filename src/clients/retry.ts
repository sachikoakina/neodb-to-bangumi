/**
 * got 重试选项 —— NeoDB 与 Bangumi 共用同一套退避策略。
 *
 * 只重试幂等请求（GET，以及 Bangumi 的分集 PUT）；退避优先遵循 Retry-After，
 * 否则按 2 的幂递增（500ms 起，封顶 8 秒）。
 */
import type { RetryOptions } from 'got';

const RETRY_STATUS_CODES = [408, 429, 500, 502, 503, 504];
const RETRY_ERROR_CODES = [
  'ETIMEDOUT',
  'ECONNRESET',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
];

export function buildRetryOptions(
  limit: number,
  methods: RetryOptions['methods'],
): Partial<RetryOptions> {
  return {
    limit,
    methods,
    statusCodes: RETRY_STATUS_CODES,
    errorCodes: RETRY_ERROR_CODES,
    calculateDelay: ({ attemptCount, error, computedValue }) => {
      const retryAfter = Number(error?.response?.headers?.['retry-after']);
      if (Number.isFinite(retryAfter) && retryAfter > 0) {
        return retryAfter * 1000;
      }
      return Math.min(2 ** attemptCount * 500, 8000) || computedValue;
    },
  };
}
