import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { addPlace, FakeDrive, mockServices, net, newTrip } from './mocks';
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ context }) => mockServices(context));

test('crear, asignar, calcular, avisar, reordenar y persistir', async ({ page }) => {
  await newTrip(page);
  await expect(page.locator('.day')).toHaveCount(3);
  await addPlace(page, 'Museo', 'Día 2');
  await addPlace(page, 'Pucará', 'Día 2');
  const day = page.locator('.day').nth(1);
  await expect(day.getByTestId('stop')).toHaveCount(2);
  await expect(day.locator('.leg')).toContainText('30 min · 12 km');
  await expect(page.locator('.marker')).toHaveCount(2);
  const set = async (i: number, time: string, min: string) => {
    await day.locator('.stop-main').nth(i).click();
    await page.getByLabel('Hora de inicio').fill(time);
    await page.getByLabel('Duración: horas').fill('0');
    await page.getByLabel('Duración: minutos').fill(min);
    await page.getByLabel('Duración: minutos').blur();
  };
  await set(0, '09:00', '60'); await set(1, '10:15', '45');
  await expect(day.locator('.notice.error')).toContainText('llegarías a las 10:30');
  // Reordenar arrastrando
  const grip = (await day.getByRole('button', { name: 'Mover Pucará de Tilcara' }).boundingBox())!;
  const top = (await day.locator('.stop').first().boundingBox())!;
  await page.mouse.move(grip.x + 8, grip.y + 10); await page.mouse.down();
  await page.mouse.move(grip.x + 10, top.y + 20, { steps: 8 }); await page.mouse.move(grip.x + 10, top.y + 8, { steps: 4 }); await page.mouse.up();
  await expect(day.locator('.stop-name strong').first()).toHaveText('Pucará de Tilcara');
  await page.reload();
  await expect(day.locator('.stop-name strong')).toHaveText(['Pucará de Tilcara', 'Museo Terry']);
  // Arrastrar a otro día y deshacer
  const g2 = (await day.getByRole('button', { name: 'Mover Pucará de Tilcara' }).boundingBox())!;
  const d1 = (await page.locator('.day').first().boundingBox())!;
  await page.mouse.move(g2.x + 8, g2.y + 10); await page.mouse.down();
  await page.mouse.move(d1.x + 60, d1.y + 60, { steps: 12 }); await page.mouse.up();
  await expect(page.locator('.day').first().getByTestId('stop')).toHaveCount(1);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(day.getByTestId('stop')).toHaveCount(2);
});

test('texto a medio escribir se guarda al cerrar el panel; borrar se deshace', async ({ page }) => {
  await newTrip(page);
  await addPlace(page, 'Pucará', 'Día 1');
  await page.getByLabel('Comentarios').fill('ver al atardecer');
  await page.getByRole('button', { name: 'Cerrar panel' }).click();
  await page.locator('.marker').click();
  await expect(page.getByLabel('Comentarios')).toHaveValue('ver al atardecer');
  await expect(page.locator('.place-icon')).toHaveCSS('background-color', 'rgb(168, 98, 11)');
  await page.getByRole('button', { name: 'Eliminar lugar' }).click();
  await expect(page.locator('.marker')).toHaveCount(0);
  await expect(page.getByTestId('stop')).toHaveCount(0);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.getByTestId('stop')).toHaveCount(1);
});

test('categorías, filtros, punto manual, columnas y resumen', async ({ page }) => {
  await newTrip(page);
  await addPlace(page, 'Pucará', 'Día 1'); await addPlace(page, 'Museo', 'Día 1');
  await page.getByRole('tab', { name: 'Categorías' }).click();
  await page.getByRole('button', { name: 'Ocultar Museos' }).click();
  await expect(page.locator('.marker')).toHaveCount(1);
  await page.getByRole('button', { name: 'Mostrar Museos' }).click();
  await page.getByRole('button', { name: 'Marcar punto' }).click();
  await page.locator('.map-el').click({ position: { x: 300, y: 500 } });
  await page.locator('#d-name').fill('Rincón secreto');
  await page.getByRole('button', { name: 'Agregar al viaje' }).click();
  await expect(page.locator('.marker')).toHaveCount(3);
  await page.getByRole('tab', { name: 'Resumen' }).click();
  await expect(page.locator('.facts')).toContainText('Atracciones2');
  await expect(page.locator('.facts')).toContainText('12 km');
  await page.getByRole('tab', { name: 'Días' }).click();
  await page.getByRole('button', { name: 'Ver días en columnas' }).click();
  await expect(page.locator('.board .day')).toHaveCount(3);
});

