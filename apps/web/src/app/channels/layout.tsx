import type { ReactNode } from 'react'
import { ChannelsFrame } from './_shell/ChannelsShell'

/** Channels, Activity and Field mapping stand in one frame: the low band with the three tabs, the accounts and the sign-in flow. */
export default function ChannelsLayout({ children }: { children: ReactNode }) {
  return <ChannelsFrame>{children}</ChannelsFrame>
}
