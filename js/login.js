// =================================================================
// login.js — Controlador exclusivo de la página de acceso (index.html)
// =================================================================
import * as Api from './api.js';
import * as Auth from './auth.js';
import * as UI from './ui.js';

/**
 * Cruza el padrón de aspirantes con las notas crudas devueltas por el backend en el login.
 */
export function cruzarDatosAspirantesNotas(aspirantes, notasCrudas) {
    if (!aspirantes || aspirantes.length === 0) return [];

    // Si el backend ya ensambló las notas o no vienen notas crudas sueltas, preservamos los aspirantes intactos
    if (!notasCrudas || !Array.isArray(notasCrudas) || notasCrudas.length <= 1) {
        return aspirantes;
    }

    const mapaNotas = {};

    // Empezamos de 1 para saltar los encabezados de la hoja
    for (let i = 1; i < notasCrudas.length; i++) {
        const id = String(notasCrudas[i][0]).trim();
        if (!id) continue;

        const materia = String(notasCrudas[i][1] || '').toLowerCase().trim();
        const instancia = String(notasCrudas[i][2] || '').trim();
        const nota = parseFloat(notasCrudas[i][3]);

        if (!mapaNotas[id]) {
            mapaNotas[id] = {};
        }

        const sufijo = instancia === 'bloque_1er_ev' ? '1er_ev' : 'final';
        mapaNotas[id][`nota_${sufijo}_${materia}`] = nota;
        mapaNotas[id][`estado_${materia}`] = 'Presente';
    }

    aspirantes.forEach(asp => {
        const idInscripcion = asp.id_inscripcion !== undefined ? String(asp.id_inscripcion).trim() : '';
        asp.datos_examen = mapaNotas[idInscripcion] || {};
    });

    return aspirantes;
}

async function iniciarSesion(e) {
    e.preventDefault();

    const email = document.getElementById('loginEmail')?.value || '';
    const clave = document.getElementById('loginClave')?.value || '';

    UI.setEstadoCargaLogin(true);

    try {
        const data = await Api.peticionLogin(email, clave);

        if (data.exito) {
            const aspirantesCrudos = data.datos || [];
            const notasCrudas = data.notas_crudas || [];
            data.datos = cruzarDatosAspirantesNotas(aspirantesCrudos, notasCrudas);

            Auth.guardarSesion(data);
            window.location.replace(Auth.obtenerRutaHome());
            return;
        }

        if (typeof Swal !== 'undefined') {
            Swal.fire({
                icon: 'error',
                title: 'Credenciales Incorrectas',
                text: data.mensaje || 'El correo o la contraseña ingresados son incorrectos.',
                confirmButtonColor: '#073a86',
                confirmButtonText: 'Entendido'
            });
        } else {
            alert(data.mensaje || 'El correo o la contraseña ingresados son incorrectos.');
        }
    } catch (error) {
        console.error(error);
        if (typeof Swal !== 'undefined') {
            Swal.fire({
                icon: 'error',
                title: 'Error de Conexión',
                text: 'Ocurrió un error al intentar conectar con el servidor.',
                confirmButtonColor: '#073a86',
                confirmButtonText: 'Reintentar'
            });
        } else {
            alert('Ocurrió un error al intentar conectar con el servidor.');
        }
    } finally {
        UI.setEstadoCargaLogin(false);
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        const sesion = Auth.verificarSesionPrevia();
        if (sesion.activa) {
            window.location.replace(Auth.obtenerRutaHome());
            return;
        }

        const avisoPendiente = Auth.consumirMensajeLogin();
        if (avisoPendiente && typeof Swal !== 'undefined') {
            Swal.fire({
                icon: 'warning',
                title: 'Atención',
                text: avisoPendiente,
                confirmButtonColor: '#073a86',
                confirmButtonText: 'Entendido'
            });
        }

        const btnVerClave = document.getElementById('btnVerClave');
        if (btnVerClave) {
            btnVerClave.addEventListener('click', (e) => {
                e.preventDefault();
                const inputClave = document.getElementById('loginClave');
                const iconoOjo = document.getElementById('iconoOjo');
                if (!inputClave || !iconoOjo) return;

                const esPassword = inputClave.type === 'password';
                inputClave.type = esPassword ? 'text' : 'password';
                iconoOjo.classList.toggle('bi-eye', !esPassword);
                iconoOjo.classList.toggle('bi-eye-slash', esPassword);
            });
        }

        document.getElementById('loginForm')?.addEventListener('submit', iniciarSesion);
    });
}
