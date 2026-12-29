import { EmptyState } from '@/design-system/components/EmptyState'
import { Button } from '@/design-system/primitives'
import { AdsLink } from './_frame/AdsLink'
import { PARTS } from './_frame/menu'

export default function NotFound() {
  return (
    <EmptyState title="This page is not here" description="It moved, or the address has a mistake. The menu at the left has every page."
      action={<Button asChild variant="primary"><AdsLink href={PARTS[0]!.href}>To the overview</AdsLink></Button>} />
  )
}
