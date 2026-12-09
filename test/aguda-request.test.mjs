import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUnionCourseRequest } from '../scripts/aguda-parse.mjs';
import {
  AGUDA_INDEX_URL, AGUDA_USER_AGENT, assertMetadataRequest, makeAgudaRequester,
} from '../scripts/aguda-request.mjs';

const index = { url: 'https://aguda-afeka.org.il/test/', method: 'GET' };
const course = buildUnionCourseRequest('167');
const epoch = Date.parse('2026-12-06T10:00:00Z');

function response(status = 200, headers = {}, text = 'public metadata') {
  const reads = { text: 0, binary: 0, cancelled: 0 };
  return {
    status, headers: new Headers({ 'content-type': 'text/html; charset=UTF-8', ...headers }), reads,
    body: { async cancel() { reads.cancelled++; } },
    async text() { reads.text++; return text; },
    async arrayBuffer() { reads.binary++; throw new Error('Binary reads are forbidden'); },
  };
}

function harness(replies = [], options = {}) {
  let time = epoch;
  let active = 0;
  let peak = 0;
  const calls = [], waits = [], logs = [];
  const request = makeAgudaRequester({
    now: () => time,
    sleep: async ms => { waits.push(ms); time += ms; },
    log: message => logs.push(message),
    fetchFn: async (url, init) => {
      calls.push({ url, init, start: time });
      active++;
      peak = Math.max(peak, active);
      try {
        const reply = replies.shift();
        assert.ok(reply, 'Unexpected wire attempt');
        if (reply instanceof Error) throw reply;
        return typeof reply === 'function' ? await reply(init) : reply;
      } finally { active--; }
    },
    ...options,
  });
  return { request, calls, waits, logs, peak: () => peak, advance: ms => { time += ms; } };
}

test('only the exact public index and B1 course descriptor are allowed', () => {
  assert.equal(AGUDA_INDEX_URL, index.url);
  assert.doesNotThrow(() => assertMetadataRequest(index));
  assert.doesNotThrow(() => assertMetadataRequest(course));
  assert.doesNotThrow(() => assertMetadataRequest(buildUnionCourseRequest('662')));
});

const unsafe = [
  ...[
    'https://evil.example/test/', 'http://aguda-afeka.org.il/test/',
    'https://aguda-afeka.org.il/a.pdf', 'https://aguda-afeka.org.il/download',
    'https://aguda-afeka.org.il/wp-login.php', 'https://aguda-afeka.org.il/test',
    'https://aguda-afeka.org.il/%74est/', 'https://aguda-afeka.org.il/test/%2e%2e/test/',
    'https://aguda-afeka.org.il/a/../test/', 'https://aguda-afeka.org.il/test%2f',
    'https://aguda-afeka.org.il/test/?download=1', 'https://aguda-afeka.org.il/test/?page=1',
    'https://aguda-afeka.org.il/test/#download', 'https://user:pass@aguda-afeka.org.il/test/',
    'https://aguda-afeka.org.il:443/test/', 'https://aguda-afeka.org.il:8443/test/',
    '/download',
  ].map(url => ({ ...index, url })),
  { ...course, url: course.url + '?action=at_get_tests' },
  { ...course, url: course.url.replace('admin-ajax', '%61dmin-ajax') },
  { ...index, method: 'POST' }, { ...index, body: '' },
  { ...course, method: 'GET' }, { ...course, method: 'post' },
  { ...course, headers: { Cookie: 'session=secret' } },
  ...[
    '', 'action=download&cid=167', 'action=at_get_tests&cid=167&file=1',
    'action=at_get_tests&cid=167&page=1', 'action=at_get_tests&cid=167&page=2',
    'action=at_get_tests&cid=167&cid=662', 'action=at_get_tests&action=download&cid=167',
    'action=at_get_tests&cid=0', 'action=at_get_tests&cid=0167',
    'action=at_get_tests&cid=-1', 'action=at_get_tests&cid=1.5',
    'action=at_get_tests&cid=9007199254740992', 'action=at_get_tests&cid=167%26file%3D1',
  ].map(body => ({ ...course, body })),
  null, {}, course.url,
];

