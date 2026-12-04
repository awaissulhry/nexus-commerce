import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createApiClient, type ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { shipment } from './_demo/fixtures'
import { markPacked, voidLabel } from './api'
import { voidHeld, voidPlan } from './daily-model'
import { abilitiesOf, nextStep, packingNeeds, weightsWaivable } from './model'
import type { Pod } from './pod/api'
import { recordPod } from './pod/api'
import { partsOf, podPartsSent, podProblem, replaceHeld, replaceOffered } from './pod/model'

/**
 * owr-b-68 — flow D's office web on the override kit (BLOCKS D26 D27 pack, D42 void after leaving, D49 replace a proof; the Owner
 * 12-04: "everything should be able to be overridden"). The page stops holding what the API now lets pass with a reason, for who may;
 * the API's 409 `override/<CODE>` opens "Do it anyway…" and the act is sent again with the override.
 */

const WAREHOUSE = abilitiesOf(['shipping.view', 'shipping.manage', 'shipping.pack', 'shipping.ddt.issue', 'shipping.labels.buy', 'shipping.labels.void'])
const PACKER = abilitiesOf(['shipping.view', 'shipping.pack'])
const facts = (value: ReturnType<typeof shipment>) => ({ shipment: value, ddt: null, labels: null, documents: null })
const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')

interface Call {
  method: string
  url: string
  body: unknown
}
function mockApi(answers: Array<{ status: number; body: unknown }>): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(init.method), url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const next = answers.shift() ?? { status: 500, body: { error: { code: 'internal_error', message: 'no answer left' } } }
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof globalThis.fetch
  return { api: createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' }), calls }
}
const conflict = (path: string, message: string) => new ApiError('conflict', 409, 'conflict', message, 'req-1', [{ path, message }])

describe('D26 + D27: Pack without weights (our van, the customer collecting) and with marks not current', () => {
  const packed = shipment('PACKED')
  const unweighed = (transportBy: 'CARRIER' | 'SENDER' | 'RECIPIENT') =>
    shipment('DRAFT', { transportBy, lines: packed.lines, parcels: packed.parcels.map((parcel, index) => (index === 0 ? { ...parcel, grossWeightKg: null } : parcel)) })

  it('a parcel not weighed holds Pack for a carrier shipment, and for who may not plan shipments', () => {
    expect(nextStep(facts(unweighed('CARRIER')), WAREHOUSE)).toEqual({ kind: 'pack', held: { key: 'held.packing', params: { count: 1 } } })
    expect(nextStep(facts(unweighed('SENDER')), PACKER)).toEqual({ kind: 'pack', held: { key: 'held.packing', params: { count: 1 } } })
    expect(weightsWaivable(unweighed('CARRIER'), WAREHOUSE)).toBe(false)
  })

  it('our van or the customer collecting: Pack goes on for shipping.manage (the API asks why); the need is still listed', () => {
    expect(nextStep(facts(unweighed('SENDER')), WAREHOUSE)).toEqual({ kind: 'pack', held: null })
    expect(nextStep(facts(unweighed('RECIPIENT')), WAREHOUSE)).toEqual({ kind: 'pack', held: null })
    expect(packingNeeds(unweighed('SENDER')).map((need) => need.key)).toContain('packing.unweighed')
    expect(packingNeeds(unweighed('SENDER'), { weightsWaived: true }).map((need) => need.key)).not.toContain('packing.unweighed')
  })

  it('a 409 override/PACK_WITHOUT_WEIGHTS gives the window its warnings; the resend carries the override', async () => {
    expect(overrideWarningsOf(conflict('override/PACK_WITHOUT_WEIGHTS', 'Parcel 1 is not weighed.'))).toEqual([{ code: 'PACK_WITHOUT_WEIGHTS', words: 'Parcel 1 is not weighed.' }])
    expect(overrideWarningsOf(conflict('check/PACK_LINES', 'A line is in no parcel.'))).toBeNull()
    const { api, calls } = mockApi([
      { status: 200, body: {} },
      { status: 200, body: {} },
    ])
    await markPacked(api, 'sh-1', 4).catch(() => undefined)
    await markPacked(api, 'sh-1', 4, { reason: 'Our van, weighed at the customer (made-up)', codes: ['PACK_WITHOUT_WEIGHTS', 'PACK_MARKS_NOT_CURRENT'] }).catch(() => undefined)
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/shipping/packing/sh-1/pack', body: { version: 4 } })
    expect(calls[1]!.body).toEqual({ version: 4, override: { reason: 'Our van, weighed at the customer (made-up)', codes: ['PACK_WITHOUT_WEIGHTS', 'PACK_MARKS_NOT_CURRENT'] } })
  })

  it('pins: the record and the window send Pack again as Pack (never Ship); Ship gives its pack the reason', () => {
    expect(read('./record/ShipmentRecord.tsx')).toContain("{ onRefused: askOverride(t('step.pack'), (next) => pack(next)) }")
    const window = read('./window/ShipmentWindow.tsx')
    expect(window).toContain("{ words: s('step.pack'), run: (next) => packIt(next) }")
    expect(window).toContain('await markPacked(api, shipment.id, version, override)')
    expect(window).toContain('act={{ words: leaving?.words ?? s(\'step.handOver\'), run: (override) => leaving?.run(override), busy }}')
  })
})

