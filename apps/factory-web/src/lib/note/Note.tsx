import Link from 'next/link'
import type { ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import './note.css'

/**
 * owr-b-13 13.2 (look S4 K1) — the design's NOTE, one part for every office, portal and window page (prototype css/base.css:196-206
 * `.note`, css/v2.css:613 its corner, :762 `.note.ok`, :1348 `.note:has(.btn)`, :1367 its long words; the markup js/sheet.js:235 / :266
 * `<div class="note info">{icon}<div class="body"><span class="b">…</span> … {ghost button}</div></div>`): a tinted panel with a 1 px
 * border in its tone, the icon, ONE paragraph — the bold first sentence, the rest, then the door as a GHOST button inline after the words.
 * Not the DS Banner (a left bar, the bold line on its own, an outlined button). Tones are the design's four: info (the primary's soft step:
 * pale blue in the office, the portal's teal in the portal), warn, stop, ok. Static: no DS Modal, no state, no words of its own.
 */
export type NoteTone = 'info' | 'warn' | 'stop' | 'ok'

interface NoteDoorBase {
  /** The door's words, e.g. "Agreed prices 2027". */
  readonly label: string
  /** A lucide icon before the words (the design: 16 px, css/base.css:138). */
  readonly icon?: ReactNode
}

/** The door after the words: a link (`href`, a Next link) or an act (`onClick`). */
export type NoteDoor = (NoteDoorBase & { readonly href: string; readonly onClick?: never }) | (NoteDoorBase & { readonly onClick: () => void; readonly href?: never })

export interface NoteProps {
  readonly tone?: NoteTone
  /** A lucide icon (the design: 18 px, css/base.css:198), drawn as decoration. */
  readonly icon: ReactNode
  /** The bold first sentence of the paragraph (css/v2.css:35 `.b`, 600), followed by a space. */
  readonly lead?: ReactNode
  /** The rest of the paragraph. */
  readonly children?: ReactNode
  readonly door?: NoteDoor
  readonly className?: string
}

export function Note({ tone = 'info', icon, lead, children, door, className }: NoteProps): ReactNode {
  return (
    <div className={['fw-note', `is-${tone}`, door ? 'has-door' : '', className ?? ''].filter(Boolean).join(' ')} role="note">
      <span className="fw-note-ic" aria-hidden="true">
        {icon}
      </span>
      <div className="fw-note-body">
        {lead != null ? <span className="fw-note-lead">{lead}</span> : null}
        {lead != null && children != null ? ' ' : null}
        {children}
        {door ? ' ' : null}
        {door ? <NoteDoorButton door={door} /> : null}
      </div>
    </div>
  )
}

function NoteDoorButton({ door }: { door: NoteDoor }): ReactNode {
  const inner = (
    <>
      {door.icon ? (
        <span className="fw-note-door-ic" aria-hidden="true">
          {door.icon}
        </span>
      ) : null}
      <span>{door.label}</span>
    </>
  )
  if (door.href != null) {
    return (
      <Button asChild variant="ghost" className="fw-note-door">
        <Link href={door.href}>{inner}</Link>
      </Button>
    )
  }
  return (
    <Button variant="ghost" className="fw-note-door" onClick={door.onClick}>
      {inner}
    </Button>
  )
}
