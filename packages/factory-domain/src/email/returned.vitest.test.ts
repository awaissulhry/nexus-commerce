import { describe, expect, it } from 'vitest'
import { canLookForReturned, isOwnWriter, isReturnWriter, readReturnReport, RETURN_SERVICES, returnedMailId, returnedNote, returnedWhyOf, returnReasonOf } from './returned'

/** The report as Google writes it (made up: the names, the numbers and the addresses). */
const report = (address: string, status: string, diagnostic: string, action = 'failed') =>
  ['Reporting-MTA: dns; mail.example', 'Received-From-MTA: dns; orders@seed-a.example', 'Arrival-Date: Tue, 22 Dec 2026 10:00:00 -0800 (PST)', 'X-Original-Message-ID: <01a29fae-cb76-72b9-a5f5-4d7981ba163c@seed-a.example>', '', `Final-Recipient: rfc822; ${address}`, `Action: ${action}`, `Status: ${status}`, 'Remote-MTA: dns; mx.customer.example. (192.0.2.7, the server for the domain', ' customer.example.)', `Diagnostic-Code: smtp; ${diagnostic}`, 'Last-Attempt-Date: Tue, 22 Dec 2026 10:00:01 -0800 (PST)', ''].join('\r\n')

describe('the report of a mail that came back', () => {
  it('says which address and which code, and nothing else', () => {
    expect(readReturnReport(report('Nobody@Customer.example', '5.1.1', '550-5.1.1 The email account that you tried to reach does not exist. Please try'))).toEqual({
      failed: [{ address: 'nobody@customer.example', code: '5.1.1' }],
      later: 0,
    })
  })

  it('takes the other server’s own code when the report only says that something went wrong', () => {
    expect(readReturnReport(report('ada@customer.example', '5.0.0', '552 5.2.2 The mailbox is full')).failed).toEqual([{ address: 'ada@customer.example', code: '5.2.2' }])
    expect(readReturnReport(report('ada@customer.example', '4.0.0', 'The recipient server did not accept our requests to connect.')).failed).toEqual([{ address: 'ada@customer.example', code: '4.0.0' }])
  })

  it('counts "I try again" and never calls it "came back"; an address it did arrive at is not named', () => {
    expect(readReturnReport(report('ada@customer.example', '4.4.1', '421 Try later', 'delayed'))).toMatchObject({ failed: [], later: 1 })
    expect(readReturnReport(report('ada@customer.example', '2.0.0', 'ok', 'delivered'))).toMatchObject({ failed: [], later: 0 })
  })

  it('reads two addresses, and the one we wrote to when the mail was sent on', () => {
    const two = `${report('ada@customer.example', '5.1.1', 'x')}\r\nOriginal-Recipient: rfc822; bea@customer.example\r\nFinal-Recipient: rfc822; other@elsewhere.example\r\nAction: failed\r\nStatus: 5.7.1\r\n`
    expect(readReturnReport(two).failed).toEqual([
      { address: 'ada@customer.example', code: '5.1.1' },
      { address: 'bea@customer.example', code: '5.7.1' },
      { address: 'other@elsewhere.example', code: '5.7.1' },
    ])
  })

  it('makes nothing of words that are no report', () => {
    for (const text of ['', 'Dear all, the party is on Friday.\n\nAda', 'Action: failed', 'Final-Recipient: rfc822; not an address\nAction: failed\nStatus: 5.1.1']) expect(readReturnReport(text).failed, text).toEqual([])
  })
})

describe('why it came back', () => {
  it('a wrong address, a full mailbox, or refused', () => {
    expect(['5.1.1', '5.1.2', '5.1.10', '5.2.1', '5.4.4'].map(returnReasonOf)).toEqual(Array(5).fill('WRONG_ADDRESS'))
    expect(['5.2.2', '4.2.2'].map(returnReasonOf)).toEqual(['FULL', 'FULL'])
    // A policy, a size, a sender they do not like, a server that is away: the address is good.
    expect(['5.7.1', '5.3.4', '5.1.8', '5.1.0', '4.4.1', '5.0.0'].map(returnReasonOf)).toEqual(Array(6).fill('REFUSED'))
  })

  it('is read from what stands on the mail, also when a mail domain’s service wrote it', () => {
    expect(returnedWhyOf({ bounceKind: null, lastError: 'anything' })).toBeNull()
    expect(returnedWhyOf({ bounceKind: 'PERMANENT', lastError: returnedNote('5.1.1') })).toBe('WRONG_ADDRESS')
    expect(returnedWhyOf({ bounceKind: 'TRANSIENT', lastError: returnedNote('5.2.2') })).toBe('FULL')
    expect(returnedWhyOf({ bounceKind: 'PERMANENT', lastError: 'bounce Permanent/General' })).toBe('WRONG_ADDRESS')
    expect(returnedWhyOf({ bounceKind: 'TRANSIENT', lastError: 'bounce Transient/MailboxFull' })).toBe('FULL')
    expect(returnedWhyOf({ bounceKind: 'UNDETERMINED', lastError: null })).toBe('REFUSED')
  })
})

