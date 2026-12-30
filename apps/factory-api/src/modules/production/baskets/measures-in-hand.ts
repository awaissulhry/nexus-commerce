import { ForbiddenError, said } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { hereDepartmentOf } from '@nexus/factory-domain/production/baskets/steps'
import { garmentMeasures, inHands, measuresStop, type MeasuresStop } from '@nexus/factory-domain/production/baskets/measures-in-hand'
import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { qualificationCheck } from '../../people/skills/check'
import { measurementsOf, PROFILE_RECORD, templateOfGarment } from '../../sales/mtm/store'
import { refuse } from '../calls/access'
import { floorOf, systemView } from '../scans/access'
import { readOperations, siteTimeZone, type Reader } from '../scans/store'
import { bundleCard } from '../scans/views'
import { scanSubjectFor } from '../settings/subject'
import { openWorkOf } from '../terminal/timing'
import { basketPlacesOf } from './board-store'
import { assertNeedsToKnow } from './need-to-know'
import { codeOf, readingRight } from './read'
import { asUnknownBasket, departmentLooks, hereOfDevice, NOT_A_BASKET_WORDS, stepDepartments } from './store'
import { toMeasureOf } from './to-measure'

/**
 * POST /production/baskets/:bundleId/measures: the measures of a garment made to one person's measures, on the phone of who lays it out or cuts it
 * (when, and what of them: factory-domain production/baskets/measures-in-hand).
 *
 *   who      floor.work and the basket read's own right at the device's site; another customer's or site's basket is an unknown one. A restricted
 *            order opens for the team leader or the person given the basket, as its design does
 *   reads    the garment's own record: the revision it is cut to. Read through the tenant's system view after every check (the floor's own role may
 *            not read a person's body), and only the points of the garment and the height leave this file
 *   writes   one line in the log of the record for each answer, also when the same press is sent again: who opened it, for which basket, when. Never
 *            a number, and the numbers are in no kept answer of a command: they are read after it, each time anew
 */
const ACTION = 'production.baskets.measuresOpened'

const WORDS: Readonly<Record<MeasuresStop, readonly [message: string, fix: string]>> = Object.freeze({
  NOT_TO_MEASURE: ['This basket has a normal size.', 'Its measurements are in its design.'],
  OTHER_WORK: ['The measures are for Pattern and Cutting.', 'Look at the paper in the basket.'],
  OTHER_DEPARTMENT: ['This basket is in another department.', 'The measures open where the basket is.'],
  NOT_STARTED: ['Start this basket first.', 'The measures open for the person who works on it.'],
  NOT_OPEN: ['This basket cannot be worked on now.', 'Ask your team leader.'],
  NO_SKILL: ['The measures open for who has the skill of this step.', 'Look at the paper in the basket, or ask your team leader.'],
  ON_PAPER: ['The measures are on the paper in the basket.', 'No paper there? Ask your team leader.'],
})

interface Asked {
  readonly bundleId: string
  readonly workOrderId: string
  readonly workOrderSizeId: string
  readonly toMeasure: boolean
}

/** Why the measures of this basket do not open for the person on this device now (null: they do), with the record they are in. */
export async function measuresHere(caller: CommandCaller, floor: FloorContext, asked: Asked): Promise<{ readonly stop: MeasuresStop | null; readonly recordId: string | null }> {
  if (!asked.toMeasure) return { stop: 'NOT_TO_MEASURE', recordId: null }
  const now = serverClock.now()
  const facts = await caller.withClient(async (db: Reader) => {
    const departments = await departmentLooks(db)
    const basket = await db.bundle.findUnique({ where: { id: asked.bundleId }, select: { status: true, workOrder: { select: { status: true } } } })
    const operations = await readOperations(db, asked.workOrderId)
    const at = (await basketPlacesOf(db, [asked.bundleId])).get(asked.bundleId)?.operationId ?? null
    const department = at === null ? null : ((await stepDepartments(db, asked.workOrderId, operations, departments)).get(at) ?? null)
    const here = await hereOfDevice(db, floor.deviceId, departments)
    const step = operations.find((operation) => operation.id === at)
    // Where a site names stations and not people, nobody is known to hold a basket: the paper.
    const named = (await scanSubjectFor(db, floor.siteId)) === 'WORKER'
    const open = named && at !== null ? await openWorkOf(db, floor.siteId, { workerId: floor.actorId, stationId: null }, now) : []
    const zone = await siteTimeZone(db, floor.siteId)
    const startedByMe = open.some((entry) => entry.bundleId === asked.bundleId && entry.workOrderOperationId === at && inHands(entry.stretch, (moment) => businessDate(moment, zone) === businessDate(now, zone)))
    const stepKind = departments.find((row) => row.id === department?.id)?.workCentreKind ?? null
    return {
      stepKind,
      stepDepartmentId: department?.id ?? null,
      hereDepartmentId: hereDepartmentOf(here, step ? { departmentId: department?.id ?? null, workCentreKind: step.workCentreKind } : null),
      workOpen: basket?.status === 'ACTIVE' && (basket.workOrder.status === 'RELEASED' || basket.workOrder.status === 'IN_PROGRESS'),
      startedByMe,
      // Whatever the site's rule does with it elsewhere: here a missing skill stops.
      skillMissing: stepKind === 'CUTTING' && named && (await qualificationCheck(db, { workerId: floor.actorId, workOrderOperationId: at }, { names: 'DISPLAY', now })).outcome === 'NOT_QUALIFIED',
    }
  })
  const before = measuresStop({ ...facts, toMeasure: true, hasRecord: true })
  if (before && before !== 'NOT_STARTED') return { stop: before, recordId: null }
  const cell = await systemView(caller).withClient((db: Reader) => db.workOrderSize.findUnique({ where: { id: asked.workOrderSizeId }, select: { measurementProfileId: true } }))
  const recordId = cell?.measurementProfileId ?? null
  // Measures that came as a file are in no record: they do not open here once the basket is started either, so nobody is told to start it for them.
  if (before) return { stop: recordId === null ? 'ON_PAPER' : before, recordId: null }
  return { stop: measuresStop({ ...facts, toMeasure: true, hasRecord: recordId !== null }), recordId }
}

