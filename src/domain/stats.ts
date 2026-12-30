import type { Category, Day, Leg, Place, Stop } from './types';
import { norm } from './format';
import { buildSchedule } from './schedule';

export interface Totals { meters: number; driveSeconds: number; otherSeconds: number; transitSeconds: number; missing: number; pause: number }
export function dayTotals(day: Day, stops: Stop[], places: Map<string, Place>, legs: Map<string, Leg>): Totals {
  const s = buildSchedule(day, stops, places, legs);
  const t: Totals = { meters: 0, driveSeconds: 0, otherSeconds: 0, transitSeconds: 0, missing: 0, pause: 0 };
  for (const x of [...s.stops, s.closing]) {
    if (!x?.need) continue;
    t.pause += x.pause;
    if (!x.leg) { t.missing++; continue; }
    t.meters += x.leg.meters;
    if (x.leg.mode === 'car') t.driveSeconds += x.leg.seconds; else if (x.leg.mode === 'transit') t.transitSeconds += x.leg.seconds; else t.otherSeconds += x.leg.seconds;
  }
  return t;
}
export function sumTotals(list: Totals[]): Totals {
  return list.reduce((a, b) => ({
    meters: a.meters + b.meters, driveSeconds: a.driveSeconds + b.driveSeconds,
    otherSeconds: a.otherSeconds + b.otherSeconds, transitSeconds: a.transitSeconds + b.transitSeconds, missing: a.missing + b.missing, pause: a.pause + b.pause,
  }), { meters: 0, driveSeconds: 0, otherSeconds: 0, transitSeconds: 0, missing: 0, pause: 0 });
}
export function placeStats(places: Place[], categories: Map<string, Category>) {
  const has = (p: Place, g: string) => p.categoryIds.some((id) => categories.get(id)?.group === g);
  const names = new Map<string, string>();
  for (const n of places.map((p) => p.city)) if (n.trim()) names.set(norm(n.trim()), n.trim());
  const byCategory = [...categories.values()]
    .map((category) => ({ category, count: places.filter((p) => p.categoryIds.includes(category.id)).length }))
    .filter((x) => x.count).sort((a, b) => b.count - a.count);
  return {
    cities: [...names.values()].sort((a, b) => a.localeCompare(b, 'es')),
    attractions: places.filter((p) => has(p, 'attraction')).length,
    restaurants: places.filter((p) => has(p, 'food')).length,
    lodgings: places.filter((p) => has(p, 'lodging')).length,
    visited: places.filter((p) => p.visitedAt).length,
    byCategory,
  };
}
