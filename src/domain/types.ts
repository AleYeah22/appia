export type TravelMode = 'car' | 'foot' | 'bike' | 'transit';
export const TRAVEL_MODES: TravelMode[] = ['car', 'foot', 'bike', 'transit'];
export type StopKind = 'visit' | 'lunch' | 'dinner' | 'break' | 'transfer' | 'lodging' | 'other';
/** Origen de un dato: comprobado en una fuente, estimado, o anotado por la persona. */
export type Trust = 'verified' | 'estimated' | 'personal';
export type CategoryGroup = 'attraction' | 'food' | 'lodging' | 'transport' | 'other';

/** Punto por el que debe pasar la ruta. Una «vista» es además una parada para mirar o sacar fotos. */
export interface RouteNode { id: string; lat: number; lng: number; type: 'via' | 'view'; name: string; minutes: number }
/** Parte de la ruta resaltada entre dos puntos, con pausa opcional para fotos. */
export interface Highlight { id: string; name: string; a: { lat: number; lng: number }; b: { lat: number; lng: number }; view: boolean; minutes: number }
/** Solo vale mientras el traslado salga de `from`: al reordenar no se aplica a otro trayecto. */
export interface RoutePlan { from: string; nodes: RouteNode[]; highlights: Highlight[] }

export interface Base {
  id: string;
  updatedAt: number;
  /** Dispositivo que hizo el último cambio; desempata fechas idénticas. */
  by: string;
  deletedAt?: number;
}
export interface Folder extends Base { kind: 'folder'; name: string; parentId: string | null; order: string }
export interface Category extends Base {
  kind: 'category'; name: string; color: string; icon: string; hidden: boolean; order: string; group: CategoryGroup;
}
export interface Trip extends Base {
  kind: 'trip'; name: string; description: string; startDate: string; endDate: string;
  folderId: string | null; archived: boolean; currency: string;
}
interface InTrip extends Base { tripId: string }
export interface Place extends InTrip {
  kind: 'place'; name: string; categoryIds: string[]; lat: number; lng: number;
  address: string; city: string; state: string; country: string; countryCode: string;
  description: string; openingHours: string; price: string; visitMinutes: number | null;
  website: string; notes: string; visitedAt?: number;
  /** p. ej. "way/46595370" */
  osmId?: string; googlePlaceId?: string;
  sources: Partial<Record<PlaceField, { trust: Trust; source?: string }>>;
}
export type PlaceField = 'name' | 'address' | 'coords' | 'description' | 'openingHours' | 'price' | 'visitMinutes' | 'website';
export interface Itinerary extends InTrip { kind: 'itinerary'; name: string; order: string }
export interface Day extends InTrip {
  kind: 'day'; itineraryId: string; order: string; name: string; description: string; date: string;
  startPlaceId: string | null; endPlaceId: string | null; lodgingPlaceId: string | null; notes: string;
  /** Ruta elegida para el regreso al final del día. */
  closing?: RoutePlan;
}
export interface Stop extends InTrip {
  kind: 'stop'; dayId: string; order: string; type: StopKind; placeId: string | null; title: string;
  /** "HH:MM" o vacío si se deduce de la parada anterior. */
  time: string; minutes: number | null; mode: TravelMode; notes: string; visitedAt?: number;
  /** Ruta elegida para llegar a esta parada. */
  route?: RoutePlan;
}
/** Parte de un viaje en transporte público. Las horas son minutos del día en el lugar de salida. */
export interface TransitStep { mode: string; line: string; headsign: string; from: string; to: string; start: number; end: number }
export interface Transit {
  /** Hora pedida, de salida o de llegada, y fecha del horario consultado. */
  min: number; arrive: boolean; date: string;
  /** Minutos que se adelanta el reloj en el destino. */
  shift: number; steps: TransitStep[];
}
export interface Leg extends InTrip {
  kind: 'leg'; mode: TravelMode; meters: number; seconds: number; polyline: string;
  source: 'osrm' | 'transitous' | 'manual'; calculatedAt: number; transit?: Transit;
}
export interface Expense extends InTrip {
  kind: 'expense'; dayId: string | null; placeId: string | null; concept: string; amount: number; currency: string; date: string;
}
export interface Photo extends InTrip { kind: 'photo'; placeId: string; name: string; caption: string; source?: string }

/** Viaje compartido. Vive en la biblioteca de cada persona y apunta a los archivos de Drive del dueño. */
export interface TripLink extends Base { kind: 'link'; sharedId: string; fileId: string; photosId: string; owner: boolean; ownerName: string }

export type Entity = Folder | Category | Trip | Place | Itinerary | Day | Stop | Leg | Expense | Photo | TripLink;
export type Kind = Entity['kind'];
export type EntityOf<K extends Kind> = Extract<Entity, { kind: K }>;
export const KINDS: Kind[] = ['folder', 'category', 'trip', 'place', 'itinerary', 'day', 'stop', 'leg', 'expense', 'photo', 'link'];
export const LIBRARY_KINDS: Kind[] = ['folder', 'category', 'link'];
export const SCHEMA_VERSION = 1;
export const LIBRARY = 'library';

/** Archivo de Drive al que pertenece una entidad: la biblioteca o un viaje. */
export function scopeOf(e: Entity): string {
  if (e.kind === 'folder' || e.kind === 'category' || e.kind === 'link') return LIBRARY;
  return e.kind === 'trip' ? e.id : e.tripId;
}