describe('D42: a label voided after the goods left — only one the carrier never scanned', () => {
  const left = shipment('SHIPPED', { parcels: shipment('PACKED').parcels.map((parcel, index) => ({ ...parcel, trackingNumber: `TRK-DEMO-${index + 1}` })) })
  const tracking = (statuses: (string | null)[]) => ({ parcels: left.parcels.map((parcel, index) => ({ parcelId: parcel.id, status: statuses[index] ?? null })) }) as never

  it('after leaving: no news or "label created" is voided; a scanned parcel keeps its label', () => {
    const statuses = left.parcels.map((_, index) => (index === 0 ? 'LABEL_CREATED' : index === 1 ? 'IN_TRANSIT' : null))
    const plan = voidPlan(left, tracking(statuses))
    expect(plan.toVoid.map((parcel) => parcel.seq)).toEqual(left.parcels.filter((_, index) => index !== 1).map((parcel) => parcel.seq))
    expect(plan.kept).toEqual(left.parcels.length > 1 ? [{ seq: left.parcels[1]!.seq, status: 'IN_TRANSIT' }] : [])
  })

  it('held after leaving only when nothing may go; delivered stays held; the right stays the right', () => {
    const plan = voidPlan(left, null)
    expect(voidHeld(left, plan, WAREHOUSE)).toBeNull()
    expect(voidHeld({ ...left, status: 'DELIVERED' }, plan, WAREHOUSE)?.key).toBe('held.voidLeft')
    expect(voidHeld(left, plan, PACKER)?.key).toBe('held.noVoid')
  })

  it('after leaving the ONE-parcel route, with the dialog\'s reason and the override', async () => {
    const { api, calls } = mockApi([{ status: 200, body: {} }])
    await voidLabel(api, 'sh-1', 'pa-1', 7, 'Collected by our van instead (made-up)', { reason: 'Collected by our van instead (made-up)', codes: ['LABEL_VOID_AFTER_LEAVING'] }, 'key-1').catch(() => undefined)
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/shipping/shipments/sh-1/parcels/pa-1/label/void', body: { version: 7, reason: 'Collected by our van instead (made-up)', override: { codes: ['LABEL_VOID_AFTER_LEAVING'] } } })
    expect(read('./record/ShipmentRecord.tsx')).toContain("onRefused: askOverride(t('void.go', { count: plan.toVoid.length }), (next) => voidThem(reason, next))")
  })
})

describe('D49: a part of the proof of delivery replaced with a reason', () => {
  const pod = (over: Partial<Pod> = {}): Pod => ({
    shipment: { id: 'sh-1', number: 'SH-DEMO-1', status: 'DELIVERED', shippedAt: '2026-12-01T08:00:00.000Z', version: 9 },
    deliveredAt: '2026-12-02T10:00:00.000Z',
    deliveredVia: 'MANUAL' as Pod['deliveredVia'],
    pod: { signedBy: 'G. Demo', signedAt: '2026-12-02T10:00:00.000Z', file: null },
    carrierAsked: false,
    recordHeld: 'KEPT',
    signerMax: 120,
    mayReplace: true,
    ...over,
  })
  const can = { manage: true, readFiles: true, uploadFiles: true }

  it('"Replace…" is offered only when the API allows it and a part is set; held without the right', () => {
    expect(replaceOffered(pod())).toBe(true)
    expect(replaceOffered(pod({ mayReplace: false }))).toBe(false)
    expect(replaceOffered(pod({ mayReplace: undefined }))).toBe(false)
    expect(replaceOffered(pod({ pod: { signedBy: null, signedAt: null, file: null } }))).toBe(false)
    expect(replaceHeld(can, false)).toBeNull()
    expect(replaceHeld({ ...can, manage: false }, false)?.key).toBe('pod.held.noManage')
  })

  it('replacing: every part may be typed; only what changes is sent; nothing changed is "nothing"', () => {
    expect(partsOf(pod(), true)).toEqual({ signer: true, time: true, image: true })
    expect(partsOf(pod(), false)).toEqual({ signer: false, time: false, image: true })
    const dialog = { kind: 'pod' as const, signedBy: 'G. Demo', signedAt: null, file: null, replace: true }
    expect(podPartsSent(dialog, pod())).toEqual({})
    expect(podProblem(dialog, pod(), can)?.key).toBe('pod.form.nothing')
    expect(podPartsSent({ ...dialog, signedBy: 'M. Demo' }, pod())).toEqual({ signedBy: 'M. Demo' })
    expect(podProblem({ ...dialog, signedBy: 'M. Demo' }, pod(), can)).toBeNull()
    expect(podPartsSent({ ...dialog, signedAt: '2026-12-02T10:00:00.000Z' }, pod())).toEqual({})
  })

  it('a 409 override/POD_REPLACE opens the window; the resend carries the override', async () => {
    expect(overrideWarningsOf(conflict('override/POD_REPLACE', 'The signer was G. Demo.'))).toEqual([{ code: 'POD_REPLACE', words: 'The signer was G. Demo.' }])
    const { api, calls } = mockApi([{ status: 200, body: {} }])
    await recordPod(api, 'sh-1', { version: 9, signedBy: 'M. Demo', override: { reason: 'The driver wrote the wrong name (made-up)', codes: ['POD_REPLACE'] } }, 'key-1').catch(() => undefined)
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/shipping/shipments/sh-1/pod', body: { version: 9, signedBy: 'M. Demo', override: { codes: ['POD_REPLACE'] } } })
    const container = read('./pod/Delivery.tsx')
    expect(container).toContain("const body = { version: pod.shipment.version, ...podPartsSent(dialog, pod), ...(fileId ? { fileId } : {}), ...(override ? { override } : {}) }")
    expect(container).toContain('uploaded.current ??= await uploadPodFile(')
  })
})
