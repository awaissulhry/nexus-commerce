import { languageTag } from './pim/market-languages.js'
/**
 * C1 — canonical product-compliance resolver (the shared Track C foundation).
 *
 * One place resolves the EU product-safety payload (country of origin,
 * manufacturer, GPSR responsible person, PPE category, dangerous goods,
 * certificates / DoC) from the master Product + BrandSettings, so every channel
 * serializer reads the SAME data instead of each re-capturing it. The rule
 * engine (evaluateCompliance) is the compliance-status logic extracted into a
 * pure function, reused by the Amazon pre-flight and (later) the other channels.
 *
 * The pure functions (buildCompliancePayload / evaluateCompliance /
 * buildAmazonComplianceColumns) carry the logic and are unit-tested; the
 * DB-touching resolveComplianceForSkus is a thin batch loader.
 */

import prisma from '../db.js'

export interface ResponsiblePerson {
  name: string | null
  addressLines: string[]
  email: string | null
  phone: string | null
  taxId: string | null
}

export interface ComplianceCertificate {
  certType: string
  certNumber: string | null
  standard: string | null
  issuingBody: string | null
  issuedAt: Date | null
  expiresAt: Date | null
  fileUrl: string | null
}

export interface ImpactProtector {
  zone: string | null
  standard: string | null
  level: string | null
}

export interface CompliancePayload {
  productId: string
  sku: string | null
  countryOfOrigin: string | null
  manufacturer: string | null
  hsCode: string | null
  ppeCategory: string | null
  dangerousGoods: { hazmatClass: string | null; unNumber: string | null } | null
  responsiblePerson: ResponsiblePerson | null
  certificates: ComplianceCertificate[]
  ceCert: { certNumber: string | null; expiresAt: Date | null } | null
  // C4 — structured CE/PPE protective-gear data.
  garmentClass: string | null
  notifiedBody: { number: string | null; name: string | null } | null
  declarationOfConformityUrl: string | null
  impactProtectors: ImpactProtector[]
  // UFX GPSR.1 — hosted user-manual URLs by UPPER language code ("EN", "DE" …),
  // from BrandSettings.userManualUrls. Feeds compliance_media per marketplace.
  userManualUrls: Record<string, string> | null
}

export interface ComplianceIssue {
  code: string
  message: string
  severity: 'block' | 'warn'
}

export interface ComplianceProductInput {
  id: string
  sku?: string | null
  countryOfOrigin?: string | null
  manufacturer?: string | null
  hsCode?: string | null
  ppeCategory?: string | null
  hazmatClass?: string | null
  hazmatUnNumber?: string | null
  garmentClass?: string | null
  notifiedBodyNumber?: string | null
  notifiedBodyName?: string | null
  declarationOfConformityUrl?: string | null
  impactProtectors?: unknown
  certificates?: ComplianceCertificate[]
}

// EU member markets + post-Brexit UK (EU-like) + the cross-border set — the
// exact sets the compliance-status endpoint uses, kept in lock-step here.
const EU_MARKETS = new Set(['IT', 'DE', 'FR', 'ES', 'NL', 'PL', 'SE', 'BE', 'IE', 'AT', 'PT', 'FI', 'DK', 'GR', 'CZ', 'HU', 'RO'])
const UK_MARKETS = new Set(['UK', 'GB'])
const CROSS_BORDER_MARKETS = new Set(['US', 'CA', 'MX', 'JP', 'AU', 'IN', 'AE', 'SA', 'TR'])

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** UFX GPSR.1 — brand-level compliance inputs beyond the responsible person. */
export interface BrandComplianceInput {
  /** BrandSettings.userManualUrls — UPPER language code → public https URL. */
  userManualUrls?: unknown
}

