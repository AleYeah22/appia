import {
  Amphora, Archive, ArchiveRestore, ArrowDown, ArrowUp, BedDouble, Bike, Binoculars, Building2, Calendar, Camera, Car, Castle, ChartNoAxesColumn, Check,
  ChevronDown, ChevronLeft, ChevronRight, Church, Clock, CloudAlert, CloudCheck, CloudOff, CloudUpload, Coffee, Columns3, Copy, Download, ExternalLink, Eye,
  EyeOff, Folder, FolderPlus, Footprints, Frame, GripVertical, HardDrive, House, Info, Landmark, Link, List, LocateFixed, LogIn, Map, MapPin, MapPinned,
  Monitor, Moon, Mountain, Navigation, Pencil, Plus, Printer, RefreshCw, Route, Satellite, Search, Settings, ShoppingBag, Smartphone, Star, Tags, Tent,
  Ticket, TrainFront, Trash2, TreePine, TriangleAlert, Undo2, Upload, Users, Utensils, Wallet, Waves, Wine, X,
} from 'lucide';
import { createElement } from 'react';

type Node = [string, Record<string, string | number | undefined>][];
const ICONS = {
  monument: Landmark, ruins: Amphora, museum: Frame, church: Church, building: Building2, city: MapPinned, mountain: Mountain, tree: TreePine,
  view: Binoculars, activity: Ticket, lunch: Utensils, dinner: Wine, bed: BedDouble, transport: TrainFront, pin: MapPin,
  castle: Castle, camera: Camera, star: Star, waves: Waves, coffee: Coffee, shop: ShoppingBag, tent: Tent,
  archive: Archive, unarchive: ArchiveRestore, down: ArrowDown, up: ArrowUp, bike: Bike, calendar: Calendar, car: Car, stats: ChartNoAxesColumn, check: Check,
  chevDown: ChevronDown, chevLeft: ChevronLeft, chevRight: ChevronRight, clock: Clock, cloudAlert: CloudAlert, cloudCheck: CloudCheck, cloudOff: CloudOff,
  cloudUp: CloudUpload, columns: Columns3, copy: Copy, download: Download, external: ExternalLink, eye: Eye, eyeOff: EyeOff, folder: Folder,
  folderPlus: FolderPlus, foot: Footprints, grip: GripVertical, drive: HardDrive, home: House, info: Info, link: Link, list: List, locate: LocateFixed,
  login: LogIn, map: Map, monitor: Monitor, moon: Moon, navigate: Navigation, edit: Pencil, plus: Plus, print: Printer, sync: RefreshCw, route: Route,
  satellite: Satellite, search: Search, settings: Settings, phone: Smartphone, tags: Tags, trash: Trash2, warn: TriangleAlert, undo: Undo2, upload: Upload,
  wallet: Wallet, close: X, users: Users,
} as unknown as Record<string, Node>;
export const CATEGORY_ICONS = ['monument', 'ruins', 'museum', 'church', 'building', 'castle', 'city', 'mountain', 'tree', 'waves', 'view', 'activity', 'camera', 'star', 'lunch', 'dinner', 'coffee', 'bed', 'tent', 'shop', 'transport', 'pin'];

const node = (name: string): Node => ICONS[name] ?? ICONS.pin;
export function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {node(name).map(([tag, attrs], i) => createElement(tag, { ...attrs, key: i }))}
    </svg>
  );
}
/** Para marcadores del mapa, que viven fuera de React. Los nombres salen de una lista fija. */
export function iconSvg(name: string): string {
  const inner = node(name).map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('');
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}
