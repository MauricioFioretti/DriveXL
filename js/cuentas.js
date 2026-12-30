// Cuentas de Google conectadas. Cada una tiene su propio permiso ("token"), que dura 1 hora.
// Pedir otro abre una ventana que se cierra sola si la persona ya había aceptado antes.
import { borrar, guardar, leerJSON } from "./almacen.js";
import { OAUTH_CLIENT_ID, SCOPE_DRIVE } from "./config.js";

const CLAVE = "drive_gigante_accounts_v1";
const claveArchivos = (id) => `drive_gigante_archivos_${id}`;
const MARGEN = 60_000;

export class ErrorCuenta extends Error {
  constructor(codigo) {
    super(codigo);
    this.name = "ErrorCuenta";
    this.codigo = codigo;
  }
}

// ================== LISTA DE CUENTAS ==================
// La versión anterior guardaba también los archivos acá adentro y podía llenar el navegador
export const cuentas = (leerJSON(CLAVE) || [])
  .filter((c) => c?.id && c.label)
  .map(({ id, label, access_token, expires_at, storage }) => ({
    id: String(id), label, access_token, expires_at, storage,
    archivos: leerJSON(claveArchivos(id)) || [],
    aviso: "",
  }));
guardarCuentas();

export function guardarCuentas() {
  guardar(CLAVE, cuentas.map(({ id, label, access_token, expires_at, storage }) =>
    ({ id, label, access_token, expires_at, storage })));
}

export function guardarArchivos(cuenta, archivos) {
  cuenta.archivos = archivos;
  guardar(claveArchivos(cuenta.id), archivos); // si no entra, se pide de nuevo la próxima vez
}

export function quitarCuenta(id) {
  const i = cuentas.findIndex((c) => c.id === id);
  if (i < 0) return;
  cuentas.splice(i, 1);
  borrar(claveArchivos(id));
  guardarCuentas();
}

export const vigente = (c) => Boolean(c.access_token) && Date.now() < c.expires_at - MARGEN;

export function vencer(cuenta) {
  cuenta.access_token = "";
  guardarCuentas();
}

export function ponerToken(cuenta, { access_token, expires_at }) {
  Object.assign(cuenta, { access_token, expires_at, aviso: "" });
  guardarCuentas();
}

// ================== PEDIR PERMISO ==================
let carga = null;
let cliente = null;
let pedido = null; // Google atiende un solo pedido a la vez

export function prepararGoogle() {
  carga ??= new Promise((listo, fallo) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = () => {
      cliente = window.google.accounts.oauth2.initTokenClient({
        client_id: OAUTH_CLIENT_ID,
        scope: SCOPE_DRIVE,
        callback: alResponder,
        error_callback: (e) => terminar(new ErrorCuenta(e?.type || "unknown")),
      });
      listo();
    };
    script.onerror = () => {
      carga = null; // permite reintentar
      script.remove();
      fallo(new ErrorCuenta("google_no_disponible"));
    };
    document.head.append(script);
  });
  return carga;
}

// Sin email: deja elegir la cuenta. Con email: renueva esa, sin volver a mostrar los permisos.
// Hay que llamarla directamente desde un clic, para que el navegador no bloquee la ventana.
export function pedirToken(email) {
  if (pedido) terminar(new ErrorCuenta("reemplazado"));
  return new Promise((ok, mal) => {
    pedido = { ok, mal };
    const opciones = email ? { prompt: "", login_hint: email } : { prompt: "select_account" };
    if (cliente) cliente.requestAccessToken(opciones);
    else prepararGoogle().then(() => cliente.requestAccessToken(opciones)).catch(terminar);
  });
}

function terminar(error, token) {
  if (!pedido) return;
  const { ok, mal } = pedido;
  pedido = null;
  if (error) mal(error);
  else ok(token);
}

function alResponder(r) {
  if (r.error) return terminar(new ErrorCuenta(r.error));
  if (!window.google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE_DRIVE)) return terminar(new ErrorCuenta("falta_permiso"));
  terminar(null, { access_token: r.access_token, expires_at: Date.now() + r.expires_in * 1000 });
}
