'use client'

/**
 * The frame of the Channels area: the shared area frame with the low band — title, the pages as tabs, the page's buttons. It
 * holds what the pages share: the accounts with their state (read again every 30 s and when somebody comes back), the number
 * beside "Channels", what this person may press, the sign-in flow and the bar "Done. Undo".
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { ToastProvider } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { usePathname } from '@/lib/workspaces/navigation'
import { AreaShell } from '../../fulfillment/_area/AreaShell'
import { SignInFlow } from '../_connect/SignInFlow'
import { useRead, type Read } from '../_lib/api'
import { CHANNELS_AREA } from '../_lib/channelsRoutes'
import type { DeskView, May } from '../_lib/types'
import './channels-frame.css'

const NOTHING: May = { send: false, fix: false, connect: false, manage: false, jobs: false, history: false, raw: false }
export const DESK_EVERY = 30_000
interface Shared { desk: Read<DeskView>; may: May }
const DeskContext = createContext<Shared | null>(null)
export function useDesk(): Shared {
  const shared = useContext(DeskContext)
  if (!shared) throw new Error('A Channels page stands inside ChannelsShell (channels/layout.tsx).')
  return shared
}

export function ChannelsShell({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  const desk = useRead<DeskView>(status === 'authed' ? '/channel-desk/accounts' : null, DESK_EVERY)
  const shared = useMemo<Shared>(() => ({ desk, may: desk.data?.may ?? NOTHING }), [desk])
  return (
    <ToastProvider duration={8000}>
      <DeskContext.Provider value={shared}>
        <SignInFlow onChanged={() => void desk.reload()} allowed={status === 'authed' && has('settings.integrations.manage')}>
          <AreaShell area={CHANNELS_AREA} counts={{ toSolve: desk.data?.toSolve }}>{children}</AreaShell>
        </SignInFlow>
      </DeskContext.Provider>
    </ToastProvider>
  )
}

/** The presets of the listing wizard stand under this address, but they belong to Listings: they keep their own head. */
export function ChannelsFrame({ children }: { children: ReactNode }) {
  const path = withoutWorkspace(usePathname() ?? '')
  return path.startsWith('/channels/listing-presets') ? <>{children}</> : <ChannelsShell>{children}</ChannelsShell>
}
