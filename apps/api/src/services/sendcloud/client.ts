/**
 * O.6 — Sendcloud HTTP client.
 *
 * Two env knobs control behavior:
 *   NEXUS_SENDCLOUD_ENV          'sandbox' | 'production'   default 'sandbox'
 *   NEXUS_ENABLE_SENDCLOUD_REAL  'true' | 'false'           default 'false'
 *
 * When ENABLE_SENDCLOUD_REAL is false (the default), every API call
 * returns a structurally-identical mock so the rest of the system
 * (print-label endpoint in O.8, webhook handler in O.7, retry job in
 * O.12) can be wired and exercised end-to-end without ever touching
 * Sendcloud. Operators flip the flag to true once sandbox creds are
 * in place + smoke tests pass.
 *
 * The sandbox-vs-production distinction in Sendcloud is mostly about
 * which integration credentials get used (Sendcloud doesn't host a
 * separate sandbox API URL — it's the same panel.sendcloud.sc/api/v2
 * with a "test" integration). The env flag still picks the URL so
 * future Sendcloud sandbox URL changes don't require a code change.
 */

import {
  SendcloudCredentials,
  SendcloudError,
  SendcloudParcelInput,
  SendcloudParcelOutput,
} from './types.js'

const PROD_BASE_URL = 'https://panel.sendcloud.sc/api/v2'
// Sendcloud doesn't currently host a separate sandbox URL; this is here
// so a future change to the sandbox endpoint (or a per-deployment proxy)
// can be wired by env without code changes.
const SANDBOX_BASE_URL =
  process.env.NEXUS_SENDCLOUD_SANDBOX_URL ?? PROD_BASE_URL

function isReal(): boolean {
  return process.env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true'
}

function isSandbox(): boolean {
  return (process.env.NEXUS_SENDCLOUD_ENV ?? 'sandbox') !== 'production'
}

function baseUrl(): string {
  return isSandbox() ? SANDBOX_BASE_URL : PROD_BASE_URL
}

function authHeader(creds: SendcloudCredentials): string {
  const raw = `${creds.publicKey}:${creds.privateKey}`
  return `Basic ${Buffer.from(raw).toString('base64')}`
}

/**
 * Mock parcel — returned by every call when ENABLE_SENDCLOUD_REAL=false.
 * Shape matches SendcloudParcelOutput so callers don't need to branch.
 * The mock IDs are deterministic-per-run (Date.now-based) so logs read
 * naturally during dryRun smoke tests.
 */
function mockParcel(input: SendcloudParcelInput): SendcloudParcelOutput {
  const id = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)
  const tracking = `MOCK${id}`
  return {
    id,
    tracking_number: tracking,
    tracking_url: `https://tracking.sendcloud.sc/forward?carrier=mock&code=${tracking}`,
    label: {
      normal_printer: [
        `${baseUrl()}/labels/normal_printer/${id}?label_format=8`,
      ],
      label_printer: null,
    },
    status: { id: 1, message: 'Ready to send (mock)' },
    carrier: { code: 'mock' },
    shipment: {
      id: input.shipment?.id ?? 0,
      name: 'Mock shipping method',
    },
    weight: input.weight,
  }
}

/**
 * Create a parcel. In real mode this calls POST /api/v2/parcels and
 * returns the full parcel (with label_url). In dryRun mode (default)
 * a structurally-identical mock is returned without any network I/O.
 *
 * Caller is responsible for persisting the returned tracking_number /
 * label url onto the Shipment row.
 */
export async function createParcel(
  creds: SendcloudCredentials,
  input: SendcloudParcelInput,
): Promise<SendcloudParcelOutput> {
  if (!isReal()) return mockParcel(input)
  const res = await fetch(`${baseUrl()}/parcels`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(creds),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ parcel: { ...input, request_label: input.request_label ?? true } }),
    // No answer after a minute is an unknown outcome (each caller treats it so); it never waits longer than the caller's mark holds.
    signal: AbortSignal.timeout(60_000),
  })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    throw new SendcloudError(
      body?.error?.message ?? `HTTP ${res.status}`,
      res.status,
      body?.error?.code ?? null,
      body,
    )
  }
  return body.parcel as SendcloudParcelOutput
}

