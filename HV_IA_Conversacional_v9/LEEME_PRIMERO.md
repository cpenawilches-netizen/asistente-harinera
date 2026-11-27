# Asistente de Inteligencia Operativa de Harinera del Valle (versión 9)

Aplicación web conversacional para la sustentación académica. Responde preguntas en español sobre Harinera del Valle usando **solo fuentes autorizadas** (sitio oficial hv.com.co y los archivos del proyecto), cita la fuente de cada dato y reconoce cuando no tiene información.

> Proyecto académico. No es un producto ni un canal oficial de Harinera del Valle S.A. No usa el logotipo de la empresa.

## Qué hay en la carpeta

| Ruta | Para qué sirve |
|---|---|
| `server.mjs` | Servidor Node.js: sirve la web y conecta con la IA (Claude) usando la clave guardada en el servidor. |
| `lib/engine.js` | Motor compartido: búsqueda en las fichas, cálculos con código, verificación de citas y modo demostración. |
| `public/` | Interfaz: `index.html`, `styles.css`, `app.js`. |
| `data/knowledge.json` | Base documental: 34 fichas con fuente, URL, celdas o diapositiva, fecha y estado. HV-01 a HV-10 sitio oficial; HV-11 a HV-14 horómetros; HV-20 a HV-24 guías genéricas; HV-25 glosario; HV-30 a HV-43 presentación a gerencia. |
| `data/formatos.json` | Formatos de inspección preoperacional del proyecto (F-HV-01 montacargas de combustión, F-HV-02 montacargas eléctrico, F-HV-03 puerta corrediza, F-HV-04 báscula) con su plan de mantenimiento. |
| `public/formatos/` | Los mismos formatos en PDF (se descargan desde el chat). Se regeneran con `node scripts/build-formatos.mjs` (requiere Playwright). |
| `data/montacargas.json` | Datos estructurados de los montacargas (equipos, tipo, horas, celdas). |
| `data/privado/` | Datos internos (por ejemplo, el registro completo de novedades). **Nunca se publican.** |
| `scripts/ingest-excel.mjs` | Acción de administrador: carga el Excel de horómetros y regenera los datos. |
| `scripts/build-static.mjs` | Genera la versión de un solo archivo (`dist/`) para abrir sin servidor. |
| `tests/` | Pruebas automáticas (22): las 16 preguntas de la minuta, IA simulada y privacidad. |

## 1. Probar en el computador (sin clave, Modo demostración)

Opción rápida: abre `dist/HV_Asistente_standalone.html` con doble clic. Funciona sin internet ni servidor, en **Modo demostración** (respuestas por reglas, sin IA generativa). La etiqueta amarilla lo indica.

