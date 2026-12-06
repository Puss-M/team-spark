/**
 * The one and only shape errors take on the wire.
 *
 * Before this existed the app had three conventions (`{error: string}`,
 * bare 500s, and `alert()`), which made the client impossible to reason about.
 */
import { NextResponse } from 'next/server';
import type { AppErrorCode, AppErrorBody } from '../../domain/types';

const STATUS: Record<AppErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  upstream_failure: 502,
  internal: 500,
};

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly issues?: Array<{ path: string; message: string }>;

  constructor(
    code: AppErrorCode,
    message: string,
    issues?: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.issues = issues;
  }

  get status(): number {
    return STATUS[this.code];
  }

  toJSON(): AppErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.issues ? { issues: this.issues } : {}),
      },
    };
  }
}

export const badRequest = (
  message = '请求参数不合法',
  issues?: Array<{ path: string; message: string }>,
) => new AppError('bad_request', message, issues);

export const unauthorized = (message = '请先登录') => new AppError('unauthorized', message);
export const forbidden = (message = '没有权限执行该操作') => new AppError('forbidden', message);
export const notFound = (message = '资源不存在') => new AppError('not_found', message);
export const rateLimited = (message = '请求过于频繁，请稍后再试') =>
  new AppError('rate_limited', message);
export const upstreamFailure = (message = '上游服务暂时不可用') =>
  new AppError('upstream_failure', message);

/** Translate any thrown value into a safe HTTP response. */
export function errorResponse(error: unknown): NextResponse<AppErrorBody> {
  if (error instanceof AppError) {
    return NextResponse.json(error.toJSON(), { status: error.status });
  }

  // Never leak internals (stack traces, SQL, key fragments) to the client.
  console.error('[api] unhandled error:', error);
  return NextResponse.json(
    { error: { code: 'internal', message: '服务器内部错误' } } satisfies AppErrorBody,
    { status: 500 },
  );
}

/** Wrap a route handler so no rejection ever escapes unshaped. */
export function withErrorHandling<Args extends unknown[]>(
  handler: (...args: Args) => Promise<NextResponse> | NextResponse,
): (...args: Args) => Promise<NextResponse> {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
