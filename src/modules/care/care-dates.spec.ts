import {
  addDays,
  addMonths,
  daysBetween,
  firstVisitDue,
  nextVisitDue,
  termEndsOn,
  todayIn,
  visitIntervalMonths,
  warrantyEndsOn,
  warrantyState,
} from './care-dates.js';

describe('care dates', () => {
  it('adds months, keeping the day or using the last day of a short month', () => {
    expect(addMonths('2027-01-15', 1)).toBe('2027-02-15');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
    expect(addMonths('2027-03-10', -3)).toBe('2026-12-10');
    expect(addMonths('2027-06-01', 1200)).toBe('2127-06-01');
  });

  it('adds days and counts days between dates', () => {
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(daysBetween('2027-01-01', '2027-03-01')).toBe(59);
    expect(daysBetween('2027-03-01', '2027-01-01')).toBe(-59);
  });

  it('reads today in the company time zone', () => {
    const lateEvening = new Date('2027-01-02T03:30:00Z');

    expect(todayIn('America/Chicago', lateEvening)).toBe('2027-01-01');
    expect(todayIn('UTC', lateEvening)).toBe('2027-01-02');
  });

  it('ends a warranty the day before its anniversary, or not at all without months', () => {
    expect(warrantyEndsOn('2027-04-10', 24)).toBe('2029-04-09');
    expect(warrantyEndsOn('2027-04-10', 0)).toBeNull();
    expect(warrantyEndsOn('2027-04-10', null)).toBeNull();
  });

  it('says where a warranty stands', () => {
    expect(warrantyState(null, '2027-01-01', 30)).toEqual({ state: 'none', daysLeft: null });
    expect(warrantyState('2027-06-01', '2027-01-01', 30)).toEqual({
      state: 'active',
      daysLeft: 151,
    });
    expect(warrantyState('2027-01-20', '2027-01-01', 30).state).toBe('ending_soon');
    expect(warrantyState('2027-01-01', '2027-01-01', 30)).toEqual({
      state: 'ending_soon',
      daysLeft: 0,
    });
    expect(warrantyState('2026-12-31', '2027-01-01', 30).state).toBe('expired');
  });

  it('spaces maintenance visits evenly through the year', () => {
    expect(visitIntervalMonths(1)).toBe(12);
    expect(visitIntervalMonths(2)).toBe(6);
    expect(visitIntervalMonths(4)).toBe(3);
    expect(visitIntervalMonths(12)).toBe(1);
    expect(firstVisitDue('2027-03-15', 2)).toBe('2027-09-15');
  });

  it('keeps the cadence for an early visit and restarts it after a late one', () => {
    // Due in September, done in August: the next is still due in March.
    expect(nextVisitDue('2027-09-15', '2027-08-20', 2)).toBe('2028-03-15');
    // Done two months late: six months from when it was done.
    expect(nextVisitDue('2027-09-15', '2027-11-15', 2)).toBe('2028-05-15');
    // A visit with no due date counts from when it was done.
    expect(nextVisitDue(null, '2027-11-15', 1)).toBe('2028-11-15');
  });

  it('ends a term the day before it would start again', () => {
    expect(termEndsOn('2027-03-15', 12)).toBe('2028-03-14');
    expect(termEndsOn('2027-01-31', 1)).toBe('2027-02-27');
  });
});
