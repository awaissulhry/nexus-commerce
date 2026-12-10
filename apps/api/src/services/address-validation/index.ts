/**
 * O.17 — Address validation.
 *
 * Heuristic-only for v0: regex-based postal-code checks per country +
 * required-field gates. Cheap, deterministic, no external deps.
 * Catches the common failure modes (operator typed wrong postal code
 * format, missing city, missing country code) that Sendcloud would
 * reject 502 on otherwise.
 *
 * A future commit can add a real third-party verifier (Sendcloud's
 * /addresses/verify, Postmen, Lob) gated behind
 * NEXUS_ENABLE_ADDRESS_VERIFY=true. For now the heuristic catches
 * ~80% of malformed addresses before they cost a Sendcloud round-trip.
 */
import { shipToAddressInput, shipToOf } from '../orders/ship-to.js'

export interface AddressInput {
  name?: string | null
  address?: string | null
  address2?: string | null
  city?: string | null
  postalCode?: string | null
  country?: string | null // ISO-2 country code
  state?: string | null
  phone?: string | null
  email?: string | null
}

export type ValidationSeverity = 'error' | 'warning'

export interface ValidationIssue {
  field: keyof AddressInput | 'address_block'
  severity: ValidationSeverity
  code: string
  message: string
}

export interface ValidationResult {
  valid: boolean // false iff at least one error-severity issue
  issues: ValidationIssue[]
}

// Postal code regex per country. Not exhaustive — covers the markets
// Xavia ships to. Anything not in the map skips postal validation.
const POSTAL_RE: Record<string, RegExp> = {
  IT: /^\d{5}$/,
  DE: /^\d{5}$/,
  FR: /^\d{5}$/,
  ES: /^\d{5}$/,
  PT: /^\d{4}-\d{3}$/,
  NL: /^\d{4} ?[A-Z]{2}$/i,
  BE: /^\d{4}$/,
  AT: /^\d{4}$/,
  CH: /^\d{4}$/,
  GB: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i,
  UK: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i,
  SE: /^\d{3} ?\d{2}$/,
  PL: /^\d{2}-\d{3}$/,
  US: /^\d{5}(-\d{4})?$/,
  CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i,
}

const ISO2_RE = /^[A-Z]{2}$/

export function validateAddress(addr: AddressInput): ValidationResult {
  const issues: ValidationIssue[] = []
  const required: Array<{ field: keyof AddressInput; label: string }> = [
    { field: 'name', label: 'Name' },
    { field: 'address', label: 'Street address' },
    { field: 'city', label: 'City' },
    { field: 'postalCode', label: 'Postal code' },
    { field: 'country', label: 'Country code' },
  ]
  for (const { field, label } of required) {
    const v = addr[field]
    if (!v || (typeof v === 'string' && !v.trim())) {
      issues.push({
        field,
        severity: 'error',
        code: 'MISSING_REQUIRED',
        message: `${label} is required`,
      })
    }
  }

  if (addr.country && !ISO2_RE.test(addr.country.trim().toUpperCase())) {
    issues.push({
      field: 'country',
      severity: 'error',
      code: 'INVALID_COUNTRY_CODE',
      message: `Country code must be 2 letters (got "${addr.country}")`,
    })
  }

  if (addr.country && addr.postalCode) {
    const cc = addr.country.trim().toUpperCase()
    const re = POSTAL_RE[cc]
    if (re && !re.test(addr.postalCode.trim())) {
      issues.push({
        field: 'postalCode',
        severity: 'warning', // not blocking — Sendcloud may accept
        code: 'POSTAL_FORMAT_MISMATCH',
        message: `Postal code "${addr.postalCode}" doesn't match the typical ${cc} format`,
      })
    }
  }

  // Phone: not required, but if present, basic length check.
  if (addr.phone && addr.phone.replace(/\D/g, '').length < 6) {
    issues.push({
      field: 'phone',
      severity: 'warning',
      code: 'PHONE_LOOKS_INVALID',
      message: 'Phone looks too short — couriers often need a real number for delivery',
    })
  }

  // Long unbroken street strings often signal a comma-merged address
  // that lost its line-2 split during channel ingestion. Warn so the
  // operator can review.
  if (addr.address && addr.address.length > 80) {
    issues.push({
      field: 'address',
      severity: 'warning',
      code: 'ADDRESS_VERY_LONG',
      message: 'Street address is unusually long — verify line-2 split was preserved',
    })
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
  }
}

