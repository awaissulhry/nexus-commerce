import { redirect } from 'next/navigation'

// The old page added currencies and left the VAT in. Insights has the one sum; old links go there.
export default function Page() {
  redirect('/insights/inventory')
}
