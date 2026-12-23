import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { redoMoveOf } from '@nexus/factory-domain/production/baskets/place'
import { NOT_MAKING_KINDS } from '@nexus/factory-domain/production/scans/rules'
import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { inspectorOf } from '../../quality/final/access'
import { checkWayOf, oldReleasesOf, standingChecksOfBaskets, type CheckWay } from '../../quality/final/basket-check'
import { systemView } from '../scans/access'
import { readOperationsOf, workerNames, type Reader } from '../scans/store'
import { workOrderWhere } from '../work-orders/scope'
import { shownPictures } from './pictures'
import { BASKETS_MAX, basketFacts, basketPlacesOf, liveBasketIds, type BasketFact } from './board-store'
import { stillHere } from './left'
import { needSecondPerson, wentOnSince } from './check-list-store'
import { garmentsNow, readFinalHeader } from './check-state'
import { finalChecksOf } from './final-inspection'
import { readMoves } from './store'

/**
 * GET /production/baskets/checks: the office's Quality check in one read — the baskets that wait for a check or for their release, the
 * ones sent back to be mended, and what was released in the last days. By the same place rule as the board and the phone (basketPlacesOf),
 * within the reader's brand wall (their grants of quality.inspections.view over the work order). The points of a basket, what its release
 * waits for and who can clear it are in the basket's own read (./read.ts `check`), asked when a row is opened.
 */

const DAY_MS = 24 * 60 * 60 * 1000
const RELEASED_DAYS = 14
const RELEASED_MAX = 100

