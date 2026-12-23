import { lookedAt, reportOfInspection, type LotBasket } from '@nexus/factory-domain/quality/final/lots'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { Inspector } from '../../quality/final/access'
import { atQuality, type WaitingBasket } from '../../quality/final/waits-inspection'
import { readBundle } from '../bundles/store'
import { ScanRefusedError } from '../scans/access'
import { floorSender, officeSender, reportInCommand } from '../scans/scans'
import { deviceStationOf, scanWorkOrderLock, siteTimeZone } from '../scans/store'

/**
 * A final inspection of a lot passed: the baskets it looked at go on, in the same command. Their Done is the scans' own report (or the second Done of a
 * basket that came back), by the inspector, with every garment that is there: nobody presses Done again for what was just looked at.
 *
 * Which baskets: the ones it was opened for (Inspection.lotBaskets), and no other. A basket that came to the quality step while it ran was looked at by
 * nobody and waits for its own; so does one of them that was sent back meanwhile, or that holds more than it did. One that may not go on (a hold,
 * somebody's open work on it) stays there: the inspection stands, and its Done passes when that is over.
 */
export async function passedLotReports(caller: CommandCaller, context: Inspector, header: { readonly id: string; readonly siteId: string }, lot: { readonly id: string; readonly baskets: readonly LotBasket[] }): Promise<(tools: CommandTools) => Promise<() => Promise<void>>> {
  const stationId = context.audience === 'floor' ? await caller.withClient((db) => deviceStationOf(db, context.deviceId)) : null
  const timeZone = await caller.withClient((db) => siteTimeZone(db, header.siteId))
  const sender = context.audience === 'floor' ? floorSender(context) : officeSender(context, header.siteId)
  return async (tools) => {
    if (lot.baskets.length === 0) return async () => undefined
    // Under the lock of the order's scans, and before the inspection is signed (once it is, they wait for nothing): what stands there now.
    await scanWorkOrderLock(tools.tx, context.tenantId, header.id)
    const [order] = await atQuality(tools.tx, [header.id])
    const baskets = (order?.baskets ?? []).filter((basket) => lookedAt(lot.baskets, basket))
    return () => reportsOf(tools, baskets)
  }
  async function reportsOf(tools: CommandTools, baskets: readonly WaitingBasket[]): Promise<void> {
    const reports: CommandTools = { ...tools, audit: (entry) => tools.audit({ action: 'production.reportScan', ...entry }) }
    for (const basket of baskets) {
      const bundle = await readBundle(tools.tx, basket.bundleId)
      if (!bundle) continue
      try {
        await reportInCommand(reports, {
          sender,
          bundle,
          scanned: bundle.code,
          input: { clientScanId: reportOfInspection(lot.id, basket.bundleId), bundleId: bundle.id, workOrderOperationId: basket.passStepId, good: basket.garments },
          lines: [],
          counts: { good: basket.garments, scrap: 0, rework: 0 },
          deviceTime: null,
          stationId,
          timeZone,
          track: undefined,
          officeCheck: context.audience === 'office',
          inspected: true,
        })
      } catch (error) {
        if (!(error instanceof ScanRefusedError)) throw error
      }
    }
  }
}
