/**
 * Phase durations of one connector request for the Server-Timing header. Durations only,
 * never content. Keyed on the request context object, so nothing outlives the request.
 */
const timings = new WeakMap<object, Array<[string, number]>>();

export function recordTiming(owner: object, name: string, ms: number): void {
  const list = timings.get(owner) ?? [];
  list.push([name, Math.max(0, Math.round(ms))]);
  timings.set(owner, list);
}

export function timingsOf(owner: object): Array<[string, number]> {
  return timings.get(owner) ?? [];
}

// Phases measured before the request context exists (sign-in and rights check) are
// keyed on the request ID instead. Taken once when the header is written; the few
// entries of failed requests are bounded by the limit.
const timingsByRequestId = new Map<string, Array<[string, number]>>();
const REQUEST_TIMING_LIMIT = 1_000;

export function recordRequestTiming(requestId: string, name: string, ms: number): void {
  let list = timingsByRequestId.get(requestId);
  if (!list) {
    if (timingsByRequestId.size >= REQUEST_TIMING_LIMIT) {
      const oldest = timingsByRequestId.keys().next();
      if (!oldest.done) timingsByRequestId.delete(oldest.value);
    }
    list = [];
    timingsByRequestId.set(requestId, list);
  }
  list.push([name, Math.max(0, Math.round(ms))]);
}

export function takeRequestTimings(requestId: string): Array<[string, number]> {
  const list = timingsByRequestId.get(requestId) ?? [];
  timingsByRequestId.delete(requestId);
  return list;
}