/**
 * Cancel a parcel — Sendcloud's "void label" equivalent. Only works
 * before the carrier has picked it up; afterwards Sendcloud rejects.
 */
export async function voidParcel(
  creds: SendcloudCredentials,
  parcelId: number,
): Promise<{ ok: true; status: string } | { ok: false; reason: string; httpStatus: number }> {
  if (!isReal()) {
    return { ok: true, status: 'Cancelled (mock)' }
  }
  // T12 — a void that hangs is an unknown outcome (the caller keeps the label); it never waits forever.
  const res = await fetch(`${baseUrl()}/parcels/${parcelId}/cancel`, {
    method: 'POST',
    headers: { Authorization: authHeader(creds) },
    signal: AbortSignal.timeout(20_000),
  })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* */
  }
  if (!res.ok) {
    return { ok: false, reason: body?.error?.message ?? `HTTP ${res.status}`, httpStatus: res.status }
  }
  return { ok: true, status: body?.status?.message ?? 'Cancelled' }
}

/** Sendcloud's own list of the states a parcel can have: the number and its words (services/fulfillment/sendcloud-status.ts). */
export async function listParcelStatuses(creds: SendcloudCredentials): Promise<Array<{ id: number; message: string }>> {
  if (!isReal()) return []
  const res = await fetch(`${baseUrl()}/parcels/statuses`, { headers: { Authorization: authHeader(creds) }, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new SendcloudError(`HTTP ${res.status}`, res.status, 'STATUSES')
  const body: unknown = await res.json()
  return (Array.isArray(body) ? body : []).filter((s): s is { id: number; message: string } => typeof s?.id === 'number' && typeof s?.message === 'string')
}

/**
 * Re-fetch a parcel — used by the webhook handler (O.7) to confirm
 * tracking state, and by manual "refresh" actions.
 */
export async function fetchParcel(
  creds: SendcloudCredentials,
  parcelId: number,
): Promise<SendcloudParcelOutput | null> {
  if (!isReal()) {
    return mockParcel({
      name: 'mock',
      address: 'mock',
      city: 'mock',
      postal_code: '00000',
      country: 'IT',
      weight: '1.000',
      order_number: `mock-${parcelId}`,
      total_order_value: '0',
    })
  }
  const res = await fetch(`${baseUrl()}/parcels/${parcelId}`, {
    headers: { Authorization: authHeader(creds) },
  })
  if (res.status === 404) return null
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* */
  }
  if (!res.ok) {
    throw new SendcloudError(
      body?.error?.message ?? `HTTP ${res.status}`,
      res.status,
      body?.error?.code ?? null,
      body,
    )
  }
  return body.parcel as SendcloudParcelOutput
}

/**
 * T11 (G12) — the parcels created with this `external_reference` (print-label sends its attempt id there).
 * `GET /api/v2/parcels?external_reference=` (Sendcloud v2 "Retrieve parcels": "Returns parcels that match a specified
 * external reference"; the field "must be unique across parcels"). Used by the label reconcile job to learn whether an
 * attempt that timed out bought a label. Dry run (no real Sendcloud): none.
 */
export async function findParcelsByReference(
  creds: SendcloudCredentials,
  externalReference: string,
): Promise<SendcloudParcelOutput[]> {
  if (!isReal()) return []
  const res = await fetch(`${baseUrl()}/parcels?external_reference=${encodeURIComponent(externalReference)}`, {
    headers: { Authorization: authHeader(creds) },
    signal: AbortSignal.timeout(20_000),
  })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* */
  }
  if (res.status === 404) return []
  if (!res.ok) {
    throw new SendcloudError(
      body?.error?.message ?? `HTTP ${res.status}`,
      res.status,
      body?.error?.code ?? null,
      body,
    )
  }
  const parcels = Array.isArray(body?.parcels) ? (body.parcels as SendcloudParcelOutput[]) : []
  // The filter is exact on Sendcloud's side; keep only exact matches in case it is ever loosened.
  return parcels.filter((p: any) => p?.external_reference == null || p.external_reference === externalReference)
}

