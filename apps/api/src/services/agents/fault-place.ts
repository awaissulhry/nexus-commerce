/**
 * Where a fault happened, for a log that may not keep its words: near buyers a fault of the database can repeat what it was about to write
 * (mcp-tool-call.ts `nameOfError`). The file and the line of the first of our own frames, and nothing else of the fault.
 */
const FRAME = /(?:services|routes|jobs|lib)\/[\w./-]+\.(?:ts|js):\d+/

export function faultPlace(error: unknown): string | null {
  const known = (error as { place?: unknown } | null)?.place
  if (typeof known === 'string') return known
  if (!(error instanceof Error) || typeof error.stack !== 'string') return null
  // The message stands at the head of the stack: it is cut off, and only lines of frames are read.
  const at = error.message ? error.stack.indexOf(error.message) : -1
  const frames = at < 0 ? error.stack : error.stack.slice(at + error.message.length)
  for (const line of frames.split('\n')) {
    const hit = /^\s+at /.test(line) ? FRAME.exec(line) : null
    if (hit) return hit[0]
  }
  return null
}