/** Normalize the BrandSettings.userManualUrls Json into a clean string map. */
function normalizeManualUrls(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim() !== '') out[k.toUpperCase()] = v.trim()
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Pure — assemble the canonical payload from a product (+ certs) and the RP. */
export function buildCompliancePayload(
  product: ComplianceProductInput,
  rp: ResponsiblePerson | null,
  brand?: BrandComplianceInput | null,
): CompliancePayload {
  const certificates = product.certificates ?? []
  const ce = certificates.find((c) => c.certType === 'CE') ?? null
  const hasDg = Boolean(product.hazmatClass || product.hazmatUnNumber)
  const nb = product.notifiedBodyNumber || product.notifiedBodyName
    ? { number: product.notifiedBodyNumber ?? null, name: product.notifiedBodyName ?? null }
    : null
  const impactProtectors: ImpactProtector[] = Array.isArray(product.impactProtectors)
    ? (product.impactProtectors as any[])
        .map((p) => ({
          zone: p?.zone != null ? String(p.zone) : null,
          standard: p?.standard != null ? String(p.standard) : null,
          level: p?.level != null ? String(p.level) : null,
        }))
        .filter((p) => p.zone || p.standard || p.level)
    : []
  return {
    productId: product.id,
    sku: product.sku ?? null,
    countryOfOrigin: product.countryOfOrigin ?? null,
    manufacturer: product.manufacturer ?? null,
    hsCode: product.hsCode ?? null,
    ppeCategory: product.ppeCategory ?? null,
    dangerousGoods: hasDg ? { hazmatClass: product.hazmatClass ?? null, unNumber: product.hazmatUnNumber ?? null } : null,
    responsiblePerson: rp,
    certificates,
    ceCert: ce ? { certNumber: ce.certNumber, expiresAt: ce.expiresAt } : null,
    garmentClass: product.garmentClass ?? null,
    notifiedBody: nb,
    declarationOfConformityUrl: product.declarationOfConformityUrl ?? null,
    impactProtectors,
    userManualUrls: normalizeManualUrls(brand?.userManualUrls),
  }
}

/**
 * Pure — the EU/PPE/CE/REACH/hazmat/customs rules (lock-step with the
 * compliance-status endpoint) plus the GPSR responsible-person check. `now` is
 * injectable so the expiry math is deterministic in tests.
 */
export function evaluateCompliance(
  payload: CompliancePayload,
  marketplace: string,
  platform: string = 'AMAZON',
  now: Date = new Date(),
): ComplianceIssue[] {
  const mk = String(marketplace || '').toUpperCase()
  const isEU = EU_MARKETS.has(mk) || UK_MARKETS.has(mk)
  const isCrossBorder = CROSS_BORDER_MARKETS.has(mk) || isEU
  const issues: ComplianceIssue[] = []

  const ppeIIorIII = payload.ppeCategory === 'CAT_II' || payload.ppeCategory === 'CAT_III'
  const ce = payload.ceCert
  if (ppeIIorIII && isEU) {
    if (!ce) {
      issues.push({ code: 'ce_cert_missing', severity: 'block', message: `PPE Category ${payload.ppeCategory} requires a CE certificate for EU marketplaces (PPE Directive 2016/425).` })
    } else if (ce.expiresAt && ce.expiresAt < now) {
      issues.push({ code: 'ce_cert_expired', severity: 'block', message: `CE certificate ${ce.certNumber ?? ''} expired ${iso(ce.expiresAt)}.` })
    } else if (ce.expiresAt && ce.expiresAt < new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000)) {
      issues.push({ code: 'ce_cert_expiring', severity: 'warn', message: `CE certificate expires within 90 days (${iso(ce.expiresAt)}).` })
    }
    // C4.2 — GPSR wants the Declaration of Conformity accessible for CE-marked PPE.
    if (!payload.declarationOfConformityUrl) {
      issues.push({ code: 'doc_missing', severity: 'warn', message: 'Declaration of Conformity link not set — GPSR requires it accessible for CE-marked PPE.' })
    }
  }

  const reach = payload.certificates.find((c) => c.certType === 'REACH')
  if (reach?.expiresAt && reach.expiresAt < now && isEU) {
    issues.push({ code: 'reach_cert_expired', severity: 'warn', message: `REACH compliance certificate expired ${iso(reach.expiresAt)}.` })
  }

  if (payload.dangerousGoods && platform === 'AMAZON') {
    const dg = payload.dangerousGoods
    const ref = [dg.unNumber, dg.hazmatClass ? `class ${dg.hazmatClass}` : null].filter(Boolean).join(', ') || '?'
    issues.push({ code: 'amazon_hazmat_declaration', severity: 'warn', message: `Hazmat product (${ref}). Amazon requires a separate hazmat declaration upload on Seller Central.` })
  }

  if (!payload.hsCode && isCrossBorder) {
    issues.push({ code: 'hs_code_missing', severity: 'warn', message: 'HS code (customs classification) missing — required for cross-border shipments.' })
  }
  if (!payload.countryOfOrigin && isCrossBorder) {
    issues.push({ code: 'country_of_origin_missing', severity: 'warn', message: 'Country of origin missing — required on customs declarations for cross-border shipments.' })
  }

  // C1 — GPSR Art. 16: an EU market needs a responsible person. Warn (not block)
  // so a missing Brand Settings entry surfaces without blocking publishes.
  if (isEU && !payload.responsiblePerson?.name) {
    issues.push({ code: 'gpsr_responsible_person_missing', severity: 'warn', message: 'EU responsible person missing (GPSR Art. 16) — set it in Brand Settings.' })
  }

  return issues
}

