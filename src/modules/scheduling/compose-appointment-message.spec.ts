import { chooseChannel } from './appointment-clients.js';
import { reminderDue } from './appointments.service.js';
import { composeAppointmentMessage, formatWhen } from './compose-appointment-message.js';

const base = {
  type: 'night_demo' as const,
  companyName: 'Glow Co',
  clientName: 'Pat Johnson',
  startsAt: new Date('2027-01-12T00:30:00Z'),
  timezone: 'America/Chicago',
  where: '12 Oak Lane, Austin, TX 78701',
  contactPhone: '(512) 555-0100',
};

describe('appointment messages', () => {
  it('shows the time in the company time zone', () => {
    expect(formatWhen(base.startsAt, 'America/Chicago')).toBe('Mon, Jan 11, 6:30 PM CST');
  });

  it('texts a short booking confirmation with how to change it', () => {
    const message = composeAppointmentMessage({ ...base, kind: 'booked', channel: 'sms' });

    expect(message.subject).toBeNull();
    expect(message.text).toBe(
      'Glow Co: Your night lighting demo is booked for Mon, Jan 11, 6:30 PM CST at 12 Oak Lane, Austin, TX 78701. To change it, reply or call (512) 555-0100.',
    );
  });

  it('emails a reminder with a subject and escaped html', () => {
    const message = composeAppointmentMessage({
      ...base,
      companyName: 'Glow & Co',
      kind: 'reminder',
      channel: 'email',
    });

    expect(message.subject).toBe('Reminder: your night lighting demo with Glow & Co');
    expect(message.text.startsWith('Hi Pat,')).toBe(true);
    expect(message.html).toContain('Glow &amp; Co');
  });

  it('leaves the address out of a cancellation and offers a new time', () => {
    const message = composeAppointmentMessage({
      ...base,
      kind: 'cancelled',
      channel: 'sms',
      contactPhone: null,
    });

    expect(message.text).toBe(
      'Glow Co: Your night lighting demo on Mon, Jan 11, 6:30 PM CST is cancelled. To book a new time, reply.',
    );
  });
});

describe('client channel', () => {
  it('texts by default and emails when the client prefers it', () => {
    expect(
      chooseChannel({ email: 'p@x.com', phone: '512-555-0100', preferredChannel: null }),
    ).toEqual({ channel: 'sms', recipient: '+15125550100' });
    expect(
      chooseChannel({ email: 'p@x.com', phone: '512-555-0100', preferredChannel: 'email' }),
    ).toEqual({ channel: 'email', recipient: 'p@x.com' });
  });

  it('falls back to email, or to nothing', () => {
    expect(chooseChannel({ email: 'p@x.com', phone: '12', preferredChannel: 'sms' })).toEqual({
      channel: 'email',
      recipient: 'p@x.com',
    });
    expect(chooseChannel({ email: null, phone: null, preferredChannel: null })).toBeNull();
  });
});

describe('reminder time', () => {
  const now = new Date('2027-01-10T12:00:00Z');

  it('is the start minus the reminder minutes', () => {
    expect(reminderDue(true, 1440, new Date('2027-01-12T00:30:00Z'), now)).toEqual(
      new Date('2027-01-11T00:30:00Z'),
    );
  });

  it('is skipped when the client is not told, there is no reminder, or it is already late', () => {
    expect(reminderDue(false, 1440, new Date('2027-01-12T00:30:00Z'), now)).toBeNull();
    expect(reminderDue(true, null, new Date('2027-01-12T00:30:00Z'), now)).toBeNull();
    expect(reminderDue(true, 1440, new Date('2027-01-10T18:00:00Z'), now)).toBeNull();
  });
});
