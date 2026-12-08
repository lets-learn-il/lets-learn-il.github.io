import { buildUnionCourseRequest } from './aguda-parse.mjs';
import { retryAfterMs } from './polite.mjs';

export const AGUDA_INDEX_URL = 'https://aguda-afeka.org.il/test/';
export const AGUDA_USER_AGENT = 'afeka-scheduler/1.1 (+https://github.com/lets-learn-il/lets-learn-il.github.io)';

function validatedMetadataRequest(request) {
  const invalid = () => { throw new Error('Unsafe union metadata request'); };
  if (!request || typeof request !== 'object' || Array.isArray(request)) invalid();
  // Read each own field once, then validate and transport only these values.
  request = Object.fromEntries(Reflect.ownKeys(request).map(key => [key, request[key]]));
  const keys = Reflect.ownKeys(request).sort();
  if (request.url === AGUDA_INDEX_URL && request.method === 'GET' &&
      keys.length === 2 && keys[0] === 'method' && keys[1] === 'url') return request;
  if (keys.length !== 3 || keys[0] !== 'body' || keys[1] !== 'method' || keys[2] !== 'url' ||
      typeof request.body !== 'string') invalid();
  const match = /^action=at_get_tests&cid=([1-9][0-9]*)$/.exec(request.body);
  if (!match) invalid();
  // B1 is the authority for IDs, endpoint, method and the unpaginated form.
  const expected = buildUnionCourseRequest(match[1]);
  if (request.url !== expected.url || request.method !== expected.method || request.body !== expected.body) invalid();
  return request;
}

export function assertMetadataRequest(request) {
  validatedMetadataRequest(request);
}

const realSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const networkError = error => ['TypeError', 'AbortError', 'TimeoutError'].includes(error?.name);
class RetryableStatus extends Error {
  constructor(header) {
    super('Retryable union metadata status');
    this.header = header;
  }
}

export function makeAgudaRequester({
  fetchFn = fetch, sleep = realSleep, now = Date.now, delay = 1000, log = console.error,
  maxTries = 4, maxFailures = 20, maxRequests = 1000, deadlineMs = 900000,
} = {}) {
  if (!Number.isFinite(delay) || delay < 1000) throw new Error('Union request delay must be at least 1000ms');
  for (const [value, cap] of [[maxTries, 4], [maxFailures, 20], [maxRequests, 1000], [deadlineMs, 900000]]) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > cap) throw new Error('Invalid union request budget');
  }
  const started = now();
  const deadline = started + deadlineMs;
  let requests = 0, failures = 0, lastStart = null, stopped = null;
  let queue = Promise.resolve();
  const checkBudget = () => {
    if (now() >= deadline) throw new Error('Union metadata deadline exhausted');
    if (requests >= maxRequests) throw new Error('Union metadata request budget exhausted');
  };

  async function run(request) {
    let retryWait = 0;
    for (let attempt = 0; attempt < maxTries; attempt++) {
      checkBudget();
      const target = Math.max(now() + retryWait, lastStart === null ? now() : lastStart + delay);
      if (target >= deadline) throw new Error('Union metadata deadline exhausted');
      while (now() < target) await sleep(target - now());
      checkBudget();
      const controller = new AbortController();
      const timeout = Math.min(25000, deadline - now());
      const timer = setTimeout(() => controller.abort(new DOMException('Metadata timeout', 'TimeoutError')), timeout);
      let response, consumed = false, failure;
      lastStart = now();
      requests++;
      try {
        response = await fetchFn(request.url, {
          method: request.method,
          ...(request.body === undefined ? {} : { body: request.body }),
          redirect: 'manual', credentials: 'omit', signal: controller.signal,
          headers: {
            'User-Agent': AGUDA_USER_AGENT,
            ...(request.method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          },
        });
        if (now() >= deadline) throw new Error('Union metadata deadline exhausted');
        if (controller.signal.aborted) throw controller.signal.reason;
        // B1 observed text/html for both the HTML index and the JSON listing.
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (response.status >= 300 && response.status < 400 ||
            response.headers.get('content-disposition') || mime !== 'text/html') {
          throw new Error('Unsafe union metadata response');
        }
        if (response.status === 429 || response.status >= 500 && response.status <= 599) {
          throw new RetryableStatus(response.headers.get('retry-after'));
        }
        if (response.status !== 200) throw new Error('Unsuccessful union metadata status');
        const text = await response.text();
        if (now() >= deadline) throw new Error('Union metadata deadline exhausted');
        if (controller.signal.aborted) throw controller.signal.reason;
        consumed = true;
        return text;
      } catch (error) {
        failure = error;
      } finally {
        clearTimeout(timer);
        if (response && !consumed) {
          // Initiate cleanup without letting an uncooperative stream hold the queue open.
          try { Promise.resolve(response.body?.cancel()).catch(() => {}); } catch { /* Cancellation can throw synchronously. */ }
        }
        log(`Union metadata requests=${requests} elapsed=${now() - started}ms`);
      }
      failures++;
      if (failures >= maxFailures) throw new Error('Union metadata failure budget exhausted');
      const retryable = failure instanceof RetryableStatus || networkError(failure);
      if (!retryable) throw new Error('Union metadata request failed');
      if (attempt + 1 >= maxTries) throw new Error('Union metadata attempts exhausted');
      retryWait = failure instanceof RetryableStatus ? retryAfterMs(failure.header, now()) : null;
      retryWait ??= Math.min(4000, 1000 * 2 ** attempt);
      if (retryWait > 300000 || retryWait >= deadline - now()) {
        throw new Error('Union metadata retry exceeds waiting budget');
      }
    }
  }

  return request => {
    const result = queue.then(() => {
      if (stopped) throw stopped;
      return run(validatedMetadataRequest(request));
    });
    // Keep the queue settled, but permanently halt this run after its first terminal failure.
    queue = result.catch(error => { stopped = error; });
    return result;
  };
}
