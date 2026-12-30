// Pantalla de Drive Gigante. El login está en cuentas.js, Drive en drive.js y la planilla en planilla.js.
import * as C from "./cuentas.js";
import * as D from "./drive.js";
import * as P from "./planilla.js";

const $ = (id) => document.getElementById(id);
const { cuentas } = C;
const POR_TANDA = 300;            // dibujar miles de archivos juntos traba el celular
const GRANDE = 200 * 1024 * 1024; // más que esto no entra bien en la memoria del navegador
const G = "application/vnd.google-apps.";

const MENSAJES = {
  popup_closed: "Se cerró la ventana de Google.",
  popup_failed_to_open: "El navegador bloqueó la ventana de Google. Permití las ventanas emergentes o tocá Reconectar en cada cuenta.",
  access_denied: "No se aceptaron los permisos.",
  falta_permiso: "Falta aceptar el permiso de Google Drive.",
  google_no_disponible: "No se pudo cargar el login de Google. Revisá la conexión o el bloqueador de anuncios.",
  token_rechazado: "La sesión venció. Tocá Reconectar en la cuenta.",
  sin_acceso: "Esta cuenta no está invitada a la planilla driveXL.",
  solo_lectura: "Esta cuenta puede ver la planilla driveXL pero no escribir. Tiene que ser Editor.",
  sin_conexion: "No hay conexión con Google. Probá de nuevo.",
  sin_espacio: "Esa cuenta no tiene espacio suficiente.",
  no_permitido: "Google no permite hacer eso con este archivo.",
  no_existe: "Ese archivo ya no existe.",
};

function explicar(e) {
  if (/SERVICE_DISABLED|has not been used in project/.test(e?.message)) return "Falta activar la API de Google Sheets en el proyecto DriveXL.";
  return MENSAJES[e?.codigo] ?? (e?.codigo ? `Google devolvió un error (${e.codigo}).` : e?.message || "Algo falló.");
}

// ================== AYUDAS ==================
const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const limpio = (s) => String(s ?? "").trim();
const esGoogle = (m = "") => m.startsWith(G);
const esCarpeta = (m) => m === `${G}folder`;
const porNombre = new Intl.Collator("es", { sensitivity: "base", numeric: true }).compare;