test('exportar, duplicar, papelera, importar e imprimir', async ({ page }) => {
  await newTrip(page, 'Norte ñandú');
  await addPlace(page, 'Pucará', 'Día 1');
  await page.getByRole('button', { name: 'Exportar e imprimir' }).click();
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /CSV/ }).click()]);
  expect(readFileSync(await csv.path(), 'utf8')).toContain('Pucará de Tilcara,Yacimientos arqueológicos');
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Copia completa/ }).click()]);
  await page.getByRole('button', { name: /Itinerario para imprimir/ }).click();
  await expect(page.locator('.print')).toContainText('Pucará de Tilcara');
  await page.goto('/');
  await page.getByRole('button', { name: 'Duplicar Norte ñandú' }).click();
  await expect(page.locator('.trip-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Eliminar Norte ñandú (copia)' }).click();
  await expect(page.locator('.trip-card')).toHaveCount(1);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Importar' }).click()]);
  await chooser.setFiles(await json.path());
  await expect(page.getByRole('heading', { name: 'Norte ñandú (importado)' })).toBeVisible();
  await page.getByRole('tab', { name: 'Papelera' }).click();
  await page.getByRole('button', { name: 'Recuperar' }).click();
  await page.getByRole('tab', { name: 'Activos' }).click();
  await expect(page.locator('.trip-card')).toHaveCount(3);
});

test('estados del indicador de sincronización', async ({ page, context }) => {
  const drive = new FakeDrive(); await drive.attach(context);
  await newTrip(page);
  const badge = page.getByTestId('sync');
  await expect(badge).toContainText('Solo en este dispositivo');
  await badge.click();
  drive.delay = 150;
  await page.getByRole('button', { name: 'Conectar Google Drive' }).click();
  await expect(badge).toContainText('Sincronizando…');
  await expect(badge).toContainText('Sincronizado hace un momento');
  drive.delay = 0;
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  expect([...drive.files.values()].map((f) => f.name)).toEqual(expect.arrayContaining(['Appia', 'biblioteca.json']));
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Agregar día' }).click();
  await expect(badge).toContainText('Sin conexión'); await expect(badge).toContainText('1 cambio sin subir');
  drive.down = true; await context.setOffline(false);
  await expect(badge).toContainText('No se pudo sincronizar'); await expect(badge).toContainText('lleno');
  drive.down = false; drive.expired = true;
  await badge.click(); await page.getByRole('button', { name: 'Reintentar' }).click();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(badge).toContainText('Reconectar con Google');
  drive.expired = false; await badge.click();
  await expect(badge).toContainText('Sincronizado');
  await page.reload();
  await expect(badge).toContainText('Reconectar con Google'); await expect(badge).toContainText('última vez hace');
});

test('dos dispositivos comparten el viaje; otra cuenta pide confirmación', async ({ page, context, browser }) => {
  const drive = new FakeDrive(); await drive.attach(context);
  await newTrip(page, 'Compartido'); await addPlace(page, 'Pucará', 'Día 2');
  const connect = async (p: typeof page) => { await p.getByTestId('sync').click(); await p.getByRole('button', { name: 'Conectar Google Drive' }).click(); await expect(p.getByTestId('sync')).toContainText('Sincronizado'); await p.getByRole('button', { name: 'Cerrar', exact: true }).click(); };
  await connect(page);
  const other = await browser.newContext({ baseURL: 'http://localhost:4179', viewport: { width: 1300, height: 800 }, serviceWorkers: 'block' });
  await mockServices(other); await drive.attach(other);
  const p2 = await other.newPage(); await p2.goto('/'); await connect(p2);
  await p2.getByRole('heading', { name: 'Compartido' }).click();
  await p2.locator('.marker').click();
  await p2.getByLabel('Comentarios').fill('desde el otro'); await p2.getByLabel('Comentarios').blur();
  await expect(p2.getByTestId('sync')).toContainText('1 cambio sin subir');
  await expect(p2.getByTestId('sync')).toContainText('Sincronizado', { timeout: 10000 });
  await page.getByTestId('sync').click(); await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(page.getByLabel('Comentarios')).toHaveValue('desde el otro');
  drive.user = 'u2';
  await p2.getByTestId('sync').click(); await p2.getByRole('button', { name: 'Desconectar' }).click(); await p2.getByRole('button', { name: 'Conectar Google Drive' }).click();
  await expect(p2.getByRole('heading', { name: '¿Cambiar de cuenta?' })).toBeVisible();
  await p2.getByRole('button', { name: 'Cancelar' }).click();
  await expect(p2.getByTestId('sync')).toContainText('Solo en este dispositivo');
  await other.close();
});

