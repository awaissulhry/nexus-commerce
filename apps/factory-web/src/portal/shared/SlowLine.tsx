import type { ReactNode } from 'react'
import { Place } from '../../lib/stand-still/Place'

/** "Still loading…" comes after about a second: its line is there from the start, so nothing under it moves when the words come. */
export const SlowLine = ({ slow, children }: { readonly slow: boolean | undefined; readonly children: ReactNode }) => (slow ? <>{children}</> : <Place>{children}</Place>)
