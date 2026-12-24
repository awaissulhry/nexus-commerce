/**
 * Reads an order for this page, and gives it to the page only while the address still names it. One page shows every draft and sent order in turn: an
 * answer, or an Undo at the foot, that comes after another order was opened must never lay the first one under the second one's address.
 */
export async function readWhileShown<T>(id: string, shown: () => string | null, read: (id: string) => Promise<T>): Promise<T | null> {
  if (shown() !== id) return null
  const value = await read(id)
  return shown() === id ? value : null
}