/** C5.2 — the BLOCK-severity compliance issues only (the publish gate). */
export function complianceBlockers(
  payload: CompliancePayload,
  marketplace: string,
  platform: string = 'AMAZON',
  now: Date = new Date(),
): ComplianceIssue[] {
  return evaluateCompliance(payload, marketplace, platform, now).filter((i) => i.severity === 'block')
}

/**
 * Pure — map the canonical payload to Amazon flat-file column values. Only
 * emits a key when there's a value. Dangerous-goods enum mapping is deferred to
 * C5 (it's product-type-specific). Country-of-origin keeps its label here; the
 * existing feed serializer converts label→code on submit.
 *
 * UFX P6e — the keys are the REAL schema attribute names. The old
 * `eu_responsible_person` / `responsible_person_address` /
 * `manufacturer_contact_information` exist in ZERO of the 72 live cached
 * schema definitions, so the per-type applicable-columns gate (FFP.3/MT.2)
 * silently pruned them from every feed — the compliance auto-fill never
 * landed. Amazon's GPSR model is reference-by-registered-contact (email/URL):
 *   - gpsr_manufacturer_reference.gpsr_manufacturer_email_address — the
 *     manufacturer's GPSR contact (always expected for GPSR products);
 *   - dsa_responsible_party_address.value — the EU Responsible Person's
 *     contact, which must match an RP registered in Seller Central.
 * Xavia manufactures its own gear, so the Brand Settings contact email serves
 * as both. The feed serializer emits the correct nested shapes (flat
 * single-sub for gpsr_manufacturer_reference, [{value,…}] for the rest).
 */
export function buildAmazonComplianceColumns(payload: CompliancePayload): Record<string, string> {
  const cols: Record<string, string> = {}
  if (payload.countryOfOrigin) cols.country_of_origin = payload.countryOfOrigin
  if (payload.manufacturer) cols.manufacturer = payload.manufacturer
  const contact = payload.responsiblePerson?.email?.trim()
  if (contact) {
    cols.gpsr_manufacturer_reference = contact
    cols.dsa_responsible_party_address = contact
  }
  return cols
}