test('fechas en cadena, formato AM/PM y viajes dentro del viaje', async ({ page }) => {
  await newTrip(page, 'Otro'); await newTrip(page, 'Sin fechas', '', '');
  await page.getByRole('button', { name: 'Agregar día' }).click(); await page.getByRole('button', { name: 'Agregar día' }).click();
  await page.locator('.day-title').first().click();
  await page.getByLabel('Fecha').fill('2027-02-27');
  await page.getByRole('button', { name: 'Poner fechas' }).click();
  await expect(page.locator('.day-title small')).toHaveText([/27 feb/, /28 feb/, /1 mar/]);
  await addPlace(page, 'Museo', 'Día 1');
  await page.getByLabel('Duración: minutos').fill('90'); await page.getByLabel('Duración: minutos').blur();
  await expect(page.getByLabel('Duración: horas')).toHaveValue('1');
  await expect(page.getByLabel('Duración: minutos')).toHaveValue('30');
  await page.getByLabel('Hora de inicio').fill('2130'); await page.getByLabel('Hora de inicio').blur();
  await expect(page.locator('.stop .time')).toHaveText('21:30');
  await expect(page.locator('.stop-name small')).toContainText('1 h 30 min');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.getByText('AM y PM').click(); await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.stop .time')).toHaveText('9:30 PM');
  await page.locator('.stop-main').click();
  await page.getByRole('radio', { name: 'Almuerzo' }).click();
  await expect(page.locator('.stop-name small')).toContainText('Almuerzo');
  await page.getByRole('button', { name: /Hora de inicio: PM/ }).click();
  await expect(page.locator('.stop .time')).toHaveText('9:30 AM');
  await page.getByRole('tab', { name: 'Viajes' }).click();
  await page.locator('.side .list-row', { hasText: 'Otro' }).click();
  await expect(page.locator('.trip-name')).toContainText('Otro');
});

test('ruta con nodos, vista, tramo destacado y vuelta a la automática', async ({ page }) => {
  await newTrip(page);
  await addPlace(page, 'Salta', 'Día 1'); await addPlace(page, 'Pucará', 'Día 1');
  await page.getByRole('button', { name: 'Editar ruta' }).click();
  const leg = page.locator('.day .leg').first(), panel = page.locator('.detail');
  await expect(leg).toContainText('30 min');
  await page.waitForTimeout(900);
  const box = (await page.locator('.map-el').boundingBox())!;
  const tap = (dx: number, k: number) => page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height * k);
  await panel.getByRole('button', { name: 'Punto de paso' }).click();
  await tap(120, 0.5);
  await expect(leg).toContainText('40 min');
  await panel.getByRole('button', { name: 'Punto de paso', exact: true }).click();
  await panel.getByRole('button', { name: 'Vista para fotos' }).click();
  await tap(40, 0.7);
  await expect(leg).toContainText('50 min'); await expect(leg).toContainText('+10 min');
  await panel.getByRole('button', { name: 'Destacar un tramo' }).click();
  await tap(40, 0.7); await expect(panel).toContainText('Ahora toca donde termina');
  await tap(60, 0.4);
  await panel.getByText('Vista: parar a sacar fotos').click();
  await expect(leg).toContainText('+20 min');
  const node = page.locator('.marker.small[aria-label="Punto de paso"]'), at = (await node.boundingBox())!;
  const before = await page.locator('.day-foot a').getAttribute('href');
  await page.mouse.move(at.x + 13, at.y + 13); await page.mouse.down(); await page.mouse.move(at.x + 70, at.y + 20, { steps: 5 }); await page.mouse.up();
  await expect(page.locator('.day-foot a')).not.toHaveAttribute('href', before!);
  await page.reload();
  await expect(leg).toContainText('+20 min');
  await page.getByRole('button', { name: 'Editar ruta' }).click();
  await panel.getByRole('button', { name: 'Volver a la ruta automática' }).click();
  await expect(leg).toContainText('30 min');
});

