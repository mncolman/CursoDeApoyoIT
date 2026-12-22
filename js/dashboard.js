import * as Api from './api.js';
import * as Auth from './auth.js';
import * as UI from './ui.js';
import * as UImetrics from './ui-metricas.js';
import * as Filtros from './filters.js';
import * as Utils from './utils.js';


// Importamos el estado y la función
import { EstadoDashboard, cargarDatosEstadisticos } from './api.js';

// Constantes de colores institucionales alineadas con los gráficos del Reporte Final
const COLOR_MATEMATICA = { borde: '#ac1a21', fondo: 'rgba(172, 26, 33, 0.28)' };
const COLOR_LENGUA = { borde: '#1b396a', fondo: 'rgba(27, 57, 106, 0.28)' };
const COLOR_DIBUJO = { borde: '#495057', fondo: 'rgba(73, 80, 87, 0.28)' };

document.addEventListener('DOMContentLoaded', async () => {
    // 1. Guardia de seguridad en el cliente y configuración de barra superior
    if (!verificarAccesoDirectivo()) return;

    UImetrics.inicializarPanelFlotanteFiltros();
    UImetrics.inicializarEventosExamenVsCursillo();

    // Cierra automáticamente el menú hamburguesa al elegir una subtab en móviles y hace scroll al inicio
    const menuCollapse = document.getElementById('collapsibleTabs');
    document.querySelectorAll('#collapsibleTabs .nav-link').forEach(link => {
        link.addEventListener('click', () => {
            if (window.innerWidth < 992 && menuCollapse && typeof bootstrap !== 'undefined') {
                bootstrap.Collapse.getInstance(menuCollapse)?.hide();
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    });

    // =================================================================
    // 2. LISTENERS DE FILTROS EN TIEMPO REAL
    // =================================================================

    document.getElementById('filtro-etapa-evaluacion')?.addEventListener('change', () => {
        actualizarDashboardFiltrado();
    });

    document.getElementById('filtro-merito-min')?.addEventListener('input', () => {
        actualizarDashboardFiltrado();
    });

    document.getElementById('filtro-merito-max')?.addEventListener('input', () => {
        actualizarDashboardFiltrado();
    });

    // Escuchamos el selector global de comisión y los dos buscadores específicos en tiempo real
    document.getElementById('filtro-global-comision')?.addEventListener('change', () => {
        actualizarDashboardFiltrado();
    });

    document.getElementById('buscador-nombre-alumno')?.addEventListener('input', () => {
        actualizarDashboardFiltrado();
    });
    document.getElementById('buscador-escuela-alumno')?.addEventListener('input', () => {
        actualizarDashboardFiltrado();
    });

    document.getElementById('btn-restablecer-filtros-globales')?.addEventListener('click', () => {
        const etapaEl = document.getElementById('filtro-etapa-evaluacion');
        const comisionEl = document.getElementById('filtro-global-comision');
        const nombreEl = document.getElementById('buscador-nombre-alumno');
        const escuelaEl = document.getElementById('buscador-escuela-alumno');
        const minEl = document.getElementById('filtro-merito-min');
        const maxEl = document.getElementById('filtro-merito-max');

        if (etapaEl) etapaEl.value = 'oficial';
        if (comisionEl) comisionEl.value = 'todas';
        if (nombreEl) nombreEl.value = '';
        if (escuelaEl) escuelaEl.value = '';
        if (minEl) minEl.value = '';
        if (maxEl) maxEl.value = '';

        actualizarDashboardFiltrado();
    });

    // =================================================================
    // 3. DISPARADORES DE CARGA (Sin tareas duplicadas)
    // =================================================================

    // Opción A: Botón "Actualizar" (Fuerza la descarga de datos nuevos)
    document.getElementById('btn-actualizar-graficos')?.addEventListener('click', async () => {
        const exito = await cargarDatosEstadisticos();
        if (exito) {
            inicializarYRenderizarDashboard();
        }
    });

    // Listeners para los selectores de área y orden de la tabla docente
    const refrescarTablaDocentes = () => {
        const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
        UImetrics.renderizarTablaDocentes(alumnosFiltrados);
    };
    document.getElementById('select-area-docentes-tabla')?.addEventListener('change', refrescarTablaDocentes);
    document.getElementById('select-ordenar-docentes-tabla')?.addEventListener('change', refrescarTablaDocentes);

    document.getElementById('select-filtro-comision')?.addEventListener('change', (e) => {
        const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
        UImetrics.renderizarGraficoComisiones(alumnosFiltrados, e.target.value);
    });

    // 2. Escuchamos el cambio de píldora (General / Matemática / Lengua / Dibujo)
    document.querySelectorAll('input[name="btn-distribucion"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
            UImetrics.renderizarGraficoDistribucion(alumnosFiltrados, e.target.value);
        });
    });

    // Escuchamos el cambio en el selector de orden de abandono por comisión (pestaña Exámenes)
    document.getElementById('select-orden-abandono-comision')?.addEventListener('change', () => {
        UImetrics.renderizarTablaAbandonoComisiones(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
    });

    // Listeners para el gráfico de Rendimiento por Comisión según Enunciado (pestaña Exámenes)
    const refrescarGraficoEnunciadoComision = () => {
        const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
        UImetrics.actualizarGraficoEnunciadoComisiones(alumnosFiltrados, Filtros.obtenerEtapaSeleccionada());
    };
    document.getElementById('select-materia-enunciado-comision')?.addEventListener('change', refrescarGraficoEnunciadoComision);
    document.getElementById('select-inciso-enunciado-comision')?.addEventListener('change', refrescarGraficoEnunciadoComision);
    document.getElementById('select-orden-enunciado-comision')?.addEventListener('change', refrescarGraficoEnunciadoComision);

    // Escuchamos el cambio en el selector de orden de comisiones
    document.getElementById('select-ordenar-comisiones')?.addEventListener('change', () => {
        const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
        UImetrics.renderizarTablaComisiones(alumnosFiltrados);
    });

    // Escuchamos el cambio en el selector de modo y orden de la tabla de calificaciones (subtab Resumen)
    const refrescarTablaResumen = () => {
        const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
        UImetrics.renderizarTablaMerito(alumnosFiltrados);
    };
    document.getElementById('select-modo-tabla-resumen')?.addEventListener('change', refrescarTablaResumen);
    document.getElementById('select-orden-tabla-resumen')?.addEventListener('change', refrescarTablaResumen);

    // Selector de género en el Diagrama de Venn (Todos / Masculino / Femenino)
    document.querySelectorAll('input[name="btn-venn-genero"]').forEach(radio => {
        radio.addEventListener('change', () => {
            const etapaActiva = Filtros.obtenerEtapaSeleccionada();
            const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
            UImetrics.renderizarVennAprobados(alumnosFiltrados, etapaActiva);
        });
    });

    // Modal y listeners para descargar el listado de calificaciones desde el subtab Resumen (respetando filtros activos)
    const cerrarModalDescargaResumen = () => {
        const modalEl = document.getElementById('modalDescargaResumen');
        if (modalEl && typeof bootstrap !== 'undefined') {
            bootstrap.Modal.getInstance(modalEl)?.hide();
        }
    };
    document.getElementById('modalDescargaResumen')?.addEventListener('show.bs.modal', () => {
        UImetrics.actualizarEstadoBotonesResultadosFinales();
    });
    document.getElementById('btn-descargar-resumen-actual')?.addEventListener('click', () => {
        const formato = document.getElementById('formatoResumenExcel')?.checked ? 'excel' : 'pdf';
        cerrarModalDescargaResumen();
        UImetrics.descargarListadoNotasResumen(formato);
    });
    document.getElementById('btn-descargar-resumen-alfabetico-pdf')?.addEventListener('click', () => {
        cerrarModalDescargaResumen();
        UImetrics.descargarListadoAlfabeticoResumenPDF();
    });
    UImetrics.actualizarEstadoBotonesResultadosFinales();
    document.getElementById('btn-descargar-resultados-finales-pdf')?.addEventListener('click', () => {
        cerrarModalDescargaResumen();
        UImetrics.descargarPlanillaResultadosFinalesPDF();
    });
    document.getElementById('btn-descargar-no-orden-merito-pdf')?.addEventListener('click', () => {
        cerrarModalDescargaResumen();
        UImetrics.descargarNoAccedieronMeritoPDF();
    });
    document.getElementById('btn-descargar-revision-matematica-pdf')?.addEventListener('click', () => {
        cerrarModalDescargaResumen();
        UImetrics.descargarPlanillaRevisionDocenteTutorPDF('matematica');
    });
    document.getElementById('btn-descargar-revision-lengua-pdf')?.addEventListener('click', () => {
        cerrarModalDescargaResumen();
        UImetrics.descargarPlanillaRevisionDocenteTutorPDF('lengua');
    });
    document.getElementById('btn-descargar-revision-dibujo-pdf')?.addEventListener('click', () => {
        cerrarModalDescargaResumen();
        UImetrics.descargarPlanillaRevisionDocenteTutorPDF('dibujo');
    });

    // Carga automática al abrir dashboard.html
    const sinDatos = !EstadoDashboard.alumnos || EstadoDashboard.alumnos.length === 0;
    if (sinDatos) {
        const exito = await cargarDatosEstadisticos();
        if (exito) {
            inicializarYRenderizarDashboard();
        }
    } else {
        inicializarYRenderizarDashboard();
    }
});


function inicializarYRenderizarDashboard() {
    UImetrics.inicializarFiltrosMerito();
    UImetrics.inicializarSelectorComisiones(EstadoDashboard.alumnos);
    actualizarDashboardFiltrado();
}


// Actualización integral reactiva a Etapa + Rango de Mérito + Buscador
function actualizarDashboardFiltrado() {
    const etapaActiva = Filtros.obtenerEtapaSeleccionada();

    // Actualizamos dinámicamente el encabezado de la primera columna ("Orden de Mérito" en Examen Ingreso, "Nº" en Cursillo)
    const textoColumnaPosicion = etapaActiva === 'oficial' ? 'Orden de Mérito' : 'Nº';
    document.querySelectorAll('.th-columna-merito-dinamica').forEach(th => {
        th.textContent = textoColumnaPosicion;
    });

    // 1. Proyectamos todo el padrón a la etapa seleccionada para KPIs Globales y padrón de Alumnos
    const padronProyectadoEtapa = Filtros.proyectarAlumnosPorEtapa(
        EstadoDashboard.alumnos,
        EstadoDashboard.cursillo,
        etapaActiva
    );

    // 2. Obtenemos el recorte filtrado y ordenado por mérito de la etapa activa
    const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(
        EstadoDashboard.alumnos,
        EstadoDashboard.cursillo
    );

    // 3. KPIs Globales (Fila 1 y 2 de Resumen), Diagrama de Venn de Aprobados y Tabla de Orden de Mérito
    UImetrics.calcularKpisGlobales(padronProyectadoEtapa);
    UImetrics.renderizarVennAprobados(alumnosFiltrados, etapaActiva);
    UImetrics.renderizarTablaMerito(alumnosFiltrados);
    UImetrics.calcularMiniKpisFiltrados(alumnosFiltrados);

    // 4. Sub-pestaña Exámenes: Mostrar/ocultar radares de incisos según si es Examen Oficial o Cursillo
    const contenedorRadares = document.getElementById('contenedor-radares');
    const avisoIncisos = document.getElementById('aviso-incisos-solo-oficial');

    if (etapaActiva === 'oficial') {
        if (contenedorRadares) contenedorRadares.classList.remove('d-none');
        if (avisoIncisos) {
            avisoIncisos.classList.add('d-none');
            avisoIncisos.classList.remove('d-flex');
        }
        UImetrics.renderizarRadarDinamico('matematica', 'radarMatematica', COLOR_MATEMATICA.borde, COLOR_MATEMATICA.fondo, alumnosFiltrados);
        UImetrics.renderizarRadarDinamico('lengua', 'radarLengua', COLOR_LENGUA.borde, COLOR_LENGUA.fondo, alumnosFiltrados);
        UImetrics.renderizarRadarDinamico('dibujo', 'radarDibujo', COLOR_DIBUJO.borde, COLOR_DIBUJO.fondo, alumnosFiltrados);
    } else {
        // En etapas del cursillo no hay desglose por incisos: ocultamos los 3 radares y mostramos el aviso institucional
        if (contenedorRadares) contenedorRadares.classList.add('d-none');
        if (avisoIncisos) {
            avisoIncisos.classList.remove('d-none');
            avisoIncisos.classList.add('d-flex');
        }
    }

    // Histograma de distribución de notas (funciona en las 3 etapas)
    UImetrics.renderizarGraficoDistribucion(alumnosFiltrados);
    UImetrics.actualizarRankingContenidos(alumnosFiltrados, EstadoDashboard.examenes);
    UImetrics.renderizarTablaAsistenciaEtapas(EstadoDashboard.alumnos, EstadoDashboard.cursillo);
    UImetrics.actualizarGraficoEnunciadoComisiones(alumnosFiltrados, etapaActiva);

    // 5. Sub-pestaña Comisiones
    const comisionSeleccionada = document.getElementById('select-filtro-comision')?.value || 'todas';
    UImetrics.renderizarGraficoComisiones(alumnosFiltrados, comisionSeleccionada);
    UImetrics.renderizarTablaComisiones(alumnosFiltrados);

    // 6. Sub-pestaña Docentes
    UImetrics.renderizarRadarsDocentes(alumnosFiltrados);
    UImetrics.renderizarTablaDocentes(alumnosFiltrados);

    // 7. Sub-pestaña Alumnos (Procedencia)
    UImetrics.actualizarPestanaAlumnos(alumnosFiltrados, padronProyectadoEtapa);

    // 8. Sub-pestaña Examen vs Cursillo (siempre compara las 3 etapas ignorando el selector de etapa individual)
    UImetrics.actualizarPestanaExamenVsCursillo(alumnosFiltrados, EstadoDashboard.cursillo);
}


function verificarAccesoDirectivo() {
    const sesion = Auth.verificarSesionPrevia();
    if (!sesion.activa) {
        // Si no hay sesión activa o expiró, rebota al login principal
        if (sesion.motivo === 'expirada') {
            Auth.guardarMensajeLogin('Tu sesión expiró por inactividad. Ingresá nuevamente.');
        }
        window.location.replace('../index.html');
        return false;
    }

    const usuario = sesion.usuario || {};
    const rol = (usuario.rol || '').toUpperCase();

    // Verificar si el rol tiene permiso para ver este dashboard (Exclusivo ADMI)
    if (rol !== 'ADMI' && rol !== 'ADMIN') {
        alert('Acceso restringido: El Reporte Estadístico es exclusivo para Administradores.');
        console.warn("Rol sin permiso para métricas:", usuario.rol);
        window.location.replace('../home.html');
        return false;
    }

    // Mostrar usuario en navbar y conectar botón de cerrar sesión
    const userNameDisplay = document.getElementById('userNameDisplay');
    if (userNameDisplay) {
        userNameDisplay.textContent = `${usuario.nombre || 'Usuario'} (${usuario.rol})`;
    }

    const btnCerrarSesion = document.getElementById('btnCerrarSesion');
    if (btnCerrarSesion) {
        btnCerrarSesion.addEventListener('click', () => {
            Auth.cerrarSesion(true);
        });
    }

    return true;
}
