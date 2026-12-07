export type DeliveryRole = 'b2b' | 'b2c';
const INDIA = 'Asia/Kolkata';
const dateParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: INDIA, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const LABELS = {
  '08:00': '8 AM – 10 AM',
  '10:00': '10 AM – 12 PM',
  '12:00': '12 PM – 2 PM',
  '14:00': '2 PM – 4 PM',
  '16:00': '4 PM – 6 PM',
} as const;
const DAY_SLOTS = ['10:00', '12:00', '14:00', '16:00'] as const;
export const RETAIL_CLOSED = 'Retail orders are open daily from 9 AM to 9 PM IST.';
type Slot = { value: string; label: string };

function istParts(now: Date) {
  const parts = Object.fromEntries(dateParts.formatToParts(now).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: +parts.hour * 60 + +parts.minute };
}
function tomorrow(day: string) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function slot(day: string, start: keyof typeof LABELS, relative: string): Slot {
  return { value: day + ' | ' + LABELS[start], label: relative + ', ' + day + ' • ' + LABELS[start] };
}
export function availableDeliverySlots(role: DeliveryRole, now: Date): Slot[] {
  const { day, minutes } = istParts(now);
  if (role === 'b2c' && (minutes < 540 || minutes >= 1260)) return [];
  if (role === 'b2b' && minutes >= 1260) return [slot(tomorrow(day), '08:00', 'Tomorrow')];
  if (role === 'b2b' && minutes < 480) return [slot(day, '08:00', 'Today')];
  const result: Slot[] = role === 'b2c' ? [{ value: 'ASAP', label: 'ASAP (Within 60 Minutes)' }] : [];
  for (const hour of DAY_SLOTS) {
    if (+hour.slice(0, 2) * 60 > minutes) result.push(slot(day, hour, 'Today'));
  }
  if (role === 'b2b') result.push(slot(tomorrow(day), '08:00', 'Tomorrow'));
  return result;
}
export function deliverySelectionError(role: DeliveryRole, candidate: unknown, now: Date): string | null {
  const choices = availableDeliverySlots(role, now);
  if (!choices.length && role === 'b2c') return RETAIL_CLOSED;
  return choices.some(x => x.value === candidate) ? null : 'That delivery slot is no longer available. Please choose a current slot.';
}
