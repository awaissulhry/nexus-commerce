'use client'

import { useId, type ReactElement, type ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { Checkbox } from '@nexus/ui/primitives'
import '../stop-answer.css'

/**
 * One stop with its own answer, where it stands: what stops (a title, a line under it) and at the right the person's yes — a tick with
 * its words ("Without it") — or another way to answer it (a field beside the tick; choices under the words). Open: the warning card with
 * the triangle; answered: a plain card with the green check. The "Do it anyway…" window draws its stops with it, and so does a window
 * that asks everything before the press.
 */
export interface StopAnswerProps {
  /** Answered: ticked, or its field filled. */
  readonly done: boolean
  readonly title?: ReactNode
  /** The line under the title (or the whole stop, in one sentence). */
  readonly words?: ReactNode
  /** The tick; absent: the stop is answered another way (`children`, `aside`). */
  readonly tick?: { readonly words: string; readonly checked: boolean; readonly onTick: (checked: boolean) => void; readonly disabled?: boolean }
  /** Left of the tick: the field that answers it instead ("Their number"). */
  readonly aside?: ReactNode
  /** Under the words: the choices that answer it (sizes to pick). */
  readonly children?: ReactNode
}

export function StopAnswer({ done, title, words, tick, aside, children }: StopAnswerProps): ReactElement {
  const id = useId()
  const action =
    tick || aside ? (
      <span className="fw-stop-answer">
        {aside}
        {tick ? <Checkbox label={tick.words} checked={tick.checked} disabled={tick.disabled} aria-describedby={id} onChange={(event) => tick.onTick(event.target.checked)} /> : null}
      </span>
    ) : undefined
  return (
    <Banner tone={done ? 'success' : 'warning'} title={title ? <span id={words ? undefined : id}>{title}</span> : undefined} action={action} className={done ? 'fw-stop' : 'fw-stop is-open'}>
      {words || children ? (
        <>
          {words ? <div id={id}>{words}</div> : null}
          {children ? <div className="fw-stop-choices">{children}</div> : null}
        </>
      ) : null}
    </Banner>
  )
}
