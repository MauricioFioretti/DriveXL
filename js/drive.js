// Pedidos a Google Drive. Todas las funciones reciben el token de la cuenta.
const API = "https://www.googleapis.com/drive/v3";
const SUBIDA = "https://www.googleapis.com/upload/drive/v3/files";
const CAMPOS = "id,name,mimeType,size,modifiedTime,webViewLink,webContentLink,ownedByMe";
const PARTE = 32 * 1024 * 1024; // tiene que ser múltiplo de 256 KB
const INTENTOS = 6;

export class ErrorDrive extends Error {
  constructor(codigo, detalle = "") {
    super(`${codigo} ${detalle}`.trim());
    this.name = "ErrorDrive";
    this.codigo = codigo;
  }
}

async function llamar(token, url, opciones = {}) {
  let r;
  try {
    r = await fetch(url, { ...opciones, headers: { ...opciones.headers, Authorization: `Bearer ${token}` } });
  } catch {
    throw new ErrorDrive("sin_conexion");
  }
  if (r.ok) return r;
  const texto = await r.text().catch(() => "");
  if (r.status === 401) throw new ErrorDrive("token_rechazado");
  if (/storageQuotaExceeded/.test(texto)) throw new ErrorDrive("sin_espacio");
  if (r.status === 404) throw new ErrorDrive("no_existe");
  if (r.status === 403) throw new ErrorDrive("no_permitido", texto.slice(0, 300));
  throw new ErrorDrive("error_google", `${r.status} ${texto.slice(0, 300)}`);
}

const ruta = (id, resto = "") => `${API}/files/${encodeURIComponent(id)}${resto}`;

// ================== CUENTA ==================
export async function datosCuenta(token) {
  const r = await llamar(token, `${API}/about?fields=storageQuota,user(emailAddress)`);
  const { storageQuota, user } = await r.json();
  return { storage: storageQuota, email: (user?.emailAddress || "").toLowerCase() };
}

export async function listar(token) {
  const archivos = [];
  let pageToken = "";
  do {
    const p = new URLSearchParams({ q: "trashed=false", pageSize: "1000", fields: `nextPageToken,files(${CAMPOS})` });
    if (pageToken) p.set("pageToken", pageToken);
    const datos = await (await llamar(token, `${API}/files?${p}`)).json();
    archivos.push(...(datos.files || []));
    pageToken = datos.nextPageToken || "";
  } while (pageToken);
  return archivos;
}

// ================== ARCHIVOS ==================
export const contenido = async (token, id) => (await llamar(token, ruta(id, "?alt=media"))).blob();
export const comoPDF = async (token, id) => (await llamar(token, ruta(id, "/export?mimeType=application%2Fpdf"))).blob();
export const eliminar = (token, id) => llamar(token, ruta(id), { method: "DELETE" });
export const vaciarPapelera = (token) => llamar(token, `${API}/files/trash`, { method: "DELETE" });

export const hacerPublico = (token, id) => llamar(token, ruta(id, "/permissions"), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ role: "reader", type: "anyone", allowFileDiscovery: false }),
});

// ================== SUBIR ==================
// Sube de a partes. Si se corta la conexión, pregunta hasta dónde llegó y sigue desde ahí.
// La dirección que da Google sirve aunque el permiso venza en el medio.
export async function subir(token, archivo, carpeta, alAvanzar) {
  const r = await llamar(token, `${SUBIDA}?uploadType=resumable&fields=${encodeURIComponent(CAMPOS)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": archivo.type || "application/octet-stream",
      "X-Upload-Content-Length": String(archivo.size),
    },
    body: JSON.stringify({ name: archivo.name, ...(carpeta && { parents: [carpeta] }) }),
  });
  const direccion = r.headers.get("Location");
  if (!direccion) throw new ErrorDrive("error_google", "sin dirección de subida");

  let desde = 0;
  let fallos = 0;
  let preguntar = false;
  for (;;) {
    const hasta = Math.min(desde + PARTE, archivo.size);
    const rango = preguntar || !archivo.size ? `bytes */${archivo.size}` : `bytes ${desde}-${hasta - 1}/${archivo.size}`;
    const base = desde;
    const x = await enviar(direccion, rango, preguntar ? null : archivo.slice(desde, hasta), (n) => alAvanzar(base + n));

    if (x.status === 200 || x.status === 201) {
      alAvanzar(archivo.size);
      return JSON.parse(x.texto);
    }
    if (x.status === 308) {
      const llegado = x.rango ? Number(x.rango.split("-")[1]) + 1 : 0;
      if (llegado > desde) fallos = 0;
      else if (!preguntar && ++fallos >= INTENTOS) throw new ErrorDrive("sin_conexion");
      desde = llegado;
      preguntar = false;
      continue;
    }
    if (x.status && x.status < 500 && x.status !== 429) {
      if (/storageQuotaExceeded/.test(x.texto)) throw new ErrorDrive("sin_espacio");
      throw new ErrorDrive("error_google", `${x.status} ${x.texto.slice(0, 300)}`);
    }
    if (++fallos >= INTENTOS) throw new ErrorDrive("sin_conexion");
    await new Promise((listo) => setTimeout(listo, 1000 * 2 ** (fallos - 1)));
    preguntar = true;
  }
}

// fetch no avisa cuánto va subiendo; XMLHttpRequest sí
function enviar(direccion, rango, cuerpo, alAvanzar) {
  return new Promise((listo) => {
    const x = new XMLHttpRequest();
    x.open("PUT", direccion);
    x.setRequestHeader("Content-Range", rango);
    x.upload.onprogress = (e) => alAvanzar(e.loaded);
    x.onload = () => listo({ status: x.status, texto: x.responseText || "", rango: x.getResponseHeader("Range") });
    x.onerror = () => listo({ status: 0, texto: "" });
    x.send(cuerpo);
  });
}
