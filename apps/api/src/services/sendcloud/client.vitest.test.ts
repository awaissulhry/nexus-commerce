/**
 * Plain-bugs PR3 — Sendcloud pickups in the client: the v3 booking body (and its real id), and the v3 cancel.
 *
 * No network: `fetch` is a vi.fn stub. NEXUS_ENABLE_SENDCLOUD_REAL is never set here; the live branches are reached
 * through `__test.requestPickupLive` / `__test.cancelPickupLive`, and the public functions are checked in dry run
 * (they must send nothing).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __test, cancelPickup, listContracts, requestPickup } from './client.js'

const creds = { publicKey: 'test-public', privateKey: 'test-private' }
const BASIC = `Basic ${Buffer.from('test-public:test-private').toString('base64')}`

function answer(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  expect(process.env.NEXUS_ENABLE_SENDCLOUD_REAL).not.toBe('true')
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('dry run (the default) sends nothing', () => {
  it('requestPickup answers a mock id and never calls fetch', async () => {
    const result = await requestPickup(creds, { senderAddressId: 1, pickupDate: '2026-11-04', carrierCode: 'brt' })
    expect(result).toMatchObject({ ok: true })
    expect((result as { externalRef: string }).externalRef).toMatch(/^MOCK-PU-/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('listContracts answers the fixed sample and never calls fetch', async () => {
    expect(await listContracts(creds)).toEqual([{ id: 1001, carrierCode: 'brt', carrierName: 'BRT (sample)' }])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('cancelPickup answers CANCELLED with dryRun and never calls fetch', async () => {
    expect(await cancelPickup(creds, '123')).toEqual({ outcome: 'CANCELLED', dryRun: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('cancel (v3 POST /pickups/{id}/cancel)', () => {
  it('posts to the v3 URL with Basic auth and no body; 200 → CANCELLED', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { data: { id: 123, status: 'CANCELLED' } }))
    expect(await __test.cancelPickupLive(creds, '123')).toEqual({ outcome: 'CANCELLED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://panel.sendcloud.sc/api/v3/pickups/123/cancel')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe(BASIC)
    expect(init.body).toBeUndefined()
  })

  it('202 → CANCELLATION_REQUESTED', async () => {
    fetchMock.mockResolvedValueOnce(answer(202, { data: { id: 123, status: 'CANCELLATION_REQUESTED' } }))
    expect(await __test.cancelPickupLive(creds, '123')).toEqual({ outcome: 'CANCELLATION_REQUESTED' })
  })

  it('409 already cancelled → ALREADY_CANCELLED', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { errors: [{ detail: 'Cannot cancel a pickup that has been already cancelled.' }] }))
    expect(await __test.cancelPickupLive(creds, '123')).toEqual({ outcome: 'ALREADY_CANCELLED' })
  })

  it("other 409 → REFUSED with Sendcloud's words", async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { errors: [{ detail: 'Cannot cancel a pickup for a carrier that does not support cancellation.' }] }))
    expect(await __test.cancelPickupLive(creds, '123')).toEqual({
      outcome: 'REFUSED',
      reason: 'Cannot cancel a pickup for a carrier that does not support cancellation.',
      httpStatus: 409,
    })
  })

  it('404 → REFUSED', async () => {
    fetchMock.mockResolvedValueOnce(answer(404, { detail: 'No Pickup matches the given query.' }))
    expect(await __test.cancelPickupLive(creds, '999')).toEqual({ outcome: 'REFUSED', reason: 'No Pickup matches the given query.', httpStatus: 404 })
  })

  it('5xx → UNREACHABLE; a network error → UNREACHABLE', async () => {
    fetchMock.mockResolvedValueOnce(answer(503, {}))
    expect(await __test.cancelPickupLive(creds, '123')).toMatchObject({ outcome: 'UNREACHABLE', httpStatus: 503 })
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await __test.cancelPickupLive(creds, '123')).toMatchObject({ outcome: 'UNREACHABLE', reason: expect.stringContaining('fetch failed') })
  })
})

describe('booking (v3 POST /pickups)', () => {
  const sendersV2 = { sender_addresses: [{ id: 77, contact_name: 'Test Person', company_name: 'Test Co', street: 'Via Test', house_number: '1', city: 'Testville', postal_code: '00100', country: 'IT', telephone: '+390000000' }] }
  const input = { senderAddressId: 77, pickupDate: '2026-11-04', carrierCode: 'brt', windowStart: '09:00', windowEnd: '12:00', notes: 'Gate B' }

  it('sends the v3 body and reads data.id', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(201, { data: { id: 4567, status: 'ANNOUNCING' } }))
    const result = await __test.requestPickupLive(creds, input)
    expect(result).toEqual({ ok: true, externalRef: '4567', scheduledFor: '2026-11-04', status: 'ANNOUNCING' })
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('https://panel.sendcloud.sc/api/v3/pickups')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      carrier_code: 'brt',
      address: { name: 'Test Person', company_name: 'Test Co', address_line_1: 'Via Test', house_number: '1', postal_code: '00100', city: 'Testville', country_code: 'IT', phone_number: '+390000000' },
      time_slots: [{ start_at: '2026-11-04T09:00:00+01:00', end_at: '2026-11-04T12:00:00+01:00' }],
      items: [{ quantity: 1, container_type: 'parcel', total_weight: { value: '1.000', unit: 'kg' } }],
      quantity: 1,
      total_weight: { value: '1.000', unit: 'kg' },
      special_instructions: 'Gate B',
    })
  })

  it('a 2xx without an id is a failure, never an empty ref — and unknown: it may be booked', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(201, { data: {} }))
    expect(await __test.requestPickupLive(creds, input)).toMatchObject({ ok: false, unknown: true })
  })

  it('a network error, a timeout or a Sendcloud 5xx is unknown (it may have booked); a 4xx refusal is not', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await __test.requestPickupLive(creds, input)).toMatchObject({ ok: false, unknown: true, reason: expect.stringContaining('fetch failed') })
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
    expect(await __test.requestPickupLive(creds, input)).toMatchObject({ ok: false, unknown: true })
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(503, { errors: [{ detail: 'Service unavailable' }] }))
    expect(await __test.requestPickupLive(creds, input)).toMatchObject({ ok: false, unknown: true })
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(400, { errors: [{ detail: 'Too late.' }] }))
    expect(await __test.requestPickupLive(creds, input)).toEqual({ ok: false, reason: 'Too late.' })
  })

  it("a refusal keeps Sendcloud's words", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(400, { errors: [{ detail: 'state_province_code is required.' }] }))
    expect(await __test.requestPickupLive(creds, input)).toEqual({ ok: false, reason: 'state_province_code is required.' })
  })

  it('no carrier code: refused in words, nothing sent', async () => {
    expect(await __test.requestPickupLive(creds, { senderAddressId: 77, pickupDate: '2026-11-04' })).toMatchObject({ ok: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the province, the given phone (over the sender\'s) and the contract', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(201, { data: { id: 4568, status: 'ANNOUNCING' } }))
    await __test.requestPickupLive(creds, { ...input, stateProvinceCode: 'IT-RN', phone: '+390541000000', contractId: 1001 })
    const body = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(body.address).toMatchObject({ state_province_code: 'IT-RN', phone_number: '+390541000000' })
    expect(body.contract_id).toBe(1001)
  })

  it('a refusal that names its field says which field', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, sendersV2)).mockResolvedValueOnce(answer(400, { errors: [{ code: 'required', detail: 'This field is required.', source: { pointer: '/data/address/phone_number' } }] }))
    expect(await __test.requestPickupLive(creds, input)).toEqual({ ok: false, reason: 'address.phone_number: This field is required.' })
  })

  it('summer dates carry the summer offset', () => {
    expect(__test.romeDateTime('2026-07-01', '09:00')).toBe('2026-07-01T09:00:00+02:00')
  })
})

describe('contracts (v3 GET /contracts)', () => {
  it('asks for the active Italian contracts and keeps carrier code, name and id', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { data: [
      { id: 11, carrier: { code: 'BRT', name: 'BRT' }, is_active: true },
      { id: 12, carrier: { code: 'dhl_express', name: 'DHL Express' }, is_active: true },
      { id: 13, carrier: { code: 'gls_it', name: 'GLS Italy' }, is_active: false },
    ] }))
    expect(await __test.listContractsLive(creds)).toEqual([
      { id: 11, carrierCode: 'brt', carrierName: 'BRT' },
      { id: 12, carrierCode: 'dhl_express', carrierName: 'DHL Express' },
    ])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://panel.sendcloud.sc/api/v3/contracts?is_active=true&country_code=IT')
    expect(init.headers.Authorization).toBe(BASIC)
  })

  it("a refusal throws with Sendcloud's words", async () => {
    fetchMock.mockResolvedValueOnce(answer(403, { errors: [{ detail: 'You do not have permission to perform this action.' }] }))
    await expect(__test.listContractsLive(creds)).rejects.toThrow('You do not have permission to perform this action.')
  })
})