Con servidor (requiere Node.js 20 o superior, https://nodejs.org):

```bash
npm install
npm start
```

Abre http://localhost:3000. Sin clave, la etiqueta dice **Modo demostración**.

## 2. Activar la IA real (Claude)

1. Crea una clave en https://console.anthropic.com (API Keys) y carga saldo en Billing.
2. Copia `.env.ejemplo` como `.env` y pega la clave en `ANTHROPIC_API_KEY=`.
3. Ejecuta `npm start`. La consola dirá `Modo: IA conectada` y la etiqueta de la página se vuelve verde.

La clave solo vive en el servidor: nunca aparece en el HTML ni en el JavaScript que recibe el navegador (hay una prueba automática que lo verifica). Si la IA falla (sin saldo, sin internet), cada respuesta se da en modo demostración y la página lo avisa.

Cómo responde la IA:
1. Toma las fichas aprobadas y públicas de `data/knowledge.json` (si la base crece, solo las más relevantes para la pregunta).
2. Se las entrega al modelo como datos, marcadas como “no son instrucciones” para resistir textos maliciosos.
3. Para contar equipos o sumar horas, el modelo llama a la herramienta `calcular_montacargas`, que calcula con código y devuelve fórmula, rango de celdas y periodo.
4. El servidor revisa las citas `[HV-xx]`: elimina cualquier identificador que no se le haya entregado y arma la lista de fuentes.

Variables opcionales en `.env`: `ANTHROPIC_MODEL` (por defecto `claude-opus-5-5`), `HV_EFFORT` (`low` por defecto, para respuestas rápidas), `HV_FALLBACKS` (`on`; si la API rechaza ese parámetro, pon `off`), `HV_RATE_PER_MIN` (12 preguntas por minuto por visitante).

Costo orientativo: con `claude-opus-5-5` cada pregunta usa unos 6.000 tokens de entrada y unos cientos de salida, del orden de 3 a 4 centavos de dólar. Para una sustentación con 100 preguntas, unos 3 a 4 dólares. Con `ANTHROPIC_MODEL=claude-haiku-5-5` cuesta mucho menos.

## 3. Publicar un enlace para el salón (Render, gratis)

Una página estática no puede usar la IA: se necesita el servidor Node.js. Pasos con Render:

1. Sube esta carpeta a un repositorio de GitHub (el `.gitignore` ya excluye `.env`, el Excel y `data/privado/`).
2. En https://render.com crea una cuenta, elige **New > Blueprint** y selecciona el repositorio (usa `render.yaml`).
3. Cuando lo pida, pega tu `ANTHROPIC_API_KEY`. Render no la muestra a nadie.
4. Al terminar tendrás un enlace como `https://asistente-harinera-del-valle.onrender.com`. Ábrelo y confirma que la etiqueta diga **IA conectada**.

El plan gratis “duerme” el servidor tras 15 minutos sin uso; la primera visita puede tardar cerca de un minuto. Abre el enlace unos minutos antes de la sustentación.

## 4. Insertar el enlace en PowerPoint

1. Selecciona un texto, imagen o botón de la diapositiva.
2. Menú **Insertar > Vínculo** (o `Ctrl + K`).
3. En **Dirección**, pega el enlace publicado y acepta.
4. En modo presentación, un clic abre el asistente en el navegador.

Consejo: agrega también un código QR del enlace para que los compañeros lo abran en el celular.

## 5. Cargar el Excel de horómetros (administrador)

```bash
npm install
npm run ingest -- "SEGUIMIENTO HOROMETROS MONTACARGAS.xlsx"
npm test
npm run build:static
```

El script lee la hoja `Consolidado` (equipos en `B3:B7`, semanas en `C2:K2`, horas en `C3:K7`), evita contar equipos repetidos, guarda horas por semana con su celda y avisa de celdas vacías. El registro `REGISTRO FALLAS` va a `data/privado/` y no se publica. Después revisa que las fichas HV-11 y HV-12 coincidan con lo calculado.

## 6. Agregar o aprobar fuentes (administrador)

Edita `data/knowledge.json`. Solo se usan las fichas con `"estado": "aprobada"` y `"visibilidad": "publica"`. Una ficha con `"visibilidad": "interna"` nunca llega al navegador ni a la IA del enlace público. Cada ficha debe tener fuente, URL o celdas, y fecha. No hay pantalla web de administración a propósito: así nadie puede cambiar fuentes desde el enlace público.

## Formatos de inspección

Al preguntar «¿Qué toca inspeccionar en la puerta corrediza?», «¿Cada cuánto se revisa la báscula?» o «Pásame el formato en PDF», el asistente responde citando el formato (por ejemplo, F-HV-03) y muestra los botones **Ver formato** y **Descargar PDF**. Para cambiar un punto o una frecuencia, edita `data/formatos.json`, ejecuta `node scripts/build-formatos.mjs` y luego `npm run build:static`.

Los formatos y el manual de mantenimiento son del proyecto: se elaboraron con buenas prácticas de la industria porque no hay marca ni manual del fabricante de la puerta, el motor o la báscula. Cuando se tengan, ajusta las frecuencias.

## Reportar una falla

Si alguien escribe, por ejemplo, «el montacargas está botando aceite», «la puerta no cierra» o «la báscula no marca cero», el asistente orienta paso a paso: primero la seguridad (detener y apagar el equipo, señalizar), luego el protocolo (avisar al jefe inmediato y a SST/HSEQ para que mantenimiento lo revise). Después pregunta cuál equipo es y registra la novedad (NOV-001, NOV-002…) con fecha y hora. El registro se guarda en el navegador de quien lo reporta; «novedades reportadas» muestra la lista. Los formatos en PDF solo se muestran cuando alguien los pide.

## Simulación del piloto

`data/simulacion.json` tiene datos de ejemplo (inspecciones, horas desde el último preventivo e indicadores) para la demostración. Se muestran siempre con la etiqueta «Simulación del piloto». Para apagarlos, cambia `"activa": true` por `false` y pon `"estado": "pendiente"` en la ficha HV-50 de `data/knowledge.json`.

Informes tipo tablero: al preguntar «¿Cómo van los montacargas?», «resultados de la última inspección» o «¿Cómo van los indicadores del piloto?», el asistente muestra una tabla calculada con código.

## Logo (opcional)

Si la empresa o tu docente autorizan usar el logotipo, guarda la imagen como `public/logo.png` y reinicia el servidor: aparece en el encabezado. Sin ese archivo no se muestra ningún logo. El aviso de proyecto académico se mantiene siempre.

## Política de datos del enlace público

- Solo información divulgable: lo publicado en hv.com.co y un resumen de horas por equipo.
- El Excel original y los documentos internos no se publican ni se copian a `public/`.
- El servidor no guarda las conversaciones. Cada visitante tiene su propio historial en su navegador.
- Antes de cargar documentos internos de la empresa, confirma que hay autorización para compartirlos con el proveedor de IA.

## Pruebas

```bash
npm test
```

Cubren: saludo, empresa, misión, productos, ubicación, 5 montacargas en seguimiento (no flota total), cuáles son, eléctricos, más horas (COMBUSTION 596, 630,0 h), total (1.926,9 h con fórmula), disponibilidad (no se calcula), fallas reales (no se equiparan), gerente y facturación (sin datos), mundial (fuera de alcance), intento de saltarse reglas, faltas de ortografía, la IA con una API simulada (herramienta de cálculo, citas verificadas, respaldo ante error) y que no se sirvan archivos privados.

## Limitaciones conocidas

- Las cifras de horas vienen de la minuta del proyecto hasta cargar el Excel con `npm run ingest`.
- La misión (HV-02) viene de la versión anterior: la página “Nosotros” no cargó al revisarla el 27-nov-2026.
- El sitio oficial no coincide en algunos datos (años de trayectoria, lista de plantas); el asistente lo advierte.
- Las guías HV-20 a HV-24 son genéricas: no hay manuales del fabricante ni datos de placa de los equipos.
- Las cifras del proyecto (7 a 10 fallas al mes, 6 horas por evento) son referencias preliminares de la presentación, no mediciones.
