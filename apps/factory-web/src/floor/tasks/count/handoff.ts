/**
 * The count a shelf is counted for, handed from the warehouse's list to Count: the row says it, so the page does not ask when two counts ask
 * for one shelf. Memory only, taken once by the next screen.
 */

let handed: string | null = null

export function handCount(countId: string): void {
  handed = countId
}

export function takeHandedCount(): string | null {
  const count = handed
  handed = null
  return count
}
