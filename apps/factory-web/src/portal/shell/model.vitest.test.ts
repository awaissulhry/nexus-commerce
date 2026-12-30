import { describe, expect, it } from 'vitest'
import { defaultFrequencyOf, NON_ESSENTIAL_TOPICS } from '@nexus/factory-domain/portal/notifications/topics'
import { MAX_BODY_LENGTH } from '@nexus/factory-domain/threads/rules'
import { COMPOSER_REASONS } from '@nexus/factory-domain/threads/partner/rules'
import { portalTaskSchema, portalTasksSchema, type EmailSettings, type PortalTask } from './api'
import {
  accessAdminsOf,
  closedHere,
  addressNamesParty,
  allNonEssentialOff,
  emailChanges,
  emailDraftOf,
  idleEndAfterCall,
  isGuest,
  showsChatButton,
  kindsOf,
  noticesOf,
  PORTAL_IDLE_MS,
  portalKeyAction,
  portalLink,
  portalPathOf,
  portalPrefix,
  RESERVED_SEGMENTS,
  sessionEndOf,
  shownNotice,
  signInHref,
  stillThereAt,
  staying,
  taskGroupsOf,
  withNonEssential,
  backOnFrequency,
} from './model'
import { recordTypeKey, THREAD_BODY_LIMIT, threadHeldKey } from './thread-model'
import { accessAdminLine, type MyAccessModel } from './view/FrameDialogs'
import { MAX_BODY } from '../../lib/record-thread/composer/model' // pt-t T.2

const PARTY = { id: '0190f0e2-1111-7000-8000-000000000001', code: 'SEED-C1' }

describe('the portal address (B-W2b-173)', () => {
  it('names the party by its code in any case, or by its id; never another', () => {
    expect(addressNamesParty('SEED-C1', PARTY)).toBe(true)
    expect(addressNamesParty('seed-c1', PARTY)).toBe(true)
    expect(addressNamesParty(PARTY.id, PARTY)).toBe(true)
    expect(addressNamesParty('SEED-S1', PARTY)).toBe(false)
    expect(addressNamesParty('%E0%A4%A', PARTY)).toBe(false)
  })

  it('keeps the sign-in and unsubscribe pages apart from any party', () => {
    expect([...RESERVED_SEGMENTS]).toEqual(['signin', 'unsubscribe'])
  })

  it('splits the portal path off its prefix; Home is /', () => {
    const prefix = portalPrefix('SEED C1')
    expect(prefix).toBe('/p/SEED%20C1')
    expect(portalPathOf(prefix, prefix)).toBe('/')
    expect(portalPathOf(`${prefix}/`, prefix)).toBe('/')
    expect(portalPathOf(`${prefix}/open/SalesOrder/x`, prefix)).toBe('/open/SalesOrder/x')
  })

  it('sends a person without a session to sign in and back to the whole address, anchor included', () => {
    expect(signInHref('/p/SEED-C1/open/Quote/x#task:t1')).toBe('/p/signin?next=%2Fp%2FSEED-C1%2Fopen%2FQuote%2Fx%23task%3At1')
    expect(signInHref(null)).toBe('/p/signin')
  })

  it("tells the sign-in why the session ended (B-W2b-164's banner), keeping next; a chosen sign-out says nothing", () => {
    expect(signInHref('/p/SEED-C1/orders', 'idle')).toBe('/p/signin?next=%2Fp%2FSEED-C1%2Forders&ended=idle')
    expect(signInHref('/p/SEED-C1/open/Quote/x#task:t1', 'revoked')).toBe('/p/signin?next=%2Fp%2FSEED-C1%2Fopen%2FQuote%2Fx%23task%3At1&ended=revoked')
    expect(signInHref(null, 'idle')).toBe('/p/signin?ended=idle')
    expect(signInHref('/p/SEED-C1', null)).toBe('/p/signin?next=%2Fp%2FSEED-C1')
    // What the sign-in page reads back.
    const read = new URL(signInHref('/p/SEED-C1/orders?q=a b', 'idle'), 'https://portal.example.test').searchParams
    expect([read.get('next'), read.get('ended')]).toEqual(['/p/SEED-C1/orders?q=a b', 'idle'])
  })

  it("keeps the API's own links and puts a bare one under the prefix", () => {
    expect(portalLink('/p/SEED-C1/open/Quote/x#task:1', '/p/OTHER')).toBe('/p/SEED-C1/open/Quote/x#task:1')
    expect(portalLink('/open/Quote/x', '/p/SEED-C1')).toBe('/p/SEED-C1/open/Quote/x')
  })
})

describe('who reads the portal as which kind', () => {
  const me = (partnerKind: string | null, kinds: string[]) => ({ user: { id: 'u', email: 'e', displayName: 'n', locale: 'it', partnerKind, accessUntil: null }, party: { id: 'p', name: 'P', code: 'P', kinds } })
  it('a person by their own kind; an office preview by every kind of the party, in a fixed order', () => {
    expect(kindsOf(me('SUPPLIER', ['SUPPLIER', 'SUBCONTRACTOR']))).toEqual(['SUPPLIER'])
    expect(kindsOf(me(null, ['SUBCONTRACTOR', 'SUPPLIER']))).toEqual(['SUPPLIER', 'SUBCONTRACTOR'])
    expect(kindsOf(me(null, []))).toEqual([])
    // An accountant (or the office's preview of their room) finds nothing by an order's number and has one conversation; a customer is never a guest.
    expect([isGuest(me('GUEST', ['GUEST'])), isGuest(me(null, ['GUEST'])), isGuest(me('GUEST', ['CUSTOMER', 'GUEST'])), isGuest(me('CUSTOMER', ['CUSTOMER', 'GUEST'])), isGuest(me(null, []))]).toEqual([true, true, true, false, false])
    // Their one conversation stands on their page: no button to a list of one, and one as soon as there is another; a customer always has it.
    const own = { key: { recordType: 'Party', recordId: 'firm' } }
    const other = { key: { recordType: 'ChatGroup', recordId: 'group' } }
    expect([showsChatButton(true, 'firm', null), showsChatButton(true, 'firm', []), showsChatButton(true, 'firm', [own]), showsChatButton(true, 'firm', [own, other]), showsChatButton(true, 'firm', [other]), showsChatButton(false, 'firm', null)]).toEqual([false, false, false, true, true, true])
    expect(kindsOf(me('SOMETHING', ['CUSTOMER']))).toEqual(['CUSTOMER'])
  })
})