/** Convenience: the flat AddressInput of an order's effective ship-to address (the Nexus override, else the
 *  channel address in any channel's spelling — see services/orders/ship-to.ts). */
export function extractAddressFromOrder(order: {
  customerName?: string | null
  customerEmail?: string | null
  shippingAddress: any
  shippingAddressOverride?: any
}): AddressInput {
  return shipToAddressInput(shipToOf(order), order.customerEmail)
}

/** The refusal a Sendcloud label gets for an Amazon order whose street Nexus does not hold (Owner wording, 2026-12-10). */
export const AMAZON_NO_STREET_FOR_SENDCLOUD =
  'This Amazon order has no street in Nexus yet. Use Amazon Buy Shipping, or wait until Amazon approves the address access.'

export type LabelAddressCheck =
  | { ok: true; warnings: ValidationIssue[] }
  | { ok: false; body: { error: string; code: string; issues: ValidationIssue[] } }

/**
 * The address check before a label buy, per carrier. Errors refuse the buy; warnings only get logged.
 *
 * Nexus holds no Amazon street or recipient name (no buyer PII is fetched from Amazon). So for an Amazon order:
 *   - AMAZON_BUY_SHIPPING: Amazon fills the ship-to itself, and MANUAL buys no label — the street and name checks are
 *     skipped; city, postcode and country still count (shipping rules read them).
 *   - SENDCLOUD (or any other carrier) needs the street on the label: refused with a plain sentence when it is missing.
 * Other channels keep the full check on every carrier.
 */
export function checkLabelAddress(
  order: Parameters<typeof extractAddressFromOrder>[0] & { channel?: string | null },
  carrierCode: string,
): LabelAddressCheck {
  const input = extractAddressFromOrder(order)
  const validation = validateAddress(input)
  const amazon = order.channel === 'AMAZON'
  const amazonFillsOrNoLabel = amazon && (carrierCode === 'AMAZON_BUY_SHIPPING' || carrierCode === 'MANUAL')
  if (amazon && !amazonFillsOrNoLabel && !input.address?.trim()) {
    return { ok: false, body: { error: AMAZON_NO_STREET_FOR_SENDCLOUD, code: 'AMAZON_NO_STREET', issues: validation.issues } }
  }
  const issues = amazonFillsOrNoLabel
    ? validation.issues.filter((i) => !(i.code === 'MISSING_REQUIRED' && (i.field === 'name' || i.field === 'address')))
    : validation.issues
  if (issues.some((i) => i.severity === 'error')) {
    return { ok: false, body: { error: 'Address validation failed', code: 'ADDRESS_INVALID', issues } }
  }
  return { ok: true, warnings: issues.filter((i) => i.severity === 'warning') }
}

/** The bulk-create preflight's note for an Amazon order with no street in Nexus (not an error). */
export const AMAZON_LABEL_ROUTE_NOTE = 'Amazon orders: Buy Shipping or a manual label'

export interface PreflightAddressIssue {
  severity: 'error' | 'warning' | 'info'
  code: string
  message?: string
}

/**
 * The bulk-create preflight's address issues. No street is an error (MISSING_ADDRESS) — except on an Amazon order,
 * where Nexus never holds the street: that is an info note (Buy Shipping or a manual label), and only a missing
 * postcode or country is an error there.
 */
export function preflightAddressIssues(order: { channel?: string | null; shipTo: { line1: string | null; postalCode: string | null; countryCode: string | null } }): PreflightAddressIssue[] {
  const { shipTo } = order
  if (order.channel !== 'AMAZON') return shipTo.line1 ? [] : [{ severity: 'error', code: 'MISSING_ADDRESS' }]
  const issues: PreflightAddressIssue[] = []
  if (!shipTo.postalCode || !shipTo.countryCode) issues.push({ severity: 'error', code: 'MISSING_ADDRESS' })
  if (!shipTo.line1) issues.push({ severity: 'info', code: 'AMAZON_LABEL_ROUTE', message: AMAZON_LABEL_ROUTE_NOTE })
  return issues
}

export const __test = { POSTAL_RE, ISO2_RE }
