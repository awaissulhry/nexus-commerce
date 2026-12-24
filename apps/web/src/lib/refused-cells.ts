/**
 * Cells that could not take what a person typed, pasted or cleared: they keep their value, and one line says why. A paste refuses
 * many cells in one go, one call each: they are said once, with their number.
 */
export function refusedCells(say: (words: string) => void): (reason: string) => void {
  let reasons: string[] = []
  return (reason) => {
    if (reasons.push(reason) > 1) return
    setTimeout(() => {
      const all = reasons
      reasons = []
      say(all.length > 1 ? `${all[0]} ${all.length} cells kept their value.` : all[0])
    }, 0)
  }
}
