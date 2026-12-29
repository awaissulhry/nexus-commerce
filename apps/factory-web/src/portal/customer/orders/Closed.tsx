import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { NotInAccess } from './view/parts'

/** The person's access has not got this page: it says so, and who can change it. */
export function Closed({ title }: { title: string }) {
  const frame = usePortalFrame()
  usePortalBand({ title })
  return <NotInAccess admins={(frame.access?.admins ?? []).map((admin) => admin.displayName)} homeHref={frame.prefix} />
}
