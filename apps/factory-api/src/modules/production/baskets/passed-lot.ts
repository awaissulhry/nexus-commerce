import { lotTakes } from '@nexus/factory-domain/quality/final/lots'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { Inspector } from '../../quality/final/access'
import { waitForInspection } from '../../quality/final/waits-inspection'
import { readBundle } from '../bundles/store'
import { ScanRefusedError } from '../scans/access'
import { floorSender, officeSender, reportInCommand } from '../scans/scans'
import { deviceStationOf, scanWorkOrderLock, siteTimeZone } from '../scans/store'

/**
 * A final inspection of a whole lot passed: the baskets that waited for it at the quality step go on, in the same command. Their Done is the scans'
 * own report (or the second Done of a basket that came back), by the inspector, with every garment that is there: nobody presses Done again for what
 * was just looked at.
 *
 * Which baskets: those that stand at the quality step now, the oldest first, as far as the lot's number goes (factory-domain quality/final/lots
 * lotTakes). One that may not go on (a hold, somebody's open work on it) stays there: the inspection stands, and its Done passes when that is over.
 */
export async function passedLotReports(caller: CommandCaller, context: Inspector, header: { readonly id: string; readonly siteId: string }, lot: { readonly id: string; readonly lotSize: number }): Promise<(tools: CommandTools) => Promise<void>> {
  const stationId = context.audience === 'floor' ? await caller.withClient((db) => deviceStationOf(db, context.deviceId)) : null
  const timeZone = await caller.withClient((db) => siteTimeZone(db, header.siteId))
  const sender = context.audience === 'floor' ? floorSender(context) : officeSender(context, header.siteId)
  // Read before the inspection is signed: once it is, it covers them.
  const [order] = await caller.withClient((db) => waitForInspection(db, [header.id]))
  const baskets = lotTakes(lot.lotSize, order?.past ?? 0, order?.baskets ?? [])
  return async (tools) => {
    if (baskets.length === 0) return
    await scanWorkOrderLock(tools.tx, context.tenantId, header.id)
    const reports: CommandTools = { ...tools, audit: (entry) => tools.audit({ action: 'production.reportScan', ...entry }) }
    for (const basket of baskets) {
      const bundle = await readBundle(tools.tx, basket.bundleId)
      if (!bundle) continue
      try {
        await reportInCommand(reports, {
          sender,
          bundle,
          scanned: bundle.code,
          input: { clientScanId: `${lot.id}.${basket.bundleId.slice(-12)}`, bundleId: bundle.id, workOrderOperationId: basket.passStepId, good: basket.garments },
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
