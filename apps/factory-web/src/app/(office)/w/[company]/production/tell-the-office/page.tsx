import type { Metadata } from 'next'
import { NotBuiltYet } from '../../../../../../lib/not-built/NotBuiltYet'

export const metadata: Metadata = { title: 'Tell the office · Nexus Factory' }

/**
 * Production › Tell the office (owr- order workflow, the rest — base settle 7; areas/production/nav.ts, permission
 * production.floorSuggestions.view: the Owner and the production manager): the floor's ideas, problems and thanks, read in the
 * office. The design is silent on where the page sits (design helper D-2 draws it), so the base put it in Production › Floor
 * control, after Help calls. A DECLARED page — its route, its nav row and its place in the approved tree are placed by the base
 * (owr-b-2). owr-s5-5 (S5) replaces this file with the page (and moves the row if D-2's design says another place). Its address
 * joins OFFICE_PAGES at that land (shell/nav/office-nav.ts: DECLARED_PAGES → OFFICE_PAGES, one line, lead 68).
 */
export default function ProductionTellTheOfficePage() {
  return <NotBuiltYet />
}
