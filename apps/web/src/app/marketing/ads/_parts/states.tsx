/** The same words on every page: it is being read, or it could not be read (which never means "all good"). */
import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import './parts.css'

export function NotRead({ what, onRetry, children }: { what: string; onRetry: () => void; children?: ReactNode }) {
  return (
    <Banner tone="danger" title={`${what} could not be read`} action={<Button size="sm" onClick={onRetry}><RefreshCw size={13} aria-hidden /> Try again</Button>}>
      {children ?? 'This does not mean that all is fine. Your ads go on as before. Nexus tries again every minute.'}
    </Banner>
  )
}

export function ReadingLines({ rows = 6, label }: { rows?: number; label: string }) {
  return (
    <div className="ads-card ads-skeleton" role="status" aria-label={`Reading ${label}`}>
      {Array.from({ length: rows }, (_, i) => <div key={i}><Skeleton width="34%" /><Skeleton width="22%" /><Skeleton width="12%" /><Skeleton width="18%" /></div>)}
    </div>
  )
}
