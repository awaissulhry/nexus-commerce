/**
 * The mark of a request in the hints of the live line ("record changed"). A page that made the request knows its number (`x-request-id` of the answer), so it
 * knows its own mark, and does not take its own save for somebody else's. It is no secret and no seal. To everybody else it says that two hints come from one
 * request, which their moment says already. Thousands of numbers fit one mark, and the right number alone opens nothing: who did it is asked of the history. What
 * is sent without a name has a number of its own, which no answer gives. The mark is short, and the number itself is not sent: nobody else needs it.
 */
export function actMark(requestId: string): string {
  // FNV-1a, twice with another start: 64 bits, the same in the browser and on the server, at once (the browser's own hashes are not there on a plain http address).
  let [a, b] = [0x811c9dc5, 0x9e3779b9]
  for (let at = 0; at < requestId.length; at += 1) {
    const code = requestId.charCodeAt(at)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x01000193) ^ (b >>> 15)
  }
  return [a, b].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('')
}
