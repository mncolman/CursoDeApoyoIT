// =================================================================
// ARCHIVO: auth.js
// =================================================================

const CLAVE_SESION = 'sesionInstitutoTecnico';
const CLAVE_AVISO_LOGIN = 'avisoLoginIT';

function estaEnSubcarpetaPages() {
    if (typeof window === 'undefined') return false;
    return String(window.location?.pathname || '').includes('/pages/');
}

export function obtenerRutaLogin() {
    return estaEnSubcarpetaPages() ? '../index.html' : './index.html';
}

export function obtenerRutaHome() {
    return estaEnSubcarpetaPages() ? '../home.html' : './home.html';
}

export function guardarMensajeLogin(mensaje) {
    if (!mensaje || typeof sessionStorage === 'undefined') return;
    try {
        sessionStorage.setItem(CLAVE_AVISO_LOGIN, String(mensaje));
    } catch (_) {
        // Ignorar si sessionStorage no está disponible
    }
}

export function consumirMensajeLogin() {
    if (typeof sessionStorage === 'undefined') return null;
    try {
        const msg = sessionStorage.getItem(CLAVE_AVISO_LOGIN);
        if (msg) sessionStorage.removeItem(CLAVE_AVISO_LOGIN);
        return msg || null;
    } catch (_) {
        return null;
    }
}

export function guardarSesion(data) {
    const HORAS_DURACION = 2;
    const tiempoExpiracion = new Date().getTime() + (HORAS_DURACION * 60 * 60 * 1000);

    // Armamos el paquete con TODOS los datos, incluyendo el calendario
    const paqueteSesion = {
        token: data.token || '',
        usuarioActual: data.perfil || {},
        aspirantesGlobales: data.datos || [],
        permisos_docente: data.permisos_docente || [],
        eventosGlobales: data.calendario,
        expira: tiempoExpiracion
    };

    localStorage.setItem(CLAVE_SESION, JSON.stringify(paqueteSesion));
}

export function verificarSesionPrevia() {
    const dataGuardada = localStorage.getItem(CLAVE_SESION);

    if (!dataGuardada) {
        return { activa: false, motivo: 'ausente' };
    }

    let sesion;
    try {
        sesion = JSON.parse(dataGuardada);
    } catch (_) {
        console.warn('Sesión local corrupta. Limpiando almacenamiento.');
        cerrarSesion(false);
        return { activa: false, motivo: 'corrupta' };
    }

    if (!sesion || typeof sesion !== 'object') {
        cerrarSesion(false);
        return { activa: false, motivo: 'corrupta' };
    }

    const ahora = new Date().getTime();
    if (!sesion.expira || ahora > sesion.expira) {
        console.warn("La sesión expiró por tiempo límite. Requiere nuevo login.");
        cerrarSesion(false);
        return { activa: false, motivo: 'expirada' };
    }

    const usuario = sesion.usuarioActual || sesion.usuario;
    if (!sesion.token || !usuario || !usuario.email) {
        console.warn('Falta token o email de usuario en la sesión. Requiere nuevo login.');
        cerrarSesion(false);
        return { activa: false, motivo: 'invalida' };
    }

    return {
        activa: true,
        token: sesion.token,
        usuario,
        aspirantes: sesion.aspirantesGlobales || sesion.aspirantes || [],
        permisos_docente: sesion.permisos_docente || sesion.permisos_materias || [],
        eventosGlobales: sesion.eventosGlobales || []
    };
}

export function cerrarSesion(redirigir = true, urlDestino = null) {
    if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(CLAVE_SESION);
        localStorage.removeItem('eventosGlobales');
        localStorage.removeItem('token_sesion');
    }

    if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('eventosGlobales');
        sessionStorage.removeItem('cacheEstadoDashboardReporte');
    }

    if (redirigir && typeof window !== 'undefined') {
        window.location.replace(urlDestino || obtenerRutaLogin());
    }
}