describe('the letter', () => {
  it('is written by a mail server, by its address and never by a name before it', () => {
    for (const from of ['Mail Delivery Subsystem <mailer-daemon@mail.example>', 'MAILER-DAEMON@mail.example', 'postmaster@customer.example']) expect(isReturnWriter(from), from).toBe(true)
    for (const from of ['"mailer-daemon" <ada@customer.example>', 'ada@customer.example', 'mailer-daemon.ada@customer.example', '', 'mailer-daemon']) expect(isReturnWriter(from), from).toBe(false)
  })

  it('is about ONE mail: the one inside, else the one it answers, else the last of the conversation', () => {
    const chain = 'References: <ours@seed-a.example>\r\n <by-hand@mail.example>\r\nSubject: <c3@seed-a.example>\r\n'
    expect(returnedMailId(chain, null)).toBe('<by-hand@mail.example>')
    expect(returnedMailId(`In-Reply-To: <by-hand@mail.example>\r\nReferences: <by-hand@mail.example> <ours@seed-a.example>\r\n`, null)).toBe('<by-hand@mail.example>')
    // What is inside decides alone, also when the head says something else.
    expect(returnedMailId('In-Reply-To: <ours@seed-a.example>\r\n', 'Message-ID: <by-hand@mail.example>\r\n')).toBe('<by-hand@mail.example>')
    expect(returnedMailId(chain, 'Message-ID: <new@mail.example>\r\nX-Google-Original-Message-ID: <ours@seed-a.example>\r\n')).toBe('<ours@seed-a.example>')
    expect([returnedMailId(chain, ''), returnedMailId('Subject: x\r\n', null)]).toEqual(['<by-hand@mail.example>', null])
  })

  it('is the mail service’s own only when its own check on top of the letter says so', () => {
    const own = RETURN_SERVICES.GMAIL!
    const GOOD = 'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>\r\nAuthentication-Results: mx.google.com;\r\n dkim=pass header.i=@googlemail.com;\r\n dmarc=pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=googlemail.com\r\n'
    expect(isOwnWriter(GOOD, own)).toBe(true)
    // Its long form, with everything Google also writes there.
    expect(isOwnWriter('From: "Mail Delivery Subsystem" <MAILER-DAEMON@GoogleMail.com>\r\nAuthentication-Results: mx.google.com;\r\n       dkim=pass header.i=@googlemail.com header.s=20230601 header.b="aB/c+1";\r\n       spf=pass (google.com: best guess record for domain of postmaster@mail-x.google.com designates 209.85.220.69 as permitted sender) smtp.helo=mail-x.google.com;\r\n       dmarc=pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=googlemail.com;\r\n       dara=neutral header.i=@seed-a.example\r\n', own)).toBe(true)
    for (const [why, head] of Object.entries({
      'another server': GOOD.replace('mailer-daemon@googlemail.com', 'mailer-daemon@customer.example'),
      'no check': 'From: <mailer-daemon@googlemail.com>\r\n',
      'the check failed': GOOD.replace('dmarc=pass', 'dmarc=fail'),
      'a check of another name': GOOD.replace('header.from=googlemail.com', 'header.from=customer.example'),
      'a check that came with the letter, under the real one': `From: <mailer-daemon@googlemail.com>\r\nAuthentication-Results: mx.google.com; dmarc=fail header.from=googlemail.com\r\nAuthentication-Results: mx.google.com; dmarc=pass header.from=googlemail.com\r\n`,
      'written by somebody else': GOOD.replace('mx.google.com;', 'mx.customer.example;'),
      'the pass inside a quoted address': `From: <mailer-daemon@googlemail.com>\r\nAuthentication-Results: mx.google.com; spf=none smtp.mailfrom="x; dmarc=pass header.from=googlemail.com; y"@customer.example; dmarc=fail header.from=googlemail.com\r\n`,
      'the pass inside a comment in a comment': 'From: <mailer-daemon@googlemail.com>\r\nAuthentication-Results: mx.google.com; spf=none (a (b) ; dmarc=pass header.from=googlemail.com ;) smtp.helo=x\r\n',
      'a quote that never ends': `${GOOD.trimEnd()} "\r\n`,
      'a hidden sign': `${GOOD.trimEnd()} \\(\r\n`,
      'two results': GOOD.replace(' dmarc=pass', ' dmarc=fail header.from=googlemail.com;\r\n dmarc=pass'),
      'two results, one written wide': GOOD.replace(' dmarc=pass', ' dmarc = fail header.from=googlemail.com;\r\n dmarc=pass'),
      'passed is not pass': GOOD.replace('dmarc=pass', 'dmarc=passed'),
      'only the beginning of the domain': GOOD.replace('header.from=googlemail.com', 'header.from=googlemail.com.customer.example'),
      'only the end of the word': GOOD.replace('header.from=googlemail.com', 'x-header.from=googlemail.com'),
      'two domains': GOOD.replace('header.from=googlemail.com', 'header.from=customer.example header.from=googlemail.com'),
      'a server whose name begins so': GOOD.replace('mx.google.com;', 'mx.google.com.customer.example;'),
      'a domain whose name ends so': GOOD.replace('mailer-daemon@googlemail.com', 'mailer-daemon@not-googlemail.com'),
      'the good address only in the name': GOOD.replace('Mail Delivery Subsystem <mailer-daemon@googlemail.com>', '"mailer-daemon@googlemail.com" <mailer-daemon@customer.example>'),
      'two addresses': GOOD.replace('<mailer-daemon@googlemail.com>', '<mailer-daemon@customer.example>, <mailer-daemon@googlemail.com>'),
      'two From lines': `From: <mailer-daemon@customer.example>\r\n${GOOD}`,
      'a person there': GOOD.replace('mailer-daemon@googlemail.com', 'ada@googlemail.com'),
    })) expect(isOwnWriter(head, own), why).toBe(false)
  })

  it('can be asked for where the key opens the reading door too', () => {
    expect([canLookForReturned('GMAIL'), canLookForReturned('OUTLOOK'), canLookForReturned('OTHER')]).toEqual([true, false, false])
  })
})
