/**
 * Messages › mail — who really sent this mail? Pure.
 *
 * The "From" of a mail is only a claim. The mail server that took the mail in writes what it could prove into
 * `Authentication-Results`: SPF (the sending machine may send for a domain) and DKIM (a domain signed it). A pass counts only
 * when it is for the SAME organisation as the "From": anybody can pass both checks for a domain of their own.
 *
 *   proven    the receiving server proved it
 *   failed    the receiving server looked, and it is not proven: the mail is a forgery, or not worth a guess
 *   unknown   no result of our own receiving server stands in the mail (another server's word is no proof)
 */
export type Proof = 'proven' | 'failed' | 'unknown'
export interface MailPerson { name: string | null; address: string; local: string; domain: string }

/** "Name <a@b.example>" or "a@b.example"; null = there is no whole address. */
export function personOf(value: string | null | undefined): MailPerson | null {
  const source = (value ?? '').replace(/[\r\n]+/g, ' ').trim()
  const angled = /^(.*)<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(source)
  const address = (angled?.[2] ?? (/^[^<>\s,;"]+@[^<>\s,;"]+$/.exec(source)?.[0] ?? '')).toLowerCase()
  const at = address.lastIndexOf('@')
  if (at < 1 || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(address.slice(at + 1))) return null
  const name = (angled?.[1] ?? '').trim().replace(/^"(.*)"$/s, '$1').replace(/\\(.)/g, '$1').trim()
  return { name: name || null, address, local: address.slice(0, at), domain: address.slice(at + 1) }
}

/** The organisation of a domain: "bounces.amazon.co.uk" → "amazon.co.uk". */
export function organisationOf(domain: string): string {
  const parts = domain.toLowerCase().replace(/\.$/, '').split('.')
  const two = parts.length > 2 && parts[parts.length - 1].length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'].includes(parts[parts.length - 2])
  return parts.slice(two ? -3 : -2).join('.')
}

/** Servers that take our mails in: the mail provider and the machines it runs on. */
const OUR_SERVER = /^(?:[a-z0-9-]+\.)*(?:amazonses\.com|amazonaws\.com|resend\.(?:com|dev|app))$/i

export function proofOf(results: readonly string[], fromDomain: string): Proof {
  const ours = results
    // Comments and quoted parts can carry words the sender chose ("(dkim=pass …)"): they are no results.
    .map((line) => line.slice(0, 5_000).replace(/"(?:[^"\\]|\\.)*"/g, ' ').replace(/\([^()]*\)/g, ' ').replace(/\([^()]*\)/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => OUR_SERVER.test(line.split(/[;\s]/)[0]))
  if (!ours.length) return 'unknown'
  const organisation = organisationOf(fromDomain)
  // A result stands alone, after a space or ";": inside another value ("envelope-from=dkim=pass…") it is a trick.
  const proves = (line: string) => line.split(/(?<=[\s;])(?=(?:spf|dkim|dmarc)=)/i).slice(1).some((part) => {
    const check = /^(spf|dkim|dmarc)=pass(?=[\s;]|$)/i.exec(part)?.[1].toLowerCase()
    if (!check) return false
    const field = check === 'dkim' ? /[\s;]header\.[id]=(?:\S*@)?([a-z0-9.-]+)(?=[\s;]|$)/i : check === 'dmarc' ? /[\s;]header\.from=([a-z0-9.-]+)(?=[\s;]|$)/i : /[\s;](?:smtp\.mailfrom|envelope-from)=(?:\S*@)?([a-z0-9.-]+)(?=[\s;]|$)/i
    const domain = field.exec(part)?.[1]
    return !!domain && organisationOf(domain) === organisation
  })
  // A sender can write such a line into the mail himself; then two stand there, and the true one does not prove it.
  return ours.every(proves) ? 'proven' : 'failed'
}
