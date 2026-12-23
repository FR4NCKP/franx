# Franx

Tu segundo cerebro en Windows. Guardas notas, enlaces, imágenes y documentos, y después le preguntas con tus palabras. Cada respuesta lleva citas [n] que abren la fuente exacta, con la frase subrayada.

Sin cuentas y sin nube: todo se guarda en tu computadora.

**[Descargar Franx-Instalador.exe](https://github.com/FR4NCKP/franx/releases/latest/download/Franx-Instalador.exe)** (338 MB, Windows 10 y 11 de 64 bits) · [Página de Franx](https://franck-hub.pages.dev/franx/)

## Instalar

1. Descarga el instalador y ábrelo. No pide permisos de administrador ni necesita otros programas.
2. Si Windows muestra "Windows protegió su PC", pulsa **Más información > Ejecutar de todas formas**. Aparece porque el instalador no tiene una firma digital de pago.
3. Abre Franx. En el último paso de la bienvenida eliges tu IA, o lo dejas para después.

Cuando hay una versión nueva, arriba aparece el botón **Actualizar Franx**: la descarga, la instala y vuelve a abrir la app (desde la 1.2.0; en versiones anteriores, cierra Franx e instala la nueva en la misma carpeta). Los recuerdos se conservan, también al desinstalar; para borrarlos del todo, elimina la carpeta `%APPDATA%\Franx`.

## Usar

- **Cuadernos:** Franx abre en la lista de tus cuadernos. Entra a uno o crea otro para separar tus temas; las preguntas buscan solo en el que tienes abierto. El logo de Franx te regresa a la lista.
- **Guardar:** en la barra de arriba escribe una nota, pega un enlace o pega una imagen con Ctrl+V. Con el clip, o arrastrando, agregas PDF, Word, Excel, TXT, MD o CSV de hasta 25 MB.
- **Preguntar:** escribe en el chat del centro. Haz clic en una cita [n] para ver de dónde salió.
- **Respaldo:** **⋯ > Exportar mi memoria** guarda un `.zip` con recuerdos, archivos y conversaciones, sin tus claves. **Importar una memoria** lo suma en otra computadora sin duplicar nada.

## Tu IA y tus datos

En **⋯ > Tu IA** eliges entre Groq, Gemini, OpenAI, Claude, OpenRouter o Local (Ollama). Sin IA, Franx te muestra los fragmentos que encuentra.

- La búsqueda funciona siempre en tu computadora.
- A la IA que elijas le llegan tu pregunta, los últimos mensajes de esa conversación y hasta 6 fragmentos encontrados. También el texto de los enlaces, para resumirlos, y una imagen solo si pulsas **Leer con…**. Con Local no sale nada.
- Tu clave queda cifrada con tu cuenta de Windows y solo se envía a esa IA.
- Al abrir y cada 6 horas, Franx pregunta a GitHub si hay una versión nueva. No envía nada de tu memoria, y solo descarga si pulsas el botón. Cada actualización lleva una firma que Franx comprueba antes de instalarla.
- No hay estadísticas de uso.

### Límites

- Si se daña la computadora y no hay un respaldo, los recuerdos se pierden.
- La memoria no está cifrada: quien entre a tu cuenta de Windows puede leerla.
- No se sincroniza entre computadoras.
- Un PDF escaneado no tiene texto: guarda sus páginas como imágenes.
- No se leen páginas que piden iniciar sesión ni direcciones de la red local.

## Cómo está hecha

Electron con la interfaz en Angular. Los datos van en SQLite y la búsqueda combina palabras (FTS5) y significado (un modelo multilingüe con onnxruntime).

| Qué | Dónde |
|---|---|
| Qué se envía a la IA | [`ask.ts`](apps/desktop/src/ask.ts) y [`providers.ts`](apps/desktop/src/providers.ts) |
| Cómo se guarda la clave | [`ai-settings.ts`](apps/desktop/src/ai-settings.ts) |
| Qué puede pedir la ventana | [`api.ts`](apps/desktop/src/api.ts) y [`main.ts`](apps/desktop/src/main.ts) |
| Imágenes, documentos y enlaces | [`ocr.ts`](apps/desktop/src/ocr.ts), [`docs.ts`](apps/desktop/src/docs.ts) y [`web.ts`](apps/desktop/src/web.ts) |
| Exportar e importar | [`backup.ts`](apps/desktop/src/backup.ts) |
| Interfaz | [`apps/web`](apps/web/src/app), con lo propio de la app en [`src/desktop`](apps/web/src/desktop) |

### Armarla desde el código

Hace falta [Node.js](https://nodejs.org) 24 o superior.

```powershell
npm --prefix apps/web install
npm --prefix apps/desktop install
```

El modelo de búsqueda (252 MB, [Qdrant en Hugging Face](https://huggingface.co/Qdrant/paraphrase-multilingual-MiniLM-L12-v2-onnx-Q), Apache 2.0) no está en el repositorio:

```powershell
cd apps/desktop
mkdir models/minilm
foreach ($f in 'config.json','model_optimized.onnx','special_tokens_map.json','tokenizer.json','tokenizer_config.json') { curl.exe -L -o "models/minilm/$f" "https://huggingface.co/Qdrant/paraphrase-multilingual-MiniLM-L12-v2-onnx-Q/resolve/main/$f" }
```

Después, dentro de `apps/desktop`:

```powershell
npm run build        # app e interfaz
npm start
npm test             # las seis IA están simuladas
node test/e2e.ts     # maneja la app real con datos temporales
npm run installer    # crea dist/Franx-Instalador.exe, unos 3 minutos
```

### Publicar una versión

1. Sube `version` en `package.json` y corre `npm run installer`.
2. Corre `npm run sign`: agrega la firma a `dist/latest.yml`. Desde la 1.3.0, Franx rechaza las actualizaciones que no la lleven.
3. Publica una Release `vX.Y.Z` con tres archivos de `dist`: `Franx-Instalador.exe`, `Franx-Instalador.exe.blockmap` y `latest.yml`.

La clave privada solo la tiene el autor. Si publicas tu propia copia de Franx, crea la tuya con `node sign.ts --crear-clave`, pon la clave pública en [`signature.ts`](apps/desktop/src/signature.ts) y cambia el repositorio en `build.publish`.

`apps/web` también contiene la versión web, que es personal y necesita su propio servidor; aquí no se incluye.

## Licencia

© 2026 Franck Panduro. Franx usa la licencia **MIT con Commons Clause**: el código es público, pero no se puede vender.

- **Sí puedes** descargarlo, usarlo (también en tu trabajo), revisarlo, modificarlo y compartirlo gratis, siempre que conserves el nombre del autor y el archivo de licencia.
- **No puedes** venderlo, ni cobrar por un producto o servicio cuyo valor venga principalmente de Franx.
- Se entrega tal cual, sin garantía.

Esto es un resumen; el texto que vale es el de [LICENSE](LICENSE). Los componentes de otros autores tienen sus propias licencias, en [`AVISOS.txt`](apps/desktop/AVISOS.txt).
