/**
 * Every call that changes something, told to whoever has to know that it was taken (`app/_shared/typed-words`: the words of a window
 * are saved). The listener hears the call when it goes out, and gives back what to do when the API said yes.
 */
type Hear = (call: { path: string; body: string | null }) => (() => void) | null

const listeners = new Set<Hear>()
export const writes = {
  listen(hear: Hear): () => void { listeners.add(hear); return () => { listeners.delete(hear) } },
  note(path: string, body: unknown, answer: Promise<Response>): void {
    if (!listeners.size) return
    const taken = [...listeners].map((hear) => hear({ path, body: typeof body === 'string' ? body : null })).filter((after): after is () => void => after !== null)
    if (taken.length) answer.then((response) => { if (response.ok) for (const after of taken) after() }, () => {})
  },
}
