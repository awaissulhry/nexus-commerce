'use client'

/** What the parts of AI share: a read that failed says so, and never looks like "nothing there". */
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { Read } from '../../channels/_lib/api'

export function NotRead({ what, read }: { what: string; read: Pick<Read<unknown>, 'error' | 'reload' | 'data'> }) {
  if (!read.error) return null
  return <Banner tone={read.data ? 'warning' : 'danger'} title={read.data ? 'Could not read again' : `${what} could not be read`} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}{read.data ? ' You see what was read before.' : ''}</Banner>
}
