import { composeInviteEmail } from './compose-invite.js';

const input = {
  companyName: 'Glow <Lighting> & Co',
  inviterName: 'Sara',
  role: 'installer' as const,
  url: 'https://app.example/invite/abc.def',
  expiresAt: new Date('2027-01-05T03:00:00Z'),
  timezone: 'America/Chicago',
};

describe('team invite email', () => {
  it('says who invited them, to what, and until when in the company time zone', () => {
    const email = composeInviteEmail(input);

    expect(email.subject).toBe('Join Glow <Lighting> & Co on Nechtr');
    expect(email.text).toContain(
      'Sara invited you to join Glow <Lighting> & Co on Nechtr as an installer.',
    );
    expect(email.text).toContain('https://app.example/invite/abc.def');
    expect(email.text).toContain('January 4, 2027');
  });

  it('escapes names in the HTML', () => {
    const email = composeInviteEmail(input);

    expect(email.html).toContain('Glow &lt;Lighting&gt; &amp; Co');
    expect(email.html).not.toContain('<Lighting>');
  });

  it("leaves the inviter out when the inviter's name isn't known", () => {
    expect(composeInviteEmail({ ...input, inviterName: null }).text).toContain(
      "You're invited to join Glow <Lighting> & Co on Nechtr",
    );
  });
});
