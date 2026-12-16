/**
 * MCP full control 07 O17 — carrier pickups, moved out of routes/fulfillment.routes.ts (CR.16) so the Carriers page and
 * Claude's `schedule-pickup` run the same code. Each answers as the route did (RouteAnswer), proven by
 * routes/pickup-parity.vitest.test.ts.
 *
 * A PickupSchedule row per booked request. A one-time SENDCLOUD pickup is asked of Sendcloud at once (the warehouse's
 * sender address, else the account's default; a dry run while NEXUS_ENABLE_SENDCLOUD_REAL is off), with the carrier
 * chosen from the account's contracts and the warehouse's province and phone where the carrier needs them. Nexus's own
 * checks and Sendcloud's refusal answer 400 and write no row (pickup form, 2026-12-10). Other carriers' pickups and
 * recurring ones are recorded only; a recurring Sendcloud row stores its carrier and contract for the 04:00 run.
 *
 * A cancel asks Sendcloud first when Sendcloud holds the pickup (plain-bugs PR3): Nexus marks it cancelled only once
 * Sendcloud agrees; a refusal keeps the row ACTIVE with Sendcloud's words, and "Cancel in Nexus only" ({ nexusOnly })
 * is the explicit way past it.
 */

import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { AnswerReply, RouteAnswer, answered, type RouteLog } from '../../lib/route-answer.js'
import type { SendcloudCredentials } from '../sendcloud/types.js'

export interface PickupBody {
  warehouseId?: string | null
  isRecurring?: boolean
  daysOfWeek?: number | null
  scheduledFor?: string | null
  windowStart?: string | null
  windowEnd?: string | null
  contactName?: string | null
  contactPhone?: string | null
  notes?: string | null
  /** Sendcloud's carrier code for the pickup (e.g. "brt"); default: the one pickup carrier among the account's contracts. */
  carrierCode?: string | null
  /** The Sendcloud contract; needed only when the account has several contracts with the chosen carrier. */
  contractId?: number | null
}

/**
 * The carriers Sendcloud can book a pickup with for an Italian sender (Sendcloud v3 pickups `carrier_code`; SDA,
 * InPost and DPD Italy have no pickup API), and what each needs on the pickup address. Keyed by the carrier code a
 * Sendcloud contract carries; `pickupCode` is the code the pickup sends when it differs.
 */
const PICKUP_CARRIERS: Record<string, { name: string; pickupCode?: string; needsProvince?: true; needsPhone?: true }> = {
  brt: { name: 'BRT', needsProvince: true },
  gls_it: { name: 'GLS Italy', needsProvince: true },
  poste_it: { name: 'Poste Italiane', pickupCode: 'poste_it_delivery', needsProvince: true },
  poste_it_delivery: { name: 'Poste Italiane', needsProvince: true },
  dhl_express: { name: 'DHL Express', needsPhone: true },
  ups: { name: 'UPS', needsPhone: true },
  dhl: { name: 'DHL' },
}

/** A carrier the pickup form offers: one per active Sendcloud contract with a pickup carrier. */
export interface PickupCarrierOption {
  code: string
  name: string
  contractId: number
  needsProvince: boolean
  needsPhone: boolean
}

/** The pickup carriers of a Sendcloud account, from its active contracts (dry run: Sendcloud's fixed sample). */
export async function pickupCarrierOptions(creds: SendcloudCredentials): Promise<PickupCarrierOption[]> {
  const sendcloud = await import('../sendcloud/index.js')
  const contracts = await sendcloud.listContracts(creds)
  return contracts.flatMap((c) => {
    const known = PICKUP_CARRIERS[c.carrierCode]
    if (!known) return []
    return [{ code: known.pickupCode ?? c.carrierCode, name: known.name, contractId: c.id, needsProvince: !!known.needsProvince, needsPhone: !!known.needsPhone }]
  })
}

/** ISO 3166-2 province ("IT-RN"); "rn" on an Italian address becomes "IT-RN". Empty → null; not a code → an error. */
export function normaliseProvinceCode(raw: unknown, country?: string | null): { value: string | null } | { error: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') return { value: null }
  let code = String(raw).trim().toUpperCase().replace(/\s+/g, '')
  if (/^[A-Z]{2}$/.test(code) && country && /^[A-Z]{2}$/i.test(country)) code = `${country.toUpperCase()}-${code}`
  if (!/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(code)) return { error: `"${String(raw).trim()}" is not a province code: write it as ISO 3166-2, for example IT-RN for Rimini.` }
  return { value: code }
}

