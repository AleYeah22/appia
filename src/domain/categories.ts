import type { Category, CategoryGroup } from './types';

const seed = (slug: string, name: string, color: string, icon: string, group: CategoryGroup, i: number): Category => ({
  // Id fijo y fecha 0: dos dispositivos nuevos no crean duplicados y cualquier edición prevalece.
  id: `cat-${slug}`, kind: 'category', name, color, icon, group, hidden: false,
  order: `a${String.fromCharCode(65 + i)}`, updatedAt: 0, by: 'seed',
});
export const DEFAULT_CATEGORIES: Category[] = ([
  ['monumentos', 'Monumentos históricos', '#8c4a2f', 'monument', 'attraction'],
  ['arqueologia', 'Yacimientos arqueológicos', '#a8620b', 'ruins', 'attraction'],
  ['museos', 'Museos', '#6b3fa0', 'museum', 'attraction'],
  ['religioso', 'Iglesias, catedrales y arquitectura religiosa', '#3f51a8', 'church', 'attraction'],
  ['edificios', 'Edificios y patrimonio arquitectónico', '#4d6272', 'building', 'attraction'],
  ['ciudades', 'Ciudades y pueblos', '#23323a', 'city', 'other'],
  ['paisajes', 'Paisajes naturales', '#2e7d4f', 'mountain', 'attraction'],
  ['parques', 'Parques nacionales y reservas', '#4a7a12', 'tree', 'attraction'],
  ['miradores', 'Miradores', '#0b7d8c', 'view', 'attraction'],
  ['actividades', 'Actividades y experiencias', '#c2367a', 'activity', 'attraction'],
  ['almuerzo', 'Restaurantes y lugares de almuerzo', '#d1480f', 'lunch', 'food'],
  ['cena', 'Restaurantes y lugares de cena', '#a3213b', 'dinner', 'food'],
  ['alojamiento', 'Alojamientos', '#1565b8', 'bed', 'lodging'],
  ['transporte', 'Aeropuertos, estaciones y terminales', '#5b5f66', 'transport', 'transport'],
  ['otros', 'Otros puntos de interés', '#76706a', 'pin', 'other'],
] as [string, string, string, string, CategoryGroup][]).map((a, i) => seed(...a, i));

/** Categoría sugerida a partir de las etiquetas de OpenStreetMap. */
export function guessCategory(key = '', value = ''): string {
  const kv = `${key}=${value}`;
  if (kv === 'historic=archaeological_site' || kv === 'historic=ruins') return 'cat-arqueologia';
  if (value === 'museum' || value === 'gallery') return 'cat-museos';
  if (value === 'place_of_worship' || ['church', 'cathedral', 'chapel', 'monastery', 'mosque', 'synagogue', 'temple'].includes(value)) return 'cat-religioso';
  if (key === 'historic') return 'cat-monumentos';
  if (value === 'viewpoint') return 'cat-miradores';
  if (['nature_reserve', 'national_park', 'protected_area', 'park'].includes(value)) return 'cat-parques';
  if (key === 'natural' || key === 'waterway' || key === 'water') return 'cat-paisajes';
  if (['restaurant', 'cafe', 'fast_food', 'food_court', 'bar', 'pub'].includes(value)) return 'cat-almuerzo';
  if (['hotel', 'hostel', 'guest_house', 'apartment', 'motel', 'camp_site', 'chalet', 'alpine_hut'].includes(value)) return 'cat-alojamiento';
  if (['aeroway', 'railway', 'public_transport'].includes(key) || ['bus_station', 'ferry_terminal'].includes(value)) return 'cat-transporte';
  if (key === 'place') return 'cat-ciudades';
  if (key === 'building') return 'cat-edificios';
  if (['theme_park', 'zoo', 'aquarium', 'attraction'].includes(value)) return 'cat-actividades';
  return 'cat-otros';
}
