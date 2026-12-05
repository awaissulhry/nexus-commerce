import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { faceSub } from '../../../../lib/chat-panel/profile/model'
import { ORDER_FLOW_NS } from './flow-words'
import { orderPeopleOf, personChipsOf, type MemberFace } from './overview/people'

/**
 * owr-s2-41 (the S2 lead's brief build/briefs/owr-s2-41.md) — the office order page: the Overview's People card on S1's ONE people read
 * (step 3), RequestsSection's short name and its notice on Overview only (step 4), the last legal names (step 5). Written to run once at
 * READY (the touched folders' tests).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

type Member = MemberFace & { readonly role: { readonly en: string; readonly it: string } | null; readonly company: string | null; readonly side: 'FACTORY' | 'CUSTOMER' }
const member = (over: Partial<Member> & Pick<Member, 'key'>): Member => ({ userId: over.key.replace('u:', ''), name: 'Sam Esempio', hidden: false, role: { en: 'Sales', it: 'Vendite' }, company: null, side: 'FACTORY', ...over })
const subOf = (face: Member) => faceSub(face, 'office', 'en', 'Factory office')

describe('owr-s2-41 step 3 — the people on the order are the order chat\'s members (lead 04\'s decision (a); rec.js:74, core.js:486)', () => {
  const members: Member[] = [
    member({ key: 'u:u-sam', name: 'Sam Esempio' }),
    member({ key: 'u:u-bianca', name: 'Bianca Esempio', role: { en: 'Buyer', it: 'Buyer' }, company: 'Seed Racing', side: 'CUSTOMER' }),
    member({ key: 'u:u-sam', name: 'Sam Esempio' }),
  ]
  it('each member once, in the read\'s order, with S1\'s line under the name ("Sales · Factory office", "Buyer · Seed Racing")', () => {
    expect(orderPeopleOf(members, subOf)).toEqual([
      { id: 'u-sam', name: 'Sam Esempio', sub: 'Sales · Factory office' },
      { id: 'u-bianca', name: 'Bianca Esempio', sub: 'Buyer · Seed Racing' },
    ])
  })
  it('a hidden face (the portal\'s "The factory") or a face with no name is never a person of the office card', () => {
    expect(orderPeopleOf([member({ key: 'factory:1', userId: null, name: null, hidden: true })], subOf)).toEqual([])
    expect(orderPeopleOf([], subOf)).toEqual([])
  })
  it('the supervisor / backup / who-answers chips stay: a member who supervises keeps the role words AND its own line; the rest follow', () => {
    const people = orderPeopleOf(members, subOf)
    const production = { supervisor: { id: 'u-sam', name: 'Sam Esempio', active: true, from: 'ORDER' as const, me: false }, backup: null, answersCustomer: { id: 'u-dina', name: 'Dina Esempio', active: true }, places: [] }
    expect(personChipsOf(people, production)).toEqual([
      { id: 'u-sam', name: 'Sam Esempio', roles: ['supervisor'], sub: 'Sales · Factory office' },
      { id: 'u-dina', name: 'Dina Esempio', roles: ['answers'] },
      { id: 'u-bianca', name: 'Bianca Esempio', roles: [], sub: 'Buyer · Seed Racing' },
    ])
  })
  it('the read: S1\'s port (never a copy of the route), read again on a live thread change of the order, on reconnect and on S1\'s people signal; 404 / 403 = hidden', () => {
    const hook = read('./band/use-order-members.ts')
    expect(hook).toContain("const port = useMemo(() => chatPanelApiOf(api, 'office'), [api])")
    expect(hook).toContain(".people(chat, abort.signal)")
    expect(hook).toContain("{ recordType: 'SalesOrder', recordId: orderId }")
    expect(hook).toContain("change.type.startsWith('thread.') && change.fields.recordType === 'SalesOrder' && change.fields.recordId === orderId")
    expect(hook).toContain('onReconnect: () => setTick((n) => n + 1),')
    expect(hook).toContain('onPeopleChanged((changed) =>')
    expect(hook).toContain("(error.status === 404 || error.status === 403) ? { state: 'hidden' } : { state: 'failed' }")
    expect(hook).not.toContain('/chat/threads/')
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('const members = useOrderMembers(api, orderId)')
    expect(flow).toContain('members, // owr-s2-41 step 3')
  })
  it('the card: members from model.flow.members, never order.people; "Nobody…" only once the read answered with nobody; failed says so', () => {
    const card = read('./view/overview/PeopleCard.tsx')
    expect(card).toContain("const onOrder = members?.state === 'ready' ? orderPeopleOf(members.people, (face) => faceSub(face, 'office', locale, profile('info.factoryOffice'))) : []")
    // owr-s2-42 item 2 (pin moved): the card's count is the members (`count={onOrder.length}`), the chips stay uncounted.
    expect(card).toContain('if (model.flow) return <FlowPeople members={members} count={onOrder.length} chips={personChipsOf(onOrder, ')
    expect(card).not.toContain('personChipsOf(order.people')
    expect(card).toContain('<WithMessages namespaces={[OWNER_WORDS_NS, CHAT_PROFILE_NS]}>')
    expect(card).toContain(') : reading ? (\n        <Skeleton height={44} />')
    for (const locale of LOCALES) {
      expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.people.failed'], `${locale} owr.people.failed`).toBeTruthy()
      expect(CATALOGUE[locale]['chat-profile']?.['info.factoryOffice'], `${locale} info.factoryOffice`).toBeTruthy()
    }
  })
  it('the band\'s own People (no chat panel) reads the same members once read; with the panel BASE\'s slot draws S1\'s faces (one list)', () => {
    const view = read('./view/OrderRecordView.tsx')
    expect(view).toContain('<BandPeople count={bandPeople.length} number={order.number} faces={model.flow ? bandPeople.map((person) => person.name) : undefined')
    expect(view).toContain('...(chatPanel\n            ? {}')
    // order.people stays a name book for the history's names only
    expect(read('./overview/facts.ts')).toContain('order.people.find((person) => person.id === order.createdById)')
  })
})

describe('owr-s2-41 step 4 — RequestsSection: the customer\'s short name, the notice on Overview only (BASE 09:36; rec.js:86-87)', () => {
  // owr-s2-f3 (row 16; P rec.js:89): the ONE notice says "The customer asks for N changes." — it names no customer any more; the rows
  // that do keep the short name through the ONE rule.
  it('a waiting row names the customer by its short name through the ONE rule; never the legal name', () => {
    const section = read('./view/RequestsSection.tsx')
    expect(section).toContain("t('waits.notice', { count: asks.length })")
    expect(section).toContain("customer: order.party ? customerNameOf(order.party) : '', // owr-s2-41 step 4")
    expect(section).not.toContain('legalName')
  })
  it('on the real page (the flow\'s face) the band notice stands on Overview only; the older face keeps it on every tab', () => {
    const view = read('./view/OrderRecordView.tsx')
    expect(view).toContain("{!model.flow || model.tab === 'overview' ? <RequestBandNotices order={order} model={model} /> : null}")
  })
})

describe('owr-s2-41 step 5 — the last legal names → the short name, ONE rule (owr-s2-39a\'s list; prototype `custOf(o).name`)', () => {
  it('the promise window\'s follow-up banner, Record a shipment made elsewhere, the dock, the band\'s supervisor / ask windows, Make work orders', () => {
    expect(read('./view/Dialogs.tsx').match(/'dates\.refusedDialog', \{ customer: order\.party \? customerNameOf\(order\.party\) : '', current: promised \}/g)).toHaveLength(2)
    expect(read('./view/Dialogs.tsx')).not.toContain("customer: order.party?.legalName ?? ''")
    expect(read('./shipments/elsewhere/RecordElsewhere.tsx')).toContain("const customer = order.party ? customerNameOf(order.party) : '—'")
    expect(read('./OrderRecord.tsx')).toContain('partyName: customerNameOf(value.party) /* owr-s2-41 step 5')
    const acts = read('./use-band-acts.ts')
    expect(acts).toContain("partyName: value.party ? customerNameOf(value.party) : '—' /* owr-s2-41 step 5 */,")
    expect(acts).toContain('partyName: value.party ? customerNameOf(value.party) : null /* owr-s2-41 step 5 */,')
    expect(acts).not.toContain('legalName')
    expect(read('./production.ts')).toContain("partyName: order.party ? customerNameOf(order.party) : '—',")
    expect(read('./view/overview/PeopleCard.tsx')).toContain("const customer = order.party ? customerNameOf(order.party) : ''")
  })
  it('Make work orders… names the customer by its trade name when it has one, else its legal name', async () => {
    const { orderOptionOf } = await import('./production')
    const { order } = await import('../_demo/fixtures')
    const named = order('CONFIRMED', { party: { code: 'MOTO-DEMO', legalName: 'Moto Demo S.r.l.', tradeName: 'Moto Demo' } })
    expect(orderOptionOf(named).partyName).toBe('Moto Demo')
    expect(orderOptionOf(order('CONFIRMED')).partyName).toBe('Moto Demo S.r.l.')
    expect(orderOptionOf(order('CONFIRMED', { party: null })).partyName).toBe('—')
  })
})
