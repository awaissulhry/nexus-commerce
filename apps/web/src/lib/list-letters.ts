/**
 * J and K move, X ticks: in every list, beside the arrows and Space (18-14, decided 25 December 2026). Before, Orders, Returns and
 * Outbound had the letters, and Products, Listings, Stock and Buying only the arrows.
 *
 * A page says its keys in one place (`page-keys.ts`), and that decides: a list that says "↑ ↓ move" or "Space tick" gets the letters
 * from the shell (`components/layout/ListLetters.tsx`), unless it has a J, K or X of its own. A sheet in which a letter begins to type
 * says neither, so nothing happens there. Pure: the shell does the pressing.
 */
export interface LetterKey { keyLabel: string; label: string; disabled?: boolean }

const letters = (key: LetterKey): string[] => key.keyLabel.toLowerCase().split(/[\s/]+/)
/** "J / K next order in the window" belongs to the window, not to the list. */
const owns = (keys: readonly LetterKey[], letter: string): boolean => keys.some((key) => letters(key).includes(letter) && !/in the window/i.test(key.label))
const isArrows = (key: LetterKey): boolean => /^↑ ↓/.test(key.keyLabel)
const isTick = (key: LetterKey): boolean => key.keyLabel === 'Space' && /tick/i.test(key.label) && !key.disabled

/** Which letters the shell gives to the list on the screen. */
export function lettersFor(keys: readonly LetterKey[]): { move: boolean; tick: boolean } {
  const tick = keys.some(isTick)
  return { move: (tick || keys.some(isArrows)) && !owns(keys, 'j') && !owns(keys, 'k'), tick: tick && !owns(keys, 'x') }
}

/** The keys as the page shows them: "J K ↑ ↓ move", "X Space tick the row". */
export function withLetters<T extends LetterKey>(keys: readonly T[]): T[] {
  const { move, tick } = lettersFor(keys)
  const shown = keys.map((key) => (move && isArrows(key) ? { ...key, keyLabel: `J K ${key.keyLabel}` } : tick && isTick(key) ? { ...key, keyLabel: `X ${key.keyLabel}` } : key))
  return move && !keys.some(isArrows) ? [{ keyLabel: 'J K ↑ ↓', label: 'move' } as T, ...shown] : shown
}

/** What a letter does in a list, as the key AG Grid knows. Null: the letter is not one of ours. */
export function keyOfLetter(letter: string, given: { move: boolean; tick: boolean }): 'ArrowDown' | 'ArrowUp' | ' ' | null {
  if (given.move && letter === 'j') return 'ArrowDown'
  if (given.move && letter === 'k') return 'ArrowUp'
  return given.tick && letter === 'x' ? ' ' : null
}
