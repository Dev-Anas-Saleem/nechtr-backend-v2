import { eq } from 'drizzle-orm';

import { appointments, jobs } from '../src/database/schema/index.js';
import { AppointmentReminderScanner } from '../src/modules/scheduling/appointment-reminders.js';
import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  userId,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/** A whole hour this many days ahead, so tests never book in the past. */
function slot(daysAhead: number, hour = 0, lengthHours = 1): { startsAt: string; endsAt: string } {
  const start = new Date(Date.now() + daysAhead * DAY);

  start.setUTCHours(hour, 0, 0, 0);

  return {
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + lengthHours * HOUR).toISOString(),
  };
}

describe('scheduling', () => {
  let t: TestApp;
  let owner: TestUser;
  let headers: Record<string, string>;
  let companyId: string;
  let ownerId: string;
  let crew: TestUser;
  let crewId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    owner = newUser();
    companyId = await createCompany(t, owner, 'Glow Landscape Lighting');
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    ownerId = await userId(t, owner);
    crew = newUser();
    await addMember(t, companyId, crew, 'installer');
    crewId = await userId(t, crew);

    await t.http
      .patch('/v1/companies/current/settings')
      .set(headers)
      .send({ version: 0, contactPhone: '(512) 555-0100', timezone: 'America/Chicago' })
      .expect(200);
  });
  afterAll(() => t.close());

  async function newLead(name: string, phone = '(512) 555-0142'): Promise<string> {
    const res = await t.http
      .post('/v1/leads')
      .set(headers)
      .send({ name, phone, addressLine1: '12 Oak Lane', city: 'Austin', region: 'TX' })
      .expect(201);

    return res.body.id;
  }

  it('books a night demo for a lead, marks it booked and texts the homeowner', async () => {
    const leadId = await newLead('Pat Johnson');
    const sentBefore = t.sms.sent.length;
    const booked = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'night_demo', leadId, ...slot(3, 1) })
      .expect(201);

    expect(booked.body).toMatchObject({
      type: 'night_demo',
      status: 'scheduled',
      title: 'Night demo: Pat Johnson',
      assigneeIds: [ownerId],
      client: { name: 'Pat Johnson', phone: '(512) 555-0142' },
      where: '12 Oak Lane, Austin, TX',
      notifyClient: true,
      reminderMinutes: 1440,
    });
    expect(new Date(booked.body.reminderDueAt).getTime()).toBe(
      new Date(booked.body.startsAt).getTime() - DAY,
    );

    const lead = await t.http.get(`/v1/leads/${leadId}`).set(headers).expect(200);

    expect(lead.body.status).toBe('booked');

    const text = await waitFor(async () =>
      t.sms.sent.slice(sentBefore).find((m) => m.to === '+15125550142'),
    );

    expect(text.text).toMatch(
      /^Glow Landscape Lighting: Your night lighting demo is booked for .+ at 12 Oak Lane, Austin, TX\. To change it, reply or call \(512\) 555-0100\.$/,
    );

    const forLead = await t.http.get(`/v1/appointments?leadId=${leadId}`).set(headers).expect(200);

    expect(forLead.body.items.map((a: { id: string }) => a.id)).toEqual([booked.body.id]);
  });

  it('refuses to book a team member twice, unless told to', async () => {
    const first = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'consultation', title: 'Showroom', assigneeIds: [crewId], ...slot(5, 15, 2) })
      .expect(201);
    const overlapping = slot(5, 16);
    const clash = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'site_survey', assigneeIds: [ownerId, crewId], ...overlapping })
      .expect(409);

    expect(clash.body.code).toBe('schedule_conflict');
    expect(clash.body.conflicts).toEqual([
      expect.objectContaining({ userId: crewId, appointmentId: first.body.id }),
    ]);

    // Back to back is fine.
    await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'site_survey', assigneeIds: [crewId], ...slot(5, 17) })
      .expect(201);

    await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'site_survey', assigneeIds: [crewId], allowOverlap: true, ...overlapping })
      .expect(201);

    // Two bookings at the same moment: the advisory lock lets only one through.
    const race = slot(6, 15);
    const results = await Promise.all(
      [0, 1].map(() =>
        t.http
          .post('/v1/appointments')
          .set(headers)
          .send({ type: 'install', assigneeIds: [crewId], ...race }),
      ),
    );

    expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([201, 409]);

    const busy = await t.http
      .get(`/v1/schedule/busy?from=${slot(5).startsAt}&to=${slot(7).startsAt}&userIds=${crewId}`)
      .set(headers)
      .expect(200);

    expect(busy.body).toEqual([
      expect.objectContaining({ userId: crewId, busy: expect.any(Array) }),
    ]);
    expect(busy.body[0].busy).toHaveLength(4);
  });

  it('refuses members of other companies and impossible times', async () => {
    const stranger = newUser();
    const strangerId = await userId(t, stranger);
    const notMember = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'consultation', assigneeIds: [strangerId], ...slot(8) })
      .expect(422);

    expect(notMember.body.code).toBe('not_a_member');

    const { startsAt } = slot(8);
    const backwards = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'consultation', startsAt, endsAt: startsAt })
      .expect(422);

    expect(backwards.body.code).toBe('appointment_time_invalid');

    await t.http.get('/v1/appointments').set(headers).expect(400);
  });

  it('moves an appointment, tells the client and resets the reminder; cancelling tells them too', async () => {
    const customer = await t.http
      .post('/v1/customers')
      .set(headers)
      .send({
        name: 'Alex Rivera',
        email: 'alex@example.com',
        preferredChannel: 'email',
        property: { addressLine1: '400 Lake Dr', city: 'Austin' },
      })
      .expect(201);
    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Rivera', propertyId: customer.body.properties[0].id })
      .expect(201);
    const booked = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'consultation', projectId: project.body.id, ...slot(10, 15) })
      .expect(201);

    expect(booked.body).toMatchObject({
      propertyId: customer.body.properties[0].id,
      client: { name: 'Alex Rivera', customerId: customer.body.id },
    });

    await waitFor(async () =>
      t.email.sent.find((m) => m.to === 'alex@example.com' && m.subject?.startsWith('Booked')),
    );

    const moved = await t.http
      .patch(`/v1/appointments/${booked.body.id}`)
      .set(headers)
      .send({ version: 1, ...slot(11, 15) })
      .expect(200);

    expect(new Date(moved.body.reminderDueAt).getTime()).toBe(
      new Date(moved.body.startsAt).getTime() - DAY,
    );
    await waitFor(async () =>
      t.email.sent.find((m) => m.to === 'alex@example.com' && m.subject?.startsWith('New time')),
    );

    const cancelled = await t.http
      .post(`/v1/appointments/${booked.body.id}/cancel`)
      .set(headers)
      .send({ version: 2, reason: 'Client is travelling' })
      .expect(200);

    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Client is travelling',
    });
    await waitFor(async () =>
      t.email.sent.find((m) => m.to === 'alex@example.com' && m.subject?.startsWith('Cancelled')),
    );

    const edit = await t.http
      .patch(`/v1/appointments/${booked.body.id}`)
      .set(headers)
      .send({ version: 3, notes: 'x' })
      .expect(409);

    expect(edit.body.code).toBe('appointment_cancelled');
  });

  it('sends the reminder once when it is due, and not for a moved time', async () => {
    const leadId = await newLead('Jordan Lee', '(512) 555-0177');
    const booked = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'night_demo', leadId, reminderMinutes: 60, ...slot(2, 2) })
      .expect(201);
    const scanner = t.app.get(AppointmentReminderScanner);

    // Not due yet.
    expect((await scanner.scan()).queued).toBe(0);

    // Pretend the hour before has come.
    await t.db.system((tx) =>
      tx
        .update(appointments)
        .set({ reminderDueAt: new Date(Date.now() - 1000) })
        .where(eq(appointments.id, booked.body.id)),
    );

    expect(await scanner.scan()).toEqual({ queued: 1, tooLate: 0 });
    expect((await scanner.scan()).queued).toBe(0);

    const reminder = await waitFor(async () =>
      t.sms.sent.find((m) => m.to === '+15125550177' && m.text.includes('Reminder:')),
    );

    expect(reminder.text).toMatch(/Reminder: your night lighting demo is .+ at 12 Oak Lane/);

    const after = await t.http.get(`/v1/appointments/${booked.body.id}`).set(headers).expect(200);

    expect(after.body.reminderSentAt).toBeTruthy();

    // A new time gets a new reminder.
    const moved = await t.http
      .patch(`/v1/appointments/${booked.body.id}`)
      .set(headers)
      .send({ version: after.body.version, ...slot(4, 2) })
      .expect(200);

    expect(moved.body.reminderSentAt).toBeNull();
    expect(moved.body.reminderDueAt).toBeTruthy();

    const [job] = await t.db.system((tx) =>
      tx.select().from(jobs).where(eq(jobs.type, 'appointment.remind')),
    );

    expect(job?.status).toBe('succeeded');
  });

  it('moves a lead\u2019s appointments to the project when the lead is converted', async () => {
    const leadId = await newLead('Casey Park');
    const booked = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'consultation', leadId, notifyClient: false, ...slot(12, 15) })
      .expect(201);
    const converted = await t.http
      .post(`/v1/leads/${leadId}/convert`)
      .set(headers)
      .send({ version: 2 })
      .expect(200);
    const moved = await waitFor(async () => {
      const res = await t.http.get(`/v1/appointments/${booked.body.id}`).set(headers);

      return res.body.projectId ? res.body : undefined;
    });

    expect(moved).toMatchObject({
      projectId: converted.body.projectId,
      propertyId: converted.body.propertyId,
      client: { customerId: converted.body.customerId },
    });

    const forProject = await t.http
      .get(`/v1/appointments?projectId=${converted.body.projectId}`)
      .set(headers)
      .expect(200);

    expect(forProject.body.items).toHaveLength(1);
  });

  it('marks an appointment done, and lets installers see the calendar but not change it', async () => {
    const booked = await t.http
      .post('/v1/appointments')
      .set(headers)
      .send({ type: 'install', assigneeIds: [crewId], notifyClient: false, ...slot(20, 14, 6) })
      .expect(201);
    const crewHeaders = { ...crew.auth, 'X-Company-Id': companyId };

    await t.http.get(`/v1/appointments/${booked.body.id}`).set(crewHeaders).expect(200);
    await t.http
      .patch(`/v1/appointments/${booked.body.id}`)
      .set(crewHeaders)
      .send({ version: 1, status: 'completed' })
      .expect(403);

    const done = await t.http
      .patch(`/v1/appointments/${booked.body.id}`)
      .set(headers)
      .send({ version: 1, status: 'completed' })
      .expect(200);

    expect(done.body.status).toBe('completed');

    const busy = await t.http
      .get(`/v1/schedule/busy?from=${slot(20).startsAt}&to=${slot(21).startsAt}&userIds=${crewId}`)
      .set(headers)
      .expect(200);

    expect(busy.body[0].busy).toHaveLength(0);
  });

  it('gives each member a private calendar feed of their appointments', async () => {
    const crewHeaders = { ...crew.auth, 'X-Company-Id': companyId };
    const feed = await t.http.post('/v1/calendar-feed').set(crewHeaders).expect(201);
    const path = new URL(feed.body.url).pathname;

    expect(path).toMatch(/^\/v1\/public\/calendar\/[\w-]+\.ics$/);

    const ics = await t.http.get(path).expect(200);

    expect(ics.headers['content-type']).toMatch(/^text\/calendar/);
    expect(ics.text).toContain('BEGIN:VCALENDAR');
    expect(ics.text).toContain('X-WR-CALNAME:Glow Landscape Lighting (Nechtr)');
    expect(ics.text).toContain('SUMMARY:Showroom');
    // Only their own appointments.
    expect(ics.text).not.toContain('Pat Johnson');

    const status = await t.http.get('/v1/calendar-feed').set(crewHeaders).expect(200);

    expect(status.body).toMatchObject({ active: true });
    expect(status.body.lastUsedAt).toBeTruthy();

    // A new feed turns the old address off; deleting turns it off too.
    const second = await t.http.post('/v1/calendar-feed').set(crewHeaders).expect(201);

    await t.http.get(path).expect(404);
    await t.http.get(new URL(second.body.url).pathname).expect(200);
    await t.http.delete('/v1/calendar-feed').set(crewHeaders).expect(204);
    await t.http.get(new URL(second.body.url).pathname).expect(404);
    await t.http.get('/v1/public/calendar/not-a-real-token-at-all-0000.ics').expect(404);
  });
});
