/**
 * A server's words as a sentence: trimmed, with a full stop when they end without one, so the next sentence never runs
 * on ("Service unavailable. Nothing changed.", not "Service unavailable Nothing changed."; audit V). Empty stays empty.
 */
export function asSentence(words: string | null | undefined): string {
  const t = (words ?? '').trim()
  if (!t) return ''
  return /[.!?…:)"'”]$/.test(t) ? t : `${t}.`
}
