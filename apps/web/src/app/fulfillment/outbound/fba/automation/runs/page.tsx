import RunLogClient from './RunLogClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** FBA automation › Run log (plan U12 PR 3; board F06): no FBA rule runs yet, so the log is empty and says why. */
export default function FbaRunLogPage() {
  return <RunLogClient />
}
