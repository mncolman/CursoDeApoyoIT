// =================================================================
// reporte-ui.js — Controlador de Vista Previa y Borradores del Reporte Final
// =================================================================
import * as Auth from './auth.js';
import { EstadoDashboard, cargarDatosEstadisticos } from './api.js';
import { logoIT, logoUNT } from './assets.js';
import { construirDatosReporteFinal } from './reporte-datos.js';
import { generarReporteFinalPDF } from './reporte-pdf.js';
import {
    generarGraficoRadarIncisos,
    generarGraficoDistribucionEtapa,
    generarGraficoEnunciadoComision,
    generarGraficoComisiones3Etapas,
    generarGraficoRadarDocentesEtapa,
    generarGraficoRadarDocentesSuperpuesto,
    generarGraficoCurvaEvolucion,
    construirSvgVennReporte,
    generarImagenVennDataUrl
} from './reporte-graficos.js';

const STORAGE_OBS_PREFIJO = 'it_unt_reporte_final_obs_v1_';

let estadoReporte = {
    config: null,
    datos: null,
    observaciones: {},
    imagenesCache: {}
};

let timerRender = null;
let renderSecuencia = 0;

function escaparHtml(texto) {
    return String(texto ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function verificarAccesoReporte() {
    const sesion = Auth.verificarSesionPrevia();
    if (!sesion.activa) {
        if (sesion.motivo === 'expirada') {
            Auth.guardarMensajeLogin('Tu sesión expiró por inactividad. Ingresá nuevamente.');
        }
        window.location.replace('../index.html');
        return false;
    }
    const rol = (sesion.usuario?.rol || '').toUpperCase();
    if (rol !== 'ADMI' && rol !== 'ADMIN') {
        alert('Acceso restringido: El Generador de Reporte Final es exclusivo para Administradores.');
        window.location.replace('../home.html');
        return false;
    }
    return true;
}

async function hidratarDatosIniciales(forzarRecarga = false) {
    if (!forzarRecarga && window.opener?.EstadoDashboard?.alumnos?.length > 0) {
        Object.assign(EstadoDashboard, window.opener.EstadoDashboard);
        return true;
    }

    if (!forzarRecarga) {
        try {
            const cacheRaw = sessionStorage.getItem('cacheEstadoDashboardReporte');
            if (cacheRaw) {
                const parsed = JSON.parse(cacheRaw);
                if (Array.isArray(parsed?.alumnos) && parsed.alumnos.length > 0) {
                    Object.assign(EstadoDashboard, parsed);
                    return true;
                }
            }
        } catch (_e) { /* Continuar a recarga GAS */ }
    }

    return await cargarDatosEstadisticos();
}

function leerConfigDesdeDOM() {
    const tipoCorte = document.querySelector('input[name="rep-corte-tipo"]:checked')?.value || 'todos';
    const enunciadosSeleccionados = Array.from(document.querySelectorAll('.rep-enunciado-chk:checked'))
        .map(chk => chk.value);

    return {
        titulo: document.getElementById('rep-titulo')?.value?.trim() || 'INFORME FINAL DEL CURSO DE APOYO E INGRESO',
        subtitulo: document.getElementById('rep-subtitulo')?.value?.trim() || 'Ciclo Lectivo 2027 — Instituto Técnico (U.N.T.)',
        incluirPortada: document.getElementById('rep-incluir-portada')?.checked ?? true,
        incluirIndice: document.getElementById('rep-incluir-indice')?.checked ?? true,
        docentesModo: document.getElementById('rep-modo-docentes')?.value || 'separado',
        corte: {
            tipo: tipoCorte,
            desde: parseInt(document.getElementById('rep-rango-desde')?.value, 10) || 1,
            hasta: parseInt(document.getElementById('rep-rango-hasta')?.value, 10) || 90,
            soloAprobados3: document.getElementById('rep-solo-aprobados3')?.checked ?? false,
            comision: document.getElementById('rep-filtro-comision')?.value || 'todas'
        },
        secciones: {
            resumen: document.getElementById('sec-chk-resumen')?.checked ?? true,
            radares: document.getElementById('sec-chk-radares')?.checked ?? true,
            distribucion: document.getElementById('sec-chk-distribucion')?.checked ?? true,
            ranking: document.getElementById('sec-chk-ranking')?.checked ?? true,
            presentismo: document.getElementById('sec-chk-presentismo')?.checked ?? true,
            enunciados: document.getElementById('sec-chk-enunciados')?.checked ?? true,
            comisiones: document.getElementById('sec-chk-comisiones')?.checked ?? true,
            docentes: document.getElementById('sec-chk-docentes')?.checked ?? true,
            procedencia: document.getElementById('sec-chk-procedencia')?.checked ?? true,
            evolucion: document.getElementById('sec-chk-evolucion')?.checked ?? true
        },
        enunciadosSeleccionados,
        procedencia: {
            limite: Math.max(1, parseInt(document.getElementById('rep-proc-limite')?.value, 10) || 90),
            topEscuelas: Math.max(1, parseInt(document.getElementById('rep-proc-top-escuelas')?.value, 10) || 20),
            soloAprobados3: document.getElementById('rep-proc-aprobados3')?.checked ?? true
        },
        evolucion: {
            incluirMatriz: document.getElementById('rep-evo-incluir-matriz')?.checked ?? true,
            topN: Math.max(1, parseInt(document.getElementById('rep-evo-topn')?.value, 10) || 15),
            soloAprobados3: document.getElementById('rep-evo-aprobados3')?.checked ?? true,
            modo: document.getElementById('rep-evo-modo')?.value || '1a3'
        }
    };
}

function claveStorageObs(tipoCorte) {
    return `${STORAGE_OBS_PREFIJO}${tipoCorte || 'todos'}`;
}

function cargarObservaciones(tipoCorte) {
    try {
        const raw = localStorage.getItem(claveStorageObs(tipoCorte));
        const parsed = raw ? JSON.parse(raw) : {};
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_e) {
        return {};
    }
}

function guardarObservaciones(tipoCorte, mapaObs) {
    try {
        localStorage.setItem(claveStorageObs(tipoCorte), JSON.stringify(mapaObs || {}));
    } catch (_e) { /* Ignorar cuota llena */ }
}

function poblarSelectComisiones(alumnos = []) {
    const select = document.getElementById('rep-filtro-comision');
    if (!select) return;
    const actual = select.value || 'todas';
    const coms = Array.from(new Set(
        alumnos.map(a => String(a['Comisión'] ?? a['Comision'] ?? a.comision ?? '').trim()).filter(c => c && c !== '-')
    )).sort((a, b) => (Number(a) || 999) - (Number(b) || 999));

    select.innerHTML = `<option value="todas">Todas las Comisiones</option>` +
        coms.map(c => `<option value="${escaparHtml(c)}">Comisión ${escaparHtml(c)}</option>`).join('');
    if (coms.includes(actual)) select.value = actual;
}

function poblarSelectorEnunciados(catalogo = []) {
    const cont = document.getElementById('rep-lista-enunciados');
    if (!cont) return;
    if (!catalogo.length) {
        cont.innerHTML = '<span class="text-muted small">Sin estructura de enunciados cargada.</span>';
        return;
    }

    const seleccionadosPrevios = new Set(
        Array.from(document.querySelectorAll('.rep-enunciado-chk:checked')).map(c => c.value)
    );

    const grupos = { matematica: [], lengua: [], dibujo: [] };
    catalogo.forEach(item => {
        if (!grupos[item.materia]) grupos[item.materia] = [];
        grupos[item.materia].push(item);
    });

    const titulos = { matematica: 'Matemática', lengua: 'Lengua', dibujo: 'Dibujo' };
    cont.innerHTML = Object.entries(grupos)
        .filter(([, arr]) => arr.length > 0)
        .map(([mat, arr]) => `
            <div class="mb-2">
                <div class="fw-bold text-primary small mb-1">${escaparHtml(titulos[mat] || mat)}</div>
                ${arr.map(item => `
                    <div class="form-check mb-0">
                        <input class="form-check-input rep-enunciado-chk" type="checkbox"
                            id="chk-en-${escaparHtml(item.id)}" value="${escaparHtml(item.id)}"
                            ${seleccionadosPrevios.has(item.id) ? 'checked' : ''}>
                        <label class="form-check-label" for="chk-en-${escaparHtml(item.id)}" style="font-size: 0.74rem;">
                            <strong>Inc. ${escaparHtml(item.inciso)}:</strong> ${escaparHtml(item.descripcion)}
                        </label>
                    </div>
                `).join('')}
            </div>
        `).join('');

    actualizarContadorEnunciados();
}

function actualizarContadorEnunciados() {
    const cnt = document.querySelectorAll('.rep-enunciado-chk:checked').length;
    const el = document.getElementById('rep-cnt-enunciados');
    if (el) el.textContent = `${cnt} selec.`;
}

function bloqueObservacion(clave, etiqueta, placeholder = 'Escribí acá tu análisis u observación para esta sección (si queda vacío no se imprime en el PDF)...') {
    const val = estadoReporte.observaciones[clave] || '';
    return `
        <div class="reporte-obs-box mt-3 p-3 rounded">
            <label class="form-label small fw-bold text-secondary mb-1">
                <i class="bi bi-pencil-square me-1 text-primary"></i>${escaparHtml(etiqueta)}
            </label>
            <textarea class="form-control reporte-obs-input" rows="2"
                data-obs-key="${escaparHtml(clave)}"
                placeholder="${escaparHtml(placeholder)}">${escaparHtml(val)}</textarea>
        </div>
    `;
}

function imgHtml(dataUrl, alt) {
    if (!dataUrl) {
        return '<div class="text-center text-muted small py-3 border rounded bg-light">Sin datos suficientes para graficar.</div>';
    }
    return `<img src="${dataUrl}" alt="${escaparHtml(alt)}" class="reporte-chart-img">`;
}

async function generarImagenesReporte(datos, config) {
    const imgs = {
        vennPng: null,
        vennEtapas: { es: null, ee: null, of: null },
        radares: {},
        distribuciones: {},
        enunciados: {},
        comisiones: {},
        docentes: {},
        procedencia: {},
        curvaEvolucion: null
    };

    const sedes = config.secciones;
    if (sedes.resumen) {
        const vpe = datos.resumen.vennPorEtapa || {};
        const [pngES, pngEE, pngOF] = await Promise.all([
            vpe.es?.general ? generarImagenVennDataUrl(vpe.es.general) : Promise.resolve(null),
            vpe.ee?.general ? generarImagenVennDataUrl(vpe.ee.general) : Promise.resolve(null),
            generarImagenVennDataUrl(vpe.of?.general || datos.resumen.venn.general)
        ]);
        imgs.vennEtapas = { es: pngES, ee: pngEE, of: pngOF };
        imgs.vennPng = pngOF;
    }

    if (sedes.radares) {
        ['matematica', 'lengua', 'dibujo'].forEach(m => {
            const tit = m === 'matematica' ? 'Matemática' : (m === 'lengua' ? 'Lengua' : 'Dibujo');
            imgs.radares[m] = generarGraficoRadarIncisos(m, datos.radaresExamen[m], `${tit} — Incisos`);
        });
    }

    if (sedes.distribucion) {
        ['matematica', 'lengua', 'dibujo'].forEach(m => {
            const d = datos.distribuciones3Etapas[m];
            imgs.distribuciones[m] = {
                es: generarGraficoDistribucionEtapa(m, d.etiquetas, d.seguimiento, d.maxFrecuencia, '1º Eval. Seguimiento'),
                ee: generarGraficoDistribucionEtapa(m, d.etiquetas, d.ensayo, d.maxFrecuencia, '2º Ensayo Examen'),
                of: generarGraficoDistribucionEtapa(m, d.etiquetas, d.oficial, d.maxFrecuencia, '3º Examen Ingreso')
            };
        });
    }

    if (sedes.enunciados && datos.enunciadosPorComision.length > 0) {
        datos.enunciadosPorComision.forEach(item => {
            imgs.enunciados[item.id] = generarGraficoEnunciadoComision(item);
        });
    }

    if (sedes.comisiones) {
        ['matematica', 'lengua', 'dibujo'].forEach(m => {
            imgs.comisiones[m] = generarGraficoComisiones3Etapas(m, datos.comisiones3Etapas.graficosPorArea[m]);
        });
    }

    if (sedes.docentes) {
        ['matematica', 'lengua', 'dibujo'].forEach(m => {
            const dArea = datos.docentes3Etapas.porArea[m];
            if (config.docentesModo === 'superpuesto') {
                imgs.docentes[m] = {
                    modo: 'superpuesto',
                    superpuesto: generarGraficoRadarDocentesSuperpuesto(m, dArea)
                };
            } else {
                imgs.docentes[m] = {
                    modo: 'separado',
                    es: generarGraficoRadarDocentesEtapa(m, dArea.docentes, dArea.seguimiento, '1º Seguimiento'),
                    ee: generarGraficoRadarDocentesEtapa(m, dArea.docentes, dArea.ensayo, '2º Ensayo'),
                    of: generarGraficoRadarDocentesEtapa(m, dArea.docentes, dArea.oficial, '3º Examen Ingreso')
                };
            }
        });
    }

    if (sedes.evolucion) {
        imgs.curvaEvolucion = generarGraficoCurvaEvolucion(datos.evolucionCursilloVsIngreso.curva);
    }

    return imgs;
}

function construirSeccionesHtml(datos, config, imgs) {
    const s = config.secciones;
    const indiceEntradas = [];
    const bloquesHtml = [];
    let num = 0;

    const pushSec = (id, titulo, cuerpoHtml) => {
        num++;
        const tituloNumerado = `${num}. ${titulo}`;
        indiceEntradas.push({ id: `preview-sec-${id}`, titulo: tituloNumerado });
        bloquesHtml.push(`
            <article id="preview-sec-${id}" class="mb-5">
                <h5 class="fw-bold text-uppercase reporte-sec-titulo mb-3">${escaparHtml(tituloNumerado)}</h5>
                ${cuerpoHtml}
            </article>
        `);
    };

    if (s.resumen) {
        const r = datos.resumen;
        const pct = (part, tot) => tot > 0 ? `${((part / tot) * 100).toFixed(1)}%` : '0.0%';
        const vpe = r.vennPorEtapa || { es: r.venn, ee: r.venn, of: r.venn };

        const renderBloqueVennEtapa = (tituloEtapa, colorBorde, vennEtapa) => {
            const vg = vennEtapa?.general || { soloLengua: 0, soloMatematica: 0, soloDibujo: 0, lenguaYMatematica: 0, lenguaYDibujo: 0, matematicaYDibujo: 0, lasTres: 0, ninguna: 0, total: 0 };
            const vm = vennEtapa?.varones || { lasTres: 0, total: 0 };
            const vf = vennEtapa?.mujeres || { lasTres: 0, total: 0 };
            return `
                <div class="border rounded p-3 bg-white mt-3" style="border-top: 3px solid ${colorBorde} !important;">
                    <h6 class="fw-bold mb-3" style="color:${colorBorde};">${escaparHtml(tituloEtapa)}</h6>
                    <div class="row g-3 align-items-center">
                        <div class="col-md-6 text-center">${construirSvgVennReporte(vg)}</div>
                        <div class="col-md-6 small">
                            <div class="p-2 rounded border mb-2" style="background-color:#f0fdf4;border-color:#bbf7d0!important;">
                                <div class="d-flex justify-content-between align-items-center">
                                    <span class="fw-bold text-success text-uppercase">Aprobaron las 3 áreas</span>
                                    <span class="fs-4 fw-bold text-success">${vg.lasTres} <small class="fs-6 text-muted">(${pct(vg.lasTres, vg.total)})</small></span>
                                </div>
                                <div class="mt-1 pt-1 border-top d-flex flex-wrap gap-2">
                                    <span class="badge bg-primary-subtle text-primary border">Varones: ${vm.lasTres} de ${vm.total} (${pct(vm.lasTres, vm.total)})</span>
                                    <span class="badge border" style="background:#fdf2f8;color:#be185d;">Mujeres: ${vf.lasTres} de ${vf.total} (${pct(vf.lasTres, vf.total)})</span>
                                </div>
                            </div>
                            <ul class="list-group list-group-flush border rounded">
                                <li class="list-group-item d-flex justify-content-between py-1"><span>Exactamente 2 áreas</span><strong>${vg.lenguaYMatematica + vg.lenguaYDibujo + vg.matematicaYDibujo}</strong></li>
                                <li class="list-group-item d-flex justify-content-between py-1"><span>Solo 1 área</span><strong>${vg.soloLengua + vg.soloMatematica + vg.soloDibujo}</strong></li>
                                <li class="list-group-item d-flex justify-content-between py-1"><span>Sin áreas aprobadas / Ausentes</span><strong class="text-danger">${vg.ninguna}</strong></li>
                            </ul>
                        </div>
                    </div>
                </div>
            `;
        };

        pushSec('resumen', 'Resumen del Examen de Ingreso y Aprobación por Área', `
            <div class="row g-2 mb-3">
                <div class="col-md-3 col-6"><div class="p-2 border rounded bg-light text-center"><small class="text-muted d-block">Aspirantes en corte</small><strong class="fs-5 text-dark">${r.inscriptos}</strong></div></div>
                <div class="col-md-3 col-6"><div class="p-2 border rounded bg-light text-center"><small class="text-muted d-block">Rindieron (≥1 área)</small><strong class="fs-5 text-primary">${r.rindieron}</strong></div></div>
                <div class="col-md-3 col-6"><div class="p-2 border rounded bg-light text-center"><small class="text-muted d-block">Promedio General</small><strong class="fs-5 text-success">${r.promedioGeneral.toFixed(2)}</strong></div></div>
                <div class="col-md-3 col-6"><div class="p-2 border rounded bg-light text-center"><small class="text-muted d-block">Máximo General</small><strong class="fs-5 text-dark">${r.maxGeneral.toFixed(2)}</strong></div></div>
            </div>

            <div class="table-responsive mb-3">
                <table class="table table-sm table-bordered align-middle text-center small mb-0">
                    <thead class="table-azul-institucional">
                        <tr><th>Área</th><th>Presentes</th><th>Ausentes</th><th>Promedio</th><th>Máxima</th><th>Aprobados (≥ 4)</th><th>Desaprobados</th><th>% Aprobación</th></tr>
                    </thead>
                    <tbody>
                        ${['matematica', 'lengua', 'dibujo'].map(k => {
                            const a = r.porArea[k];
                            return `<tr>
                                <td class="fw-bold text-start">${escaparHtml(a.nombre)}</td>
                                <td>${a.presentes}</td><td>${a.ausentes}</td>
                                <td class="fw-bold">${a.promedio.toFixed(2)}</td><td>${a.max.toFixed(2)}</td>
                                <td class="text-success fw-bold">${a.aprobados}</td>
                                <td class="text-danger">${a.desaprobados}</td>
                                <td><strong>${a.pctAprobacion}%</strong></td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>

            ${renderBloqueVennEtapa('Intersección de Aprobados por Área — 1º Evaluación de Seguimiento (ES)', '#495057', vpe.es)}
            ${renderBloqueVennEtapa('Intersección de Aprobados por Área — 2º Ensayo de Examen (EE)', '#1b396a', vpe.ee)}
            ${renderBloqueVennEtapa('Intersección de Aprobados por Área — 3º Examen de Ingreso (EI)', '#ac1a21', vpe.of)}
            ${bloqueObservacion('obs_resumen', 'Observación — Resumen del Examen de Ingreso')}
        `);
    }

    if (s.distribucion) {
        const materiasHtml = ['matematica', 'lengua', 'dibujo'].map(m => {
            const nombre = datos.distribuciones3Etapas[m].nombre;
            const dImg = imgs.distribuciones[m] || {};
            return `
                <div class="mb-4 p-3 border rounded bg-white">
                    <h6 class="fw-bold mb-2" style="color:#1b396a;">${escaparHtml(nombre)} — Comparativo 3 Etapas</h6>
                    <div class="row g-2">
                        <div class="col-md-4">${imgHtml(dImg.es, `${nombre} Seguimiento`)}</div>
                        <div class="col-md-4">${imgHtml(dImg.ee, `${nombre} Ensayo`)}</div>
                        <div class="col-md-4">${imgHtml(dImg.of, `${nombre} Ingreso`)}</div>
                    </div>
                    ${bloqueObservacion(`obs_dist_${m}`, `Observación — Distribución ${nombre}`)}
                </div>
            `;
        }).join('');
        pushSec('distribucion', 'Distribución de Calificaciones por Área (3 Etapas)', materiasHtml);
    }

    if (s.radares) {
        const dibujoEsBarras = (datos.radaresExamen?.dibujo?.etiquetas?.length ?? 0) < 3;
        const gridRadaresHtml = dibujoEsBarras
            ? `<div class="reporte-radares-grid-8020">
                    <div>${imgHtml(imgs.radares.matematica, 'Radar Matemática')}</div>
                    <div>${imgHtml(imgs.radares.lengua, 'Radar Lengua')}</div>
                    <div>${imgHtml(imgs.radares.dibujo, 'Gráfico Dibujo')}</div>
               </div>`
            : `<div class="row g-3">
                    <div class="col-md-4">${imgHtml(imgs.radares.matematica, 'Radar Matemática')}</div>
                    <div class="col-md-4">${imgHtml(imgs.radares.lengua, 'Radar Lengua')}</div>
                    <div class="col-md-4">${imgHtml(imgs.radares.dibujo, 'Radar Dibujo')}</div>
               </div>`;
        pushSec('radares', 'Desempeño por Ejes Temáticos — Exámenes de Ingreso', `
            ${gridRadaresHtml}
            ${bloqueObservacion('obs_radares', 'Observación — Radares por Inciso (Matemática, Lengua y Dibujo)')}
        `);
    }

    if (s.ranking) {
        const filas = datos.rankingContenidos;
        pushSec('ranking', 'Ranking Completo de Contenidos (Ordenado por % de Éxito)', `
            <div class="table-responsive">
                <table class="table table-sm table-striped table-bordered align-middle small mb-0">
                    <thead class="table-azul-institucional text-center">
                        <tr><th>#</th><th>Área</th><th>Inciso</th><th class="text-start">Contenido / Descripción</th><th>Puntaje Máx.</th><th>Prom. Alcanzado</th><th>% Éxito</th></tr>
                    </thead>
                    <tbody>
                        ${filas.length === 0 ? '<tr><td colspan="7" class="text-center text-muted py-3">Sin incisos evaluados.</td></tr>' : filas.map((f, idx) => `
                            <tr>
                                <td class="text-center fw-bold">${idx + 1}</td>
                                <td class="text-center">${escaparHtml(f.materiaNombre)}</td>
                                <td class="text-center fw-semibold">${escaparHtml(f.idInciso)}</td>
                                <td>${escaparHtml(f.descripcion)}</td>
                                <td class="text-center">${f.puntajeMaximo}</td>
                                <td class="text-center fw-bold">${f.puntuacionAlcanzada.toFixed(2)}</td>
                                <td class="text-center fw-bold">${f.porcentajeExito.toFixed(1)}%</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            ${bloqueObservacion('obs_ranking', 'Observación — Ranking de Contenidos')}
        `);
    }

    if (s.presentismo) {
        const p = datos.participacionPresentismo;
        pushSec('presentismo', 'Participación y Presentismo (Por Etapa y por Comisión)', `
            <h6 class="fw-bold text-secondary mb-2">A. Participación por Etapa (Base: ${p.totalBase} aspirantes)</h6>
            <div class="table-responsive mb-3">
                <table class="table table-sm table-bordered text-center align-middle small">
                    <thead class="table-azul-institucional">
                        <tr><th class="text-start">Área / Condición</th><th>1º Seguimiento</th><th>2º Ensayo</th><th>3º Examen Ingreso</th></tr>
                    </thead>
                    <tbody>
                        ${p.porEtapa.map(f => `
                            <tr>
                                <td class="text-start fw-bold">${escaparHtml(f.nombre)}</td>
                                <td><strong>${f.es.presentes}</strong> (${f.es.porcentaje}%) · <span class="text-muted">${f.es.ausentes} aus.</span></td>
                                <td><strong>${f.ee.presentes}</strong> (${f.ee.porcentaje}%) · <span class="text-muted">${f.ee.ausentes} aus.</span></td>
                                <td><strong>${f.of.presentes}</strong> (${f.of.porcentaje}%) · <span class="text-muted">${f.of.ausentes} aus.</span></td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>

            <h6 class="fw-bold text-secondary mb-2">B. Presentismo y Desgranamiento por Comisión</h6>
            <div class="table-responsive">
                <table class="table table-sm table-striped table-bordered text-center align-middle small mb-0">
                    <thead class="table-azul-institucional">
                        <tr><th>Comisión</th><th>Inscriptos</th><th>1º Seg.</th><th>2º Ensayo</th><th>3º Ingreso</th><th>Abandono al Ingreso</th></tr>
                    </thead>
                    <tbody>
                        ${p.porComision.map(c => `
                            <tr>
                                <td class="fw-bold">Com. ${escaparHtml(c.comision)}</td>
                                <td>${c.inscriptos}</td>
                                <td>${c.esPresentes} (${c.pctES}%)</td>
                                <td>${c.eePresentes} (${c.pctEE}%)</td>
                                <td class="fw-bold">${c.ofPresentes} (${c.pctOF}%)</td>
                                <td class="text-danger fw-semibold">${c.pctAbandonoOF}%</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            ${bloqueObservacion('obs_presentismo', 'Observación — Participación y Presentismo')}
        `);
    }

    if (s.enunciados) {
        const items = datos.enunciadosPorComision;
        const inner = items.length === 0
            ? '<div class="alert alert-light border small text-muted mb-0">No seleccionaste ningún enunciado opcional en el panel izquierdo.</div>'
            : items.map(item => `
                <div class="mb-4 p-3 border rounded bg-white">
                    <div class="d-flex justify-content-between align-items-start mb-2">
                        <div>
                            <span class="badge bg-primary me-1">${escaparHtml(item.materiaNombre)} · Inciso ${escaparHtml(item.inciso)}</span>
                            <strong class="small">${escaparHtml(item.descripcion)}</strong>
                        </div>
                        <span class="badge bg-light text-dark border">Media global: ${item.mediaGlobal.toFixed(2)} / ${item.puntajeMaximo}</span>
                    </div>
                    ${imgHtml(imgs.enunciados[item.id], `${item.materiaNombre} Inciso ${item.inciso}`)}
                    ${bloqueObservacion(`obs_enunciado_${item.id}`, `Observación — ${item.materiaNombre} Inciso ${item.inciso}`)}
                </div>
            `).join('');
        pushSec('enunciados', 'Rendimiento por Comisión según Enunciado (Opcional)', inner);
    }

    if (s.comisiones) {
        const c = datos.comisiones3Etapas;
        pushSec('comisiones', 'Rendimiento por Comisión (Comparativo 3 Etapas y Detalle)', `
            ${['matematica', 'lengua', 'dibujo'].map(m => {
                const nom = c.graficosPorArea[m].nombre;
                return `
                    <div class="mb-4 p-3 border rounded bg-white">
                        ${imgHtml(imgs.comisiones[m], `Comisiones 3 Etapas - ${nom}`)}
                        ${bloqueObservacion(`obs_com_${m}`, `Observación — Comisiones 3 Etapas (${nom})`)}
                    </div>
                `;
            }).join('')}

            <h6 class="fw-bold text-secondary mb-2">Detalle por Comisión en Examen de Ingreso (Ordenado por Promedio General)</h6>
            <div class="table-responsive">
                <table class="table table-sm table-striped table-bordered text-center align-middle small mb-0">
                    <thead class="table-azul-institucional">
                        <tr><th>#</th><th>Comisión</th><th>Alumnos</th><th>Matemática</th><th>Lengua</th><th>Dibujo</th><th>Prom. General</th></tr>
                    </thead>
                    <tbody>
                        ${c.tablaDetalleOficial.map((row, idx) => `
                            <tr>
                                <td>${idx + 1}</td>
                                <td class="fw-bold">Com. ${escaparHtml(row.comision)}</td>
                                <td>${row.totalAlumnos}</td>
                                <td>${row.promMat.toFixed(2)}</td>
                                <td>${row.promLen.toFixed(2)}</td>
                                <td>${row.promDib.toFixed(2)}</td>
                                <td class="fw-bold text-success">${row.promGen.toFixed(2)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            ${bloqueObservacion('obs_comisiones_tabla', 'Observación — Detalle de Comisiones')}

            <h6 class="fw-bold text-secondary mt-4 mb-2">Detalle de Comisiones con Mayor Tasa de Ingresantes (Ordenado por Cantidad · Top ${c.totalTop90 ?? 90} Mejores Promedios)</h6>
            <div class="table-responsive">
                <table class="table table-sm table-striped table-bordered text-center align-middle small mb-0">
                    <thead class="table-azul-institucional">
                        <tr><th>#</th><th>Comisión</th><th>Ingresantes (Top 90)</th><th>Tasa Ingr.</th><th>Matemática</th><th>Lengua</th><th>Dibujo</th><th>Prom. General</th></tr>
                    </thead>
                    <tbody>
                        ${(c.tablaIngresantesTop90 || []).map((row, idx) => `
                            <tr>
                                <td>${idx + 1}</td>
                                <td class="fw-bold">Com. ${escaparHtml(row.comision)}</td>
                                <td class="fw-bold text-primary">${row.totalAlumnos} <span class="text-muted fw-normal">/ ${row.totalComision}</span></td>
                                <td class="fw-semibold">${row.tasaIngresantes.toFixed(1)}%</td>
                                <td>${row.totalAlumnos > 0 ? row.promMat.toFixed(2) : '-'}</td>
                                <td>${row.totalAlumnos > 0 ? row.promLen.toFixed(2) : '-'}</td>
                                <td>${row.totalAlumnos > 0 ? row.promDib.toFixed(2) : '-'}</td>
                                <td class="fw-bold text-success">${row.totalAlumnos > 0 ? row.promGen.toFixed(2) : '-'}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            ${bloqueObservacion('obs_comisiones_top90', 'Observación — Comisiones con Mayor Tasa de Ingresantes (Top 90)')}
        `);
    }

    if (s.docentes) {
        const d = datos.docentes3Etapas;
        const graficosHtml = ['matematica', 'lengua', 'dibujo'].map(m => {
            const nom = d.porArea[m].nombre;
            const imgObj = imgs.docentes[m] || {};
            const contenidoGrafico = imgObj.modo === 'superpuesto'
                ? `<div class="mx-auto" style="max-width:640px;">${imgHtml(imgObj.superpuesto, `Docentes Superpuesto ${nom}`)}</div>`
                : `<div class="row g-2">
                    <div class="col-md-4">${imgHtml(imgObj.es, `Docentes ${nom} 1º`)}</div>
                    <div class="col-md-4">${imgHtml(imgObj.ee, `Docentes ${nom} 2º`)}</div>
                    <div class="col-md-4">${imgHtml(imgObj.of, `Docentes ${nom} 3º`)}</div>
                   </div>`;
            return `
                <div class="mb-4 p-3 border rounded bg-white">
                    <h6 class="fw-bold mb-2" style="color:#1b396a;">${escaparHtml(nom)} — Comparativo 3 Etapas por Docente</h6>
                    ${contenidoGrafico}
                    ${bloqueObservacion(`obs_doc_${m}`, `Observación — Docentes ${nom}`)}
                </div>
            `;
        }).join('');

        pushSec('docentes', 'Auditoría de Rendimiento por Docente (3 Etapas)', `
            ${graficosHtml}
            <h6 class="fw-bold text-secondary mb-2">Tabla de Auditoría Docente (Ordenada por Promedio General en Examen de Ingreso)</h6>
            <div class="table-responsive">
                <table class="table table-sm table-striped table-bordered align-middle small mb-0">
                    <thead class="table-azul-institucional text-center">
                        <tr><th>#</th><th class="text-start">Docente</th><th>Área</th><th>Comisiones</th><th>Alumnos</th><th>1º Seg.</th><th>2º Ensayo</th><th>3º Ingreso</th></tr>
                    </thead>
                    <tbody>
                        ${d.tablaAuditoriaOficial.map((row, idx) => `
                            <tr>
                                <td class="text-center">${idx + 1}</td>
                                <td class="fw-semibold">${escaparHtml(row.docente)}</td>
                                <td class="text-center">${escaparHtml(row.area)}</td>
                                <td class="text-center">${escaparHtml(row.comisiones.join(', '))}</td>
                                <td class="text-center">${row.cantAlumnos}</td>
                                <td class="text-center">${row.promedioES.toFixed(2)}</td>
                                <td class="text-center">${row.promedioEE.toFixed(2)}</td>
                                <td class="text-center fw-bold text-primary">${row.promedioGlobal.toFixed(2)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            ${bloqueObservacion('obs_docentes_tabla', 'Observación — Auditoría General Docente')}

            <h6 class="fw-bold text-secondary mt-4 mb-2">Tabla de Auditoría Docente con Mayor Tasa de Ingresantes (Ordenada por Cantidad · Top ${d.totalTop90 ?? 90} Mejores Promedios)</h6>
            <div class="table-responsive">
                <table class="table table-sm table-striped table-bordered align-middle small mb-0">
                    <thead class="table-azul-institucional text-center">
                        <tr><th>#</th><th class="text-start">Docente</th><th>Área</th><th>Comisiones</th><th>Ingresantes (Top 90)</th><th>Tasa Ingr.</th><th>1º Seg.</th><th>2º Ensayo</th><th>3º Ingreso</th></tr>
                    </thead>
                    <tbody>
                        ${(d.tablaAuditoriaTop90 || []).map((row, idx) => `
                            <tr>
                                <td class="text-center">${idx + 1}</td>
                                <td class="fw-semibold">${escaparHtml(row.docente)}</td>
                                <td class="text-center">${escaparHtml(row.area)}</td>
                                <td class="text-center">${escaparHtml(row.comisiones.join(', '))}</td>
                                <td class="text-center fw-bold text-primary">${row.cantAlumnos} <span class="text-muted fw-normal">/ ${row.totalAlumnosPadron}</span></td>
                                <td class="text-center fw-semibold">${row.tasaIngresantes.toFixed(1)}%</td>
                                <td class="text-center">${row.cantAlumnos > 0 ? row.promedioES.toFixed(2) : '-'}</td>
                                <td class="text-center">${row.cantAlumnos > 0 ? row.promedioEE.toFixed(2) : '-'}</td>
                                <td class="text-center fw-bold text-success">${row.cantAlumnos > 0 ? row.promedioGlobal.toFixed(2) : '-'}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            ${bloqueObservacion('obs_docentes_top90', 'Observación — Auditoría Docente Ingresantes (Top 90)')}
        `);
    }

    if (s.procedencia) {
        const pr = datos.procedenciaTop90;
        const tituloCorte = pr.meta.soloAprobados3
            ? `Top ${pr.meta.cantidadCorte} Mejores Promedios (Aprobados 3 áreas)`
            : `Top ${pr.meta.cantidadCorte} Mejores Promedios`;
        const renderTablaProc = (lista, colNombre) => `
            <div class="table-responsive mt-2">
                <table class="table table-sm table-striped table-bordered text-center align-middle small mb-0">
                    <thead class="table-azul-institucional">
                        <tr><th>#</th><th class="text-start">${escaparHtml(colNombre)}</th><th>En corte</th><th>Inscriptos</th><th>% Efectividad</th></tr>
                    </thead>
                    <tbody>
                        ${lista.map((g, i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td class="text-start fw-semibold">${escaparHtml(g.nombre)}</td>
                                <td class="fw-bold text-success">${g.enCorte}</td>
                                <td>${g.total}</td>
                                <td>${g.efectividad}%</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
        pushSec('procedencia', `Procedencia Escolar y Geográfica (${tituloCorte})`, `
            <div class="alert alert-info py-2 small mb-3">
                Análisis sobre <strong>${pr.meta.cantidadCorte}</strong> postulantes de mejores promedios respecto a <strong>${pr.meta.totalPadron}</strong> inscriptos (sin listado nominal de alumnos).
            </div>
            <div class="mb-4 p-3 border rounded bg-white">
                <div class="d-flex flex-wrap justify-content-between align-items-center mb-2">
                    <h6 class="fw-bold text-dark mb-0">A. Escuelas de Procedencia</h6>
                    <span class="badge bg-light text-dark border">Mostrando Top ${pr.escuelas.topTabla.length} de ${pr.escuelas.todas.length} escuelas</span>
                </div>
                ${renderTablaProc(pr.escuelas.topTabla, 'Establecimiento Escolar')}
                ${bloqueObservacion('obs_proc_escuelas', 'Observación — Escuelas de Procedencia')}
            </div>
            <div class="p-3 border rounded bg-white">
                <h6 class="fw-bold text-dark">B. Departamentos de Procedencia</h6>
                ${renderTablaProc(pr.departamentos.todos, 'Departamento / Localidad')}
                ${bloqueObservacion('obs_proc_departamentos', 'Observación — Departamentos de Procedencia')}
            </div>
        `);
    }

    if (s.evolucion) {
        const ev = datos.evolucionCursilloVsIngreso;
        const ap = ev.aprobacionPorEtapa;
        const d13 = Number(ev.promediosEtapa.evolucionNeta1a3 ?? 0);
        const d23 = Number(ev.promediosEtapa.evolucionNeta2a3 ?? 0);
        const sufijoFiltroEvo = `${config.evolucion.soloAprobados3 ? ' · Solo aprobados 3 áreas' : ''} · Sin ausentes`;

        const fmtNotaEvo = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)))
            ? Number(v).toFixed(2)
            : '-';

        const estiloCeldaNotaDerecha = (notaIzq, notaDer) => {
            const ni = Number(notaIzq);
            const nd = Number(notaDer);
            if (notaIzq === null || notaIzq === undefined || notaDer === null || notaDer === undefined) return '';
            if (!Number.isFinite(ni) || !Number.isFinite(nd)) return '';
            const diff = nd - ni;
            if (diff > 1e-6) return 'background-color:#dcfce7;color:#15803d;font-weight:700;';
            if (diff < -1e-6) return 'background-color:#fee2e2;color:#b91c1c;font-weight:700;';
            return 'background-color:#f1f5f9;color:#64748b;font-weight:600;';
        };

        const renderBloqueEvolucion = (filas, { tituloBloque, etapaIzqKey, etapaIzqTitulo, colorEtapaIzq, obsClave, obsEtiqueta }) => `
            <div class="mt-4">
                <h6 class="fw-bold text-secondary mb-2">${escaparHtml(tituloBloque)}</h6>
                <div class="table-responsive">
                    <table class="table table-sm table-striped table-bordered text-center align-middle small mb-0">
                        <thead class="table-azul-institucional">
                            <tr>
                                <th rowspan="2" class="align-middle">Orden Prom.</th>
                                <th rowspan="2" class="text-start align-middle">Postulante</th>
                                <th rowspan="2" class="align-middle">Com.</th>
                                <th colspan="4" class="border-start border-white border-opacity-25 text-white" style="background-color:${colorEtapaIzq};">${escaparHtml(etapaIzqTitulo)}</th>
                                <th colspan="4" class="border-start border-white border-opacity-25 text-white" style="background-color:#9b1d20;">3º Examen de Ingreso (EI)</th>
                                <th rowspan="2" class="border-start border-white border-opacity-25 align-middle">Evolución</th>
                            </tr>
                            <tr style="font-size:0.74rem;">
                                <th class="border-start border-white border-opacity-25 text-white" style="background-color:${colorEtapaIzq};">Mat</th>
                                <th class="text-white" style="background-color:${colorEtapaIzq};">Len</th>
                                <th class="text-white" style="background-color:${colorEtapaIzq};">Dib</th>
                                <th class="text-warning fw-bold" style="background-color:${colorEtapaIzq};">Prom.</th>
                                <th class="border-start border-white border-opacity-25 text-white" style="background-color:#9b1d20;">Mat</th>
                                <th class="text-white" style="background-color:#9b1d20;">Len</th>
                                <th class="text-white" style="background-color:#9b1d20;">Dib</th>
                                <th class="text-warning fw-bold" style="background-color:#9b1d20;">Prom.</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${!filas || filas.length === 0
                                ? '<tr><td colspan="12" class="text-muted py-2">Sin postulantes que cumplan el criterio de evolución (sin ausentes).</td></tr>'
                                : filas.map(r => {
                                    const izMat = etapaIzqKey === 'es' ? r.matES : r.matEE;
                                    const izLen = etapaIzqKey === 'es' ? r.lenES : r.lenEE;
                                    const izDib = etapaIzqKey === 'es' ? r.dibES : r.dibEE;
                                    const izProm = etapaIzqKey === 'es' ? r.promES : r.promEE;
                                    return `
                                        <tr>
                                            <td>#${r.ordenMerito ?? '-'}</td>
                                            <td class="text-start fw-semibold">${escaparHtml(r.apellido)}, ${escaparHtml(r.nombre)}</td>
                                            <td>${escaparHtml(r.comision)}</td>
                                            <td class="border-start border-2">${fmtNotaEvo(izMat)}</td>
                                            <td>${fmtNotaEvo(izLen)}</td>
                                            <td>${fmtNotaEvo(izDib)}</td>
                                            <td class="bg-light fw-bold">${fmtNotaEvo(izProm)}</td>
                                            <td class="border-start border-2" style="${estiloCeldaNotaDerecha(izMat, r.matOF)}">${fmtNotaEvo(r.matOF)}</td>
                                            <td style="${estiloCeldaNotaDerecha(izLen, r.lenOF)}">${fmtNotaEvo(r.lenOF)}</td>
                                            <td style="${estiloCeldaNotaDerecha(izDib, r.dibOF)}">${fmtNotaEvo(r.dibOF)}</td>
                                            <td class="bg-light fw-bold">${fmtNotaEvo(r.promOF)}</td>
                                            <td class="border-start border-2 fw-bold ${r.delta >= 0 ? 'text-success' : 'text-danger'}">${r.delta >= 0 ? `+${r.delta.toFixed(2)}` : r.delta.toFixed(2)}</td>
                                        </tr>
                                    `;
                                }).join('')}
                        </tbody>
                    </table>
                </div>
                ${bloqueObservacion(obsClave, obsEtiqueta)}
            </div>
        `;

        const matrizHtml = config.evolucion.incluirMatriz ? `
            ${renderBloqueEvolucion(
                ev.mejoresEvoluciones1a3 || ev.mejoresEvoluciones,
                {
                    tituloBloque: `Mejores Evoluciones (1º Seguimiento → 3º Ingreso${sufijoFiltroEvo})`,
                    etapaIzqKey: 'es',
                    etapaIzqTitulo: '1º Eval. Seguimiento (ES)',
                    colorEtapaIzq: '#495057',
                    obsClave: 'obs_evolucion_matriz',
                    obsEtiqueta: 'Observación — Mejores Evoluciones (1º Seguimiento → 3º Ingreso)'
                }
            )}
            ${renderBloqueEvolucion(
                ev.mejoresEvoluciones2a3 || [],
                {
                    tituloBloque: `Mejores Evoluciones (2º Evaluación → 3º Ingreso${sufijoFiltroEvo})`,
                    etapaIzqKey: 'ee',
                    etapaIzqTitulo: '2º Ensayo de Examen (EE)',
                    colorEtapaIzq: '#1b396a',
                    obsClave: 'obs_evolucion_matriz_2a3',
                    obsEtiqueta: 'Observación — Mejores Evoluciones (2º Evaluación → 3º Ingreso)'
                }
            )}
            ${renderBloqueEvolucion(
                ev.peoresEvoluciones2a3 || [],
                {
                    tituloBloque: 'Peores 20 Evoluciones (2º Ensayo → 3º Ingreso · Sin ausentes)',
                    etapaIzqKey: 'ee',
                    etapaIzqTitulo: '2º Ensayo de Examen (EE)',
                    colorEtapaIzq: '#1b396a',
                    obsClave: 'obs_evolucion_peores_2a3',
                    obsEtiqueta: 'Observación — Peores 20 Evoluciones (2º Ensayo → 3º Ingreso)'
                }
            )}
        ` : '';

        pushSec('evolucion', 'Evolución Académica: Cursillo vs. Examen de Ingreso', `
            <div class="row g-3 mb-4">
                <div class="col-md-6">
                    <div class="p-3 border rounded-3 bg-light shadow-xs h-100 d-flex flex-column justify-content-center text-center" style="border-top: 4px solid #495057 !important;">
                        <div class="fw-bold text-uppercase mb-2" style="color:#495057; font-size:0.86rem; letter-spacing:0.4px;">1º Seguimiento</div>
                        <div class="fs-5 fw-bold text-dark mb-1">Prom.: <span class="fs-3">${ev.promediosEtapa.es.toFixed(2)}</span></div>
                        <div class="fw-semibold text-dark" style="font-size:0.95rem;">
                            <span class="fw-bold">${ap.es.aprobados3}/${ap.es.total} (${ap.es.porcentaje}%)</span> aprobación 3 áreas
                        </div>
                    </div>
                </div>
                <div class="col-md-6">
                    <div class="p-3 border rounded-3 bg-light shadow-xs h-100 d-flex flex-column justify-content-center text-center" style="border-top: 4px solid #1b396a !important;">
                        <div class="fw-bold text-uppercase mb-2" style="color:#1b396a; font-size:0.86rem; letter-spacing:0.4px;">2º Ensayo</div>
                        <div class="fs-5 fw-bold text-primary mb-1">Prom.: <span class="fs-3">${ev.promediosEtapa.ee.toFixed(2)}</span></div>
                        <div class="fw-semibold text-dark" style="font-size:0.95rem;">
                            <span class="fw-bold">${ap.ee.aprobados3}/${ap.ee.total} (${ap.ee.porcentaje}%)</span> aprobación 3 áreas
                        </div>
                    </div>
                </div>
                <div class="col-md-6">
                    <div class="p-3 border rounded-3 bg-light shadow-xs h-100 d-flex flex-column justify-content-center text-center" style="border-top: 4px solid #ac1a21 !important;">
                        <div class="fw-bold text-uppercase mb-2" style="color:#ac1a21; font-size:0.86rem; letter-spacing:0.4px;">3º Examen Ingreso</div>
                        <div class="fs-5 fw-bold text-danger mb-1">Prom.: <span class="fs-3">${ev.promediosEtapa.of.toFixed(2)}</span></div>
                        <div class="fw-semibold text-dark" style="font-size:0.95rem;">
                            <span class="fw-bold">${ap.of.aprobados3}/${ap.of.total} (${ap.of.porcentaje}%)</span> aprobación 3 áreas
                        </div>
                    </div>
                </div>
                <div class="col-md-6">
                    <div class="p-3 border rounded-3 bg-light shadow-xs h-100 d-flex flex-column justify-content-center text-center" style="border-top: 4px solid #198754 !important;">
                        <div>
                            <div class="fw-bold text-uppercase" style="color:#00305d; font-size:0.86rem; letter-spacing:0.4px;">Evolución Neta (1º → 3º)</div>
                            <div class="fs-3 fw-bold ${d13 >= 0 ? 'text-success' : 'text-danger'}">${d13 >= 0 ? '+' : ''}${d13.toFixed(2)}</div>
                        </div>
                        <div class="mt-2 pt-2 border-top">
                            <div class="fw-bold text-uppercase" style="color:#00305d; font-size:0.86rem; letter-spacing:0.4px;">Evolución Neta (2º → 3º)</div>
                            <div class="fs-3 fw-bold ${d23 >= 0 ? 'text-success' : 'text-danger'}">${d23 >= 0 ? '+' : ''}${d23.toFixed(2)}</div>
                        </div>
                    </div>
                </div>
            </div>
            ${imgHtml(imgs.curvaEvolucion, 'Curva de Rendimiento')}
            ${bloqueObservacion('obs_evolucion_curva', 'Observación — Curva de Rendimiento')}
            ${matrizHtml}
        `);
    }

    return { indiceEntradas, bloquesHtml };
}

function conectarListenersObservaciones(tipoCorte) {
    document.querySelectorAll('.reporte-obs-input').forEach(textarea => {
        textarea.addEventListener('input', (e) => {
            const clave = e.target.getAttribute('data-obs-key');
            if (!clave) return;
            estadoReporte.observaciones[clave] = e.target.value;
            guardarObservaciones(tipoCorte, estadoReporte.observaciones);
        });
    });
}

async function renderizarVistaPrevia() {
    const seq = ++renderSecuencia;
    const elEstado = document.getElementById('reporte-estado-render');
    const contenedor = document.getElementById('reporte-preview-canvas');
    if (!contenedor) return;

    if (elEstado) {
        elEstado.innerHTML = '<span class="spinner-border spinner-border-sm text-primary me-1"></span>Generando gráficos y vista previa...';
    }

    const config = leerConfigDesdeDOM();
    estadoReporte.config = config;
    estadoReporte.observaciones = cargarObservaciones(config.corte.tipo);

    const datos = construirDatosReporteFinal(EstadoDashboard, config);
    if (seq !== renderSecuencia) return;

    const badge = document.getElementById('reporte-badge-cohorte');
    if (badge) {
        badge.textContent = `${datos.meta.etiquetaCorte} (${datos.meta.cantidadCorte}/${datos.meta.totalPadron})`;
    }

    const imgs = await generarImagenesReporte(datos, config);
    if (seq !== renderSecuencia) return;

    estadoReporte.datos = datos;
    estadoReporte.imagenesCache = imgs;

    const { indiceEntradas, bloquesHtml } = construirSeccionesHtml(datos, config, imgs);

    const portadaHtml = config.incluirPortada ? `
        <header class="border-bottom pb-4 mb-4">
            <div class="d-flex justify-content-between align-items-center mb-3">
                <img src="${logoIT}" alt="IT" style="height: 62px;">
                <div class="text-center px-3">
                    <div class="fs-4 fw-normal text-dark">INSTITUTO TÉCNICO</div>
                    <div class="fst-italic text-secondary">Universidad Nacional de Tucumán</div>
                </div>
                <img src="${logoUNT}" alt="UNT" style="height: 62px;">
            </div>
            <div class="text-center p-3 rounded" style="background-color:#f4f7fb;border-top:3px solid #00305d;">
                <h3 class="fw-bold mb-1" style="color:#00305d;">${escaparHtml(config.titulo)}</h3>
                <div class="text-secondary fw-semibold mb-2">${escaparHtml(config.subtitulo)}</div>
                <span class="badge bg-primary me-2">Recorte: ${escaparHtml(datos.meta.etiquetaCorte)}</span>
                <span class="badge bg-light text-dark border">Aspirantes: ${datos.meta.cantidadCorte} de ${datos.meta.totalPadron}</span>
                <span class="badge bg-light text-dark border ms-1">Fecha: ${escaparHtml(datos.meta.fechaGeneracion)}</span>
            </div>
            <div class="mt-3 p-3 rounded border bg-light small">
                <div class="fw-bold text-uppercase mb-2" style="color:#00305d; font-size:0.78rem; letter-spacing:0.4px;">
                    <i class="bi bi-book me-1"></i>Referencias y Nomenclatura de Etapas
                </div>
                <div class="row g-2">
                    <div class="col-md-4"><span class="badge bg-secondary me-1">ES</span> <strong>1º Etapa:</strong> Evaluación de Seguimiento</div>
                    <div class="col-md-4"><span class="badge me-1" style="background:#1b396a;">EE</span> <strong>2º Etapa:</strong> Ensayo de Examen</div>
                    <div class="col-md-4"><span class="badge me-1" style="background:#ac1a21;">EI</span> <strong>3º Etapa:</strong> Examen de Ingreso</div>
                </div>
            </div>
            ${bloqueObservacion('obs_introduccion', 'Introducción / Síntesis Ejecutiva (Portada)', 'Escribí un resumen introductorio general del informe final (opcional)...')}
        </header>
    ` : '';

    const indiceHtml = config.incluirIndice ? `
        <nav class="p-3 mb-5 rounded border bg-light" aria-label="Índice del informe">
            <h6 class="fw-bold text-uppercase mb-2" style="color:#00305d;">
                <i class="bi bi-list-ol me-2"></i>Índice de Contenidos (Vista Previa Enlazada)
            </h6>
            <div class="list-group list-group-flush border rounded bg-white">
                ${indiceEntradas.length === 0
                    ? '<div class="p-2 text-muted small">Activá al menos una sección para ver el índice.</div>'
                    : indiceEntradas.map(it => `
                        <a href="#${escaparHtml(it.id)}" class="list-group-item list-group-item-action py-1 px-3 d-flex justify-content-between align-items-center reporte-indice-item small">
                            <span class="fw-semibold text-primary">${escaparHtml(it.titulo)}</span>
                            <span class="badge bg-light text-secondary border">Pág. en PDF</span>
                        </a>
                    `).join('')}
            </div>
        </nav>
    ` : '';

    const conclusionHtml = `
        <footer class="border-top pt-4 mt-4">
            ${bloqueObservacion('obs_conclusion', 'Conclusión Final y Recomendaciones', 'Escribí el cierre o recomendaciones finales del informe (opcional)...')}
        </footer>
    `;

    contenedor.innerHTML = `${portadaHtml}${indiceHtml}${bloquesHtml.join('')}${conclusionHtml}`;
    conectarListenersObservaciones(config.corte.tipo);

    if (elEstado) {
        elEstado.innerHTML = `<i class="bi bi-check-circle-fill text-success me-1"></i>Vista previa actualizada (${datos.meta.cantidadCorte} aspirantes)`;
    }
}

function programarRenderizado() {
    clearTimeout(timerRender);
    timerRender = setTimeout(() => renderizarVistaPrevia(), 180);
}

/**
 * Devuelve el snapshot completo actual (config, datos calculados, observaciones e imágenes HD)
 * para ser consumido directamente por el motor de exportación PDF (Fase 3).
 */
export function obtenerEstadoReporteActual() {
    return estadoReporte;
}

function conectarControlesUI() {
    document.querySelectorAll('input[name="rep-corte-tipo"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            const tipo = e.target.value;
            document.getElementById('rep-rango-box')?.classList.toggle('d-none', tipo !== 'rango');
            const chkAprob = document.getElementById('rep-solo-aprobados3');
            if (chkAprob) chkAprob.checked = (tipo === 'top90');
            programarRenderizado();
        });
    });

    const idsDirectos = [
        'rep-titulo', 'rep-subtitulo', 'rep-incluir-portada', 'rep-incluir-indice',
        'rep-rango-desde', 'rep-rango-hasta', 'rep-solo-aprobados3', 'rep-filtro-comision',
        'rep-modo-docentes', 'rep-proc-limite', 'rep-proc-top-escuelas', 'rep-proc-aprobados3',
        'rep-evo-incluir-matriz', 'rep-evo-topn', 'rep-evo-aprobados3', 'rep-evo-modo'
    ];
    idsDirectos.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const ev = (el.tagName === 'INPUT' && (el.type === 'text' || el.type === 'number')) ? 'input' : 'change';
        el.addEventListener(ev, programarRenderizado);
    });

    document.querySelectorAll('.rep-sec-chk').forEach(chk => {
        chk.addEventListener('change', programarRenderizado);
    });

    document.getElementById('rep-lista-enunciados')?.addEventListener('change', () => {
        actualizarContadorEnunciados();
        programarRenderizado();
    });

    document.getElementById('btn-enunciados-todos')?.addEventListener('click', () => {
        document.querySelectorAll('.rep-enunciado-chk').forEach(c => { c.checked = true; });
        actualizarContadorEnunciados();
        programarRenderizado();
    });

    document.getElementById('btn-enunciados-ninguno')?.addEventListener('click', () => {
        document.querySelectorAll('.rep-enunciado-chk').forEach(c => { c.checked = false; });
        actualizarContadorEnunciados();
        programarRenderizado();
    });

    document.getElementById('btn-limpiar-observaciones')?.addEventListener('click', async () => {
        const conf = typeof Swal !== 'undefined'
            ? await Swal.fire({
                title: '¿Limpiar observaciones?',
                text: 'Se borrarán los textos escritos para el tipo de recorte actual.',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, limpiar',
                cancelButtonText: 'Cancelar'
            })
            : { isConfirmed: confirm('¿Limpiar observaciones del recorte actual?') };

        if (!conf.isConfirmed) return;
        const tipo = estadoReporte.config?.corte?.tipo || 'todos';
        estadoReporte.observaciones = {};
        guardarObservaciones(tipo, {});
        renderizarVistaPrevia();
    });

    document.getElementById('btn-exportar-borrador')?.addEventListener('click', () => {
        const payload = {
            version: 1,
            fecha: new Date().toISOString(),
            config: estadoReporte.config,
            observaciones: estadoReporte.observaciones
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Borrador_Reporte_Final_${estadoReporte.config?.corte?.tipo || 'todos'}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });

    const inputImport = document.getElementById('input-importar-borrador');
    document.getElementById('btn-importar-borrador')?.addEventListener('click', () => inputImport?.click());
    inputImport?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            const json = JSON.parse(await file.text());
            if (json?.observaciones && typeof json.observaciones === 'object') {
                const tipo = json.config?.corte?.tipo || estadoReporte.config?.corte?.tipo || 'todos';
                guardarObservaciones(tipo, json.observaciones);
                if (typeof json.config?.titulo === 'string') document.getElementById('rep-titulo').value = json.config.titulo;
                if (typeof json.config?.subtitulo === 'string') document.getElementById('rep-subtitulo').value = json.config.subtitulo;
                await renderizarVistaPrevia();
            }
        } catch (err) {
            if (typeof Swal !== 'undefined') Swal.fire('Error', 'Archivo de borrador inválido: ' + err.message, 'error');
        } finally {
            e.target.value = '';
        }
    });

    document.getElementById('btn-recargar-datos-reporte')?.addEventListener('click', async () => {
        const ok = await hidratarDatosIniciales(true);
        if (ok) {
            poblarSelectComisiones(EstadoDashboard.alumnos || []);
            const datos = construirDatosReporteFinal(EstadoDashboard, leerConfigDesdeDOM());
            poblarSelectorEnunciados(datos.enunciadosCatalogo);
            await renderizarVistaPrevia();
        }
    });

    document.getElementById('btn-generar-pdf-reporte')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-generar-pdf-reporte');
        if (!estadoReporte.datos) {
            if (typeof Swal !== 'undefined') {
                Swal.fire('Sin datos disponibles', 'Aún no hay datos cargados para generar el informe PDF.', 'warning');
            } else {
                alert('Aún no hay datos cargados para generar el informe PDF.');
            }
            return;
        }

        const originalHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Generando PDF...';
        }

        const onProgress = (pct, msg) => {
            if (typeof Swal !== 'undefined' && Swal.isVisible()) {
                const msgEl = document.getElementById('pdf-progress-msg');
                const barEl = document.getElementById('pdf-progress-bar');
                if (msgEl) msgEl.textContent = msg || 'Procesando...';
                if (barEl) barEl.style.width = `${Math.min(100, Math.max(0, Math.round(pct)))}%`;
            }
        };

        try {
            if (typeof Swal !== 'undefined') {
                Swal.fire({
                    title: 'Generando Informe Final PDF',
                    html: `
                        <p id="pdf-progress-msg" class="text-muted small mb-2">Iniciando composición del documento A4...</p>
                        <div class="progress" style="height: 10px;">
                            <div id="pdf-progress-bar" class="progress-bar progress-bar-striped progress-bar-animated bg-primary" style="width: 5%"></div>
                        </div>
                    `,
                    allowOutsideClick: false,
                    allowEscapeKey: false,
                    showConfirmButton: false
                });
            }

            const resultado = await generarReporteFinalPDF(estadoReporte, { onProgress });

            if (typeof Swal !== 'undefined') {
                await Swal.fire({
                    icon: 'success',
                    title: 'PDF Generado con Éxito',
                    html: `
                        <div class="text-start small">
                            <p class="mb-1"><strong>Archivo descargado:</strong> <code>${resultado.nombreArchivo}</code></p>
                            <p class="mb-1"><strong>Total de páginas:</strong> ${resultado.totalPaginas}</p>
                            <p class="mb-0"><strong>Secciones en el índice clicable:</strong> ${resultado.indice.length}</p>
                        </div>
                    `,
                    confirmButtonText: 'Aceptar'
                });
            }
        } catch (err) {
            console.error('Error al generar PDF del Reporte Final:', err);
            if (typeof Swal !== 'undefined') {
                Swal.fire('Error al generar PDF', err?.message || 'Ocurrió un error inesperado al exportar el documento.', 'error');
            } else {
                alert(`Error al generar PDF: ${err?.message || err}`);
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = originalHtml;
            }
        }
    });
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!verificarAccesoReporte()) return;

    const ok = await hidratarDatosIniciales(false);
    if (!ok || !EstadoDashboard.alumnos?.length) {
        const cont = document.getElementById('reporte-preview-canvas');
        if (cont) {
            cont.innerHTML = '<div class="alert alert-warning mb-0">No se pudieron cargar los datos de aspirantes. Probá presionar "Actualizar".</div>';
        }
        return;
    }

    poblarSelectComisiones(EstadoDashboard.alumnos);
    const datosIni = construirDatosReporteFinal(EstadoDashboard, leerConfigDesdeDOM());
    poblarSelectorEnunciados(datosIni.enunciadosCatalogo);

    conectarControlesUI();
    await renderizarVistaPrevia();
});
