import { composeDocumentMessage, toE164, type DocumentMessageInput } from './compose-message.js';

const INPUT: DocumentMessageInput = {
  channel: 'email',
  companyName: 'Glow <Lighting>',
  customerName: 'Pat Johnson',
  title: 'Lighting design: Johnson residence',
  url: 'https://links.example/abc.def',
  note: 'Great meeting you tonight!',
  expiresAt: new Date('2027-01-18T12:00:00Z'),
  timezone: 'America/Chicago',
};

describe('composeDocumentMessage', () => {
  it('writes an email with the note, the link and the expiry, and escapes the HTML', () => {
    const message = composeDocumentMessage(INPUT);

    expect(message.subject).toBe('Lighting design: Johnson residence from Glow <Lighting>');
    expect(message.text).toContain('Hi Pat,');
    expect(message.text).toContain('Great meeting you tonight!');
    expect(message.text).toContain('Open it here: https://links.example/abc.def');
    expect(message.text).toContain('until January 18, 2027');
    expect(message.html).toContain('Glow &lt;Lighting&gt;');
    expect(message.html).not.toContain('Glow <Lighting>');
  });

  it('writes a short text message', () => {
    const message = composeDocumentMessage({ ...INPUT, channel: 'sms', note: null });

    expect(message.subject).toBeNull();
    expect(message.html).toBeNull();
    expect(message.text).toBe(
      'Glow <Lighting>: "Lighting design: Johnson residence" is ready for you: https://links.example/abc.def',
    );
  });

  it('greets without a name when there is none', () => {
    expect(composeDocumentMessage({ ...INPUT, customerName: null }).text).toMatch(/^Hello,/);
  });
});

describe('toE164', () => {
  it.each([
    ['+1 (512) 555-0100', '+15125550100'],
    ['512-555-0100', '+15125550100'],
    ['1 512 555 0100', '+15125550100'],
    ['+44 20 7946 0958', '+442079460958'],
    ['555-0100', null],
    ['+0 123', null],
    ['call me', null],
  ])('%s → %s', (input, expected) => {
    expect(toE164(input)).toBe(expected);
  });
});
