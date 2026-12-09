// Everyday notes used to make the app look lived-in (Settings → Sample
// Notes). Each is placed `daysAgo` days back at `time` local time.
export const SAMPLE_NOTES = [
  { daysAgo: 0, time: '08:12', pinned: true, body: 'Groceries\nOat milk\nEggs\nSourdough\nLemons\nSpinach\nCoffee beans\nDish soap' },
  { daysAgo: 0, time: '13:47', body: 'Call dentist\nAsk about moving the appointment to next week, mornings are better' },
  { daysAgo: 1, time: '19:30', body: 'Gift ideas\nMum – that cookbook she mentioned, or a nice olive oil set\nSam – climbing chalk bag\nLeo – headphones?' },
  { daysAgo: 2, time: '22:05', body: 'Films to watch\nPast Lives\nThe Holdovers\nPerfect Days\nAnatomy of a Fall\nAftersun' },
  { daysAgo: 3, time: '07:40', pinned: true, body: 'Wifi\nNetwork: HomeHub-5G\nPassword: on the back of the router' },
  { daysAgo: 5, time: '18:20', body: 'Pasta sauce\n2 tins tomatoes\n1 onion, 3 garlic cloves\nOlive oil, salt, pinch of sugar\nSimmer 25 min, basil at the end' },
  { daysAgo: 6, time: '12:15', body: 'Weekend\nSaturday: market in the morning, lunch with Ana\nSunday: long walk, laundry, call Grandma' },
  { daysAgo: 11, time: '09:02', body: 'Books\nTomorrow, and Tomorrow, and Tomorrow\nKlara and the Sun\nThe Overstory\nPiranesi' },
  { daysAgo: 16, time: '16:44', body: 'Packing list\nPassport\nChargers + adapter\nSunglasses\nSwimsuit\nRain jacket\nBook for the plane' },
  { daysAgo: 23, time: '20:10', body: 'Gym\nMon – legs\nWed – upper body\nFri – run 5k\nStretch every day!!' },
  { daysAgo: 41, time: '11:30', body: 'Flat viewing questions\nIs heating included?\nHow old is the boiler\nDeposit amount\nCan we paint the bedroom' },
  { daysAgo: 58, time: '21:55', body: 'Quote\n“The best time to plant a tree was 20 years ago. The second best time is now.”' },
  { daysAgo: 77, time: '15:05', body: 'Car\nMOT due end of next month\nTyres at 3mm\nWiper blades' },
  { daysAgo: 104, time: '10:20', body: 'Birthday dinner\nBook table for 6, Friday 8pm\nAsk if they do a cake\nSplit bill app' },
  { daysAgo: 150, time: '17:35', body: 'Plants\nMonstera – water weekly\nSnake plant – every 2–3 weeks\nBasil – keep in the sun' },
];

/** Concrete timestamps for the samples relative to `now`. */
export function sampleNotes(now = Date.now()) {
  return SAMPLE_NOTES.map(s => {
    const d = new Date(now);
    d.setDate(d.getDate() - s.daysAgo);
    const [h, m] = s.time.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    let t = d.getTime();
    if (t > now) t = now - 60000 * (SAMPLE_NOTES.indexOf(s) + 1); // "today" samples never in the future
    return { body: s.body, pinned: !!s.pinned, createdAt: t, updatedAt: t };
  });
}