/**
 * O.28 — Fetch eligible Sendcloud shipping methods for a parcel
 * weight + destination. Used by the rate-compare UI to show options.
 * In dryRun returns three plausible mock services.
 */
export async function listShippingMethods(
  creds: SendcloudCredentials,
  filter: { weightKg: number; toCountry: string; fromCountry?: string; /** Methods for the way back only. */ isReturn?: boolean },
): Promise<Array<{
  id: number
  name: string
  carrier: string
  price: number // EUR
  minWeightKg: number
  maxWeightKg: number
}>> {
  if (!isReal()) {
    return [
      { id: 1001, name: 'BRT 0–2kg Standard', carrier: 'BRT', price: 4.5, minWeightKg: 0, maxWeightKg: 2 },
      { id: 1002, name: 'GLS 0–3kg Business Parcel', carrier: 'GLS', price: 5.9, minWeightKg: 0, maxWeightKg: 3 },
      { id: 1003, name: 'DHL Express 0–5kg International', carrier: 'DHL', price: 14.5, minWeightKg: 0, maxWeightKg: 5 },
    ].filter((m) => filter.weightKg <= m.maxWeightKg)
  }
  // Sendcloud /shipping_methods supports query params for filtering;
  // we keep it simple and filter client-side once we have the list.
  const res = await fetch(`${baseUrl()}/shipping_methods?to_country=${filter.toCountry}${filter.isReturn ? `&is_return=true${filter.fromCountry ? `&from_country=${filter.fromCountry}` : ''}` : ''}`, {
    headers: { Authorization: authHeader(creds) },
    // A window waits for these prices: a carrier that hangs must not hold it.
    signal: AbortSignal.timeout(filter.isReturn ? 8_000 : 20_000),
  })
  if (!res.ok) {
    throw new SendcloudError(`HTTP ${res.status}`, res.status, null)
  }
  const body: any = await res.json()
  const methods = body?.shipping_methods ?? []
  return methods
    .filter((m: any) => filter.weightKg >= Number(m.min_weight ?? 0) && filter.weightKg <= Number(m.max_weight ?? Infinity))
    .map((m: any) => ({
      id: m.id,
      name: m.name,
      carrier: m.carrier,
      price: Number(m.countries?.[0]?.price ?? 0),
      minWeightKg: Number(m.min_weight ?? 0),
      maxWeightKg: Number(m.max_weight ?? 0),
    }))
}

/**
 * Fetch the label PDF as a buffer. Used by the print-label endpoint
 * (O.8) when it needs to stream the PDF directly rather than redirect
 * to Sendcloud's URL (some carriers have signed URLs that expire).
 */
export async function fetchLabelPdf(
  creds: SendcloudCredentials,
  labelUrl: string,
): Promise<Buffer> {
  if (!isReal()) {
    // Mock returns a tiny "PDF" payload so callers can verify wiring.
    return Buffer.from('%PDF-1.4\n%mock-label\n', 'utf8')
  }
  const res = await fetch(labelUrl, {
    headers: { Authorization: authHeader(creds) },
  })
  if (!res.ok) {
    throw new SendcloudError(
      `Label fetch failed: HTTP ${res.status}`,
      res.status,
      null,
      null,
    )
  }
  const arr = await res.arrayBuffer()
  return Buffer.from(arr)
}

/**
 * CR.2 — credential verification. Calls a lightweight Sendcloud
 * endpoint (/user — returns the integration's user record) to confirm
 * the public/private key pair authenticates. Used by the connect
 * endpoint before persisting credentials so a wrong key surfaces
 * immediately rather than silently failing on the first label print.
 *
 * Returns ok=true with the integration username on success, ok=false
 * with the Sendcloud-reported reason on failure. Network errors
 * propagate as ok=false (not throws) so the connect endpoint can
 * always render a clean 400 to the user.
 *
 * In dryRun mode (NEXUS_ENABLE_SENDCLOUD_REAL=false) this skips the
 * network and returns ok=true with a "(mock)" username so the
 * connect flow works end-to-end during local development without a
 * real Sendcloud account.
 */