describe('the notices: one banner, the most serious first', () => {
  it('orders the connection before the preview, the end of access, and a read-only record', () => {
    const all = noticesOf({ preview: { viewer: 'A', company: 'C', party: 'P' }, offlineSince: '10:42', accessEnds: '12/11/2026', record: { key: 'notice.readOnly' } })
    expect(all.map((notice) => notice.id)).toEqual(['offline', 'access-ends', 'preview', 'record'])
    expect(noticesOf({})).toEqual([])
  })

  it('keeps a dismissal for its value only: a new end date shows again; a preview cannot be dismissed', () => {
    const notices = noticesOf({ accessEnds: '12/11/2026', preview: { viewer: 'A', company: 'C', party: 'P' } })
    expect(shownNotice(notices, {})?.id).toBe('access-ends')
    expect(shownNotice(notices, { 'access-ends': '12/11/2026' })?.id).toBe('preview')
    expect(shownNotice(noticesOf({ accessEnds: '20/11/2026' }), { 'access-ends': '12/11/2026' })?.id).toBe('access-ends')
    expect(notices.find((notice) => notice.id === 'preview')?.value).toBeUndefined()
  })
})

describe('Still there? (the idle sign-out after 30 minutes)', () => {
  const t0 = Date.parse('2026-11-08T08:00:00Z')
  const absolute = t0 + 12 * 60 * 60_000
  it('an answer moves the idle end to at least 29 minutes later (the API slides it once a minute), never back, never past 12 hours', () => {
    expect(idleEndAfterCall(t0 + PORTAL_IDLE_MS, t0 + 10 * 60_000, absolute)).toBe(t0 + 39 * 60_000)
    expect(idleEndAfterCall(t0 + 50 * 60_000, t0 + 10 * 60_000, absolute)).toBe(t0 + 50 * 60_000)
    expect(idleEndAfterCall(t0, absolute - 60_000, absolute)).toBe(absolute)
    // owr-s1-19 (look F41): a call less than a slide later keeps the SAME number (no new frame state, no redraw after every answer)
    const end = idleEndAfterCall(t0 + PORTAL_IDLE_MS, t0 + 10 * 60_000, absolute)
    expect(idleEndAfterCall(end, t0 + 10 * 60_000 + 10_000, absolute)).toBe(end)
    expect(idleEndAfterCall(end, t0 + 10 * 60_000 + 59_000, absolute)).toBe(end)
    expect(idleEndAfterCall(end, t0 + 11 * 60_000, absolute)).toBe(end + 60_000)
    // onto the absolute end even when it is less than a slide away
    expect(idleEndAfterCall(absolute - 30_000, absolute - 60_000, absolute)).toBe(absolute)
  })

  it('asks two minutes before the end; Stay helps only while the idle end comes first', () => {
    expect(stillThereAt(t0 + PORTAL_IDLE_MS, absolute)).toBe(t0 + 28 * 60_000)
    expect(stillThereAt(absolute + 60_000, absolute)).toBe(absolute - 2 * 60_000)
    expect(staying(t0 + PORTAL_IDLE_MS, absolute)).toBe(true)
    expect(staying(absolute, absolute)).toBe(false)
  })

  it('says why the session ended: the idle clock ran out → idle; refused before it, or the 12 hours → revoked', () => {
    const idleEnd = t0 + PORTAL_IDLE_MS
    expect(sessionEndOf(idleEnd, idleEnd, absolute)).toBe('idle')
    expect(sessionEndOf(idleEnd + 5_000, idleEnd, absolute)).toBe('idle')
    // The API answered 401 ten minutes before the frame's idle end: the office (or another tab) ended it.
    expect(sessionEndOf(idleEnd - 10 * 60_000, idleEnd, absolute)).toBe('revoked')
    // The idle end clamped to the 12 hours: not idleness.
    expect(sessionEndOf(absolute, absolute, absolute)).toBe('revoked')
  })
})

const task = (over: Partial<PortalTask>): PortalTask => ({
  id: 't1',
  kind: 'CONFIRM_PO',
  verb: { it: 'Conferma', en: 'Confirm' },
  words: { it: "Conferma l'ordine PO-1", en: 'Confirm order PO-1' },
  record: { type: 'PurchaseOrder', id: 'po1', label: 'PO-1' },
  dueAt: '2026-11-10T12:00:00.000Z',
  due: 'SOON',
  askedBy: null,
  status: 'OPEN',
  area: 'orders',
  version: 1,
  link: '/p/SEED-S1/open/PurchaseOrder/po1#task:t1',
  canMarkDone: false,
  canUndo: false,
  ...over,
})