test('fotos: sugerida con autor y pegada', async ({ page }) => {
  await newTrip(page); await addPlace(page, 'Pucará', 'Día 1');
  await expect(page.locator('.detail')).not.toContainText('Valoración');
  await page.getByRole('button', { name: 'Agregar foto Pucara' }).click();
  await expect(page.locator('.photos figcaption')).toHaveText('Ana, CC BY-SA 4.0');
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 20;
    const b = await new Promise<Blob>((ok) => c.toBlob((x) => ok(x!)));
    const d = new DataTransfer(); d.items.add(new File([b], 'x.png', { type: 'image/png' }));
    document.querySelector('.detail')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.photos figure')).toHaveCount(2);
});

test('transporte público: horarios, actualización en cadena y sin cobertura', async ({ page }) => {
  await newTrip(page);
  for (const q of ['Museo', 'Pucará', 'Salta']) await addPlace(page, q, 'Día 2');
  const day = page.locator('.day').nth(1), legs = day.locator('.leg');
  const open = (i: number) => day.locator('.stop-main').nth(i).click();
  await expect(legs).toHaveCount(2);
  for (const i of [1, 2]) { await open(i); await page.getByRole('radio', { name: 'En transporte público' }).click(); }
  await expect(legs.first()).toContainText('pon hora y duración a la actividad anterior');
  expect(net.transit).toHaveLength(0);
  await open(0);
  await page.getByLabel('Hora de inicio').fill('09:00'); await page.getByLabel('Duración: horas').fill('1'); await page.getByLabel('Duración: horas').blur();
  await expect(legs.first()).toContainText('40 min');
  await expect(legs.first().locator('summary')).toHaveText('10:10 · Bus 7');
  // Sin duración en la segunda parada no se sabe cuándo se sale de ella.
  await expect(legs.nth(1)).toContainText('pon hora y duración');
  await open(1); await page.getByLabel('Duración: minutos').fill('30'); await page.getByLabel('Duración: minutos').blur();
  await expect(legs.nth(1).locator('summary')).toHaveText('11:20 · Bus 7');
  await open(0);
  // 10:00 en Argentina son las 13:00 UTC.
  expect(net.transit[0].searchParams.get('time')).toBe('2027-01-12T13:00:00Z');
  await legs.first().locator('summary').click();
  await expect(legs.first().locator('.steps')).toContainText('10:10 Bus 7 hacia Centro: de Terminal a Plaza, llega 10:38');
  await expect(legs.first().getByRole('link', { name: 'Google Maps' })).toHaveAttribute('href', /travelmode=transit/);
  await expect(day.locator('.day-foot')).toContainText('1 h 20 min en transporte público');
  // Cambiar la hora no consulta solo; al actualizar, se corrige también el traslado siguiente.
  await page.getByLabel('Hora de inicio').fill('10:00'); await page.getByLabel('Hora de inicio').blur();
  await expect(legs.first()).toContainText('Se buscó para salir a las 10:00');
  expect(net.transit).toHaveLength(2);
  await legs.first().getByRole('button', { name: 'Actualizar' }).click();
  await expect(legs.nth(1).locator('summary')).toHaveText('12:20 · Bus 7');
  await expect(day.getByText('Se buscó para')).toHaveCount(0);
  expect(net.transit).toHaveLength(4);
  // Las herramientas de ruta no se aplican.
  await legs.first().getByRole('button', { name: 'Ver ruta' }).click();
  await expect(page.getByRole('button', { name: 'Punto de paso' })).toHaveCount(0);
  // Sin cobertura: mensaje claro, sin repetir la consulta al volver, y tiempo a mano.
  net.noTransit = true;
  await day.locator('.day-title').click();
  await page.getByLabel('Fecha').fill('2027-01-19'); await page.getByLabel('Fecha').blur();
  await expect(legs.first()).toContainText('No hay horarios publicados', { timeout: 15000 });
  const n = net.transit.length;
  await page.reload();
  await expect(legs.first()).toContainText('No hay horarios publicados');
  await legs.first().getByRole('button', { name: 'Ingresar a mano' }).click();
  await page.getByLabel('Tiempo: minutos').fill('25'); await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(legs.first()).toContainText('25 min (a mano)');
  expect(net.transit.length).toBeLessThanOrEqual(n + 2); // el segundo traslado recién ahora tiene hora
});