export async function verifyCredentials(
  creds: SendcloudCredentials,
): Promise<{ ok: true; username: string } | { ok: false; reason: string; status?: number }> {
  if (!isReal()) {
    return { ok: true, username: 'sendcloud-mock-user' }
  }
  if (!creds.publicKey || !creds.privateKey) {
    return { ok: false, reason: 'publicKey + privateKey required' }
  }
  let res: Response
  try {
    res = await fetch(`${baseUrl()}/user`, {
      headers: { Authorization: authHeader(creds) },
    })
  } catch (err: any) {
    return { ok: false, reason: `Network error: ${err?.message ?? String(err)}` }
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, reason: 'Invalid public/private key', status: res.status }
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body: any = await res.json()
      if (body?.error?.message) detail = body.error.message
    } catch { /* non-JSON body */ }
    return { ok: false, reason: detail, status: res.status }
  }
  let body: any = null
  try { body = await res.json() } catch { /* */ }
  const username = body?.user?.username ?? body?.user?.email ?? 'connected'
  return { ok: true, username }
}

/**
 * CR.11 — list sender addresses configured on the integration.
 *
 * Sendcloud uses sender_address IDs (integers) to identify which of
 * the operator's configured warehouse origins a parcel ships from.
 * The integration page in panel.sendcloud.sc lets operators add as
 * many as they have warehouses; this endpoint enumerates them so
 * Nexus can present a picker rather than asking operators to paste
 * the numeric ID by hand.
 *
 * In dryRun mode returns two plausible mocks so the UI can be
 * exercised without a real Sendcloud account.
 */
export async function listSenderAddresses(
  creds: SendcloudCredentials,
): Promise<Array<{
  id: number
  contactName: string
  companyName: string | null
  street: string
  city: string
  postalCode: string
  country: string
  houseNumber?: string | null
  phone?: string | null
  email?: string | null
  isDefault: boolean
}>> {
  if (!isReal()) {
    return [
      {
        id: 9001,
        contactName: 'Xavia Riccione',
        companyName: 'Xavia S.r.l.',
        street: 'Via dei Cavalieri 12',
        city: 'Riccione',
        postalCode: '47838',
        country: 'IT',
        isDefault: true,
      },
      {
        id: 9002,
        contactName: 'Xavia Bologna',
        companyName: 'Xavia S.r.l.',
        street: 'Via Emilia 99',
        city: 'Bologna',
        postalCode: '40121',
        country: 'IT',
        isDefault: false,
      },
    ]
  }
  return listSenderAddressesLive(creds)
}

async function listSenderAddressesLive(creds: SendcloudCredentials) {
  const res = await fetch(`${baseUrl()}/user/addresses/sender`, {
    headers: { Authorization: authHeader(creds) },
  })
  if (!res.ok) {
    throw new SendcloudError(`HTTP ${res.status}`, res.status, null)
  }
  const body: any = await res.json()
  const addrs = body?.sender_addresses ?? []
  return addrs.map((a: any) => ({
    id: a.id,
    contactName: a.contact_name ?? '',
    companyName: a.company_name ?? null,
    street: a.street ?? '',
    city: a.city ?? '',
    postalCode: a.postal_code ?? '',
    country: a.country ?? 'IT',
    houseNumber: a.house_number ?? null,
    phone: a.telephone ?? null,
    email: a.email ?? null,
    isDefault: a.country_state === 'default' || !!a.is_default,
  }))
}

/** Sendcloud's public API v3 (pickups live there; v2 has no pickup cancel and is in maintenance mode). */
function v3BaseUrl(): string {
  return baseUrl().replace(/\/api\/v2\/?$/, '/api/v3')
}

/** Sendcloud's error answer in one line (v3 `errors[].detail`, older `error.message`). A v3 error that names its field
 *  (`source.pointer`, e.g. "/data/address/state_province_code") says which field, so the person knows what to fix. */
