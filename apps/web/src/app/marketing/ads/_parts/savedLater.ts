/**
 * A number that is saved while a person types it is saved whole, not digit by digit. "30" was saved as 3: the first digit went
 * out, the box was shut while that ran, and the 0 was lost. One save when the typing rests, or at once when the box is left.
 */
export function savedLater<T>(save: (value: T) => void, rest = 900) {
  let timer: ReturnType<typeof setTimeout> | undefined, waits: { value: T } | null = null
  const now = () => { clearTimeout(timer); const w = waits; waits = null; if (w) save(w.value) }
  return { tell(value: T) { waits = { value }; clearTimeout(timer); timer = setTimeout(now, rest) }, now }
}
