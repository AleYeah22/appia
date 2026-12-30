export interface RemoteItem { id: string; scope?: string; photoId?: string; md5: string; createdTime: string }
/** Almacén remoto mínimo que necesita el motor; Drive lo implementa y las pruebas lo simulan. */
export interface RemoteStore {
  list(): Promise<RemoteItem[]>;
  md5(id: string): Promise<string>;
  readText(id: string): Promise<string>;
  readBlob(id: string): Promise<Blob>;
  create(name: string, tag: { scope?: string; photoId?: string }, body: Blob): Promise<RemoteItem>;
  update(id: string, name: string, body: Blob): Promise<RemoteItem>;
  trash(id: string): Promise<void>;
}
export class AuthExpired extends Error {
  name = 'AuthExpired';
  constructor() { super('La sesión de Google venció.'); }
}
