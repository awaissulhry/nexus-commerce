/** One field of a CSV. Words that a sheet would run as a formula ("=1+1", also inside quotes) get a ' before them. */
export const csvField = (v: unknown): string => {
  const x = v == null ? '' : typeof v === 'string' && /^[=+\-@\t]/.test(v) ? `'${v}` : String(v)
  return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x
}
