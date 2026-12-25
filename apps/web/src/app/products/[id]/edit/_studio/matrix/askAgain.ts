import type { MatrixWriteCell, MatrixWriteOutcome } from './contract'

/**
 * The price door can answer a cell with a question ("£40.00 is under your floor of €50.00, that is £42.10 today. Write it all the
 * same?"). All of one write are asked together. A yes sends exactly those cells once more; their answers stand in the place of the
 * first ones. A no leaves them refused, with the reason on the cell: `left`, the page does not say it a second time.
 */
export async function askAgain(
  cells: readonly MatrixWriteCell[], results: readonly MatrixWriteOutcome[],
  ask: (words: string) => Promise<boolean>, send: (cells: MatrixWriteCell[]) => Promise<readonly MatrixWriteOutcome[]>,
): Promise<{ results: readonly MatrixWriteOutcome[]; left: boolean }> {
  const at = results.flatMap((o, i) => (o.ask && cells[i] ? [i] : []))
  if (at.length === 0) return { results, left: false }
  const answers = await Promise.all(at.map((i) => ask(results[i].ask!)))
  if (!answers.every(Boolean)) return { results, left: true }
  const again = await send(at.map((i) => ({ ...cells[i], yes: true as const })))
  return { results: results.map((o, i) => (at.includes(i) ? again[at.indexOf(i)] ?? o : o)), left: false }
}
