/** The list wizard closed on 29 December 2026. Its address leads to the page that does the job now (`products/_tabs/oldEditors.ts`), in the same business. */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'
import { wizardGoesTo, type OldSearch } from '../../_tabs/oldEditors'

export default async function OldListWizardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<OldSearch> }) {
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), wizardGoesTo((await params).id, await searchParams)))
}
