/**
 * Process-wide caches for what the connector derives from its static catalog on every
 * request: zod schemas of the domain tools and their JSON Schema for tools/list.
 *
 * Rule for every cache here: the cached value is a pure function of its key, and the key
 * carries no request data (no context, no actor, no token). Equal keys therefore mean equal
 * content, whichever request filled the entry. Which tools a request sees and may call is
 * still decided per request (listVisible, scopes, capability snapshot); only the derived,
 * context-free artefacts are shared. Handlers, with their closures over the request
 * context, are never cached.
 */

/** A Map that keeps at most `limit` entries and drops the oldest first. */
export class BoundedCache<K, V> {
  readonly #entries = new Map<K, V>();

  constructor(private readonly limit: number) {}

  getOrCreate(key: K, create: () => V): V {
    const present = this.#entries.get(key);
    if (present !== undefined) return present;
    const value = create();
    if (this.#entries.size >= this.limit) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) this.#entries.delete(oldest.value);
    }
    this.#entries.set(key, value);
    return value;
  }

  get size(): number {
    return this.#entries.size;
  }
}

/** A value cached per object identity; the entry lives as long as its key object. */
export function memoizeByIdentity<K extends object, V>(
  cache: WeakMap<K, V>,
  key: K,
  create: () => V,
): V {
  const present = cache.get(key);
  if (present !== undefined) return present;
  const value = create();
  cache.set(key, value);
  return value;
}

/**
 * Freezes a JSON value and everything below it. Cached JSON is shared between
 * responses; a frozen value cannot carry one request's change into the next (a write
 * throws in strict mode instead of passing silently).
 */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}