test('dos personas editan el mismo viaje a la vez', async ({ page, context, browser }) => {
  const drive = new FakeDrive(); await drive.attach(context, 'ana');
  await newTrip(page, 'Entre dos'); await addPlace(page, 'Pucará', 'Día 1');
  await page.getByRole('button', { name: 'Compartir viaje' }).click();
  await page.getByRole('button', { name: 'Conectar Google Drive' }).click();
  await page.getByLabel('Correo de Google de la otra persona').fill('beto@prueba.test');
  await page.getByRole('button', { name: 'Invitar a editar' }).click();
  await expect(page.getByText('Pueden editar')).toBeVisible();
  const url = await page.getByLabel('Enlace para las personas invitadas').inputValue();
  expect(drive.mails.at(-1)).toContain(url);
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();

  const other = await browser.newContext({ baseURL: 'http://localhost:4179', viewport: { width: 390, height: 800 }, serviceWorkers: 'block' });
  await mockServices(other); await drive.attach(other, 'beto');
  const p2 = await other.newPage(); await p2.goto(url);
  await p2.getByRole('button', { name: 'Conectar Google Drive' }).click();
  await p2.getByRole('button', { name: 'Abrir el viaje' }).click();
  await expect(p2.locator('.marker')).toHaveCount(1);
  expect(await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Los cambios llegan solos en ambos sentidos, sin tocar «Sincronizar».
  await addPlace(p2, 'Museo', 'Día 1');
  await expect(page.locator('.marker')).toHaveCount(2, { timeout: 15000 });
  await page.locator('.stop-main').first().click();
  await page.getByLabel('Comentarios').fill('llevar agua'); await page.getByLabel('Comentarios').blur();
  await p2.goto(p2.url().split('#')[0] + '#/'); await expect(p2.locator('.shared-tag')).toContainText('Compartido por Ana');
  await expect(p2.getByRole('button', { name: 'Eliminar Entre dos' })).toHaveCount(0);
  await p2.getByRole('heading', { name: 'Entre dos' }).click();
  await p2.getByRole('button', { name: 'Días', exact: true }).click(); await p2.locator('.stop-main').first().click();
  await expect(p2.getByLabel('Comentarios')).toHaveValue('llevar agua', { timeout: 15000 });
  // Al quitarle el acceso, conserva lo que tenía y se le avisa.
  await page.getByRole('button', { name: 'Compartir viaje' }).click();
  await page.getByRole('button', { name: 'Quitar a beto' }).click(); await page.getByRole('button', { name: 'Quitar', exact: true }).click();
  await expect(page.getByText('Pueden editar')).toHaveCount(0);
  await p2.getByRole('button', { name: 'Cerrar panel' }).click(); await p2.getByRole('button', { name: 'Días', exact: true }).click();
  await expect(p2.getByText('Ya no tienes acceso')).toBeVisible({ timeout: 15000 });
  await p2.getByRole('button', { name: 'Quitar de mis viajes' }).click(); await p2.getByRole('button', { name: 'Salir', exact: true }).click();
  await expect(p2.getByRole('heading', { name: 'Entre dos' })).toHaveCount(0);
  await expect(page.locator('.stop-main')).toHaveCount(2);
  await other.close();
});
