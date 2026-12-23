import type { WorkOrderChecks } from '@nexus/factory-domain/production/print-start/checks'
import type { StopNames } from '@nexus/factory-domain/production/print-start/said'
import type { CommandTx } from '../../../core/command'

/** The names behind the stops of a print: which materials are short, and the product when the print is about one only. */
export async function stopNames(tx: CommandTx, checks: readonly WorkOrderChecks[], styleIds: readonly string[]): Promise<StopNames> {
  const paths = [...new Set(checks.flatMap((check) => check.checklist.checks.filter((one) => one.code === 'MATERIAL').flatMap((one) => one.problems.map((problem) => problem.path))))]
  const short = paths.map((path) => path.split('/')).filter((parts) => parts[0] === 'materials' && parts[1])
  const items = new Map((short.length === 0 ? [] : await tx.item.findMany({ where: { id: { in: short.map((parts) => parts[1]!) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const colourIds = short.flatMap((parts) => (parts[2] ? [parts[2]] : []))
  const colours = new Map((colourIds.length === 0 ? [] : await tx.itemColour.findMany({ where: { id: { in: colourIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const products = [...new Set(styleIds)]
  const product = products.length === 1 ? ((await tx.style.findUnique({ where: { id: products[0]! }, select: { name: true } }))?.name ?? undefined) : undefined
  return { materials: short.flatMap((parts) => (items.has(parts[1]!) ? [[items.get(parts[1]!), parts[2] ? colours.get(parts[2]) : undefined].filter(Boolean).join(', ')] : [])), product }
}
