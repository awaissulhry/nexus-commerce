/**
 * The draft of a form: what was written comes back in the shape the form has today. Pure.
 *
 * A draft can be older than the form. A field it does not know keeps its start, a field that has another kind of value now is
 * left out, and nothing of the draft can add a field: so an old draft opens, and never opens broken.
 */
type Plain = Record<string, unknown>
const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v)
export function fromDraft<T extends object>(start: T, body: unknown): T {
  if (kind(body) !== 'object') return start
  const kept = body as Plain, out: Plain = { ...(start as Plain) }
  for (const k of Object.keys(start)) {
    const was = (start as Plain)[k], now = kept[k]
    if (now === undefined) continue
    // "None yet" is null in some fields (a chosen day, a chosen set): either side of it is right.
    if (kind(was) === kind(now) || was === null || now === null) out[k] = now
  }
  return out as T
}

/** "just now", "5 min ago", "2 h ago", "Yesterday", "19 Dec". */
export function agoWords(iso: string, now = new Date()): string {
  const at = new Date(iso), min = Math.floor((now.getTime() - at.getTime()) / 60_000)
  if (Number.isNaN(min)) return ''
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), days = Math.round((day(now) - day(at)) / 86_400_000)
  return days === 0 ? `${Math.floor(min / 60)} h ago` : days === 1 ? 'Yesterday' : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}