/**
 * UFX GPSR.1 — which hosted user-manual language serves each marketplace.
 * `doc` = key into BrandSettings.userManualUrls (UPPER language code);
 * `contentLanguage` = the compliance_media.content_language locale, which the
 * GPSR preflight expects to MATCH the marketplace's official language.
 * Verified against the live cached schema enum (fr_BE and nl_BE both exist;
 * FR chosen for BE since we host French pages).
 *
 * IT → EN/en_GB is the FALLBACK: without an Italian manual the Italian marketplace
 * gets the English one and the P6f language-match check surfaces a warning (never an
 * error). With an IT document `buildAmazonComplianceMediaColumns` sends that one.
 * UK is not GPSR-mandatory — the EN manual is emitted there as harmless extra.
 */
export const COMPLIANCE_MEDIA_BY_MARKETPLACE: Record<string, { doc: string; contentLanguage: string }> = {
  DE: { doc: 'DE', contentLanguage: languageTag('de', 'DE') },
  FR: { doc: 'FR', contentLanguage: languageTag('fr', 'FR') },
  ES: { doc: 'ES', contentLanguage: languageTag('es', 'ES') },
  NL: { doc: 'NL', contentLanguage: languageTag('nl', 'NL') },
  PL: { doc: 'PL', contentLanguage: languageTag('pl', 'PL') },
  SE: { doc: 'SV', contentLanguage: languageTag('sv', 'SE') },
  BE: { doc: 'FR', contentLanguage: languageTag('fr', 'BE') },
  IT: { doc: 'EN', contentLanguage: languageTag('en', 'GB') }, // gap — no Italian pages yet (warn-only)
  UK: { doc: 'EN', contentLanguage: languageTag('en', 'GB') },
  GB: { doc: 'EN', contentLanguage: languageTag('en', 'GB') },
}

/**
 * Pure — the compliance_media flat-file sub-columns for one marketplace:
 * content_type = 'user_manual' + the marketplace-language document URL. All
 * three sub-fields are REQUIRED by the schema (single-instance attribute), so
 * this returns either the complete triple or {} — never a partial entry.
 * No hosted manual for the marketplace's language / non-EU marketplace /
 * non-https URL → {} (no columns).
 */