test('unsafe descriptors fail validation and perform zero fetches', async () => {
  for (const descriptor of unsafe) {
    assert.throws(() => assertMetadataRequest(descriptor));
    const h = harness();
    await assert.rejects(h.request(descriptor));
    assert.equal(h.calls.length, 0);
  }
});

test('a changing URL getter cannot send a forbidden URL to fetch', async () => {
  let reads = 0;
  const descriptor = {
    get url() { return ++reads === 1 ? index.url : 'https://evil.example/download'; },
    method: 'GET',
  };
  const h = harness([response()]);
  await Promise.allSettled([h.request(descriptor)]);
  assert.equal(h.calls.some(call => call.url === 'https://evil.example/download'), false);
  assert.ok(h.calls.every(call => call.url === index.url));
});

test('concurrent successes are serialized through body reads and start at least 1000ms apart', async () => {
  let release;
  const first = response();
  first.text = async () => {
    first.reads.text++;
    await new Promise(resolve => { release = resolve; });
    return 'index metadata';
  };
  const h = harness([first, response(200, {}, 'course metadata')]);
  const a = h.request(index);
  const b = h.request(course);
  // Let the first fetch enter its held body read without real waiting.
  for (let i = 0; i < 20 && !release; i++) await Promise.resolve();
  assert.equal(typeof release, 'function');
  assert.equal(h.calls.length, 1);
  release();
  assert.deepEqual(await Promise.all([a, b]), ['index metadata', 'course metadata']);
  assert.equal(h.peak(), 1);
  assert.ok(h.calls[1].start - h.calls[0].start >= 1000);
  const [{ init }, second] = h.calls;
  assert.equal(init.redirect, 'manual');
  assert.equal(init.credentials, 'omit');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.signal.aborted, false);
  assert.equal(new Headers(init.headers).get('user-agent'),
    'afeka-scheduler/1.1 (+https://github.com/lets-learn-il/lets-learn-il.github.io)');
  assert.equal(AGUDA_USER_AGENT, new Headers(init.headers).get('user-agent'));
  assert.equal(new Headers(init.headers).get('cookie'), null);
  assert.equal(new Headers(init.headers).get('authorization'), null);
  assert.equal(second.url, 'https://aguda-afeka.org.il/wp-admin/admin-ajax.php');
  assert.equal(second.init.method, 'POST');
  assert.equal(second.init.body, 'action=at_get_tests&cid=167');
  assert.equal(new Headers(second.init.headers).get('content-type'), 'application/x-www-form-urlencoded');
});

test('a larger delay is respected; lower and invalid delay overrides are rejected', async () => {
  for (const delay of [0, 999, -1, NaN, Infinity, '1000', null]) {
    assert.throws(() => makeAgudaRequester({ delay }));
  }
  const h = harness([response(), response()], { delay: 1500 });
  await h.request(index);
  await h.request(course);
  assert.equal(h.calls[1].start - h.calls[0].start, 1500);
});

for (const [label, header] of [
  ['seconds', '2'], ['HTTP date', 'Sun, 06 Dec 2026 10:00:02 GMT'],
]) {
  test(`429 Retry-After ${label} waits at least 2000ms`, async () => {
    const throttled = response(429, { 'retry-after': header });
    const h = harness([throttled, response()]);
    await h.request(course);
    assert.equal(h.calls[1].start - h.calls[0].start, 2000);
    assert.deepEqual(throttled.reads, { text: 0, binary: 0, cancelled: 1 });
  });
}

test('missing or invalid Retry-After uses 1/2/4-second backoff', async () => {
  for (const headers of [{}, { 'retry-after': 'invalid' }]) {
    const h = harness([response(500, headers), response(503, headers), response(429, headers), response()]);
    await h.request(index);
    assert.deepEqual(h.calls.map(c => c.start - epoch), [0, 1000, 3000, 7000]);
  }
});

test('network and abort errors retry under the same spacing and backoff', async () => {
  const h = harness([new TypeError('network failed'), new DOMException('timeout', 'AbortError'), response()]);
  await h.request(index);
  assert.deepEqual(h.calls.map(c => c.start - epoch), [0, 1000, 3000]);
});