describe('the one task list (COL-043) as the DS ActionList takes it', () => {
  it('groups by kind in the order read, in the page language; a request with no answer of its own runs in place', () => {
    const groups = taskGroupsOf([task({}), task({ id: 't2', kind: 'UPLOAD_DOCUMENT', canMarkDone: true, due: 'NONE', dueAt: null, askedBy: 'Anna' }), task({ id: 't3', due: 'OVERDUE' })], 'en', '/p/SEED-S1')
    expect(groups.map((group) => [group.kind, group.rows.map((row) => row.id)])).toEqual([
      ['CONFIRM_PO', ['t1', 't3']],
      ['UPLOAD_DOCUMENT', ['t2']],
    ])
    expect(groups[0].rows[0]).toMatchObject({ title: 'Confirm order PO-1', verb: 'Confirm', act: 'link', href: '/p/SEED-S1/open/PurchaseOrder/po1#task:t1', due: { state: 'soon', at: '2026-11-10T12:00:00.000Z' } })
    expect(groups[0].rows[1].due?.state).toBe('overdue')
    expect(groups[1].rows[0]).toMatchObject({ act: 'inline', due: null, askedBy: 'Anna' })
    // owr-s2-43: the approval's kind rides on its row; a task that answers no approval has no `approval` key at all
    const kinds = taskGroupsOf([task({ approval: 'REVISED_ORDER' }), task({ id: 't2' })], 'en', '/p/SEED-S1')[0]!.rows
    expect(kinds[0]!.approval).toBe('REVISED_ORDER')
    expect('approval' in kinds[1]!).toBe(false)
  })

  // owr-s1-19 (moved pin of "a badge only for what waits (never 0)"): the task list's counts by area left the frame — the design's rail
  // and phone bar draw none (owr-s1-7, owr-s1-17) — so `badgesOf`, `badgeOf` and `BadgeWords` went and the web reads no `badges` of the
  // answer (the server still sends them; zod drops the field). Home's task list, the bell and the menu counts stay.
  it('the task list carries no count by area: no badgesOf / badgeOf, no `badges` read or handed to the frame (owr-s1-19)', () => {
    expect(readFileSync(new URL('./model.ts', import.meta.url), 'utf8')).not.toMatch(/\bbadgesOf\b|\bbadgeOf\b|\bBadgeWords\b/)
    expect(Object.keys(portalTasksSchema.shape)).not.toContain('badges')
    const read = portalTasksSchema.parse({ asOf: '2026-12-01T09:00:00.000Z', items: [], badges: [{ area: 'orders', count: 2, words: { it: '2 da confermare', en: '2 to confirm' } }], counts: { open: 0, overdue: 0, dueSoon: 0 }, live: { events: [] } })
    expect(read).not.toHaveProperty('badges')
    expect(readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')).not.toMatch(/\bbadges\??:/)
    expect(readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')).not.toMatch(/\bbadges\??:|\.badges\b/)
  })

  // owr-s1-19 (lead 04's ask 2026-12-01; owr-s3-21, build/notes/owr-s3-21.md § 4, not landed yet): a task may carry `record.words`, `yours`
  // and `detail`. Optional: the frame parses the answer both before that server lands (absent: undefined) and after it. Nobody reads them yet.
  it('a task parses WITHOUT record.words / yours / detail (today\'s server) and WITH them (owr-s3-21), nothing else changed', () => {
    const today = {
      id: '00000000-0000-7000-8000-000000000301',
      kind: 'RECONFIRM_ORDER',
      verb: { it: 'Riconferma', en: 'Re-confirm' },
      words: { it: "Riconferma l'ordine modificato Ordine modificato · #11 · versione 1", en: 'Re-confirm the changed order Revised order · #11 · version 1' },
      record: { type: 'ApprovalRequest', id: '00000000-0000-7000-8000-000000000302', label: 'Revised order · #11 · version 1' },
      dueAt: null,
      due: 'NONE',
      askedBy: null,
      status: 'OPEN',
      area: 'orders',
      version: 1,
      link: '/p/SEED-C1/open/ApprovalRequest/00000000-0000-7000-8000-000000000302#task%3A00000000-0000-7000-8000-000000000301',
      canMarkDone: false,
      canUndo: false,
    }
    const before = portalTaskSchema.parse(today)
    expect(before.record.words).toBeUndefined()
    expect(before.yours).toBeUndefined()
    expect(before.detail).toBeUndefined()
    expect(before.record.label).toBe('Revised order · #11 · version 1')

    const after = portalTaskSchema.parse({
      ...today,
      record: { ...today.record, words: { it: 'Ordine modificato · #11 · versione 1', en: 'Revised order · #11 · version 1' } },
      yours: { kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } },
      detail: { it: 'versione 1', en: 'version 1' },
    })
    expect(after.record.words).toEqual({ it: 'Ordine modificato · #11 · versione 1', en: 'Revised order · #11 · version 1' })
    expect(after.yours).toEqual({ kind: 'ORDER', seq: 11, words: { it: 'Il vostro ordine 11', en: 'Your order 11' } })
    expect(after.detail).toEqual({ it: 'versione 1', en: 'version 1' })
    // a concession: no number of the customer's (null), its detail; a sample round: neither
    const concession = portalTaskSchema.parse({ ...today, yours: null, detail: { it: 'concessione 2', en: 'concession 2' } })
    expect([concession.yours, concession.detail?.en]).toEqual([null, 'concession 2'])
    const round = portalTaskSchema.parse({ ...today, yours: null, detail: null })
    expect([round.yours, round.detail]).toEqual([null, null])
    // the whole list parses with them too (GET /portal/tasks `items[]`)
    const list = portalTasksSchema.parse({ asOf: '2026-12-01T09:00:00.000Z', items: [today, { ...today, id: '00000000-0000-7000-8000-000000000303', yours: { kind: 'QUOTE', seq: 4, words: { it: 'La vostra offerta 4', en: 'Your quote 4' } }, detail: null }], counts: { open: 2, overdue: 0, dueSoon: 0 }, live: { events: [] } })
    expect(list.items.map((item) => item.yours?.kind ?? null)).toEqual([null, 'QUOTE'])
    // owr-s2-36 step 6a (pin moved; S2's ask in LF2/shared-asks.md 2026-12-01 02:21): the frame's rows pass `yours` and `detail` through
    // (S2's Home reads them), only when the read has them; `record.words` is still read by nobody.
    const model = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    expect(model).toContain('...(task.yours !== undefined ? { yours: task.yours } : {}),')
    expect(model).toContain('...(task.detail !== undefined ? { detail: task.detail } : {}),')
    expect(model).not.toMatch(/record\.words/)
    // owr-s2-43 (S1's yes; owr-s3-22 #2514): `approval` — the kind of the party's own approval a task answers; absent (no key) on every
    // other task. It parses with and without, an unknown kind is refused, and the frame passes it on only when the read has it.
    expect(before.approval).toBeUndefined()
    expect(portalTaskSchema.parse({ ...today, approval: 'REVISED_ORDER' }).approval).toBe('REVISED_ORDER')
    expect(portalTaskSchema.safeParse({ ...today, approval: 'NOT_A_KIND' }).success).toBe(false)
    expect(model).toContain('...(task.approval !== undefined ? { approval: task.approval } : {}),')
  })
})

const SETTINGS: EmailSettings = {
  nonEssentialOff: false,
  topics: [
    { topic: 'ORDERS', frequency: 'INSTANT', locked: true, stored: false, words: { it: 'Ordini', en: 'Orders' }, reason: { it: 'r', en: 'r' } },
    { topic: 'DATES', frequency: 'DAILY', locked: false, stored: false, words: { it: 'Date', en: 'Dates' }, reason: null },
    { topic: 'MESSAGES', frequency: 'INSTANT', locked: false, stored: true, words: { it: 'Messaggi', en: 'Messages' }, reason: null },
  ],
}

describe('E-mail settings (COL-063): the draft and what a save sends', () => {
  it('sends only the topics changed, never a locked one', () => {
    const draft = { ...emailDraftOf(SETTINGS), ORDERS: 'OFF' as const, DATES: 'WEEKLY' as const }
    expect(emailChanges(SETTINGS, draft)).toEqual([{ topic: 'DATES', frequency: 'WEEKLY' }])
    expect(emailChanges(SETTINGS, emailDraftOf(SETTINGS))).toEqual([])
  })

  it('the one switch turns every non-essential topic off, and back on to the API’s defaults: messages as it happens (B-TH-045), the rest daily', () => {
    const off = withNonEssential(SETTINGS, emailDraftOf(SETTINGS), true)
    expect(off).toEqual({ ORDERS: 'INSTANT', DATES: 'OFF', MESSAGES: 'OFF' })
    expect(allNonEssentialOff(SETTINGS, off)).toBe(true)
    expect(withNonEssential(SETTINGS, off, false)).toEqual({ ORDERS: 'INSTANT', DATES: 'DAILY', MESSAGES: 'INSTANT' })
    expect(backOnFrequency('MESSAGES')).toBe('INSTANT')
    for (const topic of ['DATES', 'CLAIMS', 'DOCUMENTS', 'REMINDERS']) expect(backOnFrequency(topic)).toBe('DAILY')
    // The API's own default for a person with no setting, topic by topic (factory-domain, B-TH-045).
    for (const topic of NON_ESSENTIAL_TOPICS) expect(backOnFrequency(topic)).toBe(defaultFrequencyOf(topic))
    // Turning it back on sends what changed: messages as it happens, dates in the daily summary.
    expect(emailChanges({ ...SETTINGS, topics: SETTINGS.topics.map((topic) => (topic.locked ? topic : { ...topic, frequency: 'OFF' as const })) }, withNonEssential(SETTINGS, off, false))).toEqual([
      { topic: 'DATES', frequency: 'DAILY' },
      { topic: 'MESSAGES', frequency: 'INSTANT' },
    ])
  })
})

describe('the keys', () => {
  const chords = { h: '/', o: '/orders', d: '/documents' }
  it('/ searches, ? lists the keys, g then a letter goes to an area; anything else is not the portal’s', () => {
    expect(portalKeyAction('/', false, chords)).toEqual({ kind: 'search' })
    expect(portalKeyAction('?', false, chords)).toEqual({ kind: 'shortcuts' })
    expect(portalKeyAction('g', false, chords)).toEqual({ kind: 'chord' })
    expect(portalKeyAction('o', true, chords)).toEqual({ kind: 'go', href: '/orders' })
    expect(portalKeyAction('x', true, chords)).toBeNull()
    expect(portalKeyAction('o', false, chords)).toBeNull()
  })
})

describe('the conversation’s rules, said in our words', () => {
  it('counts toward the domain’s own limit and says every composer reason', () => {
    // pt-t T.2: ONE limit — the portal's is the shared composer row's (its counter shows from 18,000), the domain's own.
    expect(THREAD_BODY_LIMIT).toBe(MAX_BODY)
    expect(MAX_BODY).toBe(MAX_BODY_LENGTH)
    for (const reason of COMPOSER_REASONS) expect(threadHeldKey(reason)).toBe(`thread.held.${reason}`)
    expect(threadHeldKey('SOMETHING_NEW')).toBe('thread.held.other')
    expect(recordTypeKey('SalesOrder')).toBe('record.type.SalesOrder')
    expect(recordTypeKey('Unknown')).toBe('record.type.other')
  })
})

describe('the band a page fills', () => {
  it('calls the page’s latest callbacks, never a stale closure', async () => {
    const { bandCalling } = await import('./frame')
    const calls: string[] = []
    const latest = { current: { actions: [{ id: 'send', label: 'Send', onClick: () => calls.push('first') }], more: [{ id: 'pdf', label: 'PDF', onSelect: () => calls.push('pdf-first') }] } }
    const band = bandCalling(latest)!
    latest.current = { actions: [{ id: 'send', label: 'Send', onClick: () => calls.push('second') }], more: [{ id: 'pdf', label: 'PDF', onSelect: () => calls.push('pdf-second') }] }
    band.actions![0].onClick!()
    band.more![0].onSelect!()
    expect(calls).toEqual(['second', 'pdf-second'])
    expect(bandCalling({ current: null })).toBeNull()
  })
})

// ---- B-TH-273 (PL3; tree E "Portal record pages": the Messages tab and the Ask modal go everywhere) ------------------------------
import { readFileSync } from 'node:fs'
import { CATALOGUE } from '../../lib/i18n/messages'
import { RECORD_TABS as CUSTOMER_ORDER_TABS } from '../customer/orders/model'
import { RECORD_TABS as CUSTOMER_CASE_TABS } from '../customer/returns/model'
import { RECORD_TABS as SUPPLIER_ORDER_TABS } from '../supplier/orders/model'
import { RECORD_TABS as JOB_TABS } from '../supplier/jobs/model'
import { emailTopicNoteKey } from './model'

describe('B-TH-273 — record pages without Messages: the conversation docks in the portal record frame', () => {
  it('no portal record page keeps a Messages tab (order 5, return and complaint 2, purchase order 3, job 3)', () => {
    for (const tabs of [CUSTOMER_ORDER_TABS, CUSTOMER_CASE_TABS, SUPPLIER_ORDER_TABS, JOB_TABS] as readonly (readonly string[])[]) expect(tabs).not.toContain('messages')
    // pp-w1 (w1.3): the order's tabs by the office's words; owb-po5.2 (plan § 5h, on purpose): + Money, drawn only for who sees prices.
    expect(CUSTOMER_ORDER_TABS).toEqual(['overview', 'lines', 'money', 'shipments', 'files'])
    expect(CUSTOMER_CASE_TABS).toEqual(['request', 'status'])
    expect(SUPPLIER_ORDER_TABS).toHaveLength(3)
    expect(JOB_TABS).toHaveLength(3)
  })

  it('the generic page has no tabs either (B-TH-274: the summary beside the conversation)', () => {
    const page = readFileSync(new URL('./record/RecordPage.tsx', import.meta.url), 'utf8')
    expect(page).not.toMatch(/tabs:\s*\{/)
    expect(page).toContain('<PortalThread type={type} id={id}')
  })

  it('mail for messages says "as it happens" is the default beside its setting; a locked topic says why it is locked instead', () => {
    expect(emailTopicNoteKey({ topic: 'MESSAGES', locked: false })).toBe('email.defaultInstant')
    expect(emailTopicNoteKey({ topic: 'MESSAGES', locked: true })).toBeNull()
    expect(emailTopicNoteKey({ topic: 'CLAIMS', locked: false })).toBe('email.returnsAtOnce')
    // A supplier sends no goods back to us: its claims have no word about a return.
    expect(emailTopicNoteKey({ topic: 'CLAIMS', locked: false }, false)).toBeNull()
    expect(CATALOGUE.en.portal!['email.returnsAtOnce']).toContain('comes at once')
    expect(CATALOGUE.it.portal!['email.returnsAtOnce']).toBeTruthy()
    expect(emailTopicNoteKey({ topic: 'DATES', locked: false })).toBeNull()
    expect(emailTopicNoteKey({ topic: 'NOT_A_TOPIC', locked: false })).toBeNull()
    expect(CATALOGUE.en.portal!['email.defaultInstant']).toContain('As it happens by default')
    expect(CATALOGUE.it.portal!['email.defaultInstant']).toBeTruthy()
  })
})
// ---- end B-TH-273

// ---- F-CP-156 (customer page plan C7, D12; 12 §5; B-CP-078, B-CP-079): "Ask <name>, factory designer" under the portal thread ------
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DESIGNER_ASK_RECORD_TYPES, DESIGNER_ASK_WORDS, DESIGNER_ASKS_PER_DAY } from '@nexus/factory-domain/threads/designer/rules'
import type { ApiClient } from '../../lib/api/client'
import { catalogueFor, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { fetchFactoryDesigner, postMessage } from './api'
import { DESIGNER_ASK_RECORDS, designerAskedOf, designerBoxShows, designerChipShows, designerRefusalKey, withDesignerMention } from './thread-model'
import { ThreadView, type ThreadViewModel } from './view/ThreadView'

describe('F-CP-156 — Ask the factory designer: the box, the one @ chip, held words keep the text, the cap', () => {
  const NAME = 'Giulia Esempio'
  const tr = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale].portal ?? {})
  const threadModel = (over: Partial<ThreadViewModel> = {}): ThreadViewModel => ({
    state: 'ready',
    title: 'Messages',
    record: null,
    companyName: 'Pelletteria Esempio',
    messages: [],
    composer: { value: 'Can the stripes follow our reference @', busy: false, heldReason: null, hint: null, limit: THREAD_BODY_LIMIT },
    loadMore: null,
    accessLine: null,
    failed: null,
    designer: { name: NAME, ask: false, chip: true, held: null },
    ...over,
  })
  const draw = (locale: 'it' | 'en', model: ThreadViewModel) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(ThreadView, { model })))

  it('the box: a name to ask, a record the customer may ask on (a draft order too), a box to write in — else no box', () => {
    expect([...DESIGNER_ASK_RECORDS]).toEqual([...DESIGNER_ASK_RECORD_TYPES])
    expect(designerBoxShows({ name: NAME, type: 'PortalOrderRequest', canPost: true })).toBe(true)
    expect(designerBoxShows({ name: NAME, type: 'SalesOrder', canPost: true })).toBe(true)
    expect(designerBoxShows({ name: null, type: 'PortalOrderRequest', canPost: true })).toBe(false)
    expect(designerBoxShows({ name: '  ', type: 'PortalOrderRequest', canPost: true })).toBe(false)
    expect(designerBoxShows({ name: NAME, type: 'Invoice', canPost: true })).toBe(false)
    expect(designerBoxShows({ name: NAME, type: 'PortalOrderRequest', canPost: false })).toBe(false)
    for (const locale of ['it', 'en'] as const) {
      const html = draw(locale, threadModel({ designer: { name: NAME, ask: false, chip: false, held: null } }))
      expect(html, locale).toContain(tr(locale)('thread.designer.ask', { name: NAME }))
      expect(html, locale).toContain(tr(locale)('thread.designer.hint', { name: NAME }))
      // pt-w2 W2.3 (A5): still ONE checkbox (a golden finds it by role), drawn as a chip in the composer's chips row.
      expect(html, locale).toContain('role="checkbox"')
      // ds-controls PR-C (2026-12-19): the chip is the DS FilterChip, still a checkbox by role.
      expect(html, locale).toMatch(/<div class="fw-rt-cx-chips"><span class="nds-tooltip"><button type="button" class="nds-fchip fw-rtp-designer" role="checkbox"/)
      // Never who read it (no "seen by", Statuto art. 4).
      expect(html, locale).not.toMatch(/seen by|read by|visto da|letto da/i)
      expect(draw(locale, threadModel({ designer: null })), locale).not.toContain('role="checkbox"')
    }
    expect(tr('en')('thread.designer.ask', { name: NAME })).toBe('Ask Giulia Esempio, factory designer')
    expect(tr('it')('thread.designer.ask', { name: NAME })).toBe('Chiedete a Giulia Esempio, designer della fabbrica')
  })

  it('the chip: typing "@" shows ONE chip with that one name; pressing it puts "@<name> " in the text (and ticks the box)', () => {
    expect(designerChipShows('Can the stripes follow our reference @', NAME)).toBe(true)
    expect(designerChipShows('@gi', NAME)).toBe(true)
    expect(designerChipShows('ciao @GIU', NAME)).toBe(true)
    expect(designerChipShows('ciao @Marco', NAME)).toBe(false)
    expect(designerChipShows('write to ada@example.com', NAME)).toBe(false)
    expect(designerChipShows('No at sign here', NAME)).toBe(false)
    expect(designerChipShows(`@${NAME} can you check`, NAME)).toBe(false)
    expect(designerChipShows('@', null)).toBe(false)
    expect(withDesignerMention('Can the stripes follow our reference @Gi', NAME)).toBe('Can the stripes follow our reference @Giulia Esempio ')
    expect(withDesignerMention('@', NAME)).toBe('@Giulia Esempio ')
    expect(withDesignerMention('', NAME)).toBe('@Giulia Esempio ')
    expect(withDesignerMention('Hello', NAME)).toBe('Hello @Giulia Esempio ')
    // pt-w2 W2.3 (A5): the "@" shortcut stays — ONE chip with that one name: while an "@" is typed it completes "@<name> " and ticks
    // (the host's onDesignerChip); no second chip, no list of our people.
    for (const locale of ['it', 'en'] as const) {
      const html = draw(locale, threadModel())
      expect(html.split('fw-rtp-designer').length - 1, locale).toBe(1)
      expect(html, locale).not.toContain(`${NAME} · `)
      expect(tr(locale)('thread.designer.chip', { name: NAME }), locale).toBe('thread.designer.chip')
    }
    const composer = readFileSync(new URL('../../lib/record-thread/partner/view/PartnerComposer.tsx', import.meta.url), 'utf8')
    expect(composer).toContain('if (designer.completes && !on) actions?.onDesignerChip?.()')
  })

  it('held words keep the text: a refusal before the post (nothing posted) says why in the portal’s words, the typed text stays', () => {
    expect(designerRefusalKey(['refusal.DESIGNER_NOT_HERE'])).toBe('thread.designer.notHere')
    expect(designerRefusalKey(['body'])).toBeNull()
    expect(designerRefusalKey([])).toBeNull()
    for (const locale of ['it', 'en'] as const) {
      // The page's words are the domain's own (it "voi", en).
      expect(tr(locale)('thread.designer.toOffice')).toBe(DESIGNER_ASK_WORDS.TO_OFFICE[locale])
      expect(tr(locale)('thread.designer.notHere')).toBe(DESIGNER_ASK_WORDS.NOT_HERE[locale])
      expect(tr(locale)('thread.designer.asked', { name: NAME })).toBe(DESIGNER_ASK_WORDS.ASKED[locale].replace('{name}', NAME))
      const typed = 'Can the stripes follow our reference PDF?'
      const html = draw(locale, threadModel({ composer: { value: typed, busy: false, heldReason: null, hint: null, limit: THREAD_BODY_LIMIT }, failed: tr(locale)('thread.designer.notHere'), designer: { name: NAME, ask: false, chip: false, held: null } }))
      expect(html, locale).toContain(typed)
      expect(html, locale).toContain(tr(locale)('thread.designer.notHere').replace(/'/g, '&#x27;'))
    }
  })

  it('cap words: over the day’s asks the message goes without the ask and the page says so; asked: "We asked <name>."', () => {
    expect(designerAskedOf({ asked: true, name: NAME })).toEqual({ key: 'thread.designer.asked', name: NAME })
    expect(designerAskedOf({ asked: true, name: null })).toEqual({ key: 'thread.designer.toOffice' }) // the designer's wall: the office has the ask
    expect(designerAskedOf({ asked: false, name: null })).toEqual({ key: 'thread.designer.capped' })
    expect(designerAskedOf(null)).toBeNull()
    expect(designerAskedOf(undefined)).toBeNull()
    for (const locale of ['it', 'en'] as const) {
      expect(tr(locale)('thread.designer.capped')).toBe(DESIGNER_ASK_WORDS.CAPPED[locale])
      expect(tr(locale)('thread.designer.capped')).toContain(String(DESIGNER_ASKS_PER_DAY))
    }
    expect(tr('en')('thread.designer.asked', { name: NAME })).toBe('We asked Giulia Esempio.')
  })

  it('W-CP-5: the post carries the ask only when ticked and names no person; the one name comes from the portal’s own read', async () => {
    const calls: { path: string; body?: unknown }[] = []
    const api = {
      post: async (path: string, options: { body?: unknown }) => {
        calls.push({ path, body: options.body })
        return { message: {}, designerAsk: { asked: true, name: NAME, words: 'x' } }
      },
      get: async (path: string) => {
        calls.push({ path })
        return { name: NAME }
      },
    } as unknown as ApiClient
    await postMessage(api, 'PortalOrderRequest', 'd1', 'Hello', 'key-1', { askFactoryDesigner: true })
    await postMessage(api, 'PortalOrderRequest', 'd1', 'Hello', 'key-2')
    expect(await fetchFactoryDesigner(api)).toBe(NAME)
    expect(calls.map((call) => call.path)).toEqual(['/portal/threads/PortalOrderRequest/d1/messages', '/portal/threads/PortalOrderRequest/d1/messages', '/portal/factory-designer'])
    expect(calls[0]!.body).toEqual({ body: 'Hello', askFactoryDesigner: true })
    expect(calls[1]!.body).toEqual({ body: 'Hello' })
    expect(JSON.stringify(calls.map((call) => call.body))).not.toMatch(/designerId|userId|party|company/i)
  })

  // F-CP-156 (cp-fx14, customer page walk L3): held, not disabled — the box stays focusable with a readable label, is described by
  // the held words beside it and does not change; the DS Checkbox has no held state (packages/ui as it is).
  it('walk L3: a held chip is aria-disabled (never disabled), described by its held words, and a tick changes nothing', () => {
    const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
    const pattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const describedWords = (markup: string) => {
      const chip = /<button type="button"[^>]*role="checkbox"[^>]*>/.exec(markup)?.[0] ?? ''
      const id = /aria-describedby="([^"]+)"/.exec(chip)?.[1] ?? '(none)'
      return { chip, words: new RegExp(`<span id="${pattern(id)}" class="nds-vh">([\\s\\S]*?)</span>`).exec(markup)?.[1] ?? '' }
    }
    for (const locale of ['it', 'en'] as const) {
      const words = tr(locale)('thread.designer.notHere')
      const held = draw(locale, threadModel({ designer: { name: NAME, ask: false, chip: false, held: words } }))
      const box = describedWords(held)
      expect(box.chip, locale).toContain('aria-disabled="true"')
      expect(box.chip, locale).not.toMatch(/\sdisabled=""/)
      expect(box.chip, locale).toContain('is-held')
      expect(box.words, locale).toContain(html(words))
      // May be ticked: no hold, described by its hint.
      const free = describedWords(draw(locale, threadModel({ designer: { name: NAME, ask: false, chip: false, held: null } })))
      expect(free.chip, locale).not.toContain('aria-disabled')
      expect(free.words, locale).toContain(html(tr(locale)('thread.designer.hint', { name: NAME })))
    }
    // A tick on a held chip changes nothing; it keeps its own colour (never the disabled grey).
    const source = readFileSync(new URL('../../lib/record-thread/partner/view/PartnerComposer.tsx', import.meta.url), 'utf8')
    expect(source).toContain('if (held !== null) return')
    expect(source).not.toMatch(/(?<![-\w])disabled=\{/) // pt-fx1 R-2: a `disabled` prop, never `aria-disabled`
    const css = readFileSync(new URL('../../lib/record-thread/partner/partner.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-rtp-designer\.is-held \{\s*cursor: default;\s*\}/)
  })
})
// ---- end F-CP-156

// ---- owr-s1-7 step 7.4 (P1; prototype ui.js:136-150 `pageCount`, `railHTML`): the menu's counts, never the rail's -----------------
describe('owr-s1-7 — the portal menu counts (P1)', () => {
  it('Orders: the orders the reader may see; Prices: the not-equal count of S4 (owr-s4-f3); never 0, nothing read: no count', async () => {
    const { menuCountOf } = await import('./model')
    expect(menuCountOf({ orders: 4, prices: null }, 'orders')).toBe(4)
    expect(menuCountOf({ orders: 4, prices: null }, 'prices')).toBeUndefined()
    expect(menuCountOf({ orders: 0, prices: null }, 'orders')).toBeUndefined()
    expect(menuCountOf({ orders: null, prices: null }, 'orders')).toBeUndefined()
    expect(menuCountOf(null, 'orders')).toBeUndefined()
    // a task-list area that is no page count of the design: none in the menu
    expect(menuCountOf({ orders: 4, prices: 2 }, 'returns')).toBeUndefined()
    expect(menuCountOf({ orders: 4, prices: 2 }, 'prices')).toBe(2)
  })
  // owr-s4-f3 (PRODUCTS row 12; prototype ui.js:145, :161): the Prices row names its count; the shell reads S4's count ONLY for a customer
  // whose role sees prices (the API refuses anyone else) — without it, or on a failed read: no count at all (never 0). Source pins.
  it('owr-s4-f3 — Prices: the row names its count; the shell reads the not-equal count only when the role sees prices', () => {
    const nav = readFileSync(new URL('./nav/portal-nav.ts', import.meta.url), 'utf8')
    expect(nav).toMatch(/id: 'prices'[^}]*badge: 'prices'/)
    const shell = readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("const readsPrices = kinds.includes('CUSTOMER') && seesPrices")
    expect(shell).toContain('fetchPricesNotEqual(api, control.signal).then(setPricesCount, () => setPricesCount(null))')
    expect(shell).toContain('menuCounts: { orders: orderCount, prices: pricesCount }')
    const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    expect(api).toContain("api.get('/portal/pricing/prices/not-equal'")
  })
  // owr-s1-17 (look cv-P1; prototype ui.js:172 `bottomBar`: no count): moved — the bottom bar draws no task count any more either.
  it('the rail draws no count, the menu reads the menu counts, the bottom bar draws none; the shell reads the Orders count (source pins)', async () => {
    const { readFileSync } = await import('node:fs')
    const view = readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('navItems={nav.areas.map((entry) => ({ label: entry.label, href: toHref(entry.href), Icon: entry.icon }))}')
    expect(view).toContain('count: menuCount })}')
    expect(view).not.toMatch(/<BottomBar[\s\S]{0,600}count=\{/)
    const shell = readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("const readsOrders = kinds.includes('CUSTOMER') && can.has('portal.salesOrders.view')")
    expect(shell).toContain('menuCounts: { orders: orderCount, prices: pricesCount }') // owr-s4-f3 (pin moved): + Prices' red count
    const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    // owr-s2-fl3 (moved; prototype ui.js:137 counts drafts): + drafts=true — a draft keeper's Draft orders count (the API's rule).
    expect(api).toContain("api.get('/portal/sales-orders', { query: { chip: 'ALL', limit: 1, drafts: 'true' }, schema: orderCountSchema, signal })")
  })
})

// Video look CUS-00 (1:47): My access told the brand's admin "Your admin: Bianca Brand. Ask them to change your access." — the
// reader WAS Bianca Brand (the role showed "Admin"); in Italian, "Chiedete a lui" made every admin a man.
describe('My access names who changes the reader\'s access, and speaks to an admin as the admin', () => {
  const BIANCA = { id: 'u-bianca', displayName: 'Bianca Brand' }
  const UGO = { id: 'u-ugo', displayName: 'Ugo Test' }
  const say = (locale: 'en' | 'it', model: Pick<MyAccessModel, 'admins' | 'adminOn'>) => {
    const t = createTranslator(locale, catalogueFor(locale, 'portal', 'outside'))
    const line = accessAdminLine(model)
    return t(line.key, { names: line.names, page: line.page ? t(`access.adminPage.${line.page}`) : '' })
  }

  it('an admin is not told to ask themself: they read where they change their colleagues\' access, and who changes their own', () => {
    const alone = accessAdminsOf({ kind: 'CUSTOMER', admins: [BIANCA] }, BIANCA.id)
    expect(alone).toEqual({ admins: [], adminOn: 'people' })
    expect(say('en', alone)).toBe("You are your organisation's admin: you change your colleagues' access on Your people. For your own, ask us.")
    expect(say('it', alone)).toBe("Avete il ruolo di amministratore della vostra organizzazione: l'accesso dei vostri colleghi lo cambiate voi, in «Le vostre persone». Per il vostro, chiedete a noi.")
    const two = accessAdminsOf({ kind: 'SUPPLIER', admins: [BIANCA, UGO] }, BIANCA.id)
    expect(two).toEqual({ admins: ['Ugo Test'], adminOn: 'profile' })
    expect(say('en', two)).toBe("You are an admin: you change your colleagues' access on Profile, under Portal users. For your own, ask Ugo Test or us.")
    expect(say('it', two)).toBe("Avete il ruolo di amministratore: l'accesso dei vostri colleghi lo cambiate voi, in «Profilo», sotto «Utenti del portale». Per il vostro, chiedete a Ugo Test o a noi.")
    for (const line of [say('en', alone), say('it', alone), say('en', two), say('it', two)]) expect(line).not.toContain('Bianca Brand')
  })

  it('anyone else reads who their admin is, in Italian without "lui" or "lei" (the admin may be anyone, or several)', () => {
    const buyer = accessAdminsOf({ kind: 'CUSTOMER', admins: [BIANCA, UGO] }, 'u-buyer')
    expect(buyer).toEqual({ admins: ['Bianca Brand', 'Ugo Test'], adminOn: null })
    expect(say('en', buyer)).toBe('Your admin: Bianca Brand, Ugo Test. Ask them to change your access.')
    expect(say('it', buyer)).toBe('Chiedete al vostro amministratore (Bianca Brand, Ugo Test) di cambiare il vostro accesso.')
    expect(say('it', accessAdminsOf(null, 'u-buyer'))).toBe('La vostra organizzazione non ha un amministratore nel portale: chiedete a noi di cambiare il vostro accesso.')
    // An office preview reads the organisation's admins (it is none of them).
    expect(accessAdminsOf({ kind: null, admins: [BIANCA] }, 'u-office')).toEqual({ admins: ['Bianca Brand'], adminOn: null })
  })
})

// An admin who came to a page their company has not got read "Ask your admin (Bianca Brand)", and was Bianca Brand.
describe('a closed page names who can open it', () => {
  const BIANCA = { id: 'u-bianca', displayName: 'Bianca Brand' }
  const UGO = { id: 'u-ugo', displayName: 'Ugo Test' }
  const at = (id: string, admins: { id: string; displayName: string }[] | null) => closedHere({ prefix: '/p/ALPHA', access: admins ? { admins } : null, me: { user: { id } } })

  it('an admin is sent to us, never to themself or to another admin: every admin has the same pages', () => {
    expect(at('u-bianca', [BIANCA])).toEqual({ homeHref: '/p/ALPHA', admins: [], us: true })
    expect(at('u-bianca', [BIANCA, UGO])).toEqual({ homeHref: '/p/ALPHA', admins: [], us: true })
  })

  it('everybody else reads their admins by name; nothing is said of nobody', () => {
    expect(at('u-buyer', [BIANCA, UGO])).toEqual({ homeHref: '/p/ALPHA', admins: ['Bianca Brand', 'Ugo Test'], us: false })
    expect(at('u-buyer', null)).toEqual({ homeHref: '/p/ALPHA', admins: [], us: false })
  })

  it('each closed page has the sentence for an admin, in both languages', () => {
    for (const namespace of ['portal-ordering', 'portal-orders', 'portal-returns', 'portal-documents', 'portal-supplier-orders', 'portal-samples'] as const) {
      expect(createTranslator('en', catalogueFor('en', namespace, 'outside'))('noAccess.askUs')).toBe('Your company does not have this page. If you need it, write to us in the chat.')
      expect(createTranslator('it', catalogueFor('it', namespace, 'outside'))('noAccess.askUs')).toBe('La vostra azienda non ha questa pagina. Se vi serve, scriveteci nella chat.')
    }
  })
})