function sendcloudReason(body: any, status: number): string {
  const errors = body?.errors
  if (Array.isArray(errors) && errors.length > 0) {
    const text = errors
      .map((e: any) => {
        const said = e?.detail ?? e?.message ?? e?.code
        if (typeof said !== 'string' || said.trim() === '') return said
        const pointer = typeof e?.source?.pointer === 'string' ? e.source.pointer.replace(/^\/data\//, '').replace(/\//g, '.') : ''
        return pointer && !said.includes(pointer.split('.').at(-1)!) ? `${pointer}: ${said}` : said
      })
      .filter((t: unknown) => typeof t === 'string' && t.trim() !== '')
      .join('; ')
    if (text) return text.slice(0, 500)
  }
  return body?.detail ?? body?.error?.message ?? body?.message ?? `HTTP ${status}`
}

/** "2026-11-04" + "09:00" in Europe/Rome → an ISO date-time with its offset (Sendcloud v3 time slots). */
function romeDateTime(date: string, hhmm: string): string {
  const [h, m] = hhmm.split(':').map((x) => Number(x))
  const hh = String(Number.isFinite(h) ? h : 9).padStart(2, '0')
  const mm = String(Number.isFinite(m) ? m : 0).padStart(2, '0')
  const noonUtc = new Date(`${date}T12:00:00Z`)
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', timeZoneName: 'longOffset' })
    .formatToParts(noonUtc)
    .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+01:00'
  const offset = zone === 'GMT' ? '+00:00' : zone.replace('GMT', '')
  return `${date}T${hh}:${mm}:00${offset}`
}

export interface PickupRequestInput {
  senderAddressId: number
  pickupDate: string
  /** Sendcloud's carrier code for the pickup (e.g. "brt", "dhl_express"); v3 requires it. */
  carrierCode?: string
  /** The Sendcloud contract (GET /api/v3/contracts); v3 needs it when the account has several for the carrier. */
  contractId?: number
  /** ISO 3166-2 province of the pickup address ("IT-RN"); BRT, GLS Italy and Poste Italiane need it. */
  stateProvinceCode?: string
  /** E.164 phone for the pickup address; DHL Express and UPS need it. Default: the Sendcloud sender's phone. */
  phone?: string
  windowStart?: string
  windowEnd?: string
  parcelCount?: number
  weightKg?: number
  notes?: string
}

/** The v3 pickup request (shape copied from apps/factory-api/src/adapters/sendcloud/pickups.ts `pickupBody`). */
function pickupBody(
  input: PickupRequestInput,
  carrierCode: string,
  sender: {
    contactName: string; companyName: string | null; street: string; houseNumber?: string | null; city: string
    postalCode: string; country: string; phone?: string | null; email?: string | null
  },
) {
  const parcels = input.parcelCount ?? 1
  const weight = { value: (input.weightKg ?? 1).toFixed(3), unit: 'kg' }
  return {
    carrier_code: carrierCode,
    address: {
      name: sender.contactName || sender.companyName || 'Shipping',
      ...(sender.companyName ? { company_name: sender.companyName } : {}),
      address_line_1: sender.street,
      ...(sender.houseNumber ? { house_number: sender.houseNumber } : {}),
      postal_code: sender.postalCode,
      city: sender.city,
      country_code: sender.country,
      ...((input.phone || sender.phone) ? { phone_number: input.phone || sender.phone } : {}),
      ...(sender.email ? { email: sender.email } : {}),
      ...(input.stateProvinceCode ? { state_province_code: input.stateProvinceCode } : {}),
    },
    time_slots: [{
      start_at: romeDateTime(input.pickupDate, input.windowStart ?? '09:00'),
      end_at: romeDateTime(input.pickupDate, input.windowEnd ?? '17:00'),
    }],
    items: [{ quantity: parcels, container_type: 'parcel', total_weight: weight }],
    quantity: parcels,
    total_weight: weight,
    ...(input.contractId ? { contract_id: input.contractId } : {}),
    ...(input.notes ? { special_instructions: input.notes } : {}),
  }
}

/** One active Sendcloud contract of the account: the carrier it is with, and the id a pickup names. */
export interface SendcloudContract {
  id: number
  carrierCode: string
  carrierName: string
}

/** The dry run's fixed answer (NEXUS_ENABLE_SENDCLOUD_REAL off): one BRT contract, nothing is sent. */
const SAMPLE_CONTRACTS: SendcloudContract[] = [{ id: 1001, carrierCode: 'brt', carrierName: 'BRT (sample)' }]

/**
 * The account's active Italian contracts — Sendcloud v3 GET /contracts?is_active=true&country_code=IT. Which carriers
 * can pick up comes from these (Sendcloud has no "pickup carriers" endpoint), and each gives the contract_id a pickup
 * sends. Dry run: a fixed sample, nothing is sent. Throws a SendcloudError when Sendcloud refuses or cannot be reached.
 */
export async function listContracts(creds: SendcloudCredentials): Promise<SendcloudContract[]> {
  if (!isReal()) return SAMPLE_CONTRACTS.map((c) => ({ ...c }))
  return listContractsLive(creds)
}

async function listContractsLive(creds: SendcloudCredentials): Promise<SendcloudContract[]> {
  let res: Response
  try {
    res = await fetch(`${v3BaseUrl()}/contracts?is_active=true&country_code=IT`, {
      headers: { Authorization: authHeader(creds), Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err: any) {
    throw new SendcloudError(`Sendcloud could not be reached: ${err?.message ?? String(err)}`, 0, null)
  }
  let body: any = null
  try { body = await res.json() } catch { /* */ }
  if (!res.ok) throw new SendcloudError(sendcloudReason(body, res.status), res.status, null, body)
  const rows: any[] = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []
  return rows
    .filter((c) => c?.is_active !== false)
    .map((c) => {
      const code = typeof c?.carrier === 'string' ? c.carrier : c?.carrier?.code ?? c?.carrier_code ?? ''
      const name = typeof c?.carrier === 'object' ? c?.carrier?.name : undefined
      return { id: Number(c?.id), carrierCode: String(code).trim().toLowerCase(), carrierName: String(name ?? code) }
    })
    .filter((c) => Number.isInteger(c.id) && c.id > 0 && c.carrierCode !== '')
}

/**
 * The answer of a pickup booking. `ok: false` alone = Sendcloud (or Nexus before sending) refused: nothing was booked.
 * `ok: false, unknown: true` = the POST may have booked it without Nexus seeing the answer (network error, timeout,
 * Sendcloud 5xx, or a 2xx without the pickup's id): the caller must never say "Nothing was booked" for it.
 */
export type PickupRequestResult =
  | { ok: true; externalRef: string; scheduledFor: string; status: string }
  | { ok: false; reason: string; unknown?: undefined }
  | { ok: false; reason: string; unknown: true }

/**
 * CR.16 — request a one-time pickup. Sendcloud v3 POST /pickups in real mode; mock in dryRun (nothing is sent).
 * Returns ok+externalRef (Sendcloud's `data.id`) or ok=false+reason (no throws — the caller keeps the reason as
 * lastDispatchErr), with `unknown: true` when the booking may have happened (PickupRequestResult). Never answers ok
 * with an empty id: a pickup Nexus cannot name cannot be cancelled later.
 */
export async function requestPickup(
  creds: SendcloudCredentials,
  input: PickupRequestInput,
): Promise<PickupRequestResult> {
  if (!isReal()) {
    return {
      ok: true,
      externalRef: `MOCK-PU-${Math.floor(Date.now() / 1000)}`,
      scheduledFor: input.pickupDate,
      status: 'Scheduled (mock)',
    }
  }
  return requestPickupLive(creds, input)
}

async function requestPickupLive(
  creds: SendcloudCredentials,
  input: PickupRequestInput,
): Promise<PickupRequestResult> {
  const carrierCode = input.carrierCode?.trim()
  if (!carrierCode) {
    return { ok: false, reason: 'Sendcloud needs the carrier for a pickup (for example brt or dhl_express), and Nexus could not tell which carrier: sync the Sendcloud services so only one carrier is active, or send carrierCode.' }
  }
  let sender: Awaited<ReturnType<typeof listSenderAddressesLive>>[number] | undefined
  try {
    sender = (await listSenderAddressesLive(creds)).find((a) => a.id === input.senderAddressId)
  } catch (err: any) {
    return { ok: false, reason: `Could not read the Sendcloud sender addresses: ${err?.message ?? String(err)}` }
  }
  if (!sender) return { ok: false, reason: `Sendcloud has no sender address ${input.senderAddressId}.` }
  let res: Response
  try {
    res = await fetch(`${v3BaseUrl()}/pickups`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(creds),
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(pickupBody(input, carrierCode, sender)),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err: any) {
    // The POST may have reached Sendcloud (timeout, reset): unknown, not a refusal.
    return { ok: false, unknown: true, reason: `Network error: ${err?.message ?? String(err)}` }
  }
  let body: any = null
  try { body = await res.json() } catch { /* */ }
  if (!res.ok) {
    // A 4xx is Sendcloud's refusal (nothing booked); a 5xx may come after it booked: unknown.
    return res.status >= 500
      ? { ok: false, unknown: true, reason: sendcloudReason(body, res.status) }
      : { ok: false, reason: sendcloudReason(body, res.status) }
  }
  const rawId = body?.data?.id ?? body?.id
  const id = rawId === undefined || rawId === null ? '' : String(rawId).trim()
  // A 2xx is a booking: without its id Nexus cannot name it, but it may exist at Sendcloud.
  if (!id) return { ok: false, unknown: true, reason: 'Sendcloud answered without the id of the pickup it booked.' }
  return {
    ok: true,
    externalRef: id,
    scheduledFor: input.pickupDate,
    status: body?.data?.status ?? body?.status ?? 'Scheduled',
  }
}

export type PickupCancelOutcome =
  | { outcome: 'CANCELLED' | 'ALREADY_CANCELLED' | 'CANCELLATION_REQUESTED'; dryRun?: boolean }
  | { outcome: 'REFUSED' | 'UNREACHABLE'; reason: string; httpStatus?: number }

/**
 * Cancel a pickup — Sendcloud v3 POST /pickups/{id}/cancel (no body). Dry run (NEXUS_ENABLE_SENDCLOUD_REAL off):
 * nothing is sent, the answer says dryRun. 200 → CANCELLED; 202 → CANCELLATION_REQUESTED (Sendcloud Support asks the
 * carrier; the final word comes later); 409 "already been cancelled" → ALREADY_CANCELLED; any other 4xx → REFUSED
 * with Sendcloud's words; network error, timeout or 5xx → UNREACHABLE. No retry: it is a write.
 */
export async function cancelPickup(
  creds: SendcloudCredentials,
  pickupId: string,
): Promise<PickupCancelOutcome> {
  if (!isReal()) return { outcome: 'CANCELLED', dryRun: true }
  return cancelPickupLive(creds, pickupId)
}

async function cancelPickupLive(creds: SendcloudCredentials, pickupId: string): Promise<PickupCancelOutcome> {
  let res: Response
  try {
    res = await fetch(`${v3BaseUrl()}/pickups/${encodeURIComponent(pickupId)}/cancel`, {
      method: 'POST',
      headers: { Authorization: authHeader(creds), Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err: any) {
    return { outcome: 'UNREACHABLE', reason: `Sendcloud could not be reached: ${err?.message ?? String(err)}` }
  }
  let body: any = null
  try { body = await res.json() } catch { /* */ }
  if (res.status === 200) return { outcome: 'CANCELLED' }
  if (res.status === 202) return { outcome: 'CANCELLATION_REQUESTED' }
  const reason = sendcloudReason(body, res.status)
  if (res.status === 409 && /already been cancelled|already cancelled/i.test(reason)) return { outcome: 'ALREADY_CANCELLED' }
  if (res.status >= 500) return { outcome: 'UNREACHABLE', reason, httpStatus: res.status }
  if (res.ok) return { outcome: 'CANCELLED' }
  return { outcome: 'REFUSED', reason, httpStatus: res.status }
}

// ── Internal helpers exposed for tests / debugging ──────────────────────
export const __test = { isReal, isSandbox, baseUrl, mockParcel, v3BaseUrl, romeDateTime, pickupBody, requestPickupLive, cancelPickupLive, listContractsLive, sendcloudReason }
