# Appia

Planificador de viajes sobre el mapa. Se organiza en la computadora y se lleva en el celular, también sin internet.

**Abrir la aplicación:** https://aleyeah22.github.io/appia/

## Uso

1. **Crea un viaje** con sus fechas: se genera un día por fecha.
2. **Busca lugares** arriba del mapa, o usa *Marcar punto*. Elige categoría y día.
3. **Ordena los días** arrastrando las actividades. Toca una para fijar hora, duración y medio de transporte. Las horas con ≈ se calculan solas.
   En transporte público, los horarios se buscan según la fecha y la hora de salida. No todas las ciudades los publican: ahí queda el enlace a Google Maps y el tiempo a mano.
   *Editar ruta* permite agregar puntos de paso, vistas para fotos y tramos destacados tocando el mapa.
4. **Conecta Google Drive** desde el indicador de arriba y haz lo mismo en el celular con la misma cuenta.
5. **Para editarlo entre varias personas**, usa *Compartir viaje* e invita por correo. Cada una abre el enlace con su cuenta de Google y confirma los dos archivos del viaje, una sola vez.
6. **Durante el viaje**, abre *En viaje*. Antes de salir, usa *Preparar para usar sin internet*.

Para instalarla: en Android, menú de Chrome → *Instalar aplicación*; en iPhone, Safari → *Compartir* → *Agregar a inicio*.

El indicador siempre dice si los datos están sincronizados y hace cuánto. El permiso de Google dura cerca de una hora y no se conserva al cerrar la página: cuando aparezca *Reconectar con Google*, basta un toque. Mientras tanto todo queda guardado en el dispositivo.

## Configurar Google Drive (una sola vez, quien publica la página)

1. En [Google Cloud](https://console.cloud.google.com/), crea un proyecto y activa **Google Drive API**. No requiere facturación.
2. En **Google Auth Platform**, completa los datos de la aplicación, con público **Externo**.
3. En **Acceso a los datos**, agrega solo el permiso `.../auth/drive.file`.
4. En **Clientes**, crea uno de tipo **Aplicación web**. En *Orígenes autorizados de JavaScript* pon `https://USUARIO.github.io` (sin la ruta) y, para desarrollo, `http://localhost:5173`.
5. En **Público**, pulsa **Publicar aplicación**. Si queda en modo de prueba, solo entran las cuentas que agregues a mano.
6. Copia el *Client ID* en GitHub: **Settings → Secrets and variables → Actions → Variables**, con el nombre `VITE_GOOGLE_CLIENT_ID`. Vuelve a ejecutar el flujo *Publicar*.

El *Client ID* es público por diseño. No uses ni publiques el *Client secret*: no hace falta.

### Viajes compartidos

1. En el mismo proyecto, activa **Google Picker API**.
2. Crea una **clave de API** limitada a esa API y a los sitios `https://USUARIO.github.io/*`, `http://localhost:5173/*` y `https://docs.google.com/*`.
3. Cópiala en GitHub como variable `VITE_GOOGLE_API_KEY`, junto a la anterior. Es visible en la página: la protegen esos límites.

El viaje es un solo archivo en el Drive de su dueño, y las personas invitadas lo editan ahí. Con el viaje abierto se buscan cambios cada 7 segundos.

## Google Maps (opcional)

Cada persona puede poner su propia clave en **Ajustes → Mapa**, donde están los pasos. Requiere facturación en Google Cloud.

## Desarrollo

```
npm install
npm run dev      # http://localhost:5173
npm run check    # tipos, pruebas unitarias y de navegador
```

Para probar Drive en local, crea `.env.local` con `VITE_GOOGLE_CLIENT_ID=...`.

- `src/domain`: tipos, horarios, avisos y totales, sin dependencias de la interfaz.
- `src/db`: base local. Toda escritura pasa por `put`, que anota el cambio pendiente.
- `src/sync`: combinación de cambios y Google Drive.
- `src/map`: un contrato común y dos adaptadores, MapLibre y Google.
- `src/services`: búsqueda, rutas y datos abiertos.
- `src/features`: pantallas.

## Datos y licencias

Mapa: OpenFreeMap, © OpenMapTiles, © colaboradores de OpenStreetMap (ODbL). Satélite: EOxCloudless 2016, CC BY 4.0. Búsqueda: Photon. Rutas: OSRM de FOSSGIS, máximo una consulta por segundo. Transporte público: [Transitous](https://transitous.org/sources/), solo para uso moderado, no comercial y de código abierto. Descripciones: Wikipedia, CC BY-SA 4.0. Fotos sugeridas: Wikimedia Commons, con el autor y la licencia de cada una. Son servicios gratuitos pensados para uso moderado; no garantizan disponibilidad.

El código de Appia se publica con licencia [MIT](LICENSE).
