import type { Place } from '../domain/types';
import type { OpenCheck } from '../domain/schedule';

/** La biblioteca es pesada; se carga solo si algún lugar tiene horarios. */
export async function loadOpenCheck(): Promise<OpenCheck> {
  const { default: OpeningHours } = await import('opening_hours');
  const parse = (p: Place) => {
    try {
      return new OpeningHours(p.openingHours, { lat: p.lat, lon: p.lng, address: { country_code: p.countryCode, state: p.state } } as never, { locale: 'es' } as never);
    } catch { return null; }
  };
  return (place, date, start, end) => {
    const oh = parse(place);
    if (!oh) return 'unknown';
    const [y, m, d] = date.split('-').map(Number);
    const at = (min: number) => new Date(y, m - 1, d, 0, min);
    try {
      if (oh.getUnknown(at(start)) || oh.getUnknown(at(Math.max(start, end - 1)))) return 'unknown';
      if (!oh.getState(at(start))) return 'closed';
      return oh.getState(at(Math.max(start, end - 1))) ? 'open' : 'partial';
    } catch { return 'unknown'; }
  };
}
