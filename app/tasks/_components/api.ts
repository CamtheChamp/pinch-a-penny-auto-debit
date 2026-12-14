/** JSON fetch for the Tasks API; throws Error(message) on a non-2xx reply. */
export async function api<T = unknown>(url: string, opts: { method?: string; json?: unknown } = {}): Promise<T> {
  const res = await fetch(url, {
    method: opts.method ?? (opts.json !== undefined ? 'POST' : 'GET'),
    headers: opts.json !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
    cache: 'no-store',
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `Request failed (${res.status})`)
  return data as T
}
