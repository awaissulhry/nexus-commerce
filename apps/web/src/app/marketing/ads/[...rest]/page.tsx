import { notFound } from 'next/navigation'

/** An advertising address that no page has: "not found" is drawn inside the platform's frame, with its menu, not on an empty window. */
export default function Page(): never {
  notFound()
}
