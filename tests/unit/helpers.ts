import type { Day, Leg, Place, Stop } from '../../src/domain/types';
const b = { updatedAt: 1, by: 't', tripId: 'T' };
export const place = (id: string, lat: number, lng: number, x: Partial<Place> = {}): Place => ({
  ...b, id, kind: 'place', name: id, categoryIds: [], lat, lng, address: '', city: '', state: '', country: '', countryCode: 'ar', description: '',
  openingHours: '', price: '', visitMinutes: null, website: '', notes: '', sources: {}, ...x });
export const day = (x: Partial<Day> = {}): Day => ({
  ...b, id: 'D', kind: 'day', itineraryId: 'I', order: 'a0', name: '', description: '', date: '2027-01-11', startPlaceId: null, endPlaceId: null, lodgingPlaceId: null, notes: '', ...x });
export const stop = (id: string, placeId: string | null, time: string, minutes: number | null, x: Partial<Stop> = {}): Stop => ({
  ...b, id, kind: 'stop', dayId: 'D', order: id, type: 'visit', placeId, title: '', time, minutes, mode: 'car', notes: '', ...x });
export const leg = (id: string, minutes: number, meters = 1000): Leg => ({
  ...b, id, kind: 'leg', mode: 'car', meters, seconds: minutes * 60, polyline: '', source: 'osrm', calculatedAt: 1 });