/** E.164 phone ("+390541123456"); spaces, dashes, dots and brackets are dropped and a leading 00 becomes +. */
export function normalisePhone(raw: unknown): { value: string | null } | { error: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') return { value: null }
  const phone = String(raw).trim().replace(/[\s\-().]/g, '').replace(/^00/, '+')
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) return { error: `"${String(raw).trim()}" is not a phone number in international form: write it with the country code, for example +39 0541 123456.` }
  return { value: phone }
}

/** Working days (Mon–Fri) from today to `date` (YYYY-MM-DD); today itself does not count. */
function workingDaysAhead(date: string, now = new Date()): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const target = Date.parse(`${date}T00:00:00Z`)
  let count = 0
  for (let t = day(now) + 86_400_000; t <= target; t += 86_400_000) {
    const dow = new Date(t).getUTCDay()
    if (dow !== 0 && dow !== 6) count += 1
  }
  return count
}

/**
 * Sendcloud's carrier code for a pickup: the one asked for, else the carrier of the Sendcloud services Nexus synced
 * when they all belong to ONE carrier (CarrierService.carrierSubName holds Sendcloud's `carrier`). Several carriers
 * and none asked for: undefined, and the Sendcloud client refuses in words instead of guessing. Used by the
 * recurring run for rows booked before the pickup form stored their carrier.
 */
export async function pickupCarrierCode(carrierId: string, asked?: string | null): Promise<string | undefined> {
  if (asked && asked.trim()) return asked.trim()
  const services = await prisma.carrierService.findMany({
    where: { carrierId, isActive: true, carrierSubName: { not: null } },
    select: { carrierSubName: true },
    distinct: ['carrierSubName'],
  })
  const codes = [...new Set(services.map((s) => s.carrierSubName!.trim().toLowerCase()).filter(Boolean))]
  return codes.length === 1 ? codes[0] : undefined
}

/** The stored pickups of every carrier, in the page's order, for Claude's read: no carrier is called (listPickups asks Sendcloud). */
export function storedPickups() {
  return prisma.pickupSchedule.findMany({
    orderBy: [{ status: 'asc' }, { scheduledFor: 'asc' }, { createdAt: 'desc' }],
    include: { carrier: { select: { code: true, name: true } } },
  })
}

