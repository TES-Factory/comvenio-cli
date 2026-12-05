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
