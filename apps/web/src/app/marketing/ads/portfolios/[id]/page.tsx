/** The page of one portfolio (`campaigns/_one/OnePortfolio.tsx`). */
import { OnePortfolio } from '../../campaigns/_one/OnePortfolio'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <OnePortfolio id={id} />
}
