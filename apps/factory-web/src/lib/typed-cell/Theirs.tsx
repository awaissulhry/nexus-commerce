import { useT } from '../i18n/provider'
import { TYPED_NS } from './words'

/** Under a field of a page's own draft: somebody else changed it too, and to what. The person's own stands and counts when they save. */
export function Theirs({ now, className }: { readonly now: string; readonly className: string }) {
  const t = useT(TYPED_NS)
  return (
    <p className={className} role="status">
      {t('beside', { now })}
    </p>
  )
}
