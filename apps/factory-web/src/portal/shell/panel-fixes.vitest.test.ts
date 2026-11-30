import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { render } from '../../lib/record-thread/parts/testing'
import { senderTone, tonesFor } from '../../lib/record-thread/parts/tones'
import type { PortalThreadMessage } from '../../lib/record-thread/partner/model'
import { designScreen as recordScreen } from '../customer/orders/record/fixtures'
import { designScreen } from './fixtures'
import { deleteCardTone, listToNewest } from './thread-model'

/**
 * owr-s1-10 (web A; the S1 look round's fixes, LF2/look/S1.md) — the portal's parts of the panel and phone fixes: the top bar's Chat
 * filled while the panel is open (item 4, both doors), the band's ⋯ on the band's line on a phone (item 10), the reader's language
 * kept for the gate (item 9), the thread at its newest message after Reply and after a send (item 5), the delete card's face in the
 * writer's colour (item 6). Through heavy.sh only.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const draw = (id: string, locale: 'it' | 'en' = 'en') => {
  const entry = designScreen.cases.find((item) => item.id === id)!
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
}
const drawRecord = (id: string) => render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === id)!.model }), 'en')
const phoneOf = (css: string) => css.slice(css.indexOf('@media (max-width: 719px)'))

describe('item 4 — the top bar\'s Chat is filled while the panel is open (prototype v2.css:490, `!important`: the mouse changes nothing)', () => {
  it('the portal: the primary fill (teal), its ink, also under the mouse', () => {
    const css = bare(read('./portal-shell.css'))
    expect(css).toContain(".fw-ptop-chat[aria-pressed='true'],\n.fw-ptop-chat[aria-pressed='true']:hover:not(:disabled) {\n  background: var(--nds-primary);\n  border-color: var(--nds-primary);\n  color: var(--nds-text-inverse);\n}")
  })
  it('the office: the same, its hover rule no longer wins over the pressed fill; dark words on the light blue in dark', () => {
    const css = bare(read('../../shell/office/office-shell.css'))
    expect(css).toContain(".fw-topbar .fw-topbar-chat[aria-pressed='true'],\n.fw-topbar .fw-topbar-chat[aria-pressed='true']:hover:not(:disabled) {\n  background: var(--nds-primary);\n  border-color: var(--nds-primary);\n  color: var(--nds-text-inverse);\n}")
  })
})

describe('r11 — the band\'s Chat is a plain white button as the design (chat.js:36 `chatBtn` = `.btn`), its words and count kept', () => {
  it('secondary, never tonal — also while the panel is open (the top bar\'s Chat is the one that fills)', () => {
    const order = drawRecord('overview')
    expect(order).toMatch(/<button[^>]*class="nds-btn sm fw-pband-thread"/)
    expect(order).not.toMatch(/class="nds-btn tonal[^"]*fw-pband-thread/)
    expect(read('./view/PortalShellView.tsx')).toContain('<Button size="sm" variant="secondary" className="fw-pband-thread" aria-label={bandChatWords.label')
  })
  // owr-s1-14 (look r11 r23; prototype base.css:131 `.btn`): the record frame's "Messages (n new)" and the band's People are plain too.
  it('the record frame\'s Messages and the band\'s People: secondary, never tonal', () => {
    const view = read('./view/PortalShellView.tsx')
    expect(view).toContain('<Button size="sm" variant="secondary" className="fw-pband-thread" aria-controls="messages"')
    expect(view).toContain('<Button size="sm" variant="secondary" className="fw-pband-people"')
    expect(view).not.toContain('variant="tonal"')
  })
})

describe('item 10 — on a phone the band\'s ⋯ stays on the band\'s line (S4\'s look K7)', () => {
  // The S4 pages of the look (A8, A11 Agreed prices; P7, P13 Prices — Bianca, Dario) set a band with a title only: its ⋯ ("Ask a
  // question") is the right side's only part, as the design case below (Returns & claims, a title only, the area's pages button).
  it('a band whose right side holds only its ⋯ says so; a band with buttons and no ⋯ does not', () => {
    expect(draw('po4-sub-sidebar')).toContain('class="fw-pband-actions is-more-only"')
    for (const page of ['../customer/prices/sheet/PricesPage.tsx', '../customer/prices/agreed/AgreedPricesPage.tsx']) expect(read(page)).toMatch(/usePortalBand\(\{ title: t\([^)]*\) \}\)/)
    const order = drawRecord('overview')
    expect(order).toContain('class="fw-pband-actions"')
    expect(order).not.toContain('is-more-only')
  })
  it('only the ⋯: the title and the ⋯ share the first line; with buttons: the ⋯ keeps the end of their first line', () => {
    const phone = phoneOf(bare(read('./portal-shell.css')))
    expect(phone).toContain('.fw-pband .nds-detailhdr-row:has(.fw-pband-actions.is-more-only) > .nds-detailhdr-title {\n    flex: 1 1 0;\n    align-self: center;\n  }')
    expect(phone).toContain('.fw-pband .nds-detailhdr-row:has(.fw-pband-actions.is-more-only) > .nds-detailhdr-right {\n    flex: 0 0 auto;\n    width: auto;\n  }')
    expect(phone).toContain('.fw-pband-actions:not(.is-more-only) > .fw-pmore {\n    position: absolute;\n    top: 0;\n    right: 0;')
    expect(phone).toContain('.fw-pband-actions:not(.is-more-only):has(> .fw-pmore) {\n    position: relative;\n    padding-right: calc(44px + var(--nds-space-8));')
  })
  it('the rule names every other part of the right side: the page\'s lead (S3\'s slot, untouched), Chat, Messages, People, a button that stays', () => {
    const view = read('./view/PortalShellView.tsx')
    expect(view).toContain('const moreOnly = showMore && !face?.lead && !bandChatWords && !(band.thread && threadWords) && !band.people && !(band.chat && chatPeople) && (actions.length === 0 || barred !== null)')
    expect(view.indexOf('const face = band.face ?? null')).toBeLessThan(view.indexOf('const moreOnly ='))
  })
})

describe('item 9 — the gate speaks the reader\'s language (lead 14: Bianca, en, got "Il portale non si apre…")', () => {
  it('the portal keeps the reader\'s language on this device; the gate reads it before the browser\'s language', () => {
    const shell = read('./PortalShell.tsx')
    expect(shell).toContain('if (readCookie(LOCALE_COOKIE) !== locale) writeCookie(LOCALE_COOKIE, locale)')
    const layout = read('../../app/(portal)/p/[party]/layout.tsx')
    expect(layout).toContain("const locale = load.kind === 'signed_in' ? localeOfPerson(load.me.user.locale) : await requestLocale()")
    expect(read('../../lib/i18n/server.ts')).toContain("cookie: jar.get(LOCALE_COOKIE)?.value, acceptLanguage: list.get('accept-language')")
  })
})

const message = (id: string, side: 'partner' | 'company', name: string | null, mine = false): PortalThreadMessage => ({ id, side, channel: 'portal', author: { name, mine }, body: id, at: '2026-11-30T10:00:00.000Z' })
const NAMES = { you: 'You', yourTeam: 'Your team', company: 'Seed Factory A' }

describe('item 6 — the delete card\'s face in the writer\'s colour (look r28: the design draws it, real drew grey)', () => {
  it('the bubble\'s colour: side + name, one colour per person inside the list', () => {
    const list = [message('a', 'company', 'Sam Sales'), message('b', 'partner', 'Bianca Brand', true), message('c', 'company', 'Dina Designer')]
    const tones = tonesFor(['company~Sam Sales', 'mine~You', 'company~Dina Designer'])
    expect(deleteCardTone(list, 'a', NAMES)).toBe(tones.get('company~Sam Sales'))
    expect(deleteCardTone(list, 'b', NAMES)).toBe(tones.get('mine~You'))
    expect(deleteCardTone(list, 'c', NAMES)).toBe(tones.get('company~Dina Designer'))
    expect(deleteCardTone(list, 'gone', NAMES)).toBe(senderTone(undefined))
  })
  it('both doors pass it: the portal thread and the office thread', () => {
    // owr-s1-14 (look cv-C1): + "The factory" for our writer the reader may not name (the same names as the thread's).
    expect(read('./thread/PortalThread.tsx')).toContain("tone: deleteCardTone(messages, toDelete.id, { you: partnerWords('you'), yourTeam: partnerWords('yourTeam'), company: frame.me.company.name, factory: partnerWords('factory') /* owr-s1-14 cv-C1 */ })")
    const office = read('../../areas/_shared/record-thread/use-message-delete.tsx')
    expect(office).toContain('const tones = useMemo(() => tonesFor(base.server.messages.map((one) => senderKeyOf(one.author, one.authorHidden))), [base.server.messages])')
    expect(office).toContain('excerptOf({ body: message.body, files: message.attachments }), tone }')
  })
})