test('four failed attempts exhaust a request and halt queued work', async () => {
  const h = harness(Array.from({ length: 5 }, () => response(503)));
  const results = await Promise.allSettled([h.request(index), h.request(course)]);
  assert.deepEqual(results.map(r => r.status), ['rejected', 'rejected']);
  assert.equal(h.calls.length, 4);
  await assert.rejects(h.request(index));
  assert.equal(h.calls.length, 4);
});

test('twenty failed attempts exhaust the run, even across successful requests', async () => {
  const replies = Array.from({ length: 7 }, () => [response(500), response(500), response(500), response()]).flat();
  const h = harness(replies);
  for (let i = 0; i < 6; i++) await h.request(index);
  await assert.rejects(h.request(index));
  assert.equal(h.calls.length, 26); // 18 failures + six successes + the final two failures.
});

test('every retry consumes the whole-run wire budget', async () => {
  const h = harness([response(500), response()], { maxRequests: 2 });
  await h.request(index);
  await assert.rejects(h.request(course));
  assert.equal(h.calls.length, 2);
});

test('the default 15-minute deadline stops further requests even below the wire cap', async () => {
  const h = harness(Array.from({ length: 1001 }, () => response()));
  for (let i = 0; i < 900; i++) await h.request(index);
  await assert.rejects(h.request(index));
  assert.equal(h.calls.length, 900);
});

test('request, failure and retry budgets may be lowered but not bypassed', () => {
  for (const options of [
    { maxTries: 5 }, { maxTries: 0 }, { maxFailures: 21 }, { maxFailures: NaN },
    { maxRequests: 1001 }, { maxRequests: 1.5 }, { deadlineMs: 900001 }, { deadlineMs: 0 },
  ]) assert.throws(() => makeAgudaRequester(options));
});

test('a lower per-request retry budget stops attempts', async () => {
  const h = harness([response(503), response()], { maxTries: 1 });
  await assert.rejects(h.request(index));
  assert.equal(h.calls.length, 1);
});

test('401, 403, 404 and other non-retriable statuses fail without reading or retrying', async () => {
  for (const status of [201, 204, 400, 401, 403, 404, 418]) {
    const reply = response(status);
    const h = harness([reply, response()]);
    await assert.rejects(h.request(index));
    assert.equal(h.calls.length, 1);
    assert.deepEqual(reply.reads, { text: 0, binary: 0, cancelled: 1 });
  }
});

test('Retry-After above five minutes or the remaining deadline is never shortened', async () => {
  for (const [header, deadlineMs] of [
    ['301', 900000], ['Sun, 06 Dec 2026 10:05:01 GMT', 900000], ['2', 1500],
  ]) {
    const h = harness([response(429, { 'retry-after': header }), response()], { deadlineMs });
    await assert.rejects(h.request(index));
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.waits, []);
  }
  const h = harness([response(503, { 'retry-after': '300' }), response()]);
  await h.request(index);
  assert.equal(h.calls[1].start - h.calls[0].start, 300000);
});

test('deadline includes queueing, retries, fetch and body time', async () => {
  const h = harness([response(), response()], { deadlineMs: 1000 });
  await h.request(index);
  await assert.rejects(h.request(course));
  assert.equal(h.calls.length, 1);
  const expired = harness([response()]);
  expired.advance(900000);
  await assert.rejects(expired.request(index));
  assert.equal(expired.calls.length, 0);
  const slow = response();
  const during = harness([() => { during.advance(1000); return slow; }], { deadlineMs: 1000 });
  await assert.rejects(during.request(index));
  assert.deepEqual(slow.reads, { text: 0, binary: 0, cancelled: 1 });
  const body = response();
  const reading = harness([body], { deadlineMs: 1000 });
  body.text = async () => { reading.advance(1000); return 'late metadata'; };
  await assert.rejects(reading.request(index));
  assert.equal(reading.calls.length, 1);
});

