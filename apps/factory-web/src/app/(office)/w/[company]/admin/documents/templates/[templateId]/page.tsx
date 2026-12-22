import { redirect } from 'next/navigation'

/** The old address of a document template: how a paper looks, and the words it adds, are on How papers look now. */
export default async function Page({ params }: { params: Promise<{ company: string }> }) {
  const { company } = await params
  redirect(`/w/${encodeURIComponent(decodeURIComponent(company))}/admin/documents`)
}
