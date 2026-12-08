import { keepIfFilled, RACE_REMINDERS } from './default-templates';
import { reminderTime } from './communication.service';

describe('runners\' messages', () => {
  it('are due at 8:00 where the race is, 7 and 1 days before its day', () => {
    // Sunday 6:00 in Kinshasa (UTC+1) is Sunday 5:00 UTC
    const start = new Date('2027-03-14T05:00:00Z');
    expect(reminderTime(start, 'Africa/Kinshasa', 7).toISOString()).toBe('2027-03-07T07:00:00.000Z');
    expect(reminderTime(start, 'Africa/Kinshasa', 1).toISOString()).toBe('2027-03-13T07:00:00.000Z');
    // The day is the race's own: 0:30 in Kinshasa is still the evening before in UTC
    expect(reminderTime(new Date('2027-03-13T23:30:00Z'), 'Africa/Kinshasa', 1).toISOString()).toBe('2027-03-13T07:00:00.000Z');
  });

  it('drop the parts without a value, nested ones too', () => {
    const html = '<a><!--if:pickupPlace-->P {{pickupPlace}}<!--if:pickupMapUrl-->M<!--/if:pickupMapUrl--><!--/if:pickupPlace--><!--if:bibNumber-->B<!--/if:bibNumber--></a>';
    expect(keepIfFilled(html, { pickupPlace: 'Salle', bibNumber: '' })).toBe('<a>P {{pickupPlace}}</a>');
    expect(keepIfFilled(html, { pickupPlace: 'Salle', pickupMapUrl: 'https://m', bibNumber: '12' })).toBe('<a>P {{pickupPlace}}MB</a>');
    expect(keepIfFilled(html, {})).toBe('<a></a>');
    // Both messages give the race, the bib and the pickup
    for (const t of Object.values(RACE_REMINDERS)) {
      for (const v of ['raceName', 'raceStart', 'bibNumber', 'pickupPlace', 'pickupHours', 'pickupMapUrl', 'runnerUrl', 'raceUrl']) expect(t.body).toContain(`{{${v}}}`);
    }
  });
});
