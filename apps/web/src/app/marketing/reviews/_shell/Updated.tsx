/** "… · Updated 9 seconds ago" behind a page's sentence. The time grows while one reads: it breaks as a whole, and on a phone it has a line of its own, so the page below never jumps. */
import type { ReactNode } from 'react'
import { AsOf } from '@/design-system/components'
import s from './reviews-shell.module.css'

export const Updated = ({ at, word = 'Updated' }: { at: string | null; word?: string }): ReactNode => (
  <> <span className={s.updated}><span className={s.updatedDot}>· </span>{word} {at ? <AsOf at={at} kind="event" /> : '…'}</span></>
)
