import { DRIVE_FOLDER } from '../config';
import { AuthExpired, type RemoteItem, type RemoteStore, type Tag } from './remoteStore';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FIELDS = 'id,md5Checksum,createdTime,appProperties';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
interface DriveFile { id: string; md5Checksum?: string; createdTime: string; appProperties?: Record<string, string> }

export interface Member { id: string; email: string; name: string; owner: boolean }
class DriveError extends Error { constructor(text: string, readonly status: number, readonly denied = status === 404) { super(text); } }

const item = (f: DriveFile): RemoteItem =>
  ({ id: f.id, md5: f.md5Checksum ?? '', createdTime: f.createdTime, scope: f.appProperties?.scope, photoId: f.appProperties?.photoId });

export class DriveClient implements RemoteStore {
  private folder?: string;
  constructor(private token: () => string | null, private onExpired: () => void) {}

  private async call(url: string, init: RequestInit = {}, tries = 3): Promise<Response> {
    const t = this.token();
    if (!t) { this.onExpired(); throw new AuthExpired(); }
    const r = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${t}` } });
    if (r.ok) return r;
    if (r.status === 401) { this.onExpired(); throw new AuthExpired(); }
    const info = await r.json().catch(() => null);
    const reason: string = info?.error?.errors?.[0]?.reason ?? '';
    const retry = r.status === 429 || r.status >= 500 || /rateLimit/i.test(reason);
    if (retry && tries > 1) {
      await new Promise((ok) => setTimeout(ok, (4 - tries) * 1500 + Math.random() * 500));
      return this.call(url, init, tries - 1);
    }
    if (/storageQuota/i.test(reason)) throw new Error('Tu Google Drive está lleno.');
    if (reason === 'accessNotConfigured') throw new Error('La API de Google Drive no está activada en el proyecto de Google Cloud.');
    if (/insufficientFilePermissions|appNotAuthorizedToFile/.test(reason)) throw new DriveError('No tienes permiso para modificar este viaje. Pide al dueño que te invite de nuevo.', r.status, true);
    if (/invalidSharingRequest|sharingRateLimit|cannotShare/i.test(reason)) throw new DriveError('Google no pudo enviar la invitación. Revisa que el correo sea de una cuenta de Google.', r.status);
    throw new DriveError(`Google Drive respondió con un error (${r.status}).`, r.status);
  }
  private async query(q: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let page = '';
    do {
      const p = new URLSearchParams({ q, fields: `nextPageToken,files(${FIELDS})`, pageSize: '1000', orderBy: 'createdTime', ...(page && { pageToken: page }) });
      const j = await (await this.call(`${API}/files?${p}`)).json();
      out.push(...j.files);
      page = j.nextPageToken ?? '';
    } while (page);
    return out;
  }
  async user(): Promise<{ id: string; email: string }> {
    const j = await (await this.call(`${API}/about?fields=user(permissionId,emailAddress)`)).json();
    return { id: j.user.permissionId, email: j.user.emailAddress ?? '' };
  }
  async list(): Promise<RemoteItem[]> {
    return (await this.query("trashed=false and appProperties has { key='app' and value='appia' } and 'me' in owners")).map(item);
  }
  private async ensureFolder(name: string, tag: string, parent?: string): Promise<string> {
    const found = await this.query(`trashed=false and mimeType='${FOLDER_MIME}' and appProperties has { key='appiaFolder' and value='${tag}' }`);
    if (found[0]) return found[0].id;
    const r = await this.call(`${API}/files?fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, appProperties: { appiaFolder: tag }, ...(parent && { parents: [parent] }) }),
    });
    return (await r.json()).id;
  }
  private photos?: string;
  private send(url: string, method: string, meta: object, body: Blob) {
    const b = `adi${crypto.randomUUID()}`;
    const data = new Blob([
      `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${body.type}\r\n\r\n`, body, `\r\n--${b}--`,
    ]);
    return this.call(`${url}?uploadType=multipart&fields=${FIELDS}`, { method, headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: data });
  }
  async create(name: string, tag: Tag, body: Blob) {
    this.folder ??= await this.ensureFolder(DRIVE_FOLDER, 'root');
    if (tag.photoId) this.photos ??= await this.ensureFolder('fotos', 'photos', this.folder);
    const parents = [tag.photoId ? this.photos! : this.folder];
    return item(await (await this.send(`${UPLOAD}/files`, 'POST', { name, parents, appProperties: { app: 'appia', ...tag } }, body)).json());
  }
  async update(id: string, name: string, body: Blob) {
    return item(await (await this.send(`${UPLOAD}/files/${id}`, 'PATCH', { name }, body)).json());
  }
  async info(id: string) {
    try {
      const f = await (await this.call(`${API}/files/${id}?fields=${FIELDS},trashed,ownedByMe,owners(displayName)`)).json();
      return f.trashed ? null : { ...item(f), owned: !!f.ownedByMe, ownerName: (f.owners?.[0]?.displayName as string) ?? '' };
    } catch (e) {
      if (e instanceof DriveError && e.denied) return null; // un límite de consultas también da 403, y no es falta de acceso
      throw e;
    }
  }
  async members(id: string): Promise<Member[]> {
    const j = await (await this.call(`${API}/files/${id}/permissions?pageSize=100&fields=permissions(id,type,emailAddress,displayName,role)`)).json();
    return j.permissions.filter((p: { type: string }) => p.type === 'user').map((p: Record<string, string>) => ({ id: p.id, email: p.emailAddress ?? '', name: p.displayName ?? '', owner: p.role === 'owner' }));
  }
  /** Con `message`, Google envía la invitación por correo. */
  async invite(id: string, emailAddress: string, message?: string) {
    const p = new URLSearchParams({ fields: 'id', sendNotificationEmail: String(!!message), ...(message && { emailMessage: message }) });
    await this.call(`${API}/files/${id}/permissions?${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'user', role: 'writer', emailAddress }) });
  }
  async uninvite(id: string, permissionId: string) {
    try { await this.call(`${API}/files/${id}/permissions/${permissionId}`, { method: 'DELETE' }); } catch (e) { if (!(e instanceof DriveError && e.status === 404)) throw e; }
  }
  /** Solo el dueño puede invitar. */
  async lockSharing(id: string) {
    await this.call(`${API}/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"writersCanShare":false}' });
  }
  async md5(id: string) { return (await (await this.call(`${API}/files/${id}?fields=md5Checksum`)).json()).md5Checksum ?? ''; }
  async readText(id: string) { return (await this.call(`${API}/files/${id}?alt=media`)).text(); }
  async readBlob(id: string) { return (await this.call(`${API}/files/${id}?alt=media`)).blob(); }
  async trash(id: string) {
    await this.call(`${API}/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' });
  }
}