export function buildAmazonComplianceMediaColumns(
  payload: Pick<CompliancePayload, 'userManualUrls'>,
  marketplace: string,
): Record<string, string> {
  const market = String(marketplace || '').toUpperCase()
  // Italy: its own manual as soon as there is one (Listings › one product › Papers takes it since 2026-12-24).
  const pick = market === 'IT' && payload.userManualUrls?.IT ? { doc: 'IT', contentLanguage: languageTag('it', 'IT') } : COMPLIANCE_MEDIA_BY_MARKETPLACE[market]
  const url = pick ? payload.userManualUrls?.[pick.doc] : undefined
  if (!pick || !url || !/^https:\/\//i.test(url)) return {}
  return {
    compliance_media__content_type: 'user_manual',
    compliance_media__content_language: pick.contentLanguage,
    compliance_media__source_location: url,
  }
}

// Truthy attestation spellings — mirrors the P6f preflight's GPSR_TRUTHY set.
const ATTESTATION_TRUTHY = new Set(['true', '1', 'sì', 'si', 'yes'])

/**
 * Pure — the compliance_media auto-fill for one ROW (submit path + preflight
 * preview). Returns {} (no fill) when:
 *   - the marketplace has no hosted manual (buildAmazonComplianceMediaColumns);
 *   - the operator already entered ANY compliance_media sub-value (their entry
 *     wins whole — mixing operator halves with auto-fill halves is worse than
 *     either alone);
 *   - the row attests "no safety documentation needed" (gpsr_safety_attestation
 *     truthy) — attaching media would contradict the attestation (P6f check b).
 */
export function buildComplianceMediaFill(
  row: Record<string, unknown>,
  payload: Pick<CompliancePayload, 'userManualUrls'>,
  marketplace: string,
): Record<string, string> {
  const cm = buildAmazonComplianceMediaColumns(payload, marketplace)
  if (Object.keys(cm).length === 0) return {}
  const val = (k: string) => (row[k] == null ? '' : String(row[k]).trim())
  if (
    val('compliance_media__content_type') ||
    val('compliance_media__content_language') ||
    val('compliance_media__source_location')
  ) return {}
  if (ATTESTATION_TRUTHY.has(val('gpsr_safety_attestation').toLowerCase())) return {}
  return cm
}

/** Format an EN protector standard code for display: EN_1621_2 → 'EN 1621-2'. */
function formatProtectorStandard(s: string): string {
  return String(s).replace(/^EN_(\d+)_(\d+)$/i, 'EN $1-$2').replace(/_/g, ' ')
}

/**
 * C4.2 — human-readable safety statements from the structured CE/PPE data
 * (EN 17092 garment class + EN 1621 impact protectors). Shared by the eBay
 * productSafety container + the Shopify metafield summary. Pure.
 */
export function buildSafetyStatements(payload: {
  garmentClass?: string | null
  impactProtectors?: Array<{ zone?: string | null; standard?: string | null; level?: string | null }>
}): string[] {
  const out: string[] = []
  if (payload.garmentClass) {
    out.push(`EN 17092 Class ${payload.garmentClass} protective motorcycle garment`)
  }
  for (const p of payload.impactProtectors ?? []) {
    const std = p?.standard ? formatProtectorStandard(String(p.standard)) : ''
    const lvl = p?.level ? `Level ${p.level}` : ''
    const tail = [std, lvl].filter(Boolean).join(' ')
    const zone = p?.zone ? String(p.zone) : ''
    if (!tail && !zone) continue
    const label = zone ? `${zone} protector` : 'protector'
    out.push(tail ? `${label}: ${tail}` : label)
  }
  return out
}

/**
 * C5.1 — a human-readable dangerous-goods statement from the UN class + number
 * (e.g. gas-canister airbag vests). Returns null when there's no DG data. Pure.
 */
export function buildDangerousGoodsStatement(
  dg: { hazmatClass?: string | null; unNumber?: string | null } | null | undefined,
): string | null {
  if (!dg) return null
  const un = dg.unNumber ? String(dg.unNumber).trim() : ''
  const cls = dg.hazmatClass ? String(dg.hazmatClass).trim() : ''
  if (!un && !cls) return null
  const parts: string[] = []
  if (un) parts.push(un)
  if (cls) parts.push(`hazard class ${cls}`)
  return `Dangerous goods: ${parts.join(' — ')}`
}

/**
 * C3 — map the canonical payload to Shopify product metafields (custom
 * `compliance` namespace; text field types). C4.2 adds the structured CE/PPE
 * fields. Returns [] when there's nothing to push. Mapping to Shopify's STANDARD
 * storefront GPSR metaobjects (native compliance-section display) is a
 * follow-up (C3.1).
 */
export function buildShopifyComplianceMetafields(
  payload: CompliancePayload,
): Array<{ namespace: string; key: string; type: string; value: string }> {
  const out: Array<{ namespace: string; key: string; type: string; value: string }> = []
  const push = (key: string, type: string, value: string | null | undefined) => {
    if (value != null && String(value).trim() !== '') out.push({ namespace: 'compliance', key, type, value: String(value) })
  }
  push('country_of_origin', 'single_line_text_field', payload.countryOfOrigin)
  push('manufacturer', 'single_line_text_field', payload.manufacturer)
  const rp = payload.responsiblePerson
  if (rp?.name) {
    push('responsible_person', 'single_line_text_field', rp.name)
    const addr = [...(rp.addressLines ?? []), rp.email, rp.phone].filter(Boolean).join('\n')
    push('responsible_person_address', 'multi_line_text_field', addr)
  }
  // C4.2 — structured CE/PPE.
  push('garment_class', 'single_line_text_field', payload.garmentClass)
  const nb = payload.notifiedBody
  if (nb?.number || nb?.name) push('notified_body', 'single_line_text_field', [nb?.number, nb?.name].filter(Boolean).join(' — '))
  if (payload.declarationOfConformityUrl && /^https?:\/\//i.test(payload.declarationOfConformityUrl)) {
    push('declaration_of_conformity', 'url', payload.declarationOfConformityUrl)
  }
  const stmts = buildSafetyStatements(payload)
  if (stmts.length > 0) push('impact_protectors', 'multi_line_text_field', stmts.join('\n'))
  push('dangerous_goods', 'single_line_text_field', buildDangerousGoodsStatement(payload.dangerousGoods))
  return out
}

/** The single BrandSettings row → the canonical responsible person. */
export async function getResponsiblePerson(): Promise<ResponsiblePerson | null> {
  return (await getBrandCompliance()).rp
}

/** UFX GPSR.1 — one BrandSettings read → RP + brand-level compliance inputs. */
export async function getBrandCompliance(): Promise<{
  rp: ResponsiblePerson | null
  brand: BrandComplianceInput | null
}> {
  const b = await prisma.brandSettings.findFirst().catch(() => null)
  if (!b) return { rp: null, brand: null }
  return {
    rp: {
      name: b.companyName ?? null,
      addressLines: b.addressLines ?? [],
      email: b.contactEmail ?? null,
      phone: b.contactPhone ?? null,
      taxId: b.piva ?? b.taxId ?? null,
    },
    brand: { userManualUrls: b.userManualUrls },
  }
}

/** Single-product resolve (cockpit publish paths). */
export async function resolveComplianceById(productId: string): Promise<CompliancePayload | null> {
  const [{ rp, brand }, product] = await Promise.all([
    getBrandCompliance(),
    prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true, sku: true, countryOfOrigin: true, manufacturer: true, hsCode: true,
        ppeCategory: true, hazmatClass: true, hazmatUnNumber: true,
        garmentClass: true, notifiedBodyNumber: true, notifiedBodyName: true,
        declarationOfConformityUrl: true, impactProtectors: true,
        certificates: {
          // A paper that a newer one replaced, or that somebody deleted, is no paper of today.
          where: { deletedAt: null, replacedAt: null },
          select: { certType: true, certNumber: true, standard: true, issuingBody: true, issuedAt: true, expiresAt: true, fileUrl: true },
        },
      },
    }),
  ])
  return product ? buildCompliancePayload(product as ComplianceProductInput, rp, brand) : null
}

