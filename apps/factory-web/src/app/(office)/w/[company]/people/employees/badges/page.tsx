import { redirect } from 'next/navigation'

/**
 * The old sheet of badges (`?ids=` the staff records). It printed a card that opened the office page of a person and signed nobody in; a
 * badge that signs in is made when it is printed. So the old address opens People with those people ticked in "Print badges…".
 */
export default async function PeopleBadgeSheetPage({ params, searchParams }: { params: Promise<{ company: string }>; searchParams: Promise<{ ids?: string | string[] }> }) {
  const { company } = await params
  const { ids } = await searchParams
  const wanted = Array.isArray(ids) ? ids.join(',') : (ids ?? '')
  redirect(`/w/${encodeURIComponent(company)}/people/employees?print=${encodeURIComponent(wanted)}`)
}
