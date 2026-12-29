'use client'

import type { MouseEvent, ReactNode } from 'react'
import { ChevronLeft, Lock, MoreVertical, Search, ShoppingBag, X } from 'lucide-react'
import { Menu } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { usePanelPlace, usePickRows, withPickRows, type PanelPlace } from '../panel-place'
import { KeyText } from '../../../keys/keys'

/** The chat panel's catalogue (lib/chat-panel/door.ts CHAT_PANEL_NS; kept here so rt/ never imports the panel). */
const PANEL_NS = 'chat-panel'

/**
 * owr-s1-4 step 4.2 (design § 5d; prototype chat.js `chatConversation` :121-124, `headBtn` :118, css v2.css `.cd-head`, `.cd-headb`) —
 * the head of a chat in the panel: ONE row — back (ChevronLeft) · ONE button = the picture 40 + title + sub (it opens the chat info) ·
 * Search (the panel's `find`, both doors — owr-s1-14) · the thread's own tools (`tools`: the ⋮ on the office — owr-s1-13: Files and ⓘ are ⋮ rows;
 * none on the portal, owr-s1-11) · Open the order
 * (ShoppingBag, orders only) · close (X). Buttons 32 high. `line` (closed · done · offline) replaces the sub while it says one of those. Null outside the panel.
 */
export function PanelHead({ tools, line, lock = false }: { tools?: ReactNode; line?: ReactNode; lock?: boolean }) {
  const place = usePanelPlace()
  if (!place) return null
  return (
    <WithMessages namespaces={[PANEL_NS]}>
      <Head place={place} tools={tools} line={line} lock={lock} />
      {place.band /* session 5 N23: who is in a chat with the floor, and its banner */}
    </WithMessages>
  )
}

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

function Head({ place, tools, line, lock }: { place: PanelPlace; tools?: ReactNode; line?: ReactNode; lock: boolean }) {
  const t = useT(PANEL_NS)
  const form = place.door === 'portal' ? 'portal' : 'office'
  const block = (
    <>
      <span className="fw-cp-hpic">{place.picture}</span>
      <span className="fw-cp-ht">
        <span className="fw-cp-htitle">
          {place.title}
          {lock ? <Lock size={13} className="fw-cp-hlock" aria-hidden /> : null}
        </span>
        {line ? <span className="fw-cp-hsub is-line">{line}</span> : place.sub ? <span className="fw-cp-hsub">{place.sub}</span> : null}
      </span>
    </>
  )
  const openHref = place.openHref
  // owr-s5-3 (lead 68, A): the host's words and open icon when it gives them (the floor), else the panel's (office and portal as before).
  const backWords = place.words?.back ?? t(`${form}.back`)
  const searchWords = place.words?.search ?? t(`${form}.search`)
  const openWords = place.words?.open ?? t(`${form}.openOrder`)
  // Session 5 N23: in a chat with the floor "Close the chat" closes the conversation, so the × says what it closes: the panel.
  const closeWords = t(place.bridge && form === 'office' ? 'office.closePanel' : `${form}.close`)
  return (
    <div className={`fw-cp-head is-chat${place.band ? ' is-bridge' : ''}`} role="group" aria-label={place.title}>
      {place.onBack ? (
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={backWords} title={backWords} onClick={place.onBack}>
          <ChevronLeft size={18} aria-hidden />
        </Button>
      ) : null}
      {place.onInfo ? (
        <button type="button" className="fw-cp-headb" aria-label={`${t(`${form}.info`)}: ${place.title}`} title={t('head.infoTitle')} onClick={place.onInfo}>
          {block}
        </button>
      ) : (
        <div className="fw-cp-headb is-plain">{block}</div>
      )}
      {place.onFind ? (
        // owr-s1-14 (look r26; prototype chat.js:121, app.js:113): pressed while the chat's search shows; a second press goes back to the chat.
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={searchWords} title={searchWords} aria-pressed={place.finding === true} aria-keyshortcuts={place.door === 'office' ? '/' : undefined /* the office thread's "/" (RecordThread) */} onClick={(place.finding ? place.onBack : null) ?? place.onFind}>
          <Search size={18} aria-hidden />
        </Button>
      ) : null}
      {tools}
      {openHref ? (
        <Button asChild size="sm" variant="quiet" className="icon fw-cp-hbtn">
          <a
            href={openHref}
            aria-label={openWords}
            title={openWords}
            onClick={(event) => {
              if (!place.onNavigate || !isPlainClick(event)) return
              event.preventDefault()
              place.onNavigate(openHref)
            }}
          >
            {place.openIcon ?? <ShoppingBag size={18} aria-hidden />}
          </a>
        </Button>
      ) : null}
      {place.onClose ? (
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={closeWords} title={closeWords} onClick={place.onClose}>
          <X size={18} aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}

/** The panel's key lines for a head's ONE ⓘ (brief § Keyboard): the edge, double click, ⌘J (office), Esc. Words: `chat-panel`. */
export const PANEL_KEYS: ReadonlyArray<{ readonly glyph: string; readonly key: string; readonly office?: true }> = [
  { glyph: '← →', key: 'keys.edge' },
  { glyph: '2×', key: 'keys.edgeDouble' },
  { glyph: '⌘J', key: 'keys.toggle', office: true },
  { glyph: 'Esc', key: 'keys.close' },
]

/** The panel's key rows inside a head's ⓘ (a `<dl>` part, the head's own row look). */
export function PanelKeyRows({ door }: { door: 'office' | 'portal' | 'floor' }) {
  return (
    <WithMessages namespaces={[PANEL_NS]}>
      <KeyRows door={door} />
    </WithMessages>
  )
}

function KeyRows({ door }: { door: 'office' | 'portal' | 'floor' }) {
  const t = useT(PANEL_NS)
  if (door === 'floor') return null
  return (
    <>
      {PANEL_KEYS.filter((row) => door === 'office' || !row.office).map((row) => (
        <div key={row.key} className="fw-rth-keyrow">
          <dt>
            <kbd className="nds-kbd"><KeyText>{row.glyph}</KeyText></kbd>
          </dt>
          <dd>{t(row.key)}</dd>
        </div>
      ))}
    </>
  )
}

/**
 * owr-s1-4: the ⋮ of a head that has no tools of its own in the panel (a thread the reader may not read, a read-only view): the pick's
 * "Chat of" rows, so the person can still pick another thread. Nothing without a pick.
 */
export function PanelPickMenu() {
  return (
    <WithMessages namespaces={[PANEL_NS]}>
      <PickMenu />
    </WithMessages>
  )
}

function PickMenu() {
  const t = useT(PANEL_NS)
  const items = withPickRows(usePickRows(), [])
  if (items.length === 0) return null
  return <Menu align="right" label={<MoreVertical size={18} aria-hidden />} items={items} triggerProps={{ className: 'nds-btn sm quiet icon fw-cp-hbtn', 'aria-label': t('head.more') }} />
}
