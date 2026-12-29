import type { ReactNode } from 'react'
import { MessagesShell } from './_shell/MessagesShell'

/** Every Messages page sits in one frame: the low band with the four pages, the counts, the live stream and the toasts. */
export default function MessagesLayout({ children }: { children: ReactNode }) {
  return <MessagesShell>{children}</MessagesShell>
}
