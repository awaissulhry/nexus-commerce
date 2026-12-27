import { FamilyClient } from './FamilyClient'

/** One family. Everything is read in the browser: the session cookie lives on the API's address. */
export default async function FamilyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <FamilyClient key={id} id={id} />
}