export async function basketChecks(caller: CommandCaller) {
  const context = inspectorOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const now = serverClock.now()
  const scope: Prisma.WorkOrderWhereInput = workOrderWhere(actorOf(context), QUALITY_INSPECTIONS_VIEW)
  return systemView(caller).withClient(async (db: Reader) => {
    // ---- which baskets: at the quality step, past it with the final inspection of their order still to come, sent back from it, or checked with
    //      the release still to come ----
    const liveIds = await liveBasketIds(db, await stillHere(db, { workOrder: { is: scope } }))
    const places = await basketPlacesOf(db, liveIds)
    const quality = new Set((await db.workOrderOperation.findMany({ where: { workOrderId: { in: [...new Set([...places.values()].map((place) => place.workOrderId))] }, workCentre: { kind: 'INSPECTION' } }, select: { id: true } })).map((row) => row.id))
    const atQuality = new Set(liveIds.filter((bundleId) => quality.has(places.get(bundleId)?.operationId ?? '')))
    const signed = await db.inspection.findMany({ where: { bundleId: { not: null }, status: 'PASSED', releases: { none: {} }, workOrder: { is: scope } }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take: BASKETS_MAX, select: { bundleId: true } })
    const moves = await readMoves(db, liveIds)
    const sentBack = new Map(
      liveIds.flatMap((bundleId) => {
        const move = redoMoveOf(moves.get(bundleId) ?? [])
        return move && !atQuality.has(bundleId) && move.fromOperationId !== null && quality.has(move.fromOperationId) ? [[bundleId, move] as const] : []
      }),
    )
    const finals = await finalChecksOf(db, [...places.values()].map((place) => place.workOrderId))
    const wanted = [...new Set([...atQuality, ...finals.keys(), ...sentBack.keys(), ...signed.map((row) => row.bundleId!)])]
    const { facts } = await basketFacts(db, { id: { in: wanted }, workOrder: { is: scope } }, now, { profiles: true }, true)

    // ---- what a row says ----
    const ids = facts.map((fact) => fact.bundleId)
    const workOrderIds = [...new Set(facts.map((fact) => fact.workOrderId))]
    const seqOf = new Map([...(await readOperationsOf(db, workOrderIds)).values()].flat().map((operation) => [operation.id, operation.seq]))
    const orders = new Map((await db.salesOrder.findMany({ where: { id: { in: [...new Set(facts.flatMap((fact) => (fact.salesOrderId ? [fact.salesOrderId] : [])))] } }, select: { id: true, number: true, promiseDate: true } })).map((order) => [order.id, order]))
    const pictures = await shownPictures(systemView(caller), db, facts.map((fact) => fact.workOrderSizeId), 'office')
    const serials = await db.garmentSerial.findMany({ where: { bundleId: { in: ids }, status: { not: 'VOID' } }, orderBy: { serial: 'asc' }, select: { bundleId: true, serial: true } })
    const notMaking = (await db.workOrderOperation.findMany({ where: { workOrderId: { in: workOrderIds }, workCentre: { kind: { in: [...NOT_MAKING_KINDS] } } }, select: { id: true } })).map((row) => row.id)
    const gates = await workerGatesFor(db, facts.map((fact) => fact.siteId))
    const made = await db.operationScan.findMany({ where: { bundleId: { in: ids }, kind: 'REPORT', workOrderOperationId: { notIn: notMaking }, workerId: { not: null } }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }], select: { bundleId: true, workerId: true, siteId: true } })
    const makerNames = await workerNames(db, made.filter((row) => gates.at(row.siteId).open).map((row) => row.workerId))
    const madeBy = (bundleId: string) => [...new Set(made.flatMap((row) => (row.bundleId === bundleId ? [gates.at(row.siteId).name(row.workerId, makerNames)] : [])).filter((name): name is string => name !== null))]

    const checks = await standingChecksOfBaskets(db, facts)
    const secondPerson = await needSecondPerson(
      db,
      context.tenantId,
      facts.flatMap((fact) => {
        const check = checks.get(fact.bundleId)
        return check?.release ? [] : [{ bundleId: fact.bundleId, workOrderId: fact.workOrderId, workOrderSizeId: fact.workOrderSizeId, overridden: Boolean(check?.overrideReason) }]
      }),
    )
    const waiting = facts.filter((fact) => fact.waitsRelease || finals.has(fact.bundleId) || (atQuality.has(fact.bundleId) && !checks.get(fact.bundleId)?.release))
    const ways = new Map<string, CheckWay>()
    const old = new Map<string, string>()
    for (const workOrderId of new Set(waiting.map((fact) => fact.workOrderId))) {
      const header = await readFinalHeader(db, workOrderId)
      if (header) ways.set(workOrderId, await checkWayOf(db, header))
      for (const [bundleId, inspectionId] of await oldReleasesOf(db, workOrderId)) old.set(bundleId, inspectionId)
    }

    // How many of a basket are checked: fewer than it was made with where a count says so (scrap, rework, a part of it that left).
    const madeWith = new Map(waiting.map((fact) => [fact.bundleId, fact.quantity]))
    const counts = await db.operationScan.findMany({ where: { bundleId: { in: [...madeWith.keys()] }, kind: { in: ['REPORT', 'CORRECTION'] } }, select: { bundleId: true, goodQuantity: true } })
    const takenBack = await db.qualityRelease.findMany({ where: { bundleId: { in: [...madeWith.keys()] }, reversals: { some: {} } }, select: { bundleId: true } })
    const fewer = new Set([...counts.filter((scan) => scan.goodQuantity < madeWith.get(scan.bundleId)!).map((scan) => scan.bundleId), ...takenBack.map((release) => release.bundleId!)])
    const garments = new Map<string, number>()
    for (const bundleId of fewer) garments.set(bundleId, await garmentsNow(db, bundleId))

    const releases = await db.qualityRelease.findMany({
      where: { releasedAt: { gte: new Date(now.getTime() - RELEASED_DAYS * DAY_MS) }, reversals: { none: {} }, workOrderSize: { workOrder: scope } },
      orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
      take: RELEASED_MAX,
      select: {
        id: true,
        number: true,
        siteId: true,
        bundleId: true,
        quantity: true,
        releasedAt: true,
        releasedById: true,
        releasedByWorkerId: true,
        inspection: { select: { decidedAt: true } },
        bundle: { select: { code: true } },
        workOrderSize: { select: { size: true, workOrder: { select: { id: true, number: true, partyId: true } } } },
      },
    })
    const mine = releases.filter((release) => release.bundleId !== null && release.releasedById === context.actorId)
    const wentOn = await wentOnSince(db, mine.map((release) => ({ bundleId: release.bundleId!, since: release.inspection.decidedAt ?? release.releasedAt })))
    const releaserGates = await workerGatesFor(db, releases.map((release) => release.siteId))
    const releaserNames = await workerNames(db, releases.filter((release) => releaserGates.at(release.siteId).open).map((release) => release.releasedByWorkerId))
    const userNames = new Map((await db.user.findMany({ where: { id: { in: [...new Set(releases.flatMap((release) => (release.releasedById ? [release.releasedById] : [])))] }, audience: 'OFFICE' }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))

    const partyIds = [...new Set([...facts.map((fact) => fact.partyId), ...releases.map((release) => release.workOrderSize.workOrder.partyId)].filter((id): id is string => id !== null))]
    const parties = new Map((await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => [party.id, { code: party.code, name: party.tradeName ?? party.legalName }]))
    const customerOf = (partyId: string | null) => (partyId ? parties.get(partyId) : undefined) ?? { code: null, name: null }

    const row = (fact: BasketFact) => ({
      bundleId: fact.bundleId,
      code: fact.code,
      size: fact.size,
      toMeasure: fact.toMeasure !== null,
      garments: fact.garments,
      label: fact.label,
      picture: pictures.get(fact.workOrderSizeId) ?? null,
      serials: serials.flatMap((serial) => (serial.bundleId === fact.bundleId ? [serial.serial] : [])),
      customer: customerOf(fact.partyId),
      salesOrderId: fact.salesOrderId,
      orderNumber: (fact.salesOrderId && orders.get(fact.salesOrderId)?.number) || null,
      promised: (fact.salesOrderId && orders.get(fact.salesOrderId)?.promiseDate?.toISOString().slice(0, 10)) || null,
      workOrderId: fact.workOrderId,
      workOrderNumber: fact.workOrderNumber,
      workOrderSizeId: fact.workOrderSizeId,
      late: fact.late !== null,
      onHold: fact.onHold,
      madeBy: madeBy(fact.bundleId),
      team: fact.team?.name ?? null,
      department: fact.department?.name ?? null,
    })
    return {
      waiting: waiting
        .map((fact) => {
          const check = checks.get(fact.bundleId)
          const state = !check ? ('TO_CHECK' as const) : secondPerson.has(fact.bundleId) ? ('SECOND_PERSON' as const) : ('RELEASE' as const)
          // Released with a check of the whole order before, and back since: that release is taken back first (a check under way comes before it).
          const order = ways.get(fact.workOrderId)
          const before = old.get(fact.bundleId)
          const way: CheckWay | undefined = before !== undefined && order?.way === 'TILES' ? { way: 'PAGE', why: 'OLD_RELEASE', inspectionId: before } : finals.has(fact.bundleId) ? { way: 'PAGE', ...finals.get(fact.bundleId)! } : order
          return {
            ...row(fact),
            garments: check?.lotSize ?? garments.get(fact.bundleId) ?? fact.quantity,
            state,
            secondName: secondPerson.has(fact.bundleId),
            way: { way: way?.way ?? ('PAGE' as const), why: way?.way === 'PAGE' ? way.why : null, inspectionId: way?.way === 'PAGE' ? way.inspectionId : null },
            since: check ? toUtcIso(check.decidedAt) : fact.since ? toUtcIso(fact.since) : null,
          }
        })
        .sort((a, b) => ((a.since ?? '') < (b.since ?? '') ? -1 : 1)),
      notGood: facts
        .flatMap((fact) => {
          const move = sentBack.get(fact.bundleId)
          // Not one that a hand took on past the check since: it is not being mended any more.
          const mended = fact.operationId !== null && (seqOf.get(fact.operationId) ?? 0) < (seqOf.get(move?.fromOperationId ?? '') ?? 0)
          return move && mended && !fact.waitsRelease && !finals.has(fact.bundleId) ? [{ ...row(fact), note: move.note, sentAt: toUtcIso(move.serverTime) }] : []
        })
        .sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1)),
      released: releases.map((release) => ({
        releaseId: release.id,
        number: release.number,
        bundleId: release.bundleId,
        code: release.bundle?.code ?? null,
        size: release.workOrderSize.size,
        garments: release.quantity,
        workOrderId: release.workOrderSize.workOrder.id,
        workOrderNumber: release.workOrderSize.workOrder.number,
        customer: customerOf(release.workOrderSize.workOrder.partyId),
        releasedAt: toUtcIso(release.releasedAt),
        by: release.releasedById ? (userNames.get(release.releasedById) ?? null) : releaserGates.at(release.siteId).name(release.releasedByWorkerId, releaserNames),
        undo: release.bundleId !== null && release.releasedById === context.actorId && !wentOn.has(release.bundleId),
      })),
      more: liveIds.length >= BASKETS_MAX,
      asOf: toUtcIso(now),
    }
  })
}
