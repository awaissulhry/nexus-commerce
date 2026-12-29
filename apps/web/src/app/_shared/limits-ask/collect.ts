/**
 * One question for all the prices of one press. A pasted column saves row by row, and each row can come back with the question of the
 * price door ("£40.00 is under your floor of €50.00, that is £42.10 today. Write it all the same?"). Those that come in together
 * are asked together, once; one that comes in while the question is open waits for the next one. Pure, so it is tested.
 */
export function collectAsks(show: (asks: string[]) => Promise<boolean>, wait = 60): (ask: string) => Promise<boolean> {
  let waiting: Array<{ ask: string; done: (yes: boolean) => void }> = [], open = false
  const next = async () => {
    const batch = waiting
    waiting = []
    if (batch.length === 0) { open = false; return }
    const yes = await show(batch.map((b) => b.ask)).catch(() => false)
    for (const b of batch) b.done(yes)
    void next()
  }
  return (ask) => new Promise((done) => {
    waiting.push({ ask, done })
    if (open) return
    open = true
    setTimeout(() => void next(), wait)
  })
}

const QUESTION = 'Write it all the same?'
/** The window: one price says its own question, many are counted, with the first ones by name. */
export function asksInWords(asks: readonly string[], shown = 5): { title: string; lines: string[]; more: number; yes: string } {
  const lines = [...new Set(asks.map((a) => a.replace(QUESTION, '').trim()))]
  return {
    title: asks.length === 1 ? QUESTION : `Write these ${asks.length} prices all the same?`,
    lines: lines.slice(0, shown), more: Math.max(0, lines.length - shown), yes: asks.length === 1 ? 'Write it' : `Write ${asks.length} prices`,
  }
}