/**
 * Batch loader for the submit path: one BrandSettings read + one products+certs
 * read → Map<sku, CompliancePayload>. Keyed by SKU because flat-file rows carry
 * item_sku.
 */
export async function resolveComplianceForSkus(skus: string[]): Promise<Map<string, CompliancePayload>> {
  const map = new Map<string, CompliancePayload>()
  const unique = [...new Set(skus.filter(Boolean))]
  if (unique.length === 0) return map
  const [{ rp, brand }, products] = await Promise.all([
    getBrandCompliance(),
    prisma.product.findMany({
      where: { sku: { in: unique } },
      select: {
        id: true, sku: true, countryOfOrigin: true, manufacturer: true, hsCode: true,
        ppeCategory: true, hazmatClass: true, hazmatUnNumber: true,
        garmentClass: true, notifiedBodyNumber: true, notifiedBodyName: true,
        declarationOfConformityUrl: true, impactProtectors: true,
        certificates: {
          // A paper that a newer one replaced, or that somebody deleted, is no paper of today.
          where: { deletedAt: null, replacedAt: null },
          select: { certType: true, certNumber: true, standard: true, issuingBody: true, issuedAt: true, expiresAt: true, fileUrl: true },
        },
      },
    }),
  ])
  for (const p of products) {
    if (p.sku) map.set(p.sku, buildCompliancePayload(p as ComplianceProductInput, rp, brand))
  }
  return map
}
