/**
 * Production `Embedder`, backed by `@xenova/transformers`.
 *
 * The three problems this file exists to fix, relative to the two old routes:
 *
 *  1. **One model per process.** The ONNX pipeline costs ~90MB and a second or
 *     two to spin up; `pipeline()` per request re-paid that every time. Here it
 *     is created once and guarded by a module-level promise, so ten concurrent
 *     cold requests share a single load instead of stampeding the filesystem.
 *  2. **A cold start that fails must not poison the process.** If the download
 *     fails (offline CI, blocked host), the cached promise is cleared so the
 *     next request retries, and the failing caller gets a typed
 *     `upstream_failure` rather than an unhandled rejection.
 *  3. **Bounded work.** Input is capped before tokenisation, every call has a
 *     hard deadline composed with the caller's own `AbortSignal`, and empty
 *     input is rejected so a zero vector never enters the index.
 */
import type { FeatureExtractionPipeline } from '@xenova/transformers';

import type { Embedder } from '../../domain/ports';
import type { AppError } from '../http/errors';
import { badRequest, upstreamFailure } from '../http/errors';
import { normalizeEmbedding, truncateForModel } from './text';

const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
const DIMENSIONS = 384;
const DEFAULT_TIMEOUT_MS = 15_000;
const TIMEOUT_ENV = 'EMBED_TIMEOUT_MS';

/**
 * The single in-flight model load for this process.
 *
 * `null` means "not loaded"; a rejected load resets it to `null` (see below) so
 * a transient failure does not wedge every future request.
 */
let pipelinePromise: Promise<FeatureExtractionPipeline> | null = null;

function loadPipeline(): Promise<FeatureExtractionPipeline> {
  if (pipelinePromise) return pipelinePromise;

  pipelinePromise = (async () => {
    // Dynamic import keeps the ONNX runtime out of any client/edge bundle and
    // is the reason `serverExternalPackages` lists it in next.config.ts.
    const { pipeline } = await import('@xenova/transformers');
    return pipeline('feature-extraction', MODEL_ID);
  })().catch((error: unknown) => {
    // Reset BEFORE rethrowing: a later request must be able to retry a load
    // that failed because the network was briefly down.
    pipelinePromise = null;
    console.error('[ai] 嵌入模型加载失败:', error);
    throw upstreamFailure('嵌入模型加载失败，请稍后重试');
  });

  return pipelinePromise;
}

function resolveTimeoutMs(): number {
  const raw = process.env[TIMEOUT_ENV];
  if (!raw) return DEFAULT_TIMEOUT_MS;
  const parsed = Number(raw);
  // Ignore junk rather than disabling the deadline.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

/**
 * Race `work()` against a deadline and the caller's abort signal.
 *
 * We compose ONE signal from the caller's signal and an internal timeout signal
 * via `AbortSignal.any`, then race the work against that signal's `abort`.
 * `@xenova/transformers` does not thread an `AbortSignal` into the ONNX run, so
 * the underlying compute cannot itself be cancelled — but the *caller* is
 * released promptly with a typed error, which is what keeps a slow model from
 * hanging an HTTP request until the platform's own timeout fires.
 */
async function runWithDeadline<T>(
  work: () => Promise<T>,
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;

  if (signal.aborted) throw abortReason(signal, timeoutMs);

  const workPromise = work();
  // If the race settles first, never let a late rejection go unhandled.
  workPromise.catch(() => undefined);

  const abortPromise = new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(abortReason(signal, timeoutMs)), { once: true });
  });

  // Whichever settles first wins; the loser is left to settle harmlessly (the
  // `workPromise.catch` above already swallows a late rejection).
  return Promise.race([workPromise, abortPromise]);
}

/** Distinguish "caller cancelled" from "our timeout fired". */
function abortReason(signal: AbortSignal, timeoutMs: number): AppError {
  const reason: unknown = signal.reason;
  // `AbortSignal.timeout` aborts with a TimeoutError DOMException.
  if (reason instanceof Error && reason.name === 'TimeoutError') {
    return upstreamFailure(`嵌入服务超时（超过 ${timeoutMs} 毫秒），请稍后重试`);
  }
  return upstreamFailure('嵌入请求已取消');
}

/** Validate, then run one text through the shared pipeline. */
async function embedOne(
  text: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<number[]> {
  if (text.trim().length === 0) {
    // An empty string tokenises to a padded sequence whose pooled vector carries
    // no signal; storing it would both match nothing and pollute the index.
    throw badRequest('嵌入文本不能为空');
  }

  const prepared = truncateForModel(text);

  return runWithDeadline(
    async () => {
      const extractor = await loadPipeline();
      const output = await extractor(prepared, { pooling: 'mean', normalize: true });

      // `Tensor.data` is typed as a union of typed-array kinds; widen to a
      // numeric ArrayLike so `Array.from` yields `number[]` with no `any`.
      const values = Array.from(output.data as unknown as ArrayLike<number>);

      if (values.length !== DIMENSIONS || values.some((v) => !Number.isFinite(v))) {
        throw upstreamFailure('嵌入模型返回了非法的向量');
      }

      // The pipeline's `normalize: true` already L2-normalises; re-normalising
      // is idempotent and defends the index against a future model swap that
      // ignores the option.
      return normalizeEmbedding(values);
    },
    signal,
    timeoutMs,
  );
}

let instance: Embedder | null = null;

/** Lazily build the singleton facade over the shared pipeline. */
export function getEmbedder(): Embedder {
  if (instance) return instance;

  instance = {
    dimensions: DIMENSIONS,

    async embed(text: string, opts?: { signal?: AbortSignal }): Promise<number[]> {
      return embedOne(text, opts?.signal, resolveTimeoutMs());
    },

    /**
     * Sequential on purpose. `Promise.all` over the same pipeline rations CPU
     * unpredictably and, for a short list, generally loses to the ONNX
     * runtime's own intra-op vectorisation. Deterministic order, predictable
     * memory, one deadline per item.
     */
    async embedBatch(texts: string[], opts?: { signal?: AbortSignal }): Promise<number[][]> {
      const timeoutMs = resolveTimeoutMs();
      const result: number[][] = [];
      for (const text of texts) {
        if (opts?.signal?.aborted) throw upstreamFailure('嵌入请求已取消');
        result.push(await embedOne(text, opts?.signal, timeoutMs));
      }
      return result;
    },
  };

  return instance;
}

/**
 * Test seam: drop the cached pipeline and facade so the next call cold-starts.
 * Never called from application code.
 */
export function resetEmbedderForTests(): void {
  pipelinePromise = null;
  instance = null;
}