/** GET /fulfillment/carriers/:code/pickups: the rows, and for Sendcloud the carriers a pickup can be booked with. */
export async function listPickups(code: string, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const carrier = await prisma.carrier.findUnique({ where: { workspace_code: workspaceKey({ code: code as any }) } })
    if (!carrier) return answered({ items: [] })
    const items = await prisma.pickupSchedule.findMany({
      where: { carrierId: carrier.id },
      orderBy: [{ status: 'asc' }, { scheduledFor: 'asc' }, { createdAt: 'desc' }],
    })
    if (code !== 'SENDCLOUD') return answered({ items })
    try {
      const sendcloud = await import('../sendcloud/index.js')
      const carriers = await pickupCarrierOptions(await sendcloud.resolveCredentials())
      return answered({ items, carriers })
    } catch (err: any) {
      return answered({ items, carriers: [], carriersError: `Could not read the Sendcloud contracts: ${err?.message ?? String(err)}` })
    }
  } catch (error: any) {
    log.error({ err: error }, '[carriers/:code/pickups GET] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

/** Text that ends as a sentence, so another sentence can follow it. */
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)

type Problem = { field: 'carrierCode' | 'warehouseId' | 'provinceCode' | 'pickupPhone'; message: string }

/** The warehouse a Sendcloud pickup collects from, as the checks read it. */
export interface SendcloudPickupWarehouse {
  name: string
  sendcloudSenderId: number | null
  provinceCode: string | null
  pickupPhone: string | null
}

/** What checkSendcloudPickup decided: the carrier and the warehouse data that go to Sendcloud, or the refusal. */
export type SendcloudPickupCheck =
  | { ok: true; chosen: PickupCarrierOption; warehouse: SendcloudPickupWarehouse | null; creds: SendcloudCredentials }
  | { ok: false; status: 400 | 502; body: { error: string; problems?: Problem[] } }

/**
 * The Sendcloud checks of a pickup, before any row and before Sendcloud is asked to book: the warehouse, the account's
 * pickup contracts, the carrier (asked for, else the only one), and the warehouse's province and phone where that
 * carrier needs them. One place for the pickup form (schedulePickup) and Claude's `schedule-pickup` dry run, so a
 * pickup that cannot run is refused before a person approves it, in the same sentence. `listCodes` (for Claude) names
 * each carrier with its code — "BRT (brt), DHL Express (dhl_express)" — and the contracts when one carrier has
 * several; the form keeps the names alone.
 */
export async function checkSendcloudPickup(
  body: Pick<PickupBody, 'warehouseId' | 'isRecurring' | 'carrierCode' | 'contractId'>,
  opts: { listCodes?: boolean } = {},
): Promise<SendcloudPickupCheck> {
  const no = (problems: Problem[]): SendcloudPickupCheck =>
    ({ ok: false, status: 400, body: { error: `${problems.map((p) => p.message).join(' ')} Nothing was booked.`, problems } })
  const sendcloud = await import('../sendcloud/index.js')
  const warehouse = body.warehouseId
    ? await prisma.warehouse.findUnique({
      where: { id: body.warehouseId },
      select: { name: true, sendcloudSenderId: true, provinceCode: true, pickupPhone: true },
    })
    : null
  if (body.warehouseId && !warehouse) {
    return no([{ field: 'warehouseId', message: `Warehouse ${body.warehouseId} was not found.` }])
  }

  // One-time bookings use the primary account; the recurring run books on the warehouse's account.
  let creds: SendcloudCredentials
  let options: PickupCarrierOption[]
  try {
    creds = await sendcloud.resolveCredentials(body.isRecurring ? body.warehouseId : undefined)
    options = await pickupCarrierOptions(creds)
  } catch (err: any) {
    return { ok: false, status: 502, body: { error: `Could not read the Sendcloud contracts, so Nexus cannot tell which carrier picks up: ${sentence(err?.message ?? String(err))} Nothing was booked.` } }
  }
  const names = (list: PickupCarrierOption[]) => [...new Set(list.map((o) => (opts.listCodes ? `${o.name} (${o.code})` : o.name)))].join(', ')
  if (options.length === 0) {
    return no([{ field: 'carrierCode', message: 'This Sendcloud account has no active contract with a carrier Sendcloud books pickups for (BRT, GLS Italy, Poste Italiane, DHL Express, UPS, DHL).' }])
  }
  const asked = body.carrierCode?.trim().toLowerCase()
  const matching = asked
    ? options.filter((o) => o.code === (PICKUP_CARRIERS[asked]?.pickupCode ?? asked) && (!body.contractId || o.contractId === body.contractId))
    : options
  if (asked && matching.length === 0) {
    return no([{ field: 'carrierCode', message: `${body.carrierCode}${body.contractId ? ` (contract ${body.contractId})` : ''} has no active Sendcloud contract that books pickups; choose one of: ${names(options)}.` }])
  }
  if (matching.length > 1) {
    return no([{
      field: 'carrierCode',
      message: asked
        ? `This Sendcloud account has ${matching.length} contracts with ${matching[0].name}; choose the contract for this pickup${opts.listCodes ? `: ${matching.map((o) => `contract ${o.contractId}`).join(', ')}` : ''}.`
        : `Choose the carrier for this pickup: ${names(options)}.`,
    }])
  }
  const chosen = matching[0]

  const problems: Problem[] = []
  if (chosen.needsProvince || chosen.needsPhone) {
    if (!warehouse) {
      problems.push({ field: 'warehouseId', message: `Choose the warehouse the carrier collects from: ${chosen.name} needs its ${chosen.needsProvince ? 'province' : 'phone number'}.` })
    } else {
      if (chosen.needsProvince) {
        const province = normaliseProvinceCode(warehouse.provinceCode)
        if ('error' in province) problems.push({ field: 'provinceCode', message: `The province of ${warehouse.name}: ${province.error}` })
        else if (!province.value) problems.push({ field: 'provinceCode', message: `${chosen.name} needs the province of ${warehouse.name} (for example IT-RN). Add it to the warehouse.` })
      }
      if (chosen.needsPhone) {
        const phone = normalisePhone(warehouse.pickupPhone)
        if ('error' in phone) problems.push({ field: 'pickupPhone', message: `The pickup phone of ${warehouse.name}: ${phone.error}` })
        else if (!phone.value) problems.push({ field: 'pickupPhone', message: `${chosen.name} needs a phone number for pickups at ${warehouse.name} (for example +39 0541 123456). Add it to the warehouse.` })
      }
    }
  }
  if (problems.length) return no(problems)
  return { ok: true, chosen, warehouse, creds }
}

/**
 * POST /fulfillment/carriers/:code/pickups. Every check runs BEFORE a row is written, and a Sendcloud pickup Sendcloud
 * refuses writes no row either: a refusal is a 400 with one plain sentence per thing to fix.
 */
export async function schedulePickup(code: string, body: PickupBody, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    let carrier = await prisma.carrier.findUnique({ where: { workspace_code: workspaceKey({ code: code as any }) } })
    // R-V12 (2026-12-14): Amazon Buy Shipping is used through Amazon, never "connected" here, so a business may have no
    // carrier row for it. Its pickups are recorded in Nexus only: the first one makes the row (inactive: no label, rate
    // or rule reads it as connected).
    if (!carrier && code === 'AMAZON_BUY_SHIPPING') {
      carrier = await prisma.carrier.upsert({
        where: { workspace_code: workspaceKey({ code: 'AMAZON_BUY_SHIPPING' }) },
        create: { code: 'AMAZON_BUY_SHIPPING', name: 'Amazon Buy Shipping', isActive: false },
        update: {},
      })
    }
    if (!carrier) return reply.code(404).send({ error: 'Carrier not connected' })

    const isRecurring = !!body.isRecurring
    if (!isRecurring && !body.scheduledFor) {
      return reply.code(400).send({ error: 'scheduledFor required for one-time pickup' })
    }
    if (isRecurring && (!body.daysOfWeek || body.daysOfWeek <= 0)) {
      return reply.code(400).send({ error: 'daysOfWeek bitmap required for recurring pickup' })
    }

    const fields = {
      carrierId: carrier.id,
      warehouseId: body.warehouseId ?? null,
      isRecurring,
      daysOfWeek: body.daysOfWeek ?? null,
      scheduledFor: body.scheduledFor ? new Date(body.scheduledFor) : null,
      windowStart: body.windowStart ?? null,
      windowEnd: body.windowEnd ?? null,
      contactName: body.contactName ?? null,
      contactPhone: body.contactPhone ?? null,
      notes: body.notes ?? null,
      status: 'ACTIVE',
    }
    if (code !== 'SENDCLOUD') {
      const row = await prisma.pickupSchedule.create({ data: fields })
      return answered({ ok: true, pickup: row })
    }

    // ── Sendcloud: the carrier, the warehouse's province and phone, the sender — all before any row. ──
    const check = await checkSendcloudPickup(body)
    if ('body' in check) return reply.code(check.status).send(check.body)
    const { chosen, warehouse, creds } = check
    const sendcloud = await import('../sendcloud/index.js')

    const booked = { carrierCode: chosen.code, contractId: chosen.contractId }
    if (isRecurring) {
      // Recorded only; the 04:00 run books each day with this carrier and contract.
      const row = await prisma.pickupSchedule.create({ data: { ...fields, ...booked } })
      return answered({ ok: true, pickup: row })
    }

    let senderAddressId: number | null = warehouse?.sendcloudSenderId ?? null
    try {
      if (!senderAddressId) {
        const senders = await sendcloud.listSenderAddresses(creds)
        senderAddressId = senders.find((s) => s.isDefault)?.id ?? senders[0]?.id ?? null
      }
    } catch (err: any) {
      // Nothing was asked of Sendcloud's pickups yet: a plain refusal.
      return reply.code(400).send({ error: `Sendcloud did not book it: ${sentence(`Could not read the Sendcloud sender addresses: ${err?.message ?? String(err)}`)} Nothing was booked.` })
    }
    if (!senderAddressId) {
      return reply.code(400).send({ error: 'Sendcloud has no sender address to collect from. Add one in the Sendcloud panel. Nothing was booked.' })
    }
    let result: Awaited<ReturnType<typeof sendcloud.requestPickup>>
    try {
      result = await sendcloud.requestPickup(creds, {
        senderAddressId,
        pickupDate: body.scheduledFor!.slice(0, 10),
        notes: body.notes ?? undefined,
        carrierCode: chosen.code,
        contractId: chosen.contractId,
        ...(warehouse?.provinceCode ? { stateProvinceCode: warehouse.provinceCode } : {}),
        ...(warehouse?.pickupPhone ? { phone: warehouse.pickupPhone } : {}),
        ...(body.windowStart ? { windowStart: body.windowStart } : {}),
        ...(body.windowEnd ? { windowEnd: body.windowEnd } : {}),
      })
    } catch (err: any) {
      log.error({ err }, '[carriers/:code/pickups POST] Sendcloud did not answer')
      result = { ok: false, unknown: true, reason: err?.message ?? String(err) }
    }
    if (result.ok !== true && result.unknown) {
      // The request may have reached Sendcloud (timeout, reset, its 5xx, a 2xx without an id): the outcome is unknown,
      // never "Nothing was booked". This 502 with outcomeUnknown is stored with the Idempotency-Key
      // (command-idempotency storesResponse), so a resend with the same key replays it and never books again.
      return reply.code(502).send({
        error: `Sendcloud did not answer: ${sentence(result.reason)} The pickup may have been booked: check the Sendcloud panel before you book again.`,
        sendcloudReason: result.reason,
        outcomeUnknown: true,
      })
    }
    if (result.ok !== true) {
      return reply.code(400).send({ error: `Sendcloud did not book it: ${sentence(result.reason)} Nothing was booked.`, sendcloudReason: result.reason })
    }
    const ahead = workingDaysAhead(body.scheduledFor!.slice(0, 10))
    const warnings = ahead < 2
      ? [`Sendcloud advises booking a pickup at least 2 working days ahead; ${chosen.name} may not come on ${body.scheduledFor!.slice(0, 10)}.`]
      : []
    let row
    try {
      row = await prisma.pickupSchedule.create({
        data: { ...fields, ...booked, externalRef: result.externalRef, lastDispatchAt: new Date() },
      })
    } catch (err: any) {
      // Sendcloud booked it: answer 2xx so the key replays this answer and a second press never books again.
      log.error({ err, externalRef: result.externalRef }, '[carriers/:code/pickups POST] booked at Sendcloud, row not saved')
      return answered({
        ok: true,
        pickup: null,
        externalRef: result.externalRef,
        warnings: [
          `Sendcloud booked it (${result.externalRef}) but Nexus could not save the row: ${sentence(err?.message ?? String(err))} It is not in this list; cancel it in the Sendcloud panel if it is not wanted.`,
          ...warnings,
        ],
      })
    }
    return answered({ ok: true, pickup: row, ...(warnings.length ? { warnings } : {}) })
  } catch (error: any) {
    log.error({ err: error }, '[carriers/:code/pickups POST] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

export interface CancelPickupBody {
  /** "Cancel in Nexus only": mark it cancelled without asking the carrier (the Owner chose it after a refusal). */
  nexusOnly?: boolean
}

/** A Sendcloud pickup id Nexus can cancel: not empty and not a dry-run mock. */
function sendcloudHolds(ref: string | null | undefined): ref is string {
  return !!ref && ref.trim() !== '' && !ref.startsWith('MOCK-PU-')
}

function sameLocalDay(a: Date | null | undefined, b: Date): boolean {
  return !!a && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/**
 * POST /fulfillment/carriers/:code/pickups/:id/cancel.
 *   unknown id → 404 · already CANCELLED → ok, nothing sent · { nexusOnly } → CANCELLED in Nexus, the row records that
 *   Sendcloud still has it · not Sendcloud, or no real Sendcloud id → CANCELLED in Nexus only, the answer says so ·
 *   recurring Sendcloud → the series stops in Nexus, and today's booking (if the 04:00 run made one) is cancelled at
 *   Sendcloud · one-time Sendcloud → Sendcloud first: cancelled/already cancelled → CANCELLED; 202 →
 *   CANCELLATION_REQUESTED; refused → stays ACTIVE, lastDispatchErr = Sendcloud's words, 409 (502 if unreachable).
 */
export async function cancelPickup(id: string, body: CancelPickupBody | null | undefined, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const row = await prisma.pickupSchedule.findUnique({ where: { id }, include: { carrier: { select: { code: true } } } })
    if (!row) return reply.code(404).send({ error: 'Pickup not found' })
    if (row.status === 'CANCELLED') {
      const { carrier: _carrier, ...pickup } = row
      return answered({ ok: true, carrierTold: false, message: 'This pickup was already cancelled.', pickup })
    }
    const isSendcloud = row.carrier.code === 'SENDCLOUD'
    const ref = row.externalRef

    if (body?.nexusOnly) {
      const still = isSendcloud && sendcloudHolds(ref)
      const note = still ? `Cancelled in Nexus only; Sendcloud still has pickup ${ref}. Cancel it with the carrier or in the Sendcloud panel.` : null
      const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLED', ...(still ? { lastDispatchErr: note } : {}) } })
      return answered({ ok: true, carrierTold: false, message: note ?? 'Cancelled in Nexus. Tell the carrier yourself.', pickup: fresh })
    }

    if (!isSendcloud || (!row.isRecurring && !sendcloudHolds(ref))) {
      const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLED' } })
      const message = isSendcloud
        ? 'Cancelled in Nexus. Sendcloud never booked this pickup (no Sendcloud id), so there was nothing to cancel there.'
        : 'Cancelled in Nexus only. Tell the carrier yourself.'
      return answered({ ok: true, carrierTold: false, message, pickup: fresh })
    }

    const sendcloud = await import('../sendcloud/index.js')
    const askSendcloud = async (pickupId: string) => {
      try {
        // The account that booked it: one-time bookings use the primary account, the recurring run the warehouse's.
        const creds = await sendcloud.resolveCredentials(row.isRecurring ? row.warehouseId : undefined)
        return await sendcloud.cancelPickup(creds, pickupId)
      } catch (err: any) {
        return { outcome: 'REFUSED' as const, reason: err?.message ?? String(err) }
      }
    }

    if (row.isRecurring) {
      // Sendcloud has no recurring object: the series lives in Nexus. Today's booking is the only one Sendcloud holds.
      const today = sendcloudHolds(ref) && sameLocalDay(row.lastDispatchAt, new Date()) ? await askSendcloud(ref!) : null
      let message = 'Recurring pickups stopped in Nexus.'
      let note: string | null | undefined
      if (today) {
        if (today.outcome === 'REFUSED' || today.outcome === 'UNREACHABLE') {
          note = `Sendcloud did not cancel today's pickup ${ref}: ${today.reason}`
          message += ` ${note} Cancel it with the carrier or in the Sendcloud panel.`
        } else if (today.outcome === 'CANCELLATION_REQUESTED') {
          message += ` Sendcloud Support is cancelling today's pickup ${ref} with the carrier; check the Sendcloud panel for the final answer.`
        } else {
          note = null
          message += ` Today's Sendcloud pickup ${ref} is cancelled${'dryRun' in today && today.dryRun ? ' (dry run: Sendcloud was not asked)' : ''}.`
        }
      }
      const fresh = await prisma.pickupSchedule.update({
        where: { id },
        data: { status: 'CANCELLED', ...(note !== undefined ? { lastDispatchErr: note } : {}) },
      })
      return answered({ ok: true, carrierTold: !!today, message, todaysPickup: today, pickup: fresh })
    }

    const result = await askSendcloud(ref!)
    if (result.outcome === 'REFUSED' || result.outcome === 'UNREACHABLE') {
      await prisma.pickupSchedule.update({ where: { id }, data: { lastDispatchErr: `Sendcloud refused the cancel: ${result.reason}` } })
      const status = result.outcome === 'UNREACHABLE' ? 502 : 409
      return reply.code(status).send({
        error: `Sendcloud says: ${result.reason} The pickup is still booked. Cancel it with the carrier or in the Sendcloud panel, then use "Cancel in Nexus only".`,
        sendcloudReason: result.reason,
        canCancelInNexusOnly: true,
      })
    }
    if (result.outcome === 'CANCELLATION_REQUESTED') {
      const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLATION_REQUESTED', lastDispatchErr: null } })
      return answered({ ok: true, carrierTold: true, message: 'Sendcloud Support is cancelling it with the carrier; check the Sendcloud panel for the final answer.', pickup: fresh })
    }
    const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLED', lastDispatchErr: null } })
    const message = 'dryRun' in result && result.dryRun
      ? 'Cancelled in Nexus (dry run: Sendcloud was not asked).'
      : result.outcome === 'ALREADY_CANCELLED'
        ? 'Sendcloud had it cancelled already; cancelled in Nexus too.'
        : 'Cancelled at Sendcloud and in Nexus.'
    return answered({ ok: true, carrierTold: !('dryRun' in result && result.dryRun), message, pickup: fresh })
  } catch (error: any) {
    log.error({ err: error }, '[carriers/:code/pickups cancel] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}
