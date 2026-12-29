import { minus, piecesOf, type Pieces } from '@nexus/factory-domain/shipping/holds/covers'
import { sendsNow, waitsFor } from '@nexus/factory-domain/shipping-packages/rules'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { boxesOfPackages, lineFacts, readPackage } from './store'

/**
 * What a confirmed package still waits for: the pieces that go with it and lie on none of its shipments yet, by order line and size. A yes to the
 * credit of one of its shipments keeps this list (../../sales/credit/covers.ts): these go along when they come, and nothing that is asked for later.
 */
export async function waitingOf(db: FactoryClient | CommandTx, packageId: string): Promise<Pieces> {
  const pack = await readPackage(db, packageId)
  if (pack?.state !== 'CONFIRMED') return {}
  const boxes = ((await boxesOfPackages(db, [pack])).get(pack.id) ?? []).filter((box) => box.place === 'FACTORY')
  const goes = pack.lines.map(lineFacts).filter((line) => line.place === 'FACTORY').flatMap((line) => [...sendsNow(line), { salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: waitsFor(line) }])
  return minus(piecesOf(goes), piecesOf(boxes.flatMap((box) => box.lines)))
}
