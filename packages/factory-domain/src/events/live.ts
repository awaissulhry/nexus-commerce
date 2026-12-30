import { isUuid } from '../core/ids'
import { can, grantsFor, reachesEveryParty, type Actor, type Permission, type ScopeSet } from '../core/permissions'
import type { EventCatalogue } from './catalogue'
import { isMoneyField, type EventDefinition } from './define'
import { actMark } from './act-mark'
import type { EventEnvelope, LiveMessage, LiveView } from './envelope'

/**
 * Live screens (plan A1 §3.5), the pure part: which "record changed" message an event becomes, and what one viewer
 * receives of it. The worker publishes `liveMessageFor(...)` on Redis pub/sub; the API's SSE endpoint
 * (apps/factory-api/src/core/sse.ts) sends each connected viewer `liveViewFor(...)`, or nothing.
 */

/** Copies the live rule's fields from the payload; a money-named key is never copied, whatever the rule says. */
function liveFields(definition: EventDefinition, source: unknown): Record<string, unknown> {
  const fields: Record<string, unknown> = {}
  if (source === null || typeof source !== 'object') return fields
  for (const key of definition.live?.fields ?? []) {
    if (isMoneyField(key) || !Object.hasOwn(source, key)) continue
    const value = (source as Record<string, unknown>)[key]
    if (value !== undefined) fields[key] = value
  }
  return fields
}

/** B-W2b-GF1 (G165): the payload keys that name the party (customer, supplier, brand) a record is for: one id, or a list. */
export const LIVE_PARTY_KEYS = ['partyId', 'customerId', 'supplierId', 'brandPartyId', 'partyIds'] as const

/** The parties a payload names (every LIVE_PARTY_KEYS value that is a UUID, or a list of them), each once. */
export function livePartiesOf(payload: unknown): string[] {
  if (payload === null || typeof payload !== 'object') return []
  const found = new Set<string>()
  for (const key of LIVE_PARTY_KEYS) {
    if (!Object.hasOwn(payload, key)) continue
    const value = (payload as Record<string, unknown>)[key]
    for (const id of Array.isArray(value) ? value : [value]) if (typeof id === 'string' && isUuid(id)) found.add(id)
  }
  return [...found].sort()
}

// ── B-PR-09 ──
/**
 * B-PR-09: the `partyIds` of a record that serves several work orders (a cut order, a hold) from its parts' customers: each
 * once, sorted; [] as soon as one part names no customer (null: a work order of no customer, or one mixed before the rule), so
 * the message reaches only people of every customer — never a person limited to the other parts' customers (the record itself
 * is not found for them: production/work-orders scope allPartsWhere).
 */
export function partyIdsOf(parties: readonly (string | null | undefined)[]): string[] {
  if (parties.some((party) => typeof party !== 'string' || !isUuid(party))) return []
  return [...new Set(parties as readonly string[])].sort()
}
// ── end B-PR-09 ──

/** The live message of a published event, or null when its definition shows nothing on a screen. */
export function liveMessageFor(envelope: EventEnvelope, definition: EventDefinition): LiveMessage | null {
  if (!definition.live || definition.type !== envelope.type || definition.version !== envelope.version) return null
  return {
    tenantId: envelope.tenantId,
    eventId: envelope.eventId,
    type: envelope.type,
    version: envelope.version,
    subject: envelope.subject,
    companyId: envelope.companyId,
    siteId: envelope.siteId,
    occurredAt: envelope.occurredAt,
    fields: liveFields(definition, envelope.payload),
    partyIds: livePartiesOf(envelope.payload),
    // What a job wrote later, under the number of the request that began it, is news to the one who pressed as well.
    ...(envelope.causationId === null ? { act: actMark(envelope.correlationId) } : {}),
  }
}

const covers = (set: ScopeSet, id: string | null): boolean => !id || set === 'all' || set.includes(id)

/**
 * B-W2b-GF1 (G165): an office viewer limited to some parties (a sales rep with their customers) receives a message only when
 * every party it names is one of theirs; a message that names none (or comes from an older worker) reaches only a viewer whose
 * grant reaches every party. can() alone lets a record without a party through every party scope, so a party-limited viewer
 * received other parties' record ids.
 */
function reachesParties(viewer: Actor, permission: Permission, record: { readonly companyId: string | null; readonly siteId: string | null }, parties: readonly string[]): boolean {
  // B-PR-02: the every-party half is core/permissions' reachesEveryParty, the production wall's own question.
  if (reachesEveryParty(viewer, permission, record)) return true
  const grants = grantsFor(viewer, permission).filter((grant) => covers(grant.companies, record.companyId) && covers(grant.sites, record.siteId))
  return parties.length > 0 && parties.every((party) => grants.some((grant) => grant.parties !== 'all' && grant.parties.includes(party)))
}

/**
 * What one viewer receives of a live message, or null. Fails closed:
 *   - another tenant's message, or one whose type and version this catalogue does not declare: nothing;
 *   - an event without a live rule: nothing;
 *   - office: only when can(viewer, rule.permission, { company, site }) (a user limited to some companies or sites sees
 *     only theirs) and, for a user limited to some parties, only when every party the message names is theirs (B-W2b-GF1);
 *     B-SA-004c: a rule with a second office permission (`also`) is passed through either one, each judged whole with its
 *     own grants (never the company of one and the customers of the other);
 *   - floor: only an event the rule shows on the floor (`rule.floor`), about the device's own site, and only when
 *     can(viewer, rule.floor, { company, site }): the rule's FLOOR permission, one floor roles hold (B-W2a-F5), never
 *     the office permission (no floor role holds planning.view or quality.holds.view, so asking it closed every tablet);
 *   - any other audience (partner, link, platform, system): nothing (the portal's live feed comes with the portal).
 * The fields are taken again from the API's own catalogue (never trusted from the message) and money never passes.
 */
export function liveViewFor(message: LiveMessage, viewer: Actor, catalogue: EventCatalogue): LiveView | null {
  if (!viewer.tenantId || message.tenantId !== viewer.tenantId) return null
  const definition = catalogue.find(message.type, message.version)
  const rule = definition?.live
  if (!definition || !rule) return null
  const record = { tenantId: message.tenantId, companyId: message.companyId, siteId: message.siteId }
  if (viewer.audience === 'floor') {
    if (!rule.floor || !viewer.siteId || message.siteId !== viewer.siteId) return null
    if (!can(viewer, rule.floor, record)) return null
  } else if (viewer.audience === 'office') {
    // B-SA-004c: the rule's permission, or its second office permission when it names one.
    const permissions = rule.also ? [rule.permission, rule.also] : [rule.permission]
    if (!permissions.some((permission) => can(viewer, permission, record) && reachesParties(viewer, permission, record, message.partyIds ?? []))) return null
  } else {
    return null
  }
  const { tenantId: _tenant, partyIds: _parties, act, fields, ...rest } = message
  // The floor's screens do not ask whose act it was, so they are not told that two hints come from one.
  return { ...rest, ...(act === undefined || viewer.audience === 'floor' ? {} : { act }), fields: liveFields(definition, fields) }
}
