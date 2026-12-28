/**
 * Two people, or two presses, save the same thing at the same moment: both find no row, both make one, and the second one hears that the
 * name is taken. The row is there then, so the same save once more changes it. Only for a save outside of a transaction: inside one,
 * PostgreSQL takes no more questions after the first refusal.
 */
export async function onceMore<T>(save: () => Promise<T>): Promise<T> {
  try { return await save() } catch (e) {
    if ((e as { code?: string } | null)?.code !== 'P2002') throw e
    return save()
  }
}