describe('item 5 — after Reply and after a send the chat shows its newest message (look r6 phone)', () => {
  it('the list (the shared feed\'s scroller) goes to its end; no list: nothing', () => {
    const list = { scrollTop: 120, scrollHeight: 2400 }
    let asked = ''
    listToNewest({
      querySelector: (selector: string) => {
        asked = selector
        return list
      },
    })
    expect(asked).toBe('.fw-rt-feed')
    expect(list.scrollTop).toBe(2400)
    expect(() => listToNewest({ querySelector: () => null })).not.toThrow()
    expect(() => listToNewest(null)).not.toThrow()
  })
  it('the portal thread asks for it on Reply, after a sent message and after sent files or a voice note — once drawn', () => {
    const thread = read('./thread/PortalThread.tsx')
    expect(thread).toMatch(/useLayoutEffect\(\(\) => \{\s*if \(toNewest > 0\) listToNewest\(box\.current\)\s*\}, \[toNewest\]\)/)
    expect(thread).toMatch(/setReplyTo\(messageId\)\s*setFailed\(null\)\s*setToNewest\(\(n\) => n \+ 1\)/)
    expect(thread).toMatch(/await load\(\)\s*setToNewest\(\(n\) => n \+ 1\) \/\/ owr-s1-10 \(item 5\)\s*return true/)
    expect(thread).toMatch(/await sendPortalFiles\(frame\.api, type, id, uploads\)\s*await load\(\)\s*setToNewest\(\(n\) => n \+ 1\)/)
  })
})

// ---- owr-s1-14 (look r34; prototype v2.css:98 `.portal .band .acts .btn.primary{min-height:44px;font-size:15px;padding:0 20px}`) ---------------
describe('owr-s1-14 — the band\'s big primary is the design\'s 44 px button on a PC too; the legal foot stays (law)', () => {
  it('Invite a person (size lg) 44 px, 15 px words, 20 px sides', () => {
    expect(read('./portal-shell.css')).toMatch(/\.fw-pband-buttons \.nds-btn\.primary\.lg \{\s*min-height: 44px;\s*padding-block: 0;\s*padding-inline: 20px;\s*font-size: var\(--nds-font-size-md\);\s*\}/)
    expect(read('../customer/people/PeoplePage.tsx')).toContain("variant: 'primary', icon: <Plus size={16} aria-hidden />, onClick: people.openInvite, heldReason: people.inviteHeld, size: 'lg'")
  })
  it('kept, why: the company\'s legal block (c.c. art. 2250), the privacy notice and the terms under every portal page', () => {
    expect(read('./view/PortalShellView.tsx')).toContain('<footer className="fw-pfoot">')
  })
})
