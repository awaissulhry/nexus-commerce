import { AlertTriangle, Clock, Factory, Mail, Package, Printer, type LucideIcon } from 'lucide-react'
import type { OfficeTone } from '../../../../../lib/orders-sheet/view/OfficeCards'
import type { SheetTiles } from './api'

/**
 * owb-of-lm1 (LOOK MATCH, prototype office.js officeKpis) — the six counter tiles' look, ONE map for the Orders sheet and Today: the
 * icon and the tone of each (Incoming blue mail · Waiting for the print violet printer · In production orange factory · Problems red
 * alert · Late red clock · Ready to ship emerald package).
 */
export const TILE_LOOK: Readonly<Record<keyof SheetTiles, { readonly icon: LucideIcon; readonly tone: OfficeTone }>> = Object.freeze({
  incoming: { icon: Mail, tone: 'blue' },
  waitingForPrint: { icon: Printer, tone: 'violet' },
  inProduction: { icon: Factory, tone: 'orange' },
  problems: { icon: AlertTriangle, tone: 'red' },
  late: { icon: Clock, tone: 'red' },
  readyToShip: { icon: Package, tone: 'emerald' },
})
