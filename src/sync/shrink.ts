/** Reduce una foto para el archivo compartido, que se vuelve a subir entero con cada foto nueva. */
export async function shrink(blob: Blob): Promise<Blob> {
  if (blob.size < 200_000 || typeof document === 'undefined') return blob;
  const img = await createImageBitmap(blob).catch(() => null);
  if (!img) return blob;
  // Ya reducida: comprimirla otra vez solo la empeoraría.
  if (Math.max(img.width, img.height) <= 1100) { img.close(); return blob; }
  const k = 1100 / Math.max(img.width, img.height), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.72));
  return out && out.size < blob.size ? out : blob;
}
