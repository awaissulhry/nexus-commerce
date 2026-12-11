import DraftReviewClient from '../DraftReviewClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** FBA automation › Review draft (plan U12 PR 3; boards F05, F05p): a draft's lines, boxes and Send to Amazon. */
export default async function FbaDraftReviewPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params
  return <DraftReviewClient planId={planId} />
}
