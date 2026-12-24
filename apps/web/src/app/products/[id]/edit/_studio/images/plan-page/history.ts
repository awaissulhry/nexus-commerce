/**
 * The page's Undo and Redo as a list (Images, 2026-12-24), pure so it is tested without a browser. A message's own Undo names
 * ITS edit: before, it ran "undo the last one" with the list of the moment the message was made, so it did nothing after the
 * first edit and undid an older edit later on.
 */
export interface History<Entry> { undo: Entry[]; redo: Entry[] }
export const HISTORY_MAX = 50

/** Takes one entry off a side: the newest, or exactly `wanted` (null when it is not there any more: undone already). */
export function takeEntry<Entry>(history: History<Entry>, side: 'undo' | 'redo', wanted?: Entry): { entry: Entry | null; history: History<Entry> } {
  const list = history[side], entry = wanted === undefined ? list[0] ?? null : list.includes(wanted) ? wanted : null
  return entry === null ? { entry: null, history } : { entry, history: { ...history, [side]: list.filter(e => e !== entry) } }
}

/** Puts a step on the list: an edit clears Redo, an undone step goes to Redo, a redone one back to Undo. */
export function putEntry<Entry>(history: History<Entry>, kind: 'edit' | 'undo' | 'redo', entry: Entry): History<Entry> {
  if (kind === 'undo') return { undo: history.undo, redo: [entry, ...history.redo].slice(0, HISTORY_MAX) }
  return { undo: [entry, ...history.undo].slice(0, HISTORY_MAX), redo: kind === 'redo' ? history.redo : [] }
}
