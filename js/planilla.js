// La planilla que muestra Backflix. Cada archivo subido es una fila.
import { guardar, leerJSON } from "./almacen.js";
import { HOJA } from "./config.js";
import { agregarFilas, escribirRangos, leerRangos } from "./sheets.js";

const CLAVE = "drive_gigante_pendientes"; // lo que todavía no llegó a la planilla
let pendientes = leerJSON(CLAVE) || [];
const dejar = (lista) => guardar(CLAVE, (pendientes = lista));
const letra = (n) => (n > 26 ? letra(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

async function leerHoja(token) {
  const [filas] = await leerRangos(token, [HOJA]);
  const titulos = (filas[0] || []).map((t) => String(t).trim());
  const col = titulos.indexOf("fileId");
  if (col < 0) throw new Error("La planilla no tiene la columna fileId.");
  return { filas, titulos, col };
}

// Si no está invitada, falla con el código "sin_acceso"
export const comprobarAcceso = (token) => leerRangos(token, [`${HOJA}!1:1`]);

export function anotarAlta(datos) {
  dejar([...pendientes, { alta: datos }]);
}
export function anotarBaja(fileId) {
  dejar([...pendientes.filter((p) => p.alta?.fileId !== fileId), { baja: fileId }]);
}
export const cuantosPendientes = () => pendientes.length;

// Manda lo pendiente. Se puede repetir sin problema: no duplica filas.
export async function enviarPendientes(token) {
  for (let p; (p = pendientes[0]); ) {
    const { filas, titulos, col } = await leerHoja(token);
    const id = p.alta?.fileId ?? p.baja;
    const donde = filas.flatMap((f, i) => (i && f[col] === id ? [i + 1] : []));
    if (p.alta && !donde.length) {
      await agregarFilas(token, HOJA, [titulos.map((t) => String(p.alta[t] ?? ""))]);
    }
    if (p.baja && donde.length) {
      await escribirRangos(token, Object.fromEntries(donde.map((n) => [`${HOJA}!A${n}:${letra(titulos.length)}${n}`, [titulos.map(() => "")]])));
    }
    dejar(pendientes.filter((x) => x !== p));
  }
}