for (const [deadlineMs, timeout] of [[900000, 25000], [750, 750]]) {
  test(`an in-flight fetch aborts at ${timeout}ms using the lesser of 25s and remaining deadline`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness([
      init => new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      }),
    ], { deadlineMs, maxTries: 1 });
    const pending = h.request(index);
    const rejected = assert.rejects(pending);
    for (let i = 0; i < 20 && !h.calls.length; i++) await Promise.resolve();
    assert.equal(h.calls.length, 1);
    t.mock.timers.tick(timeout - 1);
    assert.equal(h.calls[0].init.signal.aborted, false);
    h.advance(timeout);
    t.mock.timers.tick(1);
    await rejected;
    assert.equal(h.calls[0].init.signal.aborted, true);
  });
}

for (const location of [
  'https://aguda-afeka.org.il/download/opaque-token',
  'https://evil.example/opaque', 'https://aguda-afeka.org.il/test/',
]) {
  test(`redirect to ${location} is cancelled without reading or following`, async () => {
    const reply = response(302, { location });
    const h = harness([reply, response()]);
    await assert.rejects(h.request(index));
    assert.equal(h.calls.length, 1);
    assert.deepEqual(reply.reads, { text: 0, binary: 0, cancelled: 1 });
  });
}

test('attachment and unverified MIME responses are cancelled before any body read', async () => {
  for (const headers of [
    { 'content-disposition': 'attachment; filename="opaque"' },
    { 'content-disposition': 'Attachment; filename="opaque"' },
    { 'content-type': 'application/pdf' }, { 'content-type': 'application/octet-stream' },
    { 'content-type': 'image/png' }, { 'content-type': 'text/plain' },
    { 'content-type': 'application/json' }, { 'content-type': '' },
  ]) {
    const reply = response(200, headers);
    const h = harness([reply]);
    await assert.rejects(h.request(course));
    assert.deepEqual(reply.reads, { text: 0, binary: 0, cancelled: 1 });
    assert.equal(h.calls.length, 1);
  }
});

test('pending cancellation cannot hold unsafe-response rejection or queued callers past the deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let cancellations = 0;
  const reply = new Response(new ReadableStream({
    cancel() {
      cancellations++;
      return new Promise(() => {});
    },
  }), { headers: { 'content-type': 'application/pdf' } });
  const h = harness([reply, response()]);
  let results;
  const settled = Promise.allSettled([h.request(index), h.request(course)]).then(value => { results = value; });
  for (let i = 0; i < 20 && !cancellations; i++) await Promise.resolve();
  assert.equal(cancellations, 1);
  h.advance(900000);
  t.mock.timers.tick(900000);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.deepEqual(results?.map(result => result.status), ['rejected', 'rejected']);
  await settled;
  await assert.rejects(h.request(index));
  assert.equal(h.calls.length, 1);
});

test('cancellation rejection is handled and unsafe responses still halt queued requests', async () => {
  const reply = new Response(new ReadableStream({
    cancel() { return Promise.reject(new Error('Cancellation failed')); },
  }), { headers: { 'content-type': 'application/pdf' } });
  const h = harness([reply, response()]);
  const results = await Promise.allSettled([h.request(index), h.request(course)]);
  assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected']);
  assert.equal(h.calls.length, 1);
});

test('unsafe responses fail even on retryable HTTP statuses', async () => {
  const reply = response(503, { 'content-type': 'application/pdf' });
  const h = harness([reply, response()]);
  await assert.rejects(h.request(index));
  assert.equal(h.calls.length, 1);
  assert.deepEqual(reply.reads, { text: 0, binary: 0, cancelled: 1 });
});

test('a parse error is terminal and logs contain counts/runtime without body content', async () => {
  const reply = response();
  reply.text = async () => { throw new SyntaxError('private response content'); };
  const h = harness([reply, response()]);
  await assert.rejects(h.request(course));
  assert.equal(h.calls.length, 1);
  assert.ok(h.logs.length > 0);
  assert.match(h.logs.join(' '), /1/);
  assert.match(h.logs.join(' '), /ms/);
  assert.doesNotMatch(h.logs.join(' '), /private response|public metadata|at_get_tests/);
});