function peso(x) {
  let v = Number(x);
  if (!Number.isFinite(v) || v <= 0) return "0 B";
  const unidades = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (v >= 1024 && i < unidades.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i ? 2 : 0)} ${unidades[i]}`;
}

function fecha(iso) {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleDateString("es-AR");
}

let relojAviso;
function avisar(texto, ms = 5000) {
  const e = $("toast");
  e.textContent = texto;
  e.style.display = "block";
  e.classList.add("show");
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => { e.classList.remove("show"); e.style.display = "none"; }, ms);
}

// Una operación a la vez: evita subir o borrar dos veces con un doble toque
let ocupado = false;
async function hacer(tarea) {
  if (ocupado) return avisar("Esperá a que termine lo anterior.");
  ocupado = true;
  $("loadingPill").style.display = "inline-flex";
  try {
    await tarea();
  } catch (e) {
    console.warn(e);
    avisar(explicar(e), 8000);
  } finally {
    ocupado = false;
    $("loadingPill").style.display = "none";
    dibujar();
  }
}

// ================== CUENTAS ==================
// Hace algo con el permiso de la cuenta. Si venció, lo renueva una vez y repite.
async function con(cuenta, tarea, { renovar = true } = {}) {
  if (C.vigente(cuenta)) {
    try {
      return await tarea(cuenta.access_token);
    } catch (e) {
      if (e?.codigo !== "token_rechazado") throw e;
      C.vencer(cuenta);
    }
  }
  if (!renovar) throw new C.ErrorCuenta("token_rechazado");
  await reconectar(cuenta);
  return tarea(cuenta.access_token);
}

async function reconectar(cuenta) {
  const nuevo = await C.pedirToken(cuenta.label);
  const { email, storage } = await D.datosCuenta(nuevo.access_token);
  if (email !== cuenta.label.toLowerCase()) throw new Error(`Elegiste ${email}. Para esta hay que elegir ${cuenta.label}.`);
  C.ponerToken(cuenta, nuevo);
  cuenta.storage = storage;
}

async function agregarCuenta() {
  const nuevo = await C.pedirToken();
  const { email, storage } = await D.datosCuenta(nuevo.access_token);
  try {
    await P.comprobarAcceso(nuevo.access_token);
  } catch (e) {
    if (e?.codigo === "sin_acceso" && !/SERVICE_DISABLED|has not been used/.test(e.message)) {
      throw new Error(`${email} no está invitada. Compartile la planilla driveXL como Editor.`);
    }
    throw e;
  }
  let cuenta = cuentas.find((c) => c.label.toLowerCase() === email);
  if (!cuenta) {
    cuenta = { id: crypto.randomUUID(), label: email, archivos: [], aviso: "" };
    cuentas.push(cuenta);
  }
  cuenta.storage = storage;
  C.ponerToken(cuenta, nuevo);
  dibujar();
  await actualizar(cuenta);
  avisar(`Cuenta lista: ${email}`);
}

async function actualizar(cuenta, opciones) {
  try {
    await con(cuenta, async (token) => {
      const [datos, archivos] = await Promise.all([D.datosCuenta(token), D.listar(token), P.comprobarAcceso(token)]);
      cuenta.storage = datos.storage;
      C.guardarArchivos(cuenta, archivos);
      await P.enviarPendientes(token);
    }, opciones);
    cuenta.aviso = "";
  } catch (e) {
    cuenta.aviso = explicar(e);
    if (e?.codigo === "sin_acceso") C.guardarArchivos(cuenta, []);
    throw e;
  } finally {
    C.guardarCuentas();
    dibujar();
  }
}

async function actualizarTodas() {
  if (!cuentas.length) return avisar("No hay cuentas. Tocá “Agregar cuenta”.");
  const fallaron = [];
  for (const c of [...cuentas]) {
    try { await actualizar(c); } catch { fallaron.push(c.label); }
  }
  avisar(fallaron.length ? `No se pudo actualizar: ${fallaron.join(", ")}. Mirá “Cuentas”.` : "Todas las cuentas están al día.", 7000);
}

async function vaciarPapeleras() {
  if (!cuentas.length) return avisar("No hay cuentas.");
  const lista = cuentas.map((c) => `• ${c.label} (${peso(c.storage?.usageInDriveTrash)})`).join("\n");
  if (!confirm(`¿Vaciar la papelera de TODAS estas cuentas?\n\n${lista}\n\nLos archivos se borran para siempre.`)) return;
  const fallaron = [];
  for (const c of cuentas) {
    try {
      await con(c, async (token) => {
        await D.vaciarPapelera(token);
        c.storage = (await D.datosCuenta(token)).storage;
      });
    } catch (e) { c.aviso = explicar(e); fallaron.push(c.label); }
  }
  C.guardarCuentas();
  avisar(fallaron.length ? `No se pudo vaciar: ${fallaron.join(", ")}.` : "Papelera vaciada en todas las cuentas.", 7000);
}

// ================== SUBIR ==================
function progreso(porciento, texto) {
  $("uploadProgressWrap").style.display = porciento === null ? "none" : "";
  $("uploadProgressBar").value = porciento ?? 0;
  $("uploadProgressText").textContent = texto ?? "";
}

async function subir() {
  const cuenta = cuentas.find((c) => c.id === $("uploadAccount").value);
  const archivo = $("fileInput").files[0];
  if (!cuenta) return avisar("Primero agregá una cuenta.");
  if (!archivo) return avisar("Elegí un archivo primero.");
  const carpeta = limpio($("folderId").value);
  const de = (id) => limpio($(id).value);
  const datos = {
    category: de("metaCategory"), saga: de("metaSaga"), series: de("metaSeries"), season: de("metaSeason"),
    episode: de("metaEpisode"), displayName: de("metaDisplayName"),
    tags: de("metaTags").split(",").map(limpio).filter(Boolean).join(", "),
  };
  datos.groupKey = datos.series ? [datos.series, datos.season].filter(Boolean).join("|") : datos.saga || datos.category;

  const noSalir = (e) => e.preventDefault(); // avisa antes de cerrar la pestaña a mitad de la subida
  addEventListener("beforeunload", noSalir);
  try {
    progreso(0, "Preparando…");
    const subido = await con(cuenta, (token) => D.subir(token, archivo, carpeta, (n) => {
      const p = archivo.size ? (n / archivo.size) * 100 : 100;
      progreso(p, `Subiendo… ${Math.floor(p)}% (${peso(n)} de ${peso(archivo.size)})`);
    }));

    progreso(100, "Anotando en la lista…");
    P.anotarAlta({
      ...datos, source: "driveXL", uploadedAt: new Date().toISOString(), accountId: cuenta.id, accountLabel: cuenta.label,
      folderId: carpeta, fileId: subido.id, name: subido.name, mimeType: subido.mimeType, size: subido.size,
      modifiedTime: subido.modifiedTime, webViewLink: subido.webViewLink,
      publicLink: subido.webViewLink || `https://drive.google.com/file/d/${subido.id}/view?usp=sharing`,
    });
    C.guardarArchivos(cuenta, [...cuenta.archivos, subido]);
    for (const id of ["fileInput", "metaEpisode", "metaDisplayName"]) $(id).value = "";

    // La subida pudo tardar más de una hora: con() renueva el permiso si hace falta
    const problemas = [];
    await con(cuenta, (token) => D.hacerPublico(token, subido.id)).catch((e) => problemas.push(`no se pudo hacer público (${explicar(e)})`));
    await con(cuenta, P.enviarPendientes).catch((e) => problemas.push(`no se anotó en la lista todavía (${explicar(e)})`));
    await con(cuenta, async (token) => { cuenta.storage = (await D.datosCuenta(token)).storage; }).catch(() => {});
    C.guardarCuentas();
    avisar(problemas.length ? `Se subió, pero ${problemas.join(" y ")}.` : "Subido, público y anotado en la lista.", 9000);
  } finally {
    progreso(null);
    removeEventListener("beforeunload", noSalir);
  }
}

