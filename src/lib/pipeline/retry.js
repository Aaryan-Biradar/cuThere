/**
 * Shared async retry with exponential backoff, used to ride out transient Gemini
 * overload errors (503 / 429 / UNAVAILABLE) across the pipeline and backfill script.
 */

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nextRequestAt = 0;

// Default: retry only the transient overload/rate signals.
export const isDailyQuotaExceeded = (error) => /GenerateRequestsPerDay|requests per day limit exceeded/i.test(error?.message || '');

const defaultIsRetryable = (e) => /503|429|UNAVAILABLE/.test(e?.message || '');

/**
 * Run `op`, retrying on retryable errors with exponential backoff.
 *
 * @param {() => Promise<any>} op
 * @param {object}   [options]
 * @param {number}   [options.maxRetries=5]  total attempts (not just retries)
 * @param {number}   [options.delayMs=4000]  initial backoff delay
 * @param {number}   [options.factor=1.5]    backoff multiplier
 * @param {(e:any)=>boolean} [options.isRetryable]  decides whether an error is worth retrying
 * @returns {Promise<any>} the op's resolved value
 * @throws the last error once retries are exhausted or the error isn't retryable
 */
export async function withRetry(op, { maxRetries = 5, delayMs = 4000, factor = 1.5, isRetryable = defaultIsRetryable } = {}) {
    let delay = delayMs;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await wait(Math.max(0, nextRequestAt - Date.now()));
            nextRequestAt = Date.now() + 4500;
            return await op();
        } catch (error) {
            if (isDailyQuotaExceeded(error) || !isRetryable(error) || attempt >= maxRetries) throw error;
            console.log(`   ⏳ Retryable error. Waiting ${~~(delay / 1000)}s before retry ${attempt}/${maxRetries}...`);
            const retryAfter = Number(error.message?.match(/Please retry in ([0-9.]+)s/)?.[1] || 0) * 1000;
            await wait(Math.max(delay, retryAfter + 1000));
            delay *= factor;
        }
    }
}
