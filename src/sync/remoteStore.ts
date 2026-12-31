export interface RemoteItem { id: string; scope?: string; photoId?: string; md5: string; createdTime: string }
export interface Tag { scope?: string; photoId?: string; bundle?: string }
/** Almacén remoto mínimo que necesita el motor; Drive lo implementa y las pruebas lo simulan. */
export interface RemoteStore {
  list(): Promise<RemoteItem[]>;
  /** null si el archivo no existe o ya no hay acceso. */
  info(id: string): Promise<(RemoteItem & { owned: boolean; ownerName: string }) | null>;
  md5(id: string): Promise<string>;
  readText(id: string): Promise<string>;
  readBlob(id: string): Promise<Blob>;
  create(name: string, tag: Tag, body: Blob): Promise<RemoteItem>;
  update(id: string, name: string, body: Blob): Promise<RemoteItem>;
  trash(id: string): Promise<void>;
}
export class AuthExpired extends Error {
  name = 'AuthExpired';
  constructor() { super('La sesión de Google venció.'); }
}
