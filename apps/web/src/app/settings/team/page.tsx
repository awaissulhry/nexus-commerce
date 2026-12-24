/**
 * Phase S4 — Settings › Team & Access console.
 * Thin server shell; the client component drives everything (users, roles,
 * invitations) against the /api/team + /api/auth/invitations endpoints.
 */
import { SettingsPage } from '../_shell/SettingsShell'
import TeamAccessClient from './TeamAccessClient'
import WorkspaceTeamClient from './WorkspaceTeamClient'

export const dynamic = 'force-dynamic'

export default function SettingsTeamPage() {
  return <SettingsPage title="Team and access" subtitle="Who works here, and what each person may see and change.">{process.env.NEXT_PUBLIC_WORKSPACES_ENABLED === '1' ? <WorkspaceTeamClient /> : <TeamAccessClient />}</SettingsPage>
}
