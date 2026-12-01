import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BRAND_ALPHA, BRAND_BETA } from '../testing/two-brands'
import { scanText } from '../testing/brand-scan'
import { everyCase, leftKeys, textOf } from './parts/testing'
import { THREAD_NAMESPACES } from './parts/ThreadMessages'
import { CATALOGUE } from '../i18n/messages'
import { designScreen } from './fixtures'
import { anchorOf, cardOf, closedBy, eventOf, feedForView, feedKinds, feedShowsChange, settleOutbox, walkScope, withOutbox, type OutboxItem, type ThreadApiChange, type ThreadApiMessage } from './model'

/** B-TH-212 — RecordThread v1: an API message becomes a card by its audience, the anchor, the J / K focus rule, the outbox and the draft. */

const message = (more: Partial<ThreadApiMessage>): ThreadApiMessage => ({ id: 'm1', direction: 'INBOUND', channel: 'EMAIL', author: { kind: 'PARTY', name: BRAND_ALPHA.contact.name }, authorHidden: false, forFloor: false, body: 'Hello', attachments: [], at: '2026-11-17T09:00:00.000Z', ...more })
const sources = { emails: new Map(), names: new Map([['u1', 'Alex Demo']]) }

describe('an API message becomes a card by its audience', () => {
  it('inbound → the customer’s, outbound → ours, an internal note → an Office note, a floor worker’s note → from the floor', () => {
    expect(cardOf(message({}), sources).kind).toBe('theirs')
    expect(cardOf(message({ direction: 'OUTBOUND', author: { kind: 'USER', name: 'Alex Demo' } }), sources).kind).toBe('ours')
    expect(cardOf(message({ direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', name: 'Bea' } }), sources).kind).toBe('note')
    expect(cardOf(message({ direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'WORKER', name: 'Ugo' }, authorHidden: true, forFloor: true }), sources)).toMatchObject({ kind: 'floor', author: null, authorHidden: true })
  })

  it('carries the mail’s state, the bounce task while it is open, the mentioned names and the files', () => {
    const emails = new Map([['m1', { messageId: 'm1', to: ['a@x.example'], subject: 'Re: SO', status: 'BOUNCED' as const }]])
    const deliveries = new Map([['m1', { messageId: 'm1', task: { id: 't1', status: 'OPEN' as const } }]])
    const card = cardOf(
      message({ direction: 'OUTBOUND', mentions: ['u1', 'gone'], attachments: [{ id: 'f1', originalName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10, status: 'AVAILABLE' }] }),
      { emails, deliveries, names: sources.names, taskHref: (id) => `/w/demo/home/tasks?open=${id}` },
    )
    expect(card.email).toEqual({ to: ['a@x.example'], subject: 'Re: SO', status: 'BOUNCED' })
    expect(card.bounceTask).toEqual({ href: '/w/demo/home/tasks?open=t1' })
    expect(card.mentions).toEqual(['Alex Demo', null])
    expect(card.files).toEqual([{ id: 'f1', name: 'a.pdf', sizeBytes: 10, contentType: 'application/pdf', status: 'AVAILABLE' }])
    // owr-s1-23: a voice note's kept length (the office's read) rides on its file; a file without one carries no key.
    const voice = cardOf(message({ direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', name: 'Bea' }, attachments: [{ id: 'v1', originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, status: 'AVAILABLE', seconds: 8 }] }), sources)
    expect(voice.files).toEqual([{ id: 'v1', name: 'voice.webm', sizeBytes: 2048, contentType: 'audio/webm', status: 'AVAILABLE', seconds: 8 }])
    expect(cardOf(message({ direction: 'OUTBOUND' }), { emails, deliveries: new Map([['m1', { messageId: 'm1', task: { id: 't1', status: 'DONE' as const } }]]), names: sources.names, taskHref: () => 'x' }).bounceTask).toBeNull()
  })
})

describe('the history’s steps', () => {
  const change = (more: Partial<ThreadApiChange>): ThreadApiChange => ({ kind: 'change', id: 'c1', at: '2026-11-12T15:00:00Z', action: 'sales.orders.update', actor: { audience: 'OFFICE', id: 'u1' }, actorHidden: false, status: null, fields: ['requestedDate'], before: { requestedDate: '2026-11-28' }, after: { requestedDate: '2026-12-01' }, ...more })
  it('a change becomes a quiet line with who and the values the API gave', () => {
    expect(eventOf(change({}), sources.names)).toEqual({ id: 'c1', at: '2026-11-12T15:00:00Z', who: 'Alex Demo', whoHidden: false, actorAudience: 'OFFICE', verb: 'update', action: 'sales.orders.update' /* op-fx1: F-OP-214 carries the whole action */, status: null, values: [{ field: 'requestedDate', before: '2026-11-28', after: '2026-12-01' }], fields: ['requestedDate'] })
    expect(eventOf(change({ before: undefined, after: undefined }), sources.names).values).toEqual([])
  })

  it('the thread’s own steps (a note, a mail, a file) are not repeated as lines', () => {
    expect(feedShowsChange({ action: 'threads.postNote' })).toBe(false)
    expect(feedShowsChange({ action: 'email.send' })).toBe(false)
    expect(feedShowsChange({ action: 'files.completeUpload' })).toBe(false)
    expect(feedShowsChange({ action: 'sales.orders.setStatus' })).toBe(true)
  })

  it('who closed the thread and when, from the newest close', () => {
    const entries = [change({ id: 'a', at: '2026-11-10T10:00:00Z', status: { from: 'OPEN', to: 'CLOSED' }, actor: { audience: 'OFFICE', id: 'x' } }), change({ id: 'b', at: '2026-11-12T10:00:00Z', status: { from: 'OPEN', to: 'CLOSED' } })]
    expect(closedBy(entries, sources.names)).toEqual({ by: 'Alex Demo', at: '2026-11-12T10:00:00Z' })
    expect(closedBy([], sources.names)).toEqual({ by: null, at: null })
  })
})

describe('the anchor and the keys', () => {
  it('?message=<id> names the message a link opens (thread-G03)', () => {
    expect(anchorOf('?tab=request&message=0190f0e2-4370-7000-8000-000000000001')).toBe('0190f0e2-4370-7000-8000-000000000001')
    expect(anchorOf(new URLSearchParams('message=m1'))).toBe('m1')
    expect(anchorOf('?message=<script>')).toBeNull()
    expect(anchorOf('')).toBeNull()
  })

  it('J / K walk messages only while the feed has the focus; records otherwise; nothing while typing', () => {
    expect(walkScope({ inFeed: true, inField: false })).toBe('messages')
    expect(walkScope({ inFeed: false, inField: false })).toBe('records')
    expect(walkScope({ inFeed: true, inField: true })).toBeNull()
  })
})

describe('the outbox: a live read never drops what the person sent', () => {
  const card = cardOf(message({ direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', name: 'Alex Demo' } }), sources)
  const sendingItem: OutboxItem = { key: 'local-1', card: { ...card, body: 'On its way' }, state: 'sending' }
  const failedItem: OutboxItem = { key: 'local-2', card: { ...card, body: 'Did not go' }, state: 'failed', reason: 'reason.network' }

  it('what is on its way or did not go shows after the server’s messages, with its state and its text', () => {
    const cards = withOutbox([card], [sendingItem, failedItem])
    expect(cards.map((item) => item.id)).toEqual(['m1', 'local-1', 'local-2'])
    expect(cards[1].outbox).toEqual({ state: 'sending' })
    expect(cards[2]).toMatchObject({ body: 'Did not go', outbox: { state: 'failed', reason: 'reason.network' } })
  })

  it('an item leaves once the server lists its message; the others stay', () => {
    const confirmed = { ...sendingItem, messageId: 'm9' }
    expect(withOutbox([card, { ...card, id: 'm9' }], [confirmed, failedItem]).map((item) => item.id)).toEqual(['m1', 'm9', 'local-2'])
    expect(settleOutbox([confirmed, failedItem], new Set(['m9']))).toEqual([failedItem])
  })
})

describe('SCR-006-thread, both languages', () => {
  const cases = everyCase(designScreen)
  it('every case draws, with no message key left on screen', () => {
    for (const [locale, id, html] of cases) expect(leftKeys(html, ['state', 'mode', 'mark', 'held', 'box', 'notice', 'pane', 'delivery', 'chip', 'tray', 'clip']), `${locale} ${id}`).toEqual([])
  })

  it('one column named by its record; no permission draws neither the feed nor the box', () => {
    const page = cases.find(([locale, id]) => locale === 'en' && id === 'full-page')?.[2] ?? ''
    expect(page).toContain(`aria-label="Thread of ${BRAND_ALPHA.numbers.request} · ${BRAND_ALPHA.tradeName}"`)
    expect(page).toContain('role="feed"')
    expect(page).toContain('data-mode="note"')
    const forbidden = cases.find(([locale, id]) => locale === 'en' && id === 'forbidden')?.[2] ?? ''
    expect(textOf(forbidden)).toContain('You cannot read this thread')
    expect(forbidden).not.toContain('fw-rt-composer')
  })

  it('the reading pane is the SplitPane with the thread in a named pane', () => {
    const pane = cases.find(([locale, id]) => locale === 'en' && id === 'reading-pane')?.[2] ?? ''
    expect(pane).toContain('class="fw-split is-open"')
    expect(pane).toContain('aria-label="Reading pane"')
  })

  it('the brand wall: Brand Beta’s copy shows nothing of Brand Alpha (B-TH-203)', () => {
    for (const [, id, html] of cases) {
      if (id !== 'brand-beta') continue
      expect(scanText(textOf(html), BRAND_ALPHA)).toEqual([])
      expect(textOf(html)).toContain(BRAND_BETA.tradeName)
    }
  })

  it('every record-thread catalogue exists in both languages', () => {
    for (const namespace of THREAD_NAMESPACES) for (const locale of ['it', 'en'] as const) expect(Object.keys(CATALOGUE[locale][namespace] ?? {}).length, `${locale} ${namespace}`).toBeGreaterThan(0)
  })

  it('the views fetch nothing and import no office or portal code (lib/record-thread stays a view, PR-15)', () => {
    const files = ['RecordThread.tsx', 'ThreadCase.tsx', 'parts/DockedStage.tsx', 'model.ts', 'card/view/MessageCard.tsx', 'card/view/MessageRow.tsx' /* pt-w1 W1.1 */, 'feed/view/Feed.tsx', 'feed/view/FeedShell.tsx', 'feed/use-feed-shell.ts' /* pt-w1 W1.3 */, 'jump.ts' /* pt-w1 W1.4 */, 'composer/view/Composer.tsx', 'composer/view/ComposerRow.tsx' /* pt-w1 W1.2 */, 'attachments/view/AttachmentTray.tsx', 'send-check/view/Recipients.tsx', 'send-check/view/SendCheckDialog.tsx']
    for (const file of files) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
      expect(source, file).not.toMatch(/from '[^']*(areas|portal|shell|record-panels|lib\/api|lib\/session)\//)
      expect(source, file).not.toMatch(/\bfetch\(/)
    }
  })
})

describe('B-TH-300 — the docked thread', () => {
  const card = (id: string, kind: 'theirs' | 'ours' | 'note' | 'floor') => ({ ...cardOf(message({ id }), sources), kind })
  const feed = { messages: [card('a', 'theirs'), card('b', 'note'), card('c', 'ours'), card('d', 'floor')], events: [eventOf({ kind: 'change', id: 'e', at: '2026-11-12T15:00:00Z', action: 'sales.orders.update', actor: { audience: 'OFFICE', id: null }, actorHidden: false, status: null, fields: [] }, sources.names)] }

  it('the Head’s View: with the customer, office notes, changes; All shows everything', () => {
    expect(feedForView(feed, 'all')).toBe(feed)
    expect(feedForView(feed, 'shared').messages.map((item) => item.id)).toEqual(['a', 'c'])
    expect(feedForView(feed, 'shared').events).toEqual([])
    expect(feedForView(feed, 'notes').messages.map((item) => item.id)).toEqual(['b', 'd'])
    expect(feedForView(feed, 'changes').messages).toEqual([])
    expect(feedForView(feed, 'changes').events).toHaveLength(1)
    expect(feedKinds(feed.messages)).toEqual({ hasShared: true, hasNotes: true })
    expect(feedKinds([card('x', 'note')])).toEqual({ hasShared: false, hasNotes: true })
  })

  const cases = everyCase(designScreen)
  const docked = (id: string) => cases.find(([locale, caseId]) => locale === 'en' && caseId === id)?.[2] ?? ''

  // tw- W2.1 (10-design §8; S7): ONE head row, then (with pins) the pinned bar, then the feed — the files line went (Files is an icon).
  it('ONE head row above the first message, its Files icon with the count; no files line (pictures 6–11)', () => {
    const html = docked('docked')
    const head = html.indexOf('class="fw-rth')
    const feedAt = html.indexOf('role="feed"')
    expect(head).toBeGreaterThan(-1)
    expect(feedAt).toBeGreaterThan(head)
    expect(html).not.toContain('fw-rtf-line')
    expect(html).not.toContain('fw-rt-top')
    expect(html).toMatch(/class="[^"]*fw-rth-files[^"]*" aria-label="Files \(\d+\)"/)
    expect(html).toContain('class="fw-rt-column is-docked"')
    expect(html).toContain('fw-rtm-replies')
  })

  it('R-ACT: the Head’s ⋮ is there at count 0 too (Activity’s tools never hide); key hints only in the ONE ⓘ (P8, PR-14)', () => {
    const html = docked('docked-no-files')
    expect(html).toContain('aria-label="Thread tools"')
    expect(html).toContain('aria-label="Files (0)"')
    expect(textOf(html)).not.toMatch(/Keyboard shortcuts|Press \?/)
    expect(html).not.toContain('fw-rtf-line')
    expect(html.match(/fw-rth-keys/g)?.length).toBe(1)
  })

  it('the brand wall: Brand Beta’s docked order shows nothing of Brand Alpha (B-TH-203)', () => {
    for (const [, id, html] of cases) {
      if (id !== 'docked-brand-beta') continue
      expect(scanText(textOf(html), BRAND_ALPHA)).toEqual([])
      expect(textOf(html)).toContain(BRAND_BETA.tradeName)
    }
  })
})

// ── F-OP-201 (order page plan N4; 11-dock §0.1, §1): the ONE card of a record's dock — slots.top, DockColumn, one band CSS ──────────
import { createElement } from 'react'
import { render } from './parts/testing'
import { RecordThread, type RecordThreadActions } from './RecordThread'
import { DockColumn } from './DockColumn'
import { useHeadPick } from './head/view/HeadPick'

describe('F-OP-201 / tw- W2.1 — the one card: the pick as the head’s title inside the column, DockColumn, the same band CSS', () => {
  const noop = () => undefined
  const actions: RecordThreadActions = { onDraft: noop, onSend: noop, onFiles: noop, onRemoveFile: noop, onRetryFile: noop, onShareFile: noop, onPicker: noop, onAddRecordFiles: noop, onLines: noop, onCheckBack: noop, onCheckRetry: noop, onOutside: noop, onConfirm: noop, onStay: noop, onDiscard: noop }
  const threadOfCase = (id: string) => designScreen.cases.find((item) => item.id === id)!.model.thread
  // A head that draws the pick as its title, as RecordThreadHead and All of's FeedHead do (useHeadPick).
  const PickHead = () => createElement('header', null, 'THE HEAD', createElement('b', null, useHeadPick()))
  const slots = { top: createElement('p', null, 'THE PICK'), head: createElement(PickHead) }

  it('slots.top is handed to the Head as its title, inside the column, before the feed; no band of its own', () => {
    const html = render(createElement(RecordThread, { model: threadOfCase('full-page'), actions, slots }))
    const column = html.indexOf('class="fw-rt-column is-docked"')
    expect(column).toBeGreaterThan(-1)
    expect(html).toContain('<header>THE HEAD<b><p>THE PICK</p></b></header>')
    expect(html.indexOf('THE HEAD')).toBeGreaterThan(column)
    expect(html.indexOf('role="feed"')).toBeGreaterThan(html.indexOf('THE PICK'))
    expect(html).not.toContain('fw-rt-top')
  })

  it('a forbidden thread keeps the pick as the title alone (the person can switch away); the Head and the box hide as before (P19)', () => {
    const html = render(createElement(RecordThread, { model: threadOfCase('forbidden'), actions, slots }))
    expect(html).toContain('<div class="fw-rth is-title-only"><div class="fw-rth-titleblock"><div class="fw-rth-title"><p>THE PICK</p></div></div></div>')
    expect(html).not.toContain('THE HEAD')
    expect(html).not.toContain('fw-rt-composer')
    expect(textOf(html)).toContain('You cannot read this thread')
  })

  it('no pick: the Head with the record’s own title, the column as before (a page without a pick: an invoice, a quote)', () => {
    const html = render(createElement(RecordThread, { model: threadOfCase('full-page'), actions, slots: { head: slots.head } }))
    expect(html).toContain('<header>THE HEAD<b></b></header>')
    expect(html).toContain('class="fw-rt-column is-docked"')
    const bare = render(createElement(RecordThread, { model: threadOfCase('full-page'), actions }))
    expect(bare).not.toContain('is-title-only')
    expect(bare).toContain('class="fw-rt-column"')
  })

  it('DockColumn draws the same card: section.fw-rt-column.is-docked, named, Head (with the pick as its title) → body → foot', () => {
    const html = render(createElement(DockColumn, { label: 'All of Brand Alpha · Read only', top: createElement('p', null, 'THE PICK'), head: createElement(PickHead), body: createElement('ol', null, 'THE LINES'), foot: createElement('span', null, 'THE FOOT') }))
    expect(html.startsWith('<section class="fw-rt-column is-docked" aria-label="All of Brand Alpha · Read only">')).toBe(true)
    const head = html.indexOf('<header>THE HEAD<b><p>THE PICK</p></b></header>')
    const body = html.indexOf('<div class="fw-rt-scroll"><ol>THE LINES</ol></div>')
    const foot = html.indexOf('<div class="fw-rt-foot"><span>THE FOOT</span></div>')
    expect(head).toBeGreaterThan(-1)
    expect(body).toBeGreaterThan(head)
    expect(foot).toBeGreaterThan(body)
    // A pick and no Head: the title alone. Nothing to pick, no foot: no empty band.
    expect(render(createElement(DockColumn, { label: 'x', top: createElement('p', null, 'THE PICK'), body: 'B' }))).toContain('<div class="fw-rth is-title-only"><div class="fw-rth-titleblock"><div class="fw-rth-title"><p>THE PICK</p></div></div></div>')
    const bare = render(createElement(DockColumn, { label: 'x', body: 'THE LINES' }))
    expect(bare).not.toContain('fw-rth')
    expect(bare).not.toContain('fw-rt-foot')
    expect(bare).toContain('<div class="fw-rt-scroll">THE LINES</div>')
  })

  it('DockColumn is a view: it imports no office, portal, shell, panel, API or session code and fetches nothing', () => {
    const source = readFileSync(new URL('./DockColumn.tsx', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from '[^']*(areas|portal|shell|record-panels|lib\/api|lib\/session)\//)
    expect(source).not.toMatch(/from '\.\.\//)
    expect(source).not.toMatch(/\bfetch\(/)
  })

  it('one band CSS for both: record-thread.css holds .fw-rt-top / .fw-rt-scroll / .fw-rt-foot once, both parts draw them, tokens only', () => {
    const css = readFileSync(new URL('./record-thread.css', import.meta.url), 'utf8')
    // op-fx1: once at the top level (F-OP-217's narrow-card rules re-pad them inside @container fw-rtcol, indented: not a second copy).
    // tw- W2.1: the pick band (.fw-rt-top) went — the pick is the head's title.
    for (const band of ['fw-rt-scroll', 'fw-rt-foot']) expect(css.match(new RegExp(`^\\.${band} \\{`, 'gm'))?.length, band).toBe(1)
    expect(css).not.toContain('.fw-rt-top')
    expect(css).toMatch(/\.fw-rt-scroll \{[^}]*flex: 1 1 auto;[^}]*min-height: 0;[^}]*overflow-y: auto;[^}]*overscroll-behavior: contain;/)
    expect(css).toMatch(/\.fw-rt-foot \{[^}]*flex: none;[^}]*border-top: 1px solid var\(--nds-border-subtle\);/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    // The same container (fw-rtcol) for both: the card measures itself. tw- W1.4 (B12, D14): EVERY column is the container now (the
    // rule moved from .is-docked to .fw-rt-column, the same strictness), with the list's width L for the bubble's one width rule.
    expect(css).toMatch(/^\.fw-rt-column \{[^}]*--L: calc\(100cqi - 34px\);[^}]*container: fw-rtcol \/ inline-size;/m)
    expect(css).not.toMatch(/\.fw-rt-column\.is-docked \{/)
    const dock = readFileSync(new URL('./DockColumn.tsx', import.meta.url), 'utf8')
    expect(dock).toContain("import './record-thread.css'")
    // owr-s1-4 (4.2): in the chat panel the same card adds `is-panel`; outside it the card is the plain docked column, as before.
    expect(dock).toContain("className={place ? 'fw-rt-column is-docked is-panel' : 'fw-rt-column is-docked'}")
    for (const band of ['fw-rt-scroll', 'fw-rt-foot']) expect(dock).toContain(`className="${band}"`)
    expect(dock).toContain('<HeadPickProvider pick={top ?? null}>')
    // F-OP-304 (walk #12): the dock's scroller never shares a class with a message's words (.fw-rt-body, card.css: max-width 72ch).
    expect(css).not.toMatch(/^\s*\.fw-rt-body \{/m)
    expect(dock).not.toContain('className="fw-rt-body"')
    expect(readFileSync(new URL('./card/card.css', import.meta.url), 'utf8')).toMatch(/^\.fw-rt-body \{[^}]*max-width: 72ch;/m)
    expect(readFileSync(new URL('./RecordThread.tsx', import.meta.url), 'utf8')).not.toContain('fw-rt-top')
  })
})
// ── end F-OP-201

// ---- owr-s1-13 (look r17, r20, cv-C1; prototype v2.css:67 `.av{… border:1px solid var(--t-rule)}`): a person's tile wears its tone's ring --
describe('owr-s1-13: the tile’s tone is bg + fg + rule, as the design draws it', () => {
  it('every person tone sets its rule; the run tile and the exact sizes wear it as a 1 px ring, the size kept (border-box)', () => {
    const css = readFileSync(new URL('./parts/parts.css', import.meta.url), 'utf8')
    for (const tone of ['slate', 'purple', 'emerald', 'pink', 'orange', 'blue', 'cyan']) {
      expect(css, tone).toMatch(new RegExp(`\\.fw-rt-tone-${tone} \\{[^}]*--fw-rt-tone-rule: var\\(--nds-grid-tone-${tone}-rule\\);`))
    }
    expect(css).toMatch(/\.fw-rt-av\.is-run,\s*\.fw-rt-av\.is-px \{\s*box-sizing: border-box;\s*border: 1px solid var\(--fw-rt-tone-rule, var\(--nds-border\)\);\s*\}/)
  })
})

// ---- owr-s1-14 (look r10; prototype chat.js:49 `sysLine` "You added a line: …", :69 the pill `ic(m.evs ? 'history' : 'users')`, chatFeed) ----
describe('owr-s1-14 — the reader\'s own quiet line says "You"; in the panel the pill as the design and no record steps', () => {
  const quiet = (whoId: string | null): ThreadApiMessage => message({ direction: 'OUTBOUND', channel: 'APP', author: { kind: 'SYSTEM', name: null }, body: 'A line was added.', event: { whoId } })
  it('a quiet line the reader caused (its whoId) is theirs: the card says "You added a line"', () => {
    expect(cardOf(quiet('u-me'), { ...sources, me: 'u-me' }).mine).toBe(true)
    expect(cardOf(quiet('u-other'), { ...sources, me: 'u-me' }).mine).toBeUndefined()
    expect(cardOf(quiet(null), { ...sources, me: 'u-me' }).mine).toBeUndefined()
  })
  it('the office reads the actor\'s id (whoId) in the quiet event; the web parses it', () => {
    const api = readFileSync(new URL('../../areas/_shared/record-thread/api.ts', import.meta.url), 'utf8')
    expect(api).toContain('whoId: z.string().nullable().optional().catch(undefined)')
    const server = readFileSync(new URL('../../../../factory-api/src/platform/threads/threads.ts', import.meta.url), 'utf8')
    expect(server).toContain('whoId: actor /* owr-s1-14')
    expect(readFileSync(new URL('../../../../factory-api/src/platform/threads/contract.ts', import.meta.url), 'utf8')).toContain('whoId: id().nullable().optional(),')
  })
  it('in the panel: the quiet pill starts with its icon (people / history) and keeps its time on the same row; no record steps', () => {
    const card = readFileSync(new URL('./card/view/MessageCard.tsx', import.meta.url), 'utf8')
    expect(card).toContain("<Users size={12} className=\"fw-rt-sys-ic\" aria-hidden /> : <History size={12} className=\"fw-rt-sys-ic\" aria-hidden />")
    const css = readFileSync(new URL('./card/card.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-cp \.fw-rt-sys-line \{\s*flex-wrap: nowrap;\s*gap: 6px;\s*\}/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-sys \{\s*padding: 3px 12px;\s*border: 1px solid var\(--nds-border-subtle\);\s*border-radius: 8px;\s*font-size: 11\.5px;/)
    const thread = readFileSync(new URL('./RecordThread.tsx', import.meta.url), 'utf8')
    expect(thread).toContain('const panelFeed = useMemo(() => ({ ...model.feed, events: [] }), [model.feed])')
    expect(thread).toContain('model={place && model.feed.events.length > 0 ? panelFeed : model.feed}')
  })
})
