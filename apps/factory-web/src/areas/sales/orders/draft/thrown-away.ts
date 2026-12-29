/**
 * The drafts that this tab throws away. The page of such a draft may still be open for a moment (the Undo of "New order" stands over it), and hears of the
 * change at once: it asks the server nothing about a draft that is not there any more.
 */
const going = new Set<string>()

export const isThrownAway = (requestId: string): boolean => going.has(requestId)

/** Throws a draft away; where the server says no, it is there as before. */
export async function throwAway<T>(requestId: string, act: () => Promise<T>): Promise<T> {
  going.add(requestId)
  try {
    return await act()
  } catch (error) {
    going.delete(requestId)
    throw error
  }
}
