/** In this tab: something of the wall changed on a record (a pick, a press, words handed over), so its strip and its people read again. */
type Listener = (record: { readonly type: string; readonly id: string }) => void
const listeners = new Set<Listener>()

export function wallChanged(record: { readonly type: string; readonly id: string }): void {
  for (const listener of [...listeners]) listener(record)
}

export function onWallChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
