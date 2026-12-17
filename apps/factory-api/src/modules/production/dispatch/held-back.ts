/**
 * S5 N25 — what an act reads BEFORE its command, said INSIDE it (owr-f1-s1's trap, ./take-back.ts: "read before the command, it answered
 * 404"). A phone that lost the answer sends the same act again with the same key. The state has changed by the act itself by then (the
 * give is gone, the order's baskets are given), so a check on the state before the command would refuse what did work. `heldBack` runs the
 * reads and keeps their refusal; the command looks for the receipt of the key first and answers a repeat from it, and only a FIRST send
 * reaches `held()`, which gives the facts or says the refusal, word for word and with its own status.
 */
export async function heldBack<T>(read: () => Promise<T>): Promise<() => T> {
  try {
    const value = await read()
    return () => value
  } catch (error) {
    return () => {
      throw error
    }
  }
}