// ================== ACCIONES DE CADA ARCHIVO ==================
function bajar(blob, nombre) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

function abrir(direccion, cuenta) {
  if (!/^https:\/\//.test(direccion || "")) return avisar("Este archivo no tiene enlace.");
  const u = new URL(direccion);
  u.searchParams.set("authuser", cuenta.label); // que Google lo abra con la cuenta correcta
  window.open(u, "_blank", "noopener");
}

const ACCIONES = {
  reconectar: (c) => hacer(async () => { await reconectar(c); await actualizar(c); avisar(`Reconectada: ${c.label}`); }),
  actualizar: (c) => hacer(async () => { await actualizar(c); avisar(`Actualizada: ${c.label}`); }),
  quitar(c) {
    if (!confirm(`¿Quitar ${c.label} de esta página? Sus archivos no se tocan.`)) return;
    C.quitarCuenta(c.id);
    dibujar();
  },
  abrir: (c, f) => abrir(f.webViewLink, c),
  async copiar(c, f) {
    try { await navigator.clipboard.writeText(f.id); avisar("ID copiado."); } catch { avisar("No se pudo copiar."); }
  },
  descargar(c, f) {
    if (!esGoogle(f.mimeType) && Number(f.size) > GRANDE) return abrir(f.webContentLink || f.webViewLink, c);
    return hacer(async () => {
      if (esGoogle(f.mimeType)) bajar(await con(c, (token) => D.comoPDF(token, f.id)), `${f.name}.pdf`);
      else bajar(await con(c, (token) => D.contenido(token, f.id)), f.name);
    });
  },
  borrar(c, f) {
    if (!confirm(`¿Borrar DEFINITIVAMENTE “${f.name}” de ${c.label}?\n\nNo va a la papelera.`)) return;
    return hacer(async () => {
      await con(c, (token) => D.eliminar(token, f.id)).catch((e) => { if (e?.codigo !== "no_existe") throw e; });
      C.guardarArchivos(c, c.archivos.filter((x) => x.id !== f.id));
      P.anotarBaja(f.id);
      let extra = "";
      await con(c, P.enviarPendientes).catch(() => { extra = " Falta sacarlo de la lista: se reintenta al actualizar."; });
      await con(c, async (token) => { c.storage = (await D.datosCuenta(token)).storage; }).catch(() => {});
      C.guardarCuentas();
      avisar(`Borrado.${extra}`);
    });
  },
};

document.addEventListener("click", (e) => {
  const boton = e.target.closest("[data-accion]");
  if (!boton) return;
  const c = cuentas.find((x) => x.id === boton.closest("[data-cuenta]").dataset.cuenta);
  const f = c?.archivos.find((x) => x.id === boton.closest("[data-archivo]")?.dataset.archivo);
  if (c) ACCIONES[boton.dataset.accion](c, f);
});

// ================== DIBUJAR ==================
let mostrados = POR_TANDA;

function dibujar() {
  const suma = (campo) => cuentas.reduce((s, c) => s + Number(c.storage?.[campo] || 0), 0);
  // El espacio también lo usan Gmail y Fotos: libre se calcula con el uso total
  const libre = cuentas.reduce((s, c) => s + Math.max(0, Number(c.storage?.limit || 0) - Number(c.storage?.usage || 0)), 0);
  $("statUsed").textContent = peso(suma("usageInDrive"));
  $("statFree").textContent = peso(libre);
  $("statTotal").textContent = peso(suma("limit"));

  $("accounts").innerHTML = cuentas.map((c) => {
    const aviso = c.aviso || (C.vigente(c) ? "" : "Para usarla tocá Reconectar.");
    return `
      <div class="accCard" data-cuenta="${escapar(c.id)}">
        <div class="accTop">
          <div>
            <div class="accEmail">${escapar(c.label)}</div>
            ${aviso ? `<div class="accAviso">${escapar(aviso)}</div>` : ""}
            <div class="accSmall">Drive: ${peso(c.storage?.usageInDrive)} de ${peso(c.storage?.limit)}<br>Papelera: ${peso(c.storage?.usageInDriveTrash)}</div>
          </div>
          <div class="accActions">
            <button class="btnSmall" data-accion="reconectar">Reconectar</button>
            <button class="btnSmall btnDanger" data-accion="quitar">Quitar</button>
          </div>
        </div>
        <p><button class="btnSmall" data-accion="actualizar">Actualizar archivos</button></p>
      </div>`;
  }).join("") || `<div class="hint">No hay cuentas agregadas.</div>`;

  for (const id of ["uploadAccount", "accountPick"]) {
    const antes = $(id).value;
    $(id).innerHTML = cuentas.map((c) => `<option value="${escapar(c.id)}">${escapar(c.label)}</option>`).join("");
    if (cuentas.some((c) => c.id === antes)) $(id).value = antes;
  }
  dibujarArchivos();
}

const TIPOS = {
  all: () => true,
  folders: esCarpeta,
  video: (m) => m.startsWith("video/"),
  pdf: (m) => m === "application/pdf",
  images: (m) => m.startsWith("image/"),
  gdoc: (m) => m === `${G}document`,
  gsheet: (m) => m === `${G}spreadsheet`,
  gslide: (m) => m === `${G}presentation`,
  other: (m) => !esGoogle(m) && m !== "application/pdf" && !/^(image|video)\//.test(m),
};

function icono(m) {
  if (esCarpeta(m)) return "📁";
  if (m === "application/pdf") return "📄";
  if (m.startsWith("image/")) return "🖼️";
  if (m.startsWith("video/")) return "🎬";
  if (m.startsWith("audio/")) return "🎵";
  return { [`${G}spreadsheet`]: "📊", [`${G}presentation`]: "📽️", [`${G}document`]: "📝" }[m] ?? "📦";
}

function botones(f) {
  const m = f.mimeType || "";
  return `
    ${esCarpeta(m) ? "" : `<button class="btnSmall" data-accion="descargar">${esGoogle(m) ? "Exportar" : "Descargar"}</button>`}
    <button class="btnSmall" data-accion="abrir">Abrir</button>
    <button class="btnSmall" data-accion="copiar">Copiar ID</button>
    ${esCarpeta(m) || f.ownedByMe === false ? "" : `<button class="btnSmall btnDanger" data-accion="borrar">Borrar</button>`}`;
}

const datosDe = (c, f) => `data-cuenta="${escapar(c.id)}" data-archivo="${escapar(f.id)}"`;

const fila = ({ c, f }) => `
  <div class="fileRow" ${datosDe(c, f)}>
    <div class="fileLeft">
      <div class="fileIcon">${icono(f.mimeType || "")}</div>
      <div class="fileMeta">
        <div class="fileName" title="${escapar(f.name)}">${escapar(f.name)}</div>
        <div class="fileInfo">${[escapar(c.label), f.size && peso(f.size), fecha(f.modifiedTime)].filter(Boolean).join(" • ")}</div>
      </div>
    </div>
    <div class="fileBtns">${botones(f)}</div>
  </div>`;

const tarjeta = ({ c, f }) => `
  <div class="card" ${datosDe(c, f)}>
    <div class="cardThumb"${/^image\//.test(f.mimeType) ? " data-imagen" : ""}><div class="cardIcono">${icono(f.mimeType || "")}</div></div>
    <div class="cardBody">
      <div class="cardName" title="${escapar(f.name)}">${escapar(f.name)}</div>
      <div class="cardInfo">${escapar(c.label)}</div>
      <div class="cardInfo">${[f.size && peso(f.size), fecha(f.modifiedTime)].filter(Boolean).join(" • ")}</div>
    </div>
    <div class="cardBtns">${botones(f)}</div>
  </div>`;

function dibujarArchivos() {
  const modo = $("viewMode").value;
  const buscado = $("search").value.toLowerCase().trim();
  const tipo = TIPOS[$("typeFilter").value];
  $("singleAccountWrap").style.display = modo === "single" ? "" : "none";

  const lista = cuentas
    .filter((c) => modo !== "single" || c.id === $("accountPick").value)
    .flatMap((c) => c.archivos
      .filter((f) => tipo(f.mimeType || "") && (!buscado || (f.name || "").toLowerCase().includes(buscado)))
      .map((f) => ({ c, f })));
  const orden = (a, b) => porNombre(a.f.name || "", b.f.name || "");
  lista.sort(modo === "all_grouped" ? (a, b) => cuentas.indexOf(a.c) - cuentas.indexOf(b.c) || orden(a, b) : orden);

  const visibles = lista.slice(0, mostrados);
  const enGrilla = $("layoutMode").value === "grid";
  const dibujo = (items) => enGrilla ? `<div class="gridWrap">${items.map(tarjeta).join("")}</div>` : items.map(fila).join("");

  let html;
  if (!cuentas.length) html = `<div class="hint">Agregá al menos una cuenta.</div>`;
  else if (!lista.length) html = `<div class="hint">No hay archivos para mostrar. Probá “Refrescar” o cambiá los filtros.</div>`;
  else if (modo !== "all_grouped") html = dibujo(visibles);
  else html = cuentas.map((c) => {
    const suyos = visibles.filter((x) => x.c === c);
    if (!suyos.length) return "";
    return `<div class="hint"><b>${escapar(c.label)}</b> • ${lista.filter((x) => x.c === c).length} archivos</div>${dibujo(suyos)}`;
  }).join("");
  $("files").innerHTML = html;
  $("masWrap").hidden = lista.length <= mostrados;
  $("btnMas").textContent = `Mostrar más (quedan ${lista.length - mostrados})`;

  miron.disconnect();
  $("files").querySelectorAll("[data-imagen]").forEach((e) => miron.observe(e));
}

// Las imágenes se bajan recién cuando se ven, y solo si la cuenta ya está conectada
const miniaturas = new Map();
const miron = new IntersectionObserver((vistos) => {
  for (const { isIntersecting, target } of vistos) {
    if (!isIntersecting) continue;
    miron.unobserve(target);
    ponerMiniatura(target);
  }
}, { rootMargin: "200px" });

async function ponerMiniatura(caja) {
  const { cuenta, archivo } = caja.closest("[data-archivo]").dataset;
  const c = cuentas.find((x) => x.id === cuenta);
  const f = c?.archivos.find((x) => x.id === archivo);
  if (!f || !C.vigente(c) || Number(f.size) > 15 * 1024 * 1024) return;
  if (!miniaturas.has(f.id)) {
    miniaturas.set(f.id, D.contenido(c.access_token, f.id).then((b) => URL.createObjectURL(b)));
  }
  try {
    const img = new Image();
    img.alt = "";
    img.src = await miniaturas.get(f.id);
    caja.replaceChildren(img);
  } catch {
    miniaturas.delete(f.id);
  }
}

// ================== PANELES Y FILTROS ==================
const nav = $("topNav");
function mostrarPanel(cual) { // "cuentas", "subir" o nada
  $("panelAccounts").classList.toggle("open", cual === "cuentas");
  $("panelUpload").style.display = cual === "subir" ? "block" : "none";
  nav.classList.remove("open");
  document.body.classList.toggle("lockScroll", Boolean(cual));
  $("scrim").style.display = cual ? "" : "none";
}

$("btnAdd").onclick = () => hacer(agregarCuenta);
$("btnRefreshAll").onclick = () => hacer(actualizarTodas);
$("btnEmptyTrash").onclick = () => hacer(vaciarPapeleras);
$("btnUpload").onclick = () => hacer(subir);
$("btnToggleAccounts").onclick = () => mostrarPanel("cuentas");
$("btnToggleUpload").onclick = () => mostrarPanel("subir");
for (const id of ["btnCloseAccounts", "btnCloseUpload", "scrim"]) $(id).onclick = () => mostrarPanel();
addEventListener("keydown", (e) => { if (e.key === "Escape") mostrarPanel(); });

$("btnHamburger").onclick = () => nav.classList.toggle("open");
document.addEventListener("click", (e) => {
  if (!nav.contains(e.target) && !$("btnHamburger").contains(e.target)) nav.classList.remove("open");
});

for (const id of ["viewMode", "accountPick", "typeFilter", "layoutMode", "search"]) {
  $(id).addEventListener("input", () => { mostrados = POR_TANDA; dibujarArchivos(); });
}
$("btnMas").onclick = () => { mostrados += POR_TANDA; dibujarArchivos(); };

// ================== INICIO ==================
mostrarPanel();
dibujar();
C.prepararGoogle().catch(() => {}); // que esté lista antes del primer clic

// Actualiza sola las cuentas que siguen conectadas, sin abrir ventanas
if (cuentas.some(C.vigente)) {
  hacer(async () => {
    for (const c of cuentas.filter(C.vigente)) await actualizar(c, { renovar: false }).catch(() => {});
  });
}