export const measuresContract = defineContract({
  params: input({ bundleId: id() }),
  response: { 200: output({ bundleId: id(), code: z.string(), /** The office has confirmed the measures; false: not yet. */ confirmed: z.boolean(), measures: z.array(output({ code: z.string(), name: z.string().nullable(), value: z.string(), unit: z.string() })) }) },
})

export async function openMeasures(caller: CommandCaller, bundleId: string) {
  const floor = floorOf(caller)
  if (!holds(actorOf(floor), 'floor.work')) throw new ForbiddenError('This is done on a floor device signed in to work.', 'Questo si fa da un dispositivo di reparto, dopo l’accesso.')
  const card = await asUnknownBasket(NOT_A_BASKET_WORDS, async () => bundleCard(caller, { code: await codeOf(caller, bundleId, floor.siteId) }, readingRight(floor)))
  const workOrderSizeId = card.bundle.workOrderSizeId
  const system = systemView(caller)
  const { toMeasure, restricted, companyId } = await system.withClient(async (db: Reader) => {
    const cell = await db.workOrderSize.findUnique({ where: { id: workOrderSizeId }, select: { salesOrderLineId: true, workOrder: { select: { companyId: true } } } })
    const line = cell?.salesOrderLineId ? await db.salesOrderLine.findUnique({ where: { id: cell.salesOrderLineId }, select: { orderId: true } }) : null
    const order = line ? await db.salesOrder.findUnique({ where: { id: line.orderId }, select: { floorRestricted: true } }) : null
    return { toMeasure: (await toMeasureOf(db, [workOrderSizeId])).has(workOrderSizeId), restricted: order?.floorRestricted ?? false, companyId: cell?.workOrder.companyId ?? null }
  })
  if (restricted) await assertNeedsToKnow(caller, floor, { bundleId: card.bundle.id, workOrderId: card.workOrder.id }, said('This order is need to know: ask your team leader for its measures.', 'Quest’ordine è solo per le persone indicate: chiedi le misure al tuo capo squadra.'))
  const { stop, recordId } = await measuresHere(caller, floor, { bundleId: card.bundle.id, workOrderId: card.workOrder.id, workOrderSizeId, toMeasure })
  if (stop !== null || recordId === null) {
    const code = stop ?? 'ON_PAPER'
    return refuse({ code, message: WORDS[code][0], fix: WORDS[code][1] })
  }
  // A key of its own for each answer, so a press that is sent again writes its line too.
  await command(caller, { name: ACTION, idempotencyKey: newId(), input: { bundleId: card.bundle.id } }, async (tools) => {
    tools.audit({ action: ACTION, recordType: PROFILE_RECORD, recordId, companyId, siteId: floor.siteId, after: { openedOn: 'FLOOR', bundleId: card.bundle.id, code: card.bundle.code } })
    return { opened: true }
  })
  const { measures, confirmed } = await system.withClient(async (db: Reader) => {
    const record = await db.measurementProfile.findUniqueOrThrow({ where: { id: recordId }, select: { garmentType: true, measurements: true, reviewStatus: true } })
    const template = await templateOfGarment(db, record.garmentType)
    return { measures: garmentMeasures(template?.points ?? [], measurementsOf(record.measurements)), confirmed: record.reviewStatus === 'CONFIRMED' }
  })
  return { bundleId: card.bundle.id, code: card.bundle.code, confirmed, measures }
}
