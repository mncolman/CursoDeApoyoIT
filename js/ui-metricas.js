import { EstadoDashboard } from './api.js';
import * as Filtros from './filters.js';
import { logoIT, logoUNT } from './assets.js';
import { formatearDniConPuntos } from './utils.js';

// Función para truncar estrictamente a N decimales (sin redondear hacia arriba por el siguiente decimal)
function formatearPromedioTruncado(valor, decimales = 3) {
    const num = parseFloat(valor);
    if (isNaN(num) || num <= 0) return (0).toFixed(decimales);
    const factor = Math.pow(10, decimales);
    // Math.floor para truncar hacia abajo sin alterar el 3er decimal
    const truncado = Math.floor(num * factor + 0.0000001) / factor;
    return truncado.toFixed(decimales);
}

// Función unificada para calcular y normalizar el promedio del alumno
function obtenerPromedioAlumno(alumno) {
    if (!alumno) return 0;

    // 1. Si ya viene precalculado por la proyección de etapa (filters.js) o el backend
    if (typeof alumno.promedioGeneral === 'number') return +alumno.promedioGeneral.toFixed(2);
    if (alumno.promedio_general !== undefined) return +(parseFloat(alumno.promedio_general) || 0).toFixed(2);
    if (alumno.datos_examen?.promedio_general !== undefined) return +(parseFloat(alumno.datos_examen.promedio_general) || 0).toFixed(2);

    // 2. Si no viene precalculado, promediamos las materias donde estuvo Presente (incluyendo nota 0)
    const ex = alumno.datos_examen;
    if (!ex) return 0;

    const materias = [
        { nota: ex.nota_final_matematica, estado: ex.estado_matematica },
        { nota: ex.nota_final_lengua, estado: ex.estado_lengua },
        { nota: ex.nota_final_dibujo, estado: ex.estado_dibujo }
    ];

    let suma = 0, cant = 0;
    materias.forEach(m => {
        const val = parseFloat(m.nota);
        if (!isNaN(val) && m.estado === 'Presente') {
            suma += val;
            cant++;
        }
    });

    return cant > 0 ? +(suma / 3).toFixed(3) : 0;
}


// =================================================================
// 1. CÁLCULO DE PROMEDIOS, MÁXIMOS Y DESCRIPCIONES POR INCISO
// =================================================================

/**
 * Obtiene el mapa unificado de incisos para una materia dada (descripción y puntaje máximo teórico).
 * 1. Cruza con EstadoDashboard.examenes (soportando arrays, objetos, mayúsculas, tildes).
 * 2. Si no hay puntaje máximo teórico definido o viene en 0, toma como respaldo el puntaje
 *    máximo global histórico observado en TODO el padrón de alumnos (EstadoDashboard.alumnos).
 * De esta manera, el puntaje máximo teórico NUNCA se degrada a la nota de un alumno individual
 * cuando se filtra a un solo alumno o a un grupo reducido.
 */
function obtenerMapaEstructuraMateria(materia) {
    const areaKey = normalizarMateriaClave(materia);
    const examenes = window.EstadoDashboard?.examenes || EstadoDashboard?.examenes || cacheEstructuraExamenes || {};

    let estructuraMateria = null;
    if (examenes && typeof examenes === "object") {
        for (const [k, v] of Object.entries(examenes)) {
            if (normalizarMateriaClave(k) === areaKey) {
                estructuraMateria = v;
                break;
            }
        }
    }

    const mapa = {};

    // 1. Si existe estructura oficial en examenes, la extraemos
    if (Array.isArray(estructuraMateria)) {
        estructuraMateria.forEach(item => {
            const clave = String(item.inciso ?? item.id ?? item.numero ?? "").trim();
            if (!clave) return;
            const maxVal = parseFloat(item.puntaje_maximo ?? item.puntos ?? item.maximo ?? item.max ?? item.puntaje ?? item.valor ?? 0);
            const desc = String(item.descripcion ?? item.enunciado ?? item.tema ?? item.contenido ?? "").trim();
            mapa[clave] = {
                maximo: !isNaN(maxVal) && maxVal > 0 ? maxVal : 0,
                descripcion: desc || `Inciso ${clave}`
            };
        });
    } else if (typeof estructuraMateria === "object" && estructuraMateria !== null) {
        Object.entries(estructuraMateria).forEach(([claveRaw, val]) => {
            const clave = String(claveRaw).trim();
            if (typeof val === "object" && val !== null) {
                const maxVal = parseFloat(val.puntaje_maximo ?? val.puntos ?? val.maximo ?? val.max ?? val.puntaje ?? val.valor ?? 0);
                const desc = String(val.descripcion ?? val.enunciado ?? val.tema ?? val.contenido ?? "").trim();
                mapa[clave] = {
                    maximo: !isNaN(maxVal) && maxVal > 0 ? maxVal : 0,
                    descripcion: desc || `Inciso ${clave}`
                };
            } else {
                const maxVal = parseFloat(val);
                mapa[clave] = {
                    maximo: !isNaN(maxVal) && maxVal > 0 ? maxVal : 0,
                    descripcion: `Inciso ${clave}`
                };
            }
        });
    }

    // 2. Respaldo por padrón completo: calculamos el techo máximo observado en todo el universo de alumnos
    const padronTotal = window.EstadoDashboard?.alumnos || EstadoDashboard?.alumnos || [];
    padronTotal.forEach(al => {
        const ex = al.datos_examen_oficial || al.datos_examen;
        const incisos = ex?.[`incisos_${areaKey}`];
        if (incisos && typeof incisos === "object") {
            Object.entries(incisos).forEach(([idInciso, valor]) => {
                const pts = parseFloat(valor);
                if (isNaN(pts) || pts <= 0) return;

                if (!mapa[idInciso]) {
                    mapa[idInciso] = { maximo: pts, descripcion: `Inciso ${idInciso}` };
                } else if (mapa[idInciso].maximo === 0 || (!estructuraMateria && pts > mapa[idInciso].maximo)) {
                    mapa[idInciso].maximo = Math.max(mapa[idInciso].maximo, pts);
                }
            });
        }
    });

    return mapa;
}

export function calcularRendimientoIncisos(materia, alumnos) {
    const areaKey = normalizarMateriaClave(materia);
    const mapaEstructura = obtenerMapaEstructuraMateria(materia);
    const listaAlumnos = Array.isArray(alumnos) ? alumnos : [];

    const presentes = listaAlumnos.filter(a => {
        const ex = a.datos_examen || {};
        const est = String(ex[`estado_${areaKey}`] || ex[`estado_${materia}`] || "").toLowerCase();
        return est === "presente";
    });

    // Acumulamos puntajes obtenidos por cada inciso en los alumnos presentes
    const acumulador = {};

    presentes.forEach(alumno => {
        const incisosAlumno = alumno.datos_examen?.[`incisos_${areaKey}`] || alumno.datos_examen?.[`incisos_${materia}`] || {};
        Object.entries(incisosAlumno).forEach(([inciso, valor]) => {
            const puntaje = parseFloat(valor) || 0;
            if (!acumulador[inciso]) {
                acumulador[inciso] = { suma: 0, count: 0 };
            }
            acumulador[inciso].suma += puntaje;
            acumulador[inciso].count += 1;
        });
    });

    // Combinamos estructura oficial del examen + incisos observados para renderizar siempre las notas máximas alcanzables
    const clavesIncisos = new Set([
        ...Object.keys(mapaEstructura),
        ...Object.keys(acumulador)
    ]);

    if (clavesIncisos.size === 0) {
        return { etiquetas: [], promedios: [], maximos: [], descripciones: {} };
    }

    // Ordenamos las etiquetas numéricamente o por orden de clave
    const etiquetas = Array.from(clavesIncisos).sort((a, b) => {
        const numA = parseFloat(a), numB = parseFloat(b);
        return (!isNaN(numA) && !isNaN(numB)) ? numA - numB : a.localeCompare(b);
    });

    const promedios = [];
    const maximos = [];
    const descripciones = {};

    etiquetas.forEach(inciso => {
        const info = mapaEstructura[inciso] || { maximo: 10, descripcion: `Inciso ${inciso}` };
        const data = acumulador[inciso];

        const prom = (data && data.count > 0) ? data.suma / data.count : 0;
        promedios.push(parseFloat(prom.toFixed(2)));
        maximos.push(info.maximo > 0 ? info.maximo : 10);
        descripciones[inciso] = info.descripcion;
    });

    return { etiquetas, promedios, maximos, descripciones };
}

// =================================================================
// 2. RADAR CON CAPA BASE (MÁXIMO POSIBLE) Y TOOLTIP DESCRIPTIVO
// =================================================================

/** Devuelve radios responsivos para puntos de gráficos radar (vértices compactos visualmente con área sensible amplia). */
function obtenerRadiosPuntoRadar(esCapaBase = false, compacto = false) {
    const esMovil = typeof window !== 'undefined' && window.innerWidth < 768;
    if (compacto) {
        if (esCapaBase) {
            return esMovil
                ? { radius: 4.5, hoverRadius: 7, hitRadius: 22 }
                : { radius: 3.5, hoverRadius: 6, hitRadius: 14 };
        }
        return esMovil
            ? { radius: 4, hoverRadius: 7.5, hitRadius: 24 }
            : { radius: 3, hoverRadius: 6.5, hitRadius: 16 };
    }
    return esCapaBase
        ? (esMovil ? { radius: 6, hoverRadius: 8, hitRadius: 14 } : { radius: 4, hoverRadius: 6, hitRadius: 8 })
        : (esMovil ? { radius: 7, hoverRadius: 9, hitRadius: 16 } : { radius: 6, hoverRadius: 8, hitRadius: 10 });
}

export function renderizarRadarDinamico(materia, idCanvas, colorBorde, colorFondo, alumnos) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas) return;

    const chartExistente = Chart.getChart(canvas);
    if (chartExistente) chartExistente.destroy();

    const { etiquetas, promedios, maximos, descripciones } = calcularRendimientoIncisos(materia, alumnos);
    if (etiquetas.length === 0) return;

    const ctx = canvas.getContext('2d');
    const esMovil = typeof window !== 'undefined' && window.innerWidth < 768;
    const colorTexto = '#000000';
    const colorGrillaRadar = 'rgba(0, 0, 0, 0.24)';
    const colorGrillaBarra = 'rgba(0, 0, 0, 0.16)';
    const techo = Math.max(1, ...maximos, ...promedios);

    const callbacksTooltip = {
        // Título del tooltip: Muestra el inciso y su descripción temática
        title: (context) => {
            const index = context[0].dataIndex;
            const inciso = etiquetas[index];
            const desc = descripciones[inciso];
            return desc ? `Inciso ${inciso}: ${desc}` : `Inciso ${inciso}`;
        },
        // Etiqueta: Muestra el puntaje y el porcentaje relativo
        label: (context) => {
            const val = context.raw;
            const max = maximos[context.dataIndex];
            const pct = max > 0 ? ((val / max) * 100).toFixed(0) : 0;
            return ` ${context.dataset.label}: ${val} pts (${pct}%)`;
        }
    };

    if (etiquetas.length < 3) {
        new Chart(ctx, {
            type: 'bar',
            data: {
                labels: etiquetas.map(e => `Inciso ${e}`),
                datasets: [
                    {
                        label: 'Promedio alcanzado',
                        data: promedios,
                        backgroundColor: colorBorde,
                        borderRadius: 4
                    },
                    {
                        label: 'Máximo teórico',
                        data: maximos,
                        backgroundColor: 'rgba(108, 117, 125, 0.45)',
                        borderRadius: 4
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                color: colorTexto,
                layout: { padding: { top: 8, right: 12, bottom: 4, left: 12 } },
                plugins: {
                    legend: {
                        display: true,
                        position: 'bottom',
                        labels: { boxWidth: 14, padding: 14, color: colorTexto, font: { size: 12, weight: 'bold' } }
                    },
                    tooltip: { callbacks: callbacksTooltip }
                },
                scales: {
                    x: { ticks: { color: colorTexto, font: { size: 12, weight: 'bold' } }, grid: { color: colorGrillaBarra } },
                    y: { beginAtZero: true, suggestedMax: techo, ticks: { color: colorTexto, font: { size: 12, weight: 'bold' } }, grid: { color: colorGrillaBarra } }
                }
            }
        });
        return;
    }

    // Radar con diseño nítido alineado al Reporte Final (capa frente primero + máximo punteado)
    new Chart(ctx, {
        type: 'radar',
        data: {
            labels: etiquetas.map(e => `Inc. ${e}`),
            datasets: [
                {
                    label: 'Promedio alcanzado',
                    data: promedios,
                    borderColor: colorBorde,
                    backgroundColor: colorFondo,
                    borderWidth: 2.5,
                    pointRadius: esMovil ? 4.5 : 4,
                    pointHoverRadius: esMovil ? 7.5 : 6.5,
                    pointHitRadius: esMovil ? 22 : 14,
                    pointBackgroundColor: colorBorde,
                    fill: true
                },
                {
                    label: 'Máximo teórico',
                    data: maximos,
                    borderColor: 'rgba(73, 80, 87, 0.85)',
                    backgroundColor: 'rgba(108, 117, 125, 0.08)',
                    borderDash: [4, 4],
                    borderWidth: 1.8,
                    pointRadius: esMovil ? 3.5 : 2.8,
                    pointHoverRadius: esMovil ? 6 : 5.5,
                    pointHitRadius: esMovil ? 18 : 12,
                    pointBackgroundColor: '#495057',
                    fill: true
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            color: colorTexto,
            layout: { padding: { top: 6, right: 12, bottom: 4, left: 12 } },
            scales: {
                r: {
                    beginAtZero: true,
                    suggestedMax: techo,
                    grid: { color: colorGrillaRadar },
                    angleLines: { color: colorGrillaRadar },
                    pointLabels: {
                        color: colorTexto,
                        font: { size: esMovil ? 12 : 13, weight: 'bold' }
                    },
                    ticks: {
                        color: colorTexto,
                        backdropColor: 'rgba(255, 255, 255, 0.85)',
                        font: { size: 11, weight: '600' }
                    }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    position: 'bottom',
                    labels: {
                        boxWidth: 14,
                        padding: 14,
                        color: colorTexto,
                        font: { size: 12, weight: 'bold' }
                    }
                },
                tooltip: { callbacks: callbacksTooltip }
            }
        }
    });
}


// Función auxiliar defensiva: solo asigna si el elemento existe en el DOM
function asignarTexto(id, valor) {
    const elemento = document.getElementById(id);
    if (elemento) {
        elemento.innerText = valor;
    } else {
        console.warn(`⚠️ Elemento con id '${id}' no encontrado en el HTML.`);
    }
}

export function calcularKpisGlobales(alumnos) {
    if (!alumnos || alumnos.length === 0) return;

    // 1. Inscriptos y totales
    asignarTexto('kpi-inscriptos', alumnos.length);
    asignarTexto('cant-alumnos-total', alumnos.length);

    // 2. Alumnos que rindieron
    const rindieron = alumnos.filter(a => {
        const ex = a.datos_examen || {};
        return esPresenteEnMateriaResumen(ex, 'matematica') ||
            esPresenteEnMateriaResumen(ex, 'lengua') ||
            esPresenteEnMateriaResumen(ex, 'dibujo');
    });
    asignarTexto('kpi-rindieron', rindieron.length);

    // 3. Métricas por materia
    const calcularMateria = (materia) => {
        const presentes = alumnos.filter(a => esPresenteEnMateriaResumen(a.datos_examen, materia));
        if (presentes.length > 0) {
            const notas = presentes.map(a => {
                const raw = a.datos_examen?.[`nota_final_${materia}`];
                const val = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(',', '.'));
                return !isNaN(val) ? val : 0;
            });
            const promedio = (notas.reduce((acc, v) => acc + v, 0) / notas.length).toFixed(2);
            const max = Math.max(...notas).toFixed(2);
            const aprobados = notas.filter(n => n >= 4).length;
            const desaprobados = notas.filter(n => n < 4).length;

            asignarTexto(`kpi-promedio-${materia}`, promedio);
            asignarTexto(`kpi-max-${materia}`, max);
            asignarTexto(`kpi-aprobados-${materia}`, aprobados);
            asignarTexto(`kpi-desaprobados-${materia}`, desaprobados);
        } else {
            asignarTexto(`kpi-promedio-${materia}`, "-");
            asignarTexto(`kpi-max-${materia}`, "-");
            asignarTexto(`kpi-aprobados-${materia}`, "-");
            asignarTexto(`kpi-desaprobados-${materia}`, "-");
        }
    };

    calcularMateria('matematica');
    calcularMateria('lengua');
    calcularMateria('dibujo');

    asignarTexto('kpi-promedio-general', '-');
    asignarTexto('kpi-max-general', '-');
    // 4. Promedio General global
    if (rindieron.length > 0) {
        let sumaPromedios = 0;
        let maxGlobal = 0;

        rindieron.forEach(a => {
            const notas = [];
            const ex = a.datos_examen || {};
            if (ex.estado_matematica === "Presente") notas.push(ex.nota_final_matematica);
            if (ex.estado_lengua === "Presente") notas.push(ex.nota_final_lengua);
            if (ex.estado_dibujo === "Presente") notas.push(ex.nota_final_dibujo);

            const promAlumno = typeof a.promedioGeneral === 'number' ? a.promedioGeneral : (notas.reduce((acc, v) => acc + v, 0) / 3);
            sumaPromedios += promAlumno;
            if (promAlumno > maxGlobal) maxGlobal = promAlumno;
        });

        asignarTexto('kpi-promedio-general', (sumaPromedios / rindieron.length).toFixed(2));
        asignarTexto('kpi-max-general', maxGlobal.toFixed(2));
    }
}

/**
 * Calcula las 8 regiones disjuntas del Diagrama de Venn (nota >= 4 en Lengua, Matemática y Dibujo)
 * sobre el conjunto de alumnos ya proyectados y filtrados por los filtros globales.
 */
export function calcularInterseccionAprobados(alumnos = []) {
    const conteo = {
        soloLengua: 0,
        soloMatematica: 0,
        soloDibujo: 0,
        lenguaYMatematica: 0,
        lenguaYDibujo: 0,
        matematicaYDibujo: 0,
        lasTres: 0,
        ninguna: 0,
        total: 0
    };

    if (!Array.isArray(alumnos) || alumnos.length === 0) return conteo;

    const aproboArea = (ex, area) => {
        if (!esPresenteEnMateriaResumen(ex, area)) return false;
        const raw = ex[`nota_final_${area}`];
        const val = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(',', '.'));
        return Number.isFinite(val) && val >= 4;
    };

    alumnos.forEach(a => {
        const ex = a?.datos_examen || {};
        const l = aproboArea(ex, 'lengua');
        const m = aproboArea(ex, 'matematica');
        const d = aproboArea(ex, 'dibujo');

        if (l && m && d) conteo.lasTres++;
        else if (l && m) conteo.lenguaYMatematica++;
        else if (l && d) conteo.lenguaYDibujo++;
        else if (m && d) conteo.matematicaYDibujo++;
        else if (l) conteo.soloLengua++;
        else if (m) conteo.soloMatematica++;
        else if (d) conteo.soloDibujo++;
        else conteo.ninguna++;
    });

    conteo.total = alumnos.length;
    return conteo;
}

/**
 * Normaliza el sexo/género de un aspirante a 'M' (Masculino), 'F' (Femenino) o 'X'.
 */
export function normalizarSexoAspirante(alumno) {
    if (!alumno || typeof alumno !== 'object') return 'X';

    let raw = alumno.sexo ??
        alumno['Sexo'] ??
        alumno['SEXO'] ??
        alumno['Sexo del alumno'] ??
        alumno['Género'] ??
        alumno['Genero'] ??
        alumno.genero ??
        '';

    if (String(raw).trim() === '') {
        const claveGenero = Object.keys(alumno).find(k => {
            const normK = String(k).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            return normK.includes('sexo') || normK.includes('genero');
        });
        if (claveGenero) raw = alumno[claveGenero];
    }

    const val = String(raw ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    if (!val) return 'X';
    if (val === 'm' || val.startsWith('masc') || val.startsWith('varon') || val.startsWith('homb')) return 'M';
    if (val === 'f' || val.startsWith('fem') || val.startsWith('muj')) return 'F';
    return 'X';
}

/**
 * Filtra un listado de alumnos por género seleccionado ('todos', 'M' o 'F').
 */
export function filtrarAlumnosPorGeneroVenn(alumnos = [], genero = 'todos') {
    if (!Array.isArray(alumnos) || alumnos.length === 0) return [];
    const g = String(genero ?? 'todos').trim().toUpperCase();
    if (g === 'M' || g === 'F') {
        return alumnos.filter(a => normalizarSexoAspirante(a) === g);
    }
    return alumnos;
}

/**
 * Actualiza el diagrama SVG de triple intersección y el panel lateral en la subpestaña Resumen,
 * permitiendo alternar entre Todos (con desglose Varones/Mujeres), Masculino y Femenino.
 */
export function renderizarVennAprobados(alumnosFiltrados = [], etapaActiva = 'oficial', generoSeleccionado = null) {
    const nombresEtapas = {
        oficial: '3º Examen Ingreso',
        ensayo: '2º Ensayo de Examen (E.E.)',
        seguimiento: '1º Eval. Seguimiento (E.S.)'
    };

    const setText = (id, val) => {
        if (typeof document === 'undefined') return;
        const el = document.getElementById(id);
        if (el) el.textContent = String(val);
    };

    const rawGenero = generoSeleccionado ??
        (typeof document !== 'undefined' ? document.querySelector?.('input[name="btn-venn-genero"]:checked')?.value : null) ??
        'todos';
    const generoUpper = String(rawGenero).trim().toUpperCase();
    const generoActivo = (generoUpper === 'M' || generoUpper === 'F') ? generoUpper : 'todos';

    const listaBase = Array.isArray(alumnosFiltrados) ? alumnosFiltrados : [];
    const listaM = filtrarAlumnosPorGeneroVenn(listaBase, 'M');
    const listaF = filtrarAlumnosPorGeneroVenn(listaBase, 'F');
    const listaX = listaBase.filter(a => normalizarSexoAspirante(a) === 'X');

    const datosM = calcularInterseccionAprobados(listaM);
    const datosF = calcularInterseccionAprobados(listaF);
    const datosX = calcularInterseccionAprobados(listaX);

    const listaVista = filtrarAlumnosPorGeneroVenn(listaBase, generoActivo);
    const datos = generoActivo === 'M'
        ? datosM
        : (generoActivo === 'F' ? datosF : calcularInterseccionAprobados(listaVista));

    const totalDos = datos.lenguaYMatematica + datos.lenguaYDibujo + datos.matematicaYDibujo;
    const totalUna = datos.soloLengua + datos.soloMatematica + datos.soloDibujo;

    setText('venn-badge-etapa', nombresEtapas[etapaActiva] || '3º Examen Ingreso');

    let textoBadgeTotal = `${datos.total} aspirantes`;
    if (generoActivo === 'M') {
        textoBadgeTotal = `${datos.total} varones`;
    } else if (generoActivo === 'F') {
        textoBadgeTotal = `${datos.total} mujeres`;
    } else if (datos.total > 0) {
        textoBadgeTotal = `${datos.total} aspirantes (${datosM.total} M · ${datosF.total} F${datosX.total > 0 ? ` · ${datosX.total} X` : ''})`;
    }
    setText('venn-badge-total', textoBadgeTotal);

    // Regiones del SVG
    setText('venn-solo-len', datos.soloLengua);
    setText('venn-solo-mat', datos.soloMatematica);
    setText('venn-solo-dib', datos.soloDibujo);
    setText('venn-len-mat', datos.lenguaYMatematica);
    setText('venn-len-dib', datos.lenguaYDibujo);
    setText('venn-mat-dib', datos.matematicaYDibujo);
    setText('venn-las-tres', datos.lasTres);

    const mostrarDesglose = generoActivo === 'todos';

    // Tooltips SVG dinámicos con desglose por género cuando está seleccionado "Todos"
    const regionesTitulo = [
        ['venn-title-solo-len', 'Solo Lengua', datosM.soloLengua, datosF.soloLengua],
        ['venn-title-solo-mat', 'Solo Matemática', datosM.soloMatematica, datosF.soloMatematica],
        ['venn-title-solo-dib', 'Solo Dibujo', datosM.soloDibujo, datosF.soloDibujo],
        ['venn-title-len-mat', 'Lengua y Matemática (sin Dibujo)', datosM.lenguaYMatematica, datosF.lenguaYMatematica],
        ['venn-title-len-dib', 'Lengua y Dibujo (sin Matemática)', datosM.lenguaYDibujo, datosF.lenguaYDibujo],
        ['venn-title-mat-dib', 'Matemática y Dibujo (sin Lengua)', datosM.matematicaYDibujo, datosF.matematicaYDibujo],
        ['venn-title-las-tres', 'Aprobaron las 3 áreas (Lengua, Matemática y Dibujo)', datosM.lasTres, datosF.lasTres]
    ];
    regionesTitulo.forEach(([id, base, valM, valF]) => {
        setText(id, mostrarDesglose ? `${base} (Varones: ${valM}, Mujeres: ${valF})` : base);
    });

    // Panel lateral de desglose
    const sufijoPct = generoActivo === 'M' ? 'de varones' : (generoActivo === 'F' ? 'de mujeres' : 'del recorte actual');
    setText('venn-resumen-tres', datos.lasTres);
    setText(
        'venn-pct-tres',
        datos.total > 0
            ? `${((datos.lasTres / datos.total) * 100).toFixed(1)}% ${sufijoPct}`
            : 'Sin aspirantes en el recorte'
    );
    setText('venn-resumen-dos', totalDos);
    setText('venn-det-len-mat', datos.lenguaYMatematica);
    setText('venn-det-len-dib', datos.lenguaYDibujo);
    setText('venn-det-mat-dib', datos.matematicaYDibujo);
    setText('venn-resumen-una', totalUna);
    setText('venn-det-solo-len', datos.soloLengua);
    setText('venn-det-solo-mat', datos.soloMatematica);
    setText('venn-det-solo-dib', datos.soloDibujo);
    setText('venn-resumen-ninguna', datos.ninguna);

    // Sub-desglose Varones / Mujeres en el panel lateral (solo en vista "Todos")
    [
        'venn-desglose-genero-tres',
        'venn-desglose-genero-dos',
        'venn-desglose-genero-una',
        'venn-desglose-genero-ninguna'
    ].forEach(id => {
        if (typeof document === 'undefined') return;
        document.getElementById(id)?.classList?.toggle('d-none', !mostrarDesglose);
    });

    if (mostrarDesglose) {
        const totalDosM = datosM.lenguaYMatematica + datosM.lenguaYDibujo + datosM.matematicaYDibujo;
        const totalDosF = datosF.lenguaYMatematica + datosF.lenguaYDibujo + datosF.matematicaYDibujo;
        const totalUnaM = datosM.soloLengua + datosM.soloMatematica + datosM.soloDibujo;
        const totalUnaF = datosF.soloLengua + datosF.soloMatematica + datosF.soloDibujo;

        setText(
            'venn-tres-m',
            datosM.total > 0
                ? `${datosM.lasTres} de ${datosM.total} (${((datosM.lasTres / datosM.total) * 100).toFixed(1)}%)`
                : '0'
        );
        setText(
            'venn-tres-f',
            datosF.total > 0
                ? `${datosF.lasTres} de ${datosF.total} (${((datosF.lasTres / datosF.total) * 100).toFixed(1)}%)`
                : '0'
        );

        if (typeof document !== 'undefined') {
            document.getElementById('venn-tres-x-wrap')?.classList?.toggle('d-none', datosX.lasTres === 0);
        }
        setText('venn-tres-x', datosX.lasTres);

        setText('venn-dos-m', totalDosM);
        setText('venn-dos-f', totalDosF);
        setText('venn-una-m', totalUnaM);
        setText('venn-una-f', totalUnaF);
        setText('venn-ninguna-m', datosM.ninguna);
        setText('venn-ninguna-f', datosF.ninguna);
    }
}

/** Detecta si el valor del troquel indica explícitamente ausencia (ej. 'Aus', 'Aus.', 'Ausente', 'A', 'Sin troquel'). */
export function esTroquelAusente(idTroquel) {
    const t = String(idTroquel ?? '').trim().toLowerCase().replace(/\.$/, '');
    return t === 'aus' || t === 'ausente' || t === 'a' || t === 'sin troquel';
}

/**
 * Determina si un alumno estuvo presente en una materia.
 * En Examen de Ingreso ('oficial'), si el troquel es 'Aus' / 'Ausente' / 'Sin troquel' se considera ausente;
 * de lo contrario se rige por estado_<materia> === 'Presente' (permitiendo nota 0 cuando sí rindió).
 */
export function esPresenteEnMateriaResumen(examen, materia) {
    if (!examen) return false;
    if (esTroquelAusente(examen[`id_${materia}`])) return false;
    return examen[`estado_${materia}`] === 'Presente';
}

/**
 * Determina si un alumno estuvo presente en la instancia (para distinguir promedio 0.000 de Ausente).
 */
export function esPresenteEnInstanciaResumen(alumno, esExamenOficial = true) {
    const examen = alumno?.datos_examen || {};
    if (esExamenOficial) {
        return (
            esPresenteEnMateriaResumen(examen, 'matematica') ||
            esPresenteEnMateriaResumen(examen, 'lengua') ||
            esPresenteEnMateriaResumen(examen, 'dibujo')
        );
    }
    return (alumno?.promedioGeneral || 0) > 0;
}

// ==========================================
// 2. MINI-KPIS FILTRADOS (Basado en tu versión original que funciona)
// ==========================================
export function calcularMiniKpisFiltrados(alumnosFiltrados) {
    const elProm = document.getElementById('mini-kpi-promedio');
    const elMax = document.getElementById('mini-kpi-max');
    const elMin = document.getElementById('mini-kpi-min');
    const elMat = document.getElementById('mini-kpi-mat');
    const elLen = document.getElementById('mini-kpi-len');
    const elDib = document.getElementById('mini-kpi-dib');

    if (!alumnosFiltrados || alumnosFiltrados.length === 0) {
        if (elProm) elProm.innerText = '-';
        if (elMax) elMax.innerText = '-';
        if (elMin) elMin.innerText = '-';
        if (elMat) elMat.innerText = '-';
        if (elLen) elLen.innerText = '-';
        if (elDib) elDib.innerText = '-';
        return;
    }

    const esExamenOficial = (Filtros.obtenerEtapaSeleccionada ? Filtros.obtenerEtapaSeleccionada() : 'oficial') === 'oficial';

    // Promedios generales del recorte (en Examen Oficial incluye presentes con promedio 0)
    const promedios = alumnosFiltrados
        .filter(a => esPresenteEnInstanciaResumen(a, esExamenOficial))
        .map(a => Number.isFinite(a.promedioGeneral) ? a.promedioGeneral : 0);

    if (promedios.length > 0) {
        const promGrupo = (promedios.reduce((acc, v) => acc + v, 0) / promedios.length).toFixed(2);
        const maxGrupo = Math.max(...promedios).toFixed(2);
        const minGrupo = Math.min(...promedios).toFixed(2);

        if (elProm) elProm.innerText = promGrupo;
        if (elMax) elMax.innerText = maxGrupo;
        if (elMin) elMin.innerText = minGrupo;
    } else {
        if (elProm) elProm.innerText = '-';
        if (elMax) elMax.innerText = '-';
        if (elMin) elMin.innerText = '-';
    }

    // Promedios por materia dentro del recorte
    const promPorMateria = (materia) => {
        const pres = alumnosFiltrados.filter(a => {
            const ex = a.datos_examen || {};
            const nota = parseFloat(String(ex[`nota_final_${materia}`] ?? '').replace(',', '.'));
            return esPresenteEnMateriaResumen(ex, materia, esExamenOficial) && !isNaN(nota);
        });

        if (pres.length === 0) return '-';

        const sum = pres.reduce((acc, a) => {
            const nota = parseFloat(String(a.datos_examen[`nota_final_${materia}`] ?? '').replace(',', '.')) || 0;
            return acc + nota;
        }, 0);

        return (sum / pres.length).toFixed(2);
    };

    if (elMat) elMat.innerText = promPorMateria('matematica');
    if (elLen) elLen.innerText = promPorMateria('lengua');
    if (elDib) elDib.innerText = promPorMateria('dibujo');
}

export function inicializarFiltrosMerito() {
    const alumnos = EstadoDashboard.alumnos;
    if (!alumnos || alumnos.length === 0) return;

    const totalAlumnos = alumnos.length;

    const inputMax = document.getElementById('filtro-merito-max');
    inputMax.max = totalAlumnos;
    inputMax.placeholder = totalAlumnos;
}


/**
 * Evalúa si un aspirante cumple los criterios para acceder al orden de mérito:
 * presente en las 3 materias (Matemática, Lengua y Dibujo) y nota >= 4 en todas.
 */
export function evaluarCriterioMeritoResumen(alumno, esExamenOficial = true) {
    const ex = alumno?.datos_examen || {};
    const materias = ['matematica', 'lengua', 'dibujo'];
    let tieneAusente = false;
    let tieneDesaprobado = false;

    for (const materia of materias) {
        if (!esPresenteEnMateriaResumen(ex, materia, esExamenOficial)) {
            tieneAusente = true;
            continue;
        }
        const val = parseFloat(String(ex[`nota_final_${materia}`] ?? '').replace(',', '.'));
        const nota = Number.isFinite(val) ? val : 0;
        if (nota < 4) {
            tieneDesaprobado = true;
        }
    }

    return {
        calificaMerito: !tieneAusente && !tieneDesaprobado,
        tieneAusente,
        tieneDesaprobado
    };
}

/** Ordena la lista de alumnos de mayor a menor según promedio o nota de un área específica, y opcionalmente según criterios de orden de mérito. */
export function ordenarAlumnosResumenPorCriterio(alumnos, criterio = 'promedio', modo = 'general') {
    if (!Array.isArray(alumnos) || alumnos.length === 0) return [];
    const copia = [...alumnos];
    const esExamenOficial = (Filtros.obtenerEtapaSeleccionada ? Filtros.obtenerEtapaSeleccionada() : 'oficial') === 'oficial';

    const mapaAreas = {
        matematica: 'matematica',
        lengua: 'lengua',
        dibujo: 'dibujo'
    };

    const areaKey = mapaAreas[criterio];

    const leerNota = (alumno) => {
        const ex = alumno.datos_examen || {};
        if (!esPresenteEnMateriaResumen(ex, areaKey, esExamenOficial)) return -1;
        const val = parseFloat(String(ex[`nota_final_${areaKey}`] ?? '').replace(',', '.'));
        return Number.isFinite(val) ? val : 0;
    };

    const compararPorCriterio = (a, b) => {
        if (areaKey) {
            const diffNota = leerNota(b) - leerNota(a);
            if (diffNota !== 0) return diffNota;
        }
        const diffProm = (b.promedioGeneral || 0) - (a.promedioGeneral || 0);
        if (diffProm !== 0) return diffProm;
        return (a.ordenMerito || 999999) - (b.ordenMerito || 999999);
    };

    if (modo === 'criterios_merito') {
        const nivelMerito = (alumno) => {
            const ev = evaluarCriterioMeritoResumen(alumno, esExamenOficial);
            if (ev.calificaMerito) return 0;      // Arriba: aprobó los 3 exámenes
            if (!ev.tieneAusente) return 1;       // Abajo: desaprobó al menos un examen (presente en los 3)
            return 2;                             // Al final: ausente en al menos un examen
        };

        return copia.sort((a, b) => {
            const diffNivel = nivelMerito(a) - nivelMerito(b);
            if (diffNivel !== 0) return diffNivel;
            return compararPorCriterio(a, b);
        });
    }

    if (!areaKey) return copia;

    return copia.sort(compararPorCriterio);
}

export function renderizarTablaMerito(alumnos) {
    actualizarEstadoBotonesResultadosFinales();
    const tbody = document.getElementById('tabla-merito-cuerpo');
    const badgeFiltrados = document.getElementById('cant-alumnos-filtrados');
    const badgeResumen = document.getElementById('cant-alumnos-filtrados-resumen');
    if (!tbody) return;

    const esExamenOficial = (Filtros.obtenerEtapaSeleccionada ? Filtros.obtenerEtapaSeleccionada() : 'oficial') === 'oficial';
    const modoTabla = document.getElementById('select-modo-tabla-resumen')?.value || 'general';
    const esModoCriterios = modoTabla === 'criterios_merito';

    const thPosicion = document.getElementById('th-posicion-tabla-resumen');
    if (thPosicion) {
        thPosicion.textContent = 'Nº';
    }

    if (!alumnos || alumnos.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6" class="text-center text-muted py-4">
                    No se encontraron alumnos que coincidan con la búsqueda.
                </td>
            </tr>`;
        if (badgeFiltrados) badgeFiltrados.innerText = '0';
        if (badgeResumen) badgeResumen.innerText = '0';
        return;
    }

    const criterioOrden = document.getElementById('select-orden-tabla-resumen')?.value || 'promedio';
    const alumnosOrdenados = ordenarAlumnosResumenPorCriterio(alumnos, criterioOrden, modoTabla);

    if (badgeFiltrados) badgeFiltrados.innerText = alumnosOrdenados.length;
    if (badgeResumen) badgeResumen.innerText = alumnosOrdenados.length;

    const formatearNotaResumen = (examen, materia) => {
        if (!esPresenteEnMateriaResumen(examen, materia, esExamenOficial)) {
            return esExamenOficial
                ? '<span class="fw-bold text-danger" title="Ausente (sin troquel)">A</span>'
                : '-';
        }
        const val = parseFloat(String(examen[`nota_final_${materia}`] ?? '').replace(',', '.'));
        const nota = Number.isFinite(val) ? val : 0;
        const texto = nota.toFixed(2);
        return nota < 4 ? `<span class="text-danger">${texto}</span>` : texto;
    };

    let htmlFilas = '';

    alumnosOrdenados.forEach((alumno, idx) => {
        const examen = alumno.datos_examen || {};
        // Notas por materia (en Examen Oficial: nota 0 con troquel muestra 0.00; sin troquel muestra 'A' en rojo negrita)
        const notaMat = formatearNotaResumen(examen, 'matematica');
        const notaLen = formatearNotaResumen(examen, 'lengua');
        const notaDib = formatearNotaResumen(examen, 'dibujo');

        // En modo criterios conserva posición fija de orden de mérito; en modo promedios enumera 1..N dinámicamente
        const posFijaMerito = alumno.posicionCriterioMerito ?? alumno.ordenMerito ?? (idx + 1);
        const puestoBadge = esModoCriterios
            ? `<span class="badge bg-light text-dark border">#${posFijaMerito}</span>`
            : `<span class="badge bg-light text-dark border">${idx + 1}</span>`;

        // Datos del alumno
        const apellido = alumno['Apellido/s del alumno'] || alumno.apellido || '';
        const nombre = alumno['Nombre/s del alumno'] || alumno.nombre || '';
        const nombreCompleto = (apellido && nombre) ? `${apellido}, ${nombre}` : (alumno['Nombre y Apellido'] || alumno['Alumno'] || 'Sin Nombre');

        // Promedio: en modo criterios, cualquier ausente o desaprobado no muestra promedio final
        let celdaPromedio;
        if (esModoCriterios) {
            const { calificaMerito, tieneAusente } = evaluarCriterioMeritoResumen(alumno, esExamenOficial);
            celdaPromedio = calificaMerito
                ? `<span class="fw-bold text-primary">${formatearPromedioTruncado(alumno.promedioGeneral, 3)}</span>`
                : `<span class="text-muted fw-semibold" title="${tieneAusente ? 'Ausente en al menos un examen' : 'Desaprobó al menos un examen'}">-</span>`;
        } else {
            const presenteEnInstancia = esPresenteEnInstanciaResumen(alumno, esExamenOficial);
            celdaPromedio = presenteEnInstancia
                ? `<span class="fw-bold text-primary">${formatearPromedioTruncado(alumno.promedioGeneral, 3)}</span>`
                : (esExamenOficial
                    ? `<span class="badge bg-danger-subtle text-danger fw-bold">Ausente</span>`
                    : `<span class="badge bg-secondary-subtle text-secondary">Ausente</span>`);
        }

        htmlFilas += `
            <tr>
                <td class="text-center">${puestoBadge}</td>
                <td class="fw-semibold">${nombreCompleto}</td>
                <td class="text-center">${celdaPromedio}</td>
                <td class="text-center">${notaMat}</td>
                <td class="text-center">${notaLen}</td>
                <td class="text-center">${notaDib}</td>
            </tr>
        `;
    });

    tbody.innerHTML = htmlFilas;
}





// Variable interna para recordar qué métrica está seleccionada
let metricaDistribucionActiva = 'general';

// =================================================================
// 1. CÁLCULO DE FRECUENCIAS POR RANGO (0 a 10)
// =================================================================
export function calcularDistribucionNotas(alumnos, metrica = 'general') {
    // 10 intervalos: [0-1), [1-2), ..., [9-10]
    const etiquetas = ['[0-1)', '[1-2)', '[2-3)', '[3-4)', '[4-5)', '[5-6)', '[6-7)', '[7-8)', '[8-9)', '[9-10]'];
    const frecuencias = new Array(10).fill(0);

    if (!alumnos || alumnos.length === 0) return { etiquetas, frecuencias };

    alumnos.forEach(alumno => {
        const ex = alumno.datos_examen || {};
        let nota = null;

        if (metrica === 'general') {
            // Solo postulantes que rindieron al menos una materia
            if (alumno.promedioGeneral > 0) {
                nota = alumno.promedioGeneral;
            }
        } else {
            // Materia puntual: solo presentes
            if (ex[`estado_${metrica}`] === 'Presente') {
                nota = ex[`nota_final_${metrica}`];
            }
        }

        if (nota !== null && !isNaN(nota)) {
            // Determinamos el intervalo (0 a 9)
            let bucket = Math.floor(nota);
            if (bucket >= 10) bucket = 9; // El 10 exacto entra en el último rango [9-10]
            if (bucket < 0) bucket = 0;
            frecuencias[bucket]++;
        }
    });

    return { etiquetas, frecuencias };
}


// =================================================================
// 2. RENDERIZADO DEL GRÁFICO DE BARRAS
// =================================================================
export function renderizarGraficoDistribucion(alumnos, metrica = null) {
    const canvas = document.getElementById('graficoDistribucionNotas');
    if (!canvas) return;

    if (metrica) metricaDistribucionActiva = metrica;

    const chartExistente = Chart.getChart(canvas);
    if (chartExistente) chartExistente.destroy();

    const { etiquetas, frecuencias } = calcularDistribucionNotas(alumnos, metricaDistribucionActiva);

    // Paleta de colores según la materia activa
const coloresPorMetrica = {
    general:    { borde: 'rgb(27, 57, 106)',   fondo: 'rgba(27, 57, 106, 0.45)' },  // Azul institucional principal
    matematica: { borde: 'rgb(172, 26, 33)',  fondo: 'rgba(172, 26, 33, 0.45)' },   // Bordó institucional
    lengua:     { borde: 'rgb(27, 57, 106)',   fondo: 'rgba(27, 57, 106, 0.45)' },   // Azul institucional
    dibujo:     { borde: 'rgb(73, 80, 87)',    fondo: 'rgba(73, 80, 87, 0.45)' }     // Gris carbón institucional
};

    const estilo = coloresPorMetrica[metricaDistribucionActiva] || coloresPorMetrica.general;
    const ctx = canvas.getContext('2d');

    new Chart(ctx, {
        type: 'bar',
        data: {
            labels: etiquetas,
            datasets: [{
                label: 'Cantidad de Alumnos',
                data: frecuencias,
                backgroundColor: estilo.fondo,
                borderColor: estilo.borde,
                borderWidth: 1.5,
                borderRadius: 5,
                maxBarThickness: 45
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { precision: 0 },
                    grid: { color: 'rgba(0, 0, 0, 0.05)' },
                    title: { display: true, text: 'N° de Postulantes', font: { size: 11 } }
                },
                x: {
                    grid: { display: false },
                    title: { display: true, text: 'Rango de Calificación (Puntos)', font: { size: 11 } }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: (ctx) => `Rango: ${ctx[0].label} pts`,
                        label: (ctx) => ` ${ctx.raw} alumno(s)`
                    }
                }
            }
        }
    });
}

let cacheAlumnosContenidos = [];
let cacheEstructuraExamenes = {};

/**
 * Llamá a esta función cuando carguen los datos o cuando cambie el filtro de Orden de Mérito.
 * @param {Array} alumnosFiltrados - Lista de alumnos dentro del corte actual.
 * @param {Object} estructuraExamenes - EstadoDashboard.examenes (con las descripciones y puntajes máximos).
 */
export function actualizarRankingContenidos(alumnosFiltrados, estructuraExamenes = null) {
    if (!alumnosFiltrados || !Array.isArray(alumnosFiltrados)) return;

    cacheAlumnosContenidos = alumnosFiltrados;
    cacheEstructuraExamenes = estructuraExamenes || (window.EstadoDashboard?.examenes) || {};

    // Listeners de los selectores (usamos onchange para no acumular eventos repetidos)
    const selectOrden = document.getElementById('orden-tabla-contenidos');
    if (selectOrden) selectOrden.onchange = () => renderizarTablaContenidos();

    const selectMateria = document.getElementById('filtro-materia-contenidos');
    if (selectMateria) selectMateria.onchange = () => renderizarTablaContenidos();

    renderizarTablaContenidos();
}

function renderizarTablaContenidos() {
    const tbody = document.getElementById("tbody-ranking-contenidos");
    if (!tbody) return;

    const criterioOrden = document.getElementById("orden-tabla-contenidos")?.value || "exito_desc";
    const filtroMateria = document.getElementById("filtro-materia-contenidos")?.value || "TODAS";

    const configuracionMaterias = [
        {
            clave: "matematica",
            nombre: "Matemática",
            style: "background-color: #ac1a21; color: #ffffff;",
            campoIncisos: "incisos_matematica",
            campoEstado: "estado_matematica"
        },
        {
            clave: "lengua",
            nombre: "Lengua",
            style: "background-color: #081e42; color: #ffffff;",
            campoIncisos: "incisos_lengua",
            campoEstado: "estado_lengua"
        },
        {
            clave: "dibujo",
            nombre: "Dibujo",
            style: "background-color: #495057; color: #ffffff;",
            campoIncisos: "incisos_dibujo",
            campoEstado: "estado_dibujo"
        }
    ];

    const listaContenidos = [];

    configuracionMaterias.forEach(mat => {
        if (filtroMateria !== "TODAS" && filtroMateria !== mat.clave) return;

        const mapaEstructura = obtenerMapaEstructuraMateria(mat.clave);
        const acumuladorIncisos = {}; // { [idInciso]: { suma: 0, presentes: 0 } }

        // Recorremos los alumnos del corte actual
        cacheAlumnosContenidos.forEach(al => {
            const ex = al.datos_examen;
            if (!ex) return;
            const estado = String(ex[mat.campoEstado] || "").toLowerCase();
            if (estado === "ausente") return;

            const incisosAlumno = ex[mat.campoIncisos];
            if (!incisosAlumno || typeof incisosAlumno !== "object") return;

            Object.entries(incisosAlumno).forEach(([idInciso, valorNota]) => {
                const puntos = parseFloat(valorNota);
                if (isNaN(puntos)) return;

                if (!acumuladorIncisos[idInciso]) {
                    acumuladorIncisos[idInciso] = { suma: 0, presentes: 0 };
                }
                acumuladorIncisos[idInciso].suma += puntos;
                acumuladorIncisos[idInciso].presentes++;
            });
        });

        Object.entries(acumuladorIncisos).forEach(([idInciso, datos]) => {
            const meta = mapaEstructura[idInciso] || { maximo: 10, descripcion: `Inciso ${idInciso}` };
            const puntajeMaximo = meta.maximo > 0 ? meta.maximo : 10;
            const puntuacionAlcanzada = datos.presentes > 0 ? +(datos.suma / datos.presentes).toFixed(2) : 0;
            const porcentajeExito = puntajeMaximo > 0 ? +((puntuacionAlcanzada / puntajeMaximo) * 100).toFixed(1) : 0;

            listaContenidos.push({
                materiaNombre: mat.nombre,
                style: mat.style,
                idInciso,
                descripcion: meta.descripcion,
                puntajeMaximo,
                puntuacionAlcanzada,
                porcentajeExito
            });
        });
    });

    // Ordenamos según el selector elegido por el usuario
    listaContenidos.sort((a, b) => {
        switch (criterioOrden) {
            case "exito_desc":
                return b.porcentajeExito - a.porcentajeExito;
            case "exito_asc":
                return a.porcentajeExito - b.porcentajeExito;
            case "maxima_desc":
                return b.puntajeMaximo - a.puntajeMaximo;
            case "maxima_asc":
                return a.puntajeMaximo - b.puntajeMaximo;
            default:
                return b.porcentajeExito - a.porcentajeExito;
        }
    });

    if (listaContenidos.length === 0) {
        const etapaActiva = document.getElementById("filtro-etapa-evaluacion")?.value || "oficial";
        const msg = etapaActiva !== "oficial"
            ? "El ranking por incisos es exclusivo del Examen Oficial de Ingreso (las etapas del cursillo evalúan nota global por área)."
            : "No hay datos de incisos disponibles para el filtro actual.";
        tbody.innerHTML = `<tr><td colspan="5" class="text-muted py-4">${msg}</td></tr>`;
        return;
    }

    tbody.innerHTML = listaContenidos.map((item, idx) => {
        const porc = item.porcentajeExito || 0;
        const badgeColor = porc >= 60 ? "bg-success" : (porc >= 40 ? "bg-warning text-dark" : "bg-danger");

        return `
        <tr>
            <td class="text-muted fw-bold">${idx + 1}</td>
            <td class="text-start">
                <div class="d-flex align-items-center gap-2">
                    <span class="badge" style="${item.style} font-size: 0.68rem;">
                        ${item.materiaNombre.substring(0, 3).toUpperCase()} ${item.idInciso}
                    </span>
                    <span class="fw-semibold text-dark">${item.descripcion}</span>
                </div>
            </td>
            <td class="fw-semibold text-secondary">${item.puntajeMaximo > 0 ? item.puntajeMaximo.toFixed(2) : "-"}</td>
            <td class="fw-semibold">${item.puntuacionAlcanzada.toFixed(2)}</td>
            <td>
                <span class="badge ${badgeColor}" style="min-width: 58px;">
                    ${porc.toFixed(1)}%
                </span>
            </td>
        </tr>
        `;
    }).join("");
}

// =================================================================
// 1. LLENAR EL SELECTOR DE COMISIONES AUTOMÁTICAMENTE
// =================================================================
export function inicializarSelectorComisiones(alumnos) {
    const select = document.getElementById('select-filtro-comision');
    const selectGlobal = document.getElementById('filtro-global-comision');
    if (!select && !selectGlobal) return;

    // Extraemos las comisiones únicas y las ordenamos
    const comisionesSet = new Set();
    alumnos.forEach(a => {
        const comVal = a['Comisión'] ?? a['Comision'] ?? a.comision;
        if (comVal !== undefined && comVal !== null && comVal !== '' && String(comVal).trim() !== '-') {
            comisionesSet.add(String(comVal).trim());
        }
    });

    const comisionesOrdenadas = Array.from(comisionesSet).sort((a, b) => Number(a) - Number(b));

    // Mantenemos la opción "Todas" y agregamos el resto
    let optionsHtml = '<option value="todas">🌐 Todas (Global)</option>';
    comisionesOrdenadas.forEach(com => {
        optionsHtml += `<option value="${com}">Comisión ${com}</option>`;
    });

    if (select) {
        select.innerHTML = optionsHtml;
    }
    if (selectGlobal) {
        const valorPrevio = selectGlobal.value || 'todas';
        let optionsGlobalHtml = '<option value="todas">🌐 Todas las comisiones</option>';
        comisionesOrdenadas.forEach(com => {
            optionsGlobalHtml += `<option value="${com}">Comisión ${com}</option>`;
        });
        selectGlobal.innerHTML = optionsGlobalHtml;
        if (valorPrevio === 'todas' || comisionesOrdenadas.includes(String(valorPrevio))) {
            selectGlobal.value = valorPrevio;
        }
    }
}





// =================================================================
// 2. RENDERIZADO DEL GRÁFICO DE COMISIONES (Agrupado o Comparativo)
// =================================================================
export function renderizarGraficoComisiones(alumnos, comisionSeleccionada = 'todas') {
    const canvas = document.getElementById('graficoComisiones');
    if (!canvas) return;

    const chartExistente = Chart.getChart(canvas);
    if (chartExistente) chartExistente.destroy();

    const ctx = canvas.getContext('2d');

    // 🔹 MODO 1: COMPARATIVA GENERAL (Todas las comisiones lado a lado)
    if (comisionSeleccionada === 'todas') {
        // Agrupamos datos por comisión
        const mapaComisiones = {}; // { "1": { matSum: 0, matCount: 0, ... } }

        alumnos.forEach(a => {
            const com = String(a['Comisión'] ?? a['Comision'] ?? a.comision ?? 'Sin Comisión').trim();
            if (!mapaComisiones[com]) {
                mapaComisiones[com] = {
                    matSuma: 0, matCant: 0,
                    lenSuma: 0, lenCant: 0,
                    dibSuma: 0, dibCant: 0
                };
            }

            const ex = a.datos_examen || {};
            if (ex.estado_matematica === 'Presente') {
                mapaComisiones[com].matSuma += ex.nota_final_matematica;
                mapaComisiones[com].matCant++;
            }
            if (ex.estado_lengua === 'Presente') {
                mapaComisiones[com].lenSuma += ex.nota_final_lengua;
                mapaComisiones[com].lenCant++;
            }
            if (ex.estado_dibujo === 'Presente') {
                mapaComisiones[com].dibSuma += ex.nota_final_dibujo;
                mapaComisiones[com].dibCant++;
            }
        });

        const etiquetasComisiones = Object.keys(mapaComisiones).sort((a, b) => Number(a) - Number(b));

        const datosMat = etiquetasComisiones.map(com => {
            const d = mapaComisiones[com];
            return d.matCant > 0 ? parseFloat((d.matSuma / d.matCant).toFixed(2)) : 0;
        });

        const datosLen = etiquetasComisiones.map(com => {
            const d = mapaComisiones[com];
            return d.lenCant > 0 ? parseFloat((d.lenSuma / d.lenCant).toFixed(2)) : 0;
        });

        const datosDib = etiquetasComisiones.map(com => {
            const d = mapaComisiones[com];
            return d.dibCant > 0 ? parseFloat((d.dibSuma / d.dibCant).toFixed(2)) : 0;
        });

        new Chart(ctx, {
            type: 'bar',
            data: {
                labels: etiquetasComisiones.map(c => `Comisión ${c}`),
                datasets: [
                    {
                        label: 'Matemática',
                        data: datosMat,
                        backgroundColor: 'rgba(172, 26, 33, 0.85)', // Bordó institucional
                        borderColor: '#ac1a21',
                        borderWidth: 1,
                        borderRadius: 4
                    },
                    {
                        label: 'Lengua',
                        data: datosLen,
                        backgroundColor: 'rgba(27, 57, 106, 0.85)', // Azul institucional
                        borderColor: '#1b396a',
                        borderWidth: 1,
                        borderRadius: 4
                    },
                    {
                        label: 'Dibujo',
                        data: datosDib,
                        backgroundColor: 'rgba(73, 80, 87, 0.85)', // Gris institucional / Carbón
                        borderColor: '#495057',
                        borderWidth: 1,
                        borderRadius: 4
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: {
                        beginAtZero: true,
                        max: 10,
                        ticks: { stepSize: 2 },
                        title: { display: true, text: 'Promedio de Calificación (0 a 10)' }
                    },
                    x: { grid: { display: false } }
                },
                plugins: {
                    legend: { position: 'bottom' }
                }
            }
        });
        return;
    }

    // 🔹 MODO 2: DETALLE DE UNA COMISIÓN VS MEDIA GENERAL
    const alumnosComision = alumnos.filter(a => String(a['Comisión'] ?? a['Comision'] ?? a.comision).trim() === comisionSeleccionada);

    // Calculamos promedio de la comisión elegida
    let matCom = 0, lenCom = 0, dibCom = 0;
    let matComC = 0, lenComC = 0, dibComC = 0;

    alumnosComision.forEach(a => {
        const ex = a.datos_examen || {};
        if (ex.estado_matematica === 'Presente') { matCom += ex.nota_final_matematica; matComC++; }
        if (ex.estado_lengua === 'Presente') { lenCom += ex.nota_final_lengua; lenComC++; }
        if (ex.estado_dibujo === 'Presente') { dibCom += ex.nota_final_dibujo; dibComC++; }
    });

    const promMatCom = matComC > 0 ? matCom / matComC : 0;
    const promLenCom = lenComC > 0 ? lenCom / lenComC : 0;
    const promDibCom = dibComC > 0 ? dibCom / dibComC : 0;

    // Calculamos promedio general de TODA la academia (como referencia)
    let matGen = 0, lenGen = 0, dibGen = 0;
    let matGenC = 0, lenGenC = 0, dibGenC = 0;

    alumnos.forEach(a => {
        const ex = a.datos_examen || {};
        if (ex.estado_matematica === 'Presente') { matGen += ex.nota_final_matematica; matGenC++; }
        if (ex.estado_lengua === 'Presente') { lenGen += ex.nota_final_lengua; lenGenC++; }
        if (ex.estado_dibujo === 'Presente') { dibGen += ex.nota_final_dibujo; dibGenC++; }
    });

    const promMatGen = matGenC > 0 ? matGen / matGenC : 0;
    const promLenGen = lenGenC > 0 ? lenGen / lenGenC : 0;
    const promDibGen = dibGenC > 0 ? dibGen / dibGenC : 0;

    new Chart(ctx, {
        type: 'bar',
        data: {
            labels: ['Matemática', 'Lengua', 'Dibujo'],
            datasets: [
                {
                    label: `Comisión ${comisionSeleccionada}`,
                    data: [promMatCom.toFixed(2), promLenCom.toFixed(2), promDibCom.toFixed(2)],
                    backgroundColor: 'rgba(27, 57, 106, 0.85)', // Azul institucional principal
                    borderColor: '#1b396a',
                    borderWidth: 1.5,
                    borderRadius: 6,
                    maxBarThickness: 60
                },
                {
                    label: 'Media General (Academia)',
                    data: [promMatGen.toFixed(2), promLenGen.toFixed(2), promDibGen.toFixed(2)],
                    backgroundColor: 'rgba(108, 117, 125, 0.35)', // Gris translúcido de referencia
                    borderColor: '#6c757d',
                    borderWidth: 1.5,
                    borderDash: [4, 4],
                    borderRadius: 6,
                    maxBarThickness: 60
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    max: 10,
                    ticks: { stepSize: 2 },
                    title: { display: true, text: 'Calificación Promedio' }
                },
                x: { grid: { display: false } }
            },
            plugins: {
                legend: { position: 'bottom' }
            }
        }
    });
}

export function renderizarTablaComisiones(alumnosFiltrados) {
    const tbody = document.getElementById('tabla-comisiones-cuerpo');
    if (!tbody) return;

    if (!alumnosFiltrados || alumnosFiltrados.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-3">No hay alumnos en este rango de mérito.</td></tr>`;
        return;
    }

    // 1. Agrupamos por comisión asegurando tipos numéricos
    const mapa = {};

    alumnosFiltrados.forEach(a => {
        const com = String(a['Comisión'] ?? a['Comision'] ?? a.comision ?? 'Sin Comisión').trim();
        if (!mapa[com]) {
            mapa[com] = {
                totalAlumnos: 0,
                matSuma: 0, matCant: 0,
                lenSuma: 0, lenCant: 0,
                dibSuma: 0, dibCant: 0,
                genSuma: 0, genCant: 0
            };
        }

        mapa[com].totalAlumnos++;
        const ex = a.datos_examen || {};

        // Materias individuales
        const notaMat = parseFloat(ex.nota_final_matematica);
        if (ex.estado_matematica === 'Presente' && !isNaN(notaMat)) {
            mapa[com].matSuma += notaMat;
            mapa[com].matCant++;
        }

        const notaLen = parseFloat(ex.nota_final_lengua);
        if (ex.estado_lengua === 'Presente' && !isNaN(notaLen)) {
            mapa[com].lenSuma += notaLen;
            mapa[com].lenCant++;
        }

        const notaDib = parseFloat(ex.nota_final_dibujo);
        if (ex.estado_dibujo === 'Presente' && !isNaN(notaDib)) {
            mapa[com].dibSuma += notaDib;
            mapa[com].dibCant++;
        }


        // En lugar de leer a.promedioGeneral directamente:
        const promAlumno = obtenerPromedioAlumno(a);

        if (promAlumno > 0) {
            mapa[com].genSuma += promAlumno;
            mapa[com].genCant++;
        }

    });

    // 2. Mapeamos a array estructurado
    const comisionesArray = Object.keys(mapa).map(com => {
        const d = mapa[com];
        return {
            comision: com,
            totalAlumnos: d.totalAlumnos,
            promMat: d.matCant > 0 ? d.matSuma / d.matCant : 0,
            promLen: d.lenCant > 0 ? d.lenSuma / d.lenCant : 0,
            promDib: d.dibCant > 0 ? d.dibSuma / d.dibCant : 0,
            promGen: d.genCant > 0 ? d.genSuma / d.genCant : 0
        };
    });

    // 3. Criterio de orden (toma el valor actual del select o 'comision' por defecto)
    const selectOrden = document.getElementById('select-ordenar-comisiones');
    const criterioOrden = selectOrden ? selectOrden.value : 'comision';

    comisionesArray.sort((a, b) => {
        switch (criterioOrden) {
            case 'general':
                return b.promGen - a.promGen;
            case 'matematica':
                return b.promMat - a.promMat;
            case 'lengua':
                return b.promLen - a.promLen;
            case 'dibujo':
                return b.promDib - a.promDib;
            case 'alumnos':
                return b.totalAlumnos - a.totalAlumnos;
            case 'comision':
            default:
                return Number(a.comision) - Number(b.comision);
        }
    });

    // 4. Armamos el HTML directamente con los datos calculados
    let html = '';
    comisionesArray.forEach(d => {
        const pMat = d.promMat > 0 ? d.promMat.toFixed(2) : '-';
        const pLen = d.promLen > 0 ? d.promLen.toFixed(2) : '-';
        const pDib = d.promDib > 0 ? d.promDib.toFixed(2) : '-';
        const pGen = d.promGen > 0 ? d.promGen.toFixed(2) : '-';

        html += `
            <tr>
                <td class="fw-semibold text-nowrap">Com. ${d.comision}</td>
                <td class="text-center text-nowrap"><span class="badge bg-primary-subtle text-primary px-2 py-1">${d.totalAlumnos} alumnos</span></td>
                <td class="text-center text-nowrap">${pMat}</td>
                <td class="text-center text-nowrap">${pLen}</td>
                <td class="text-center text-nowrap">${pDib}</td>
                <td class="text-center text-nowrap fw-bold text-success">${pGen}</td>
            </tr>
        `;
    });

    tbody.innerHTML = html;
}


// Función auxiliar para obtener el banco de docentes
function obtenerBancoDocentesSesion() {
    if (window.EstadoDashboard?.docentes?.docentes && Object.keys(window.EstadoDashboard.docentes.docentes).length > 0) {
        return window.EstadoDashboard.docentes;
    }
    try {
        return JSON.parse(sessionStorage.getItem('bancoDocentes') || '{"mapaComisionMateria":{},"docentes":{}}');
    } catch {
        return { mapaComisionMateria: {}, docentes: {} };
    }
}

function normalizarMateriaClave(materia) {
    const m = String(materia || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (m.includes('mat')) return 'matematica';
    if (m.includes('len')) return 'lengua';
    if (m.includes('dib')) return 'dibujo';
    return m;
}

// =================================================================
// 1. CÁLCULO DE PROMEDIOS INDIVIDUALES Y POR COMISIÓN
// =================================================================
export function procesarMetricasDocentesCompletas(alumnosFiltrados) {
    const banco = obtenerBancoDocentesSesion();
    const docentes = banco?.docentes || {};
    const mapaComisionMateria = banco?.mapaComisionMateria || {};

    const listado = [];

    Object.entries(docentes).forEach(([nombreDocente, info]) => {
        const area = info.area || '';
        const areaKey = normalizarMateriaClave(area);
        const comisionesDocente = (info.comisiones || []).map(Number);

        const detalleComisiones = {};
        let sumaNotasDocente = 0;
        let cantAlumnosDocente = 0;

        comisionesDocente.forEach(comNum => {
            detalleComisiones[comNum] = { suma: 0, cant: 0, promedio: 0 };
        });

        (alumnosFiltrados || []).forEach(alumno => {
            const comAlumnoRaw = alumno['Comisión'] ?? alumno['Comision'] ?? alumno.comision;
            const comAlumno = Number(comAlumnoRaw);
            if (isNaN(comAlumno) || !comisionesDocente.includes(comAlumno)) return;

            // Claves de comision + materia (soporta con o sin tildes)
            const claveNorm = `${comAlumno}_${areaKey}`;
            const claveRaw = `${comAlumno}_${area.toLowerCase()}`;
            const asignados = mapaComisionMateria[claveNorm] || mapaComisionMateria[claveRaw] || [];

            // Si hay lista de asignados y no está este docente, no le corresponde
            if (asignados.length > 0 && !asignados.includes(nombreDocente)) return;

            const ex = alumno.datos_examen || {};
            const estado = ex[`estado_${areaKey}`] || ex[`estado_${area.toLowerCase()}`];
            const notaRaw = ex[`nota_final_${areaKey}`] ?? ex[`nota_final_${area.toLowerCase()}`];
            const nota = parseFloat(notaRaw);

            if (estado === 'Presente' && !isNaN(nota)) {
                detalleComisiones[comAlumno].suma += nota;
                detalleComisiones[comAlumno].cant++;
                sumaNotasDocente += nota;
                cantAlumnosDocente++;
            }
        });

        // Calculamos promedio individual de cada comisión
        Object.keys(detalleComisiones).forEach(comNum => {
            const d = detalleComisiones[comNum];
            d.promedio = d.cant > 0 ? parseFloat((d.suma / d.cant).toFixed(2)) : 0;
        });

        const promedioGlobal = cantAlumnosDocente > 0
            ? parseFloat((sumaNotasDocente / cantAlumnosDocente).toFixed(2))
            : 0;

        listado.push({
            docente: nombreDocente,
            area: area,
            areaKey: areaKey,
            comisiones: comisionesDocente,
            detalleComisiones: detalleComisiones,
            cantAlumnos: cantAlumnosDocente,
            promedioGlobal: promedioGlobal
        });
    });

    return listado;
}




// =================================================================
// 2. RENDERIZADO DE RADARES POR ÁREA (Con Fallback si < 3 docentes)
// =================================================================
export function renderizarRadarsDocentes(alumnosFiltrados) {
    const datos = procesarMetricasDocentesCompletas(alumnosFiltrados);

    const configs = {
        matematica: {
            idCanvas: 'radarDocentesMatematica',
            borde: 'rgb(138, 0, 0)',
            fondo: 'rgba(235, 54, 54, 0.25)'
        },
        lengua: {
            idCanvas: 'radarDocentesLengua',
            borde: 'rgb(4, 19, 87)',
            fondo: 'rgba(75, 77, 192, 0.25)'
        },
        dibujo: {
            idCanvas: 'radarDocentesDibujo',
            borde: 'rgb(50, 50, 50)',
            fondo: 'rgba(108, 117, 125, 0.25)'
        }
    };

    Object.entries(configs).forEach(([areaKey, cfg]) => {
        const canvas = document.getElementById(cfg.idCanvas);
        if (!canvas) return;

        const existente = Chart.getChart(canvas);
        if (existente) existente.destroy();

        const docentesArea = datos.filter(d => d.areaKey === areaKey);
        if (docentesArea.length === 0) return;

        const ctx = canvas.getContext('2d');
        const etiquetas = docentesArea.map(d => d.docente);
        const promedios = docentesArea.map(d => d.promedioGlobal);

        // Si son menos de 3 docentes, un radar pierde sentido: usamos barras
        if (docentesArea.length < 3) {
            new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: etiquetas,
                    datasets: [{
                        label: 'Promedio Global',
                        data: promedios,
                        backgroundColor: cfg.fondo,
                        borderColor: cfg.borde,
                        borderWidth: 1.5,
                        borderRadius: 4,
                        maxBarThickness: 50
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                        y: { beginAtZero: true, max: 10, ticks: { stepSize: 2 } },
                        x: { grid: { display: false } }
                    },
                    plugins: { legend: { display: false } }
                }
            });
            return;
        }

        // Radar normal para 3 o más docentes
        const radiosDocente = obtenerRadiosPuntoRadar(false);
        new Chart(ctx, {
            type: 'radar',
            data: {
                labels: etiquetas,
                datasets: [{
                    label: 'Promedio General',
                    data: promedios,
                    borderColor: cfg.borde,
                    backgroundColor: cfg.fondo,
                    borderWidth: 2,
                    pointRadius: radiosDocente.radius,
                    pointHoverRadius: radiosDocente.hoverRadius,
                    pointHitRadius: radiosDocente.hitRadius,
                    pointBackgroundColor: cfg.borde,
                    fill: true
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: { padding: 10 },
                scales: {
                    r: {
                        beginAtZero: true,
                        suggestedMax: 10,
                        ticks: { stepSize: 2, backdropColor: 'transparent', font: { size: 9 } },
                        pointLabels: { font: { size: 10, weight: 'bold' }, color: '#333' },
                        grid: { color: 'rgba(0, 0, 0, 0.08)' }
                    }
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (c) => ` Promedio: ${c.raw} pts`
                        }
                    }
                }
            }
        });
    });
}

// =================================================================
// 3. TABLA CON DESGLOSE POR COMISIÓN Y ORDENAMIENTO
// =================================================================
export function renderizarTablaDocentes(alumnosFiltrados) {
    const tbody = document.getElementById('tabla-docentes-cuerpo');
    if (!tbody) return;

    const areaSeleccionada = document.getElementById('select-area-docentes-tabla')?.value || 'todas';
    const datosCompletos = procesarMetricasDocentesCompletas(alumnosFiltrados);
    const datos = areaSeleccionada === 'todas'
        ? datosCompletos
        : datosCompletos.filter(d => d.areaKey === areaSeleccionada);

    if (datos.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-3">No hay datos docentes disponibles para el filtro actual.</td></tr>`;
        return;
    }

    const selectOrden = document.getElementById('select-ordenar-docentes-tabla');
    const criterio = selectOrden ? selectOrden.value : 'promedio-mayor';

    datos.sort((a, b) => {
        switch (criterio) {
            case 'promedio-menor':
                return a.promedioGlobal - b.promedioGlobal;
            case 'alumnos':
                return b.cantAlumnos - a.cantAlumnos;
            case 'nombre':
                return a.docente.localeCompare(b.docente);
            case 'promedio-mayor':
            default:
                return b.promedioGlobal - a.promedioGlobal;
        }
    });

    let html = '';
    datos.forEach(d => {
        // Badges con el desglose de cada comisión
        const detalleBadges = d.comisiones.map(com => {
            const prom = d.detalleComisiones[com]?.promedio || 0;
            const cant = d.detalleComisiones[com]?.cant || 0;
            return `<span class="badge bg-light text-dark border me-1 mb-1">
                        Com. ${com}: <strong>${prom > 0 ? prom.toFixed(2) : '-'}</strong> <small class="text-muted">(${cant} al.)</small>
                    </span>`;
        }).join('');

        const badgeArea = d.areaKey === 'matematica' ? 'bg-danger-subtle text-danger' :
            d.areaKey === 'lengua' ? 'bg-primary-subtle text-primary' : 'bg-secondary-subtle text-secondary';

        html += `
            <tr>
                <td class="fw-bold text-nowrap">${d.docente}</td>
                <td class="text-center text-nowrap"><span class="badge ${badgeArea} px-2 py-1">${d.area}</span></td>
                <td>${detalleBadges}</td>
                <td class="text-center text-nowrap">${d.cantAlumnos}</td>
                <td class="text-center text-nowrap fw-bold text-success">${d.promedioGlobal > 0 ? d.promedioGlobal.toFixed(2) : '-'}</td>
            </tr>
        `;
    });

    tbody.innerHTML = html;
}









// alumnos sub tab
let chartApilado = null;
const LIMITE_TOP_GRAFICO = 10;

// Guardamos referencias para re-renderizar al cambiar controles internos
let cacheAlumnosEnCorte = [];
let cachePadronCompleto = [];

function normalizarDepartamento(deptoRaw) {
    if (!deptoRaw) return 'Sin especificar';
    let limpio = String(deptoRaw).trim();
    const check = limpio.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (check.includes('tucunan') || check.includes('san miguel') || check === 'capital' || check.includes('s.m.')) {
        return 'San Miguel de Tucumán';
    }
    return limpio;
}



/**
 * Llamá a esta función cada vez que carguen los datos o cambie tu filtro global de Orden de Mérito.
 * @param {Array} alumnosFiltradosPorCorte - Lista de alumnos dentro del rango de mérito seleccionado.
 * @param {Array} padronTotalGlobal - (Opcional) Lista completa sin recortar (EstadoDashboard.alumnos).
 */
export function actualizarPestanaAlumnos(alumnosFiltradosPorCorte, padronTotalGlobal = null) {
    if (!alumnosFiltradosPorCorte || !Array.isArray(alumnosFiltradosPorCorte)) return;

    cacheAlumnosEnCorte = alumnosFiltradosPorCorte;
    // Si no nos pasan el padrón total, usamos EstadoDashboard.alumnos o la misma lista
    cachePadronCompleto = padronTotalGlobal || (window.EstadoDashboard?.alumnos) || alumnosFiltradosPorCorte;

    // Vinculamos eventos de controles internos
    const selectAgrupar = document.getElementById('select-agrupar-procedencia');
    if (selectAgrupar) selectAgrupar.onchange = () => ejecutarRenderizadoProcedencia();

    const selectOrden = document.getElementById('orden-tabla-instituciones');
    if (selectOrden) selectOrden.onchange = () => ejecutarRenderizadoProcedencia();

    // Aseguramos redimensionado del gráfico al abrir la pestaña
    const tabBtn = document.querySelector('[data-bs-target="#subtab-alumnos"]');
    if (tabBtn && !tabBtn.dataset.listenerAttached) {
        tabBtn.addEventListener('shown.bs.tab', () => {
            if (chartApilado) chartApilado.resize();
        });
        tabBtn.dataset.listenerAttached = 'true';
    }

    ejecutarRenderizadoProcedencia();
}

function normalizarAlumno(al) {
    const apellido = String(al["Apellido/s del alumno"] || al.apellido || '').trim();
    const nombre = String(al["Nombre/s del alumno"] || al.nombre || '').trim();
    const dni = String(al["Nº de documento del alumno (sin puntos)"] || al.dni || '').trim();
    const escuela = String(al["Establecimiento escolar de donde proviene"] || al.colegio || 'Sin especificar').trim();
    const depto = normalizarDepartamento(al["Departamento"] || al.departamento);

    return {
        ...al,
        nombreCompleto: `${apellido}, ${nombre}`,
        dniLimpio: dni,
        escuelaLimpia: escuela || 'Sin especificar',
        deptoLimpio: depto,
        promedioCalculado: obtenerPromedioAlumno(al)
    };
}

function coincideBusqueda(alNormalizado, textoBusqueda) {
    const quitarTildes = (str) => String(str || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const textoNombre = quitarTildes(document.getElementById('buscador-nombre-alumno')?.value || '').trim();
    const textoEscuela = quitarTildes(document.getElementById('buscador-escuela-alumno')?.value || '').trim();
    const comisionFiltro = (document.getElementById('filtro-global-comision')?.value || 'todas').trim();

    if (comisionFiltro !== 'todas' && comisionFiltro !== '') {
        const comAl = String(alNormalizado['Comisión'] ?? alNormalizado['Comision'] ?? alNormalizado.comision ?? '').trim();
        if (comAl !== comisionFiltro) return false;
    }
    if (textoNombre) {
        const nomNorm = quitarTildes(alNormalizado.nombreCompleto);
        if (!nomNorm.includes(textoNombre)) return false;
    }
    if (textoEscuela) {
        const escNorm = quitarTildes(alNormalizado.escuelaLimpia);
        if (!escNorm.includes(textoEscuela)) return false;
    }
    return true;
    if (!textoBusqueda) return true;
    return (
        alNormalizado.nombreCompleto.toLowerCase().includes(textoBusqueda) ||
// Sin búsqueda por DNI
        alNormalizado.escuelaLimpia.toLowerCase().includes(textoBusqueda) ||
        alNormalizado.deptoLimpio.toLowerCase().includes(textoBusqueda)
    );
}


function ejecutarRenderizadoProcedencia() {
    const criterio = document.getElementById('select-agrupar-procedencia')?.value || 'escuela';
    const criterioOrden = document.getElementById('orden-tabla-instituciones')?.value || 'en_corte';
    const textoBusqueda = (document.getElementById('buscador-escuela-alumno')?.value || '').toLowerCase().trim();

    // 1. Normalizamos ambos universos (Total de inscriptos vs. Adentro del corte)
    const universoTotal = cachePadronCompleto.map(normalizarAlumno).filter(al => coincideBusqueda(al, textoBusqueda));
    const universoCorte = cacheAlumnosEnCorte.map(normalizarAlumno).filter(al => coincideBusqueda(al, textoBusqueda));

    // Actualizamos badges informativos
    const badgeCorte = document.getElementById('badge-resumen-corte');
    if (badgeCorte) badgeCorte.textContent = `${universoCorte.length} en corte / ${universoTotal.length} totales`;

    // 2. Contabilizamos por grupo (Escuela o Departamento)
    const mapaGrupos = {};

    // Primero contamos el TOTAL de inscriptos de cada escuela/departamento
    universoTotal.forEach(al => {
        const clave = criterio === 'escuela' ? al.escuelaLimpia : al.deptoLimpio;
        if (!mapaGrupos[clave]) {
            mapaGrupos[clave] = { nombre: clave, total: 0, enCorte: 0 };
        }
        mapaGrupos[clave].total++;
    });

    // Luego contamos cuántos de esos entraron en el CORTE actual
    universoCorte.forEach(al => {
        const clave = criterio === 'escuela' ? al.escuelaLimpia : al.deptoLimpio;
        if (!mapaGrupos[clave]) {
            mapaGrupos[clave] = { nombre: clave, total: 1, enCorte: 0 };
        }
        mapaGrupos[clave].enCorte++;
    });

    // Calculamos fuera del corte y % de efectividad
    const listaGrupos = Object.values(mapaGrupos).map(g => {
        const fueraCorte = Math.max(0, g.total - g.enCorte);
        const efectividad = g.total > 0 ? +((g.enCorte / g.total) * 100).toFixed(1) : 0;
        return {
            ...g,
            fueraCorte,
            efectividad
        };
    });

    // 3. Ordenamos la lista para la tabla derecha según lo que eligió el usuario
    const listaParaTabla = [...listaGrupos].sort((a, b) => {
        if (criterioOrden === 'efectividad') {
            // Desempata por mayor cantidad en corte
            return (b.efectividad - a.efectividad) || (b.enCorte - a.enCorte);
        }
        if (criterioOrden === 'total') {
            return (b.total - a.total) || (b.enCorte - a.enCorte);
        }
        // Por defecto ('en_corte'): prioriza los que metieron más alumnos en el corte
        return (b.enCorte - a.enCorte) || (b.total - a.total);
    });

    // Para el gráfico apilado tomamos el Top 10 de ese mismo orden
    const topParaGrafico = listaParaTabla.slice(0, LIMITE_TOP_GRAFICO);

    // 4. Ordenamos los alumnos individuales de mayor a menor promedio
    universoCorte.sort((a, b) => b.promedioCalculado - a.promedioCalculado);

    // 5. Renderizamos los 3 componentes
    renderizarGraficoApilado(topParaGrafico, criterio);
    renderizarTablaInstituciones(listaParaTabla, criterio);
    renderizarTablaAlumnosProcedencia(universoCorte);
}

function renderizarGraficoApilado(ranking, criterio) {
    const ctx = document.getElementById('canvas-procedencia-apilado');
    if (!ctx) return;

    const titulo = document.getElementById('titulo-grafico-apilado');
    if (titulo) {
        titulo.textContent = criterio === 'escuela'
            ? 'Top 10 Establecimientos (En Corte vs. Total)'
            : 'Departamentos (En Corte vs. Total)';
    }

    if (chartApilado) chartApilado.destroy();

    chartApilado = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: ranking.map(item => item.nombre.length > 28 ? item.nombre.substring(0, 28) + '...' : item.nombre),
            datasets: [
                {
                    label: 'En el Corte (Ingresan)',
                    data: ranking.map(item => item.enCorte),
                    backgroundColor: '#1b396a', // Azul institucional
                    borderRadius: 2
                },
                {
                    label: 'Fuera del Corte',
                    data: ranking.map(item => item.fueraCorte),
                    backgroundColor: '#dee2e6', // Gris suave para completar el total de la escuela
                    borderRadius: 2
                }
            ]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    stacked: true, // 👈 Apila las barras horizontalmente
                    beginAtZero: true,
                    ticks: { precision: 0 }
                },
                y: {
                    stacked: true
                }
            },
            plugins: {
                legend: {
                    position: 'top',
                    labels: { boxWidth: 12, font: { size: 11 } }
                },
                tooltip: {
                    callbacks: {
                        title: (items) => ranking[items[0].dataIndex].nombre,
                        afterBody: (items) => {
                            const g = ranking[items[0].dataIndex];
                            return `Total escuela: ${g.total} | Efectividad: ${g.efectividad}%`;
                        }
                    }
                }
            }
        }
    });
}

function renderizarTablaInstituciones(listaGrupos, criterio) {
    const tbody = document.getElementById('tbody-ranking-instituciones');
    const thNombre = document.getElementById('th-nombre-agrupacion');
    const titulo = document.getElementById('titulo-tabla-instituciones');

    if (thNombre) thNombre.textContent = criterio === 'escuela' ? 'Establecimiento' : 'Departamento';
    if (titulo) titulo.textContent = criterio === 'escuela' ? 'Efectividad por Establecimiento' : 'Efectividad por Departamento';
    if (!tbody) return;

    if (listaGrupos.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-muted py-3">Sin datos para mostrar.</td></tr>`;
        return;
    }

    tbody.innerHTML = listaGrupos.map((g, idx) => {
        // Color del badge según porcentaje de efectividad
        let colorBadge = 'bg-secondary';
        if (g.efectividad >= 70) colorBadge = 'bg-success';
        else if (g.efectividad >= 40) colorBadge = 'bg-primary';
        else if (g.efectividad > 0) colorBadge = 'bg-warning text-dark';

        return `
        <tr>
            <td class="text-muted fw-bold">${idx + 1}</td>
            <td class="text-start fw-semibold">${g.nombre}</td>
            <td class="fw-bold texto_azul_institucional">${g.enCorte}</td>
            <td class="text-muted">${g.total}</td>
            <td>
                <span class="badge ${colorBadge}" style="min-width: 55px;">${g.efectividad}%</span>
            </td>
        </tr>
        `;
    }).join('');
}

function renderizarTablaAlumnosProcedencia(alumnos) {
    const tbody = document.getElementById('tbody-procedencia-alumnos');
    const badgeTabla = document.getElementById('badge-cantidad-alumnos-tabla');
    if (badgeTabla) badgeTabla.textContent = `${alumnos.length} alumnos listados`;
    if (!tbody) return;

    if (alumnos.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-muted py-3">No se encontraron alumnos con ese criterio.</td></tr>`;
        return;
    }

    tbody.innerHTML = alumnos.map((al) => {
        const puestoBadge = `<span class="badge bg-light text-dark border">#${al.ordenMerito || "-"}</span>`;
        return `
        <tr>
            <td class="text-center">${puestoBadge}</td>
            <td class="text-start fw-semibold">${al.nombreCompleto}</td>
<!-- Sin columna DNI -->
            <td class="text-start">${al.escuelaLimpia}</td>
            <td><span class="badge bg-light text-dark border">${al.deptoLimpio}</span></td>
            <td class="fw-bold texto_azul_institucional">${al.promedioCalculado > 0 ? al.promedioCalculado.toFixed(2) : '-'}</td>
        </tr>
    `}).join('');
}




export function inicializarPanelFlotanteFiltros() {
    const panel = document.getElementById('panel-filtros-flotante');
    const header = document.getElementById('panel-filtros-header');
    const btnCerrar = document.getElementById('btn-cerrar-filtros');
    const btnAbrir = document.getElementById('btn-abrir-filtros-flotantes');
    const body = document.getElementById('panel-filtros-body');

    if (!panel || !header) return;

    // --- 1. DRAG & DROP ROBUSTO ---
    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    header.onmousedown = (e) => {
        // Si hace clic en el botón de cerrar, ignorar el arrastre
        if (e.target.closest('button')) return;

        isDragging = true;
        header.style.cursor = 'grabbing';

        const rect = panel.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;

        startX = e.clientX;
        startY = e.clientY;

        // Forzamos coordenadas fijas absolutas en píxeles para evitar saltos
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.left = `${initialLeft}px`;
        panel.style.top = `${initialTop}px`;

        document.onmousemove = (moveEvent) => {
            if (!isDragging) return;
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;

            panel.style.left = `${initialLeft + dx}px`;
            panel.style.top = `${initialTop + dy}px`;
        };

        document.onmouseup = () => {
            isDragging = false;
            header.style.cursor = 'grab';
            document.onmousemove = null;
            document.onmouseup = null;
        };
    };

    // --- 2. ESTADO INICIAL MINIMIZADO (Oculto mostrando el botón flotante) ---
    if (body) body.style.display = 'block';
    panel.style.width = '340px';

    // --- 3. CERRAR Y REABRIR ---
    const btnCerrarInferior = document.getElementById('btn-ocultar-filtros-inferior');
    if (btnAbrir) {
        const cerrarPanel = (e) => {
            e?.stopPropagation();
            panel.style.display = 'none';
            btnAbrir.classList.remove('d-none');
            btnAbrir.classList.add('d-flex');
        };

        cerrarPanel();
        if (btnCerrar) btnCerrar.onclick = cerrarPanel;
        if (btnCerrarInferior) btnCerrarInferior.onclick = cerrarPanel;

        btnAbrir.onclick = () => {
            panel.style.display = 'block';
            btnAbrir.classList.remove('d-flex');
            btnAbrir.classList.add('d-none');
        };
    }
}







let chartEvolucionInstancia = null;
let datosGraficoCache = null; // Guardamos los promedios calculados para filtrar rápido con los botones

// Función auxiliar: calcula promedio de etapa dividiendo SIEMPRE entre 3 materias (los ausentes cuentan como 0).
// Si el alumno estuvo ausente en las 3 materias de la etapa, retorna null.
function calcularPromedioValido(notasArray) {
    const validas = notasArray
        .map(n => parseFloat(n))
        .filter(n => !isNaN(n) && n > 0);
    if (validas.length === 0) return null;
    return validas.reduce((acc, val) => acc + val, 0) / 3;
}

// Formateador visual de nota individual
function formatearNotaCelda(valor) {
    const num = parseFloat(valor);
    if (isNaN(num) || num <= 0) return '<span class="text-muted opacity-50">-</span>';
    return num.toFixed(2);
}

/**
 * Función Principal: Cruza los alumnos filtrados con estadoDashboard.cursillo
 * y actualiza KPIs, Gráfico Mixto y Tabla de 3 Etapas.
 */
export function actualizarPestanaExamenVsCursillo(alumnosFiltrados, datosCursillo = []) {
    // 1. Indexamos el cursillo en un Map por Nº de inscripción para búsqueda O(1)
    const mapaCursillo = new Map();
    if (Array.isArray(datosCursillo)) {
        datosCursillo.forEach(item => {
            const id = Number(item.nro_inscripcion);
            if (id > 0) mapaCursillo.set(id, item.cursillo);
        });
    }

    // Acumuladores para el gráfico de las 3 etapas
    const acum = {
        es: { mat: [], len: [], dib: [], prom: [] },
        ee: { mat: [], len: [], dib: [], prom: [] },
        of: { mat: [], len: [], dib: [], prom: [] }
    };

    // 2. Cruzamos cada alumno filtrado con sus notas de cursillo
    const alumnosCruzados = (alumnosFiltrados || []).map(alumno => {
        // Buscamos el Nº de inscripción/orden en las propiedades posibles de tu objeto alumno
        const nroInsc = Number(
            alumno['Nº de inscripcion'] ||
            alumno['N° de inscripcion'] ||
            alumno['Nº de inscripción'] ||
            alumno['N° de inscripción'] ||
            alumno.nro_inscripcion ||
            alumno.id_inscripcion ||
            alumno['N° de orden'] ||
            alumno['Nº de orden'] ||
            0
        );

        const cursilloAlumno = mapaCursillo.get(nroInsc) || {};
        const es = cursilloAlumno.evaluacion_seguimiento || {};
        const ee = cursilloAlumno.ensayo_examen || {};
        const ex = alumno.datos_examen || {};

        // Notas Etapa 1: Evaluación de Seguimiento (E.S.)
        const esMat = parseFloat(es.matematica) > 0 ? parseFloat(es.matematica) : null;
        const esLen = parseFloat(es.lengua) > 0 ? parseFloat(es.lengua) : null;
        const esDib = parseFloat(es.dibujo) > 0 ? parseFloat(es.dibujo) : null;
        const promES = calcularPromedioValido([esMat, esLen, esDib]);

        // Notas Etapa 2: Ensayo de Examen (E.E.)
        const eeMat = parseFloat(ee.matematica) > 0 ? parseFloat(ee.matematica) : null;
        const eeLen = parseFloat(ee.lengua) > 0 ? parseFloat(ee.lengua) : null;
        const eeDib = parseFloat(ee.dibujo) > 0 ? parseFloat(ee.dibujo) : null;
        const promEE = calcularPromedioValido([eeMat, eeLen, eeDib]);

        // Notas Etapa 3: Examen Oficial
        const ofMat = ((alumno.datos_examen_oficial || ex).estado_matematica === "Presente" && parseFloat((alumno.datos_examen_oficial || ex).nota_final_matematica) > 0) ? parseFloat((alumno.datos_examen_oficial || ex).nota_final_matematica) : null;
        const ofLen = ((alumno.datos_examen_oficial || ex).estado_lengua === "Presente" && parseFloat((alumno.datos_examen_oficial || ex).nota_final_lengua) > 0) ? parseFloat((alumno.datos_examen_oficial || ex).nota_final_lengua) : null;
        const ofDib = ((alumno.datos_examen_oficial || ex).estado_dibujo === "Presente" && parseFloat((alumno.datos_examen_oficial || ex).nota_final_dibujo) > 0) ? parseFloat((alumno.datos_examen_oficial || ex).nota_final_dibujo) : null;
        const promOficialPlanilla = parseFloat(String((alumno.datos_examen_oficial || ex).promedio_general ?? '').replace(',', '.'));
        const promOF = (!isNaN(promOficialPlanilla) && promOficialPlanilla > 0)
            ? promOficialPlanilla
            : calcularPromedioValido([ofMat, ofLen, ofDib]);

        // Alimentamos acumuladores globales del recorte
        if (esMat) acum.es.mat.push(esMat);
        if (esLen) acum.es.len.push(esLen);
        if (esDib) acum.es.dib.push(esDib);
        if (promES) acum.es.prom.push(promES);

        if (eeMat) acum.ee.mat.push(eeMat);
        if (eeLen) acum.ee.len.push(eeLen);
        if (eeDib) acum.ee.dib.push(eeDib);
        if (promEE) acum.ee.prom.push(promEE);

        if (ofMat) acum.of.mat.push(ofMat);
        if (ofLen) acum.of.len.push(ofLen);
        if (ofDib) acum.of.dib.push(ofDib);
        if (promOF) acum.of.prom.push(promOF);

        return {
            ...alumno,
            nroInsc,
            etapas: {
                es: { mat: esMat, len: esLen, dib: esDib, prom: promES },
                ee: { mat: eeMat, len: eeLen, dib: eeDib, prom: promEE },
                of: { mat: ofMat, len: ofLen, dib: ofDib, prom: promOF }
            }
        };
    });

    // 3. Calculamos los promedios de cada etapa para el gráfico y los KPIs
    const avg = (arr) => arr.length > 0 ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : 0;

    datosGraficoCache = {
        matematica: [avg(acum.es.mat), avg(acum.ee.mat), avg(acum.of.mat)],
        lengua: [avg(acum.es.len), avg(acum.ee.len), avg(acum.of.len)],
        dibujo: [avg(acum.es.dib), avg(acum.ee.dib), avg(acum.of.dib)],
        promedio: [avg(acum.es.prom), avg(acum.ee.prom), avg(acum.of.prom)]
    };

    // 4. Actualizamos las tarjetas superiores de KPIs de Evolución
    actualizarKpisEvolucion(datosGraficoCache.promedio);

    // 5. Renderizamos el Gráfico y la Tabla
    renderizarGraficoEvolucion(datosGraficoCache, obtenerFiltroAreaActivo());
    renderizarTablaEvolucion(alumnosCruzados);
}

// Actualiza los 4 Mini-KPIs superiores de la pestaña
function actualizarKpisEvolucion([promES, promEE, promOF]) {
    const elES = document.getElementById('kpi-evo-es');
    const elEE = document.getElementById('kpi-evo-ee');
    const elOF = document.getElementById('kpi-evo-oficial');
    const elDif = document.getElementById('kpi-evo-diferencia');

    if (elES) elES.innerText = promES > 0 ? promES.toFixed(2) : '-';
    if (elEE) elEE.innerText = promEE > 0 ? promEE.toFixed(2) : '-';
    if (elOF) elOF.innerText = promOF > 0 ? promOF.toFixed(2) : '-';

    if (elDif) {
        const baseInicial = promES > 0 ? promES : promEE;
        if (baseInicial > 0 && promOF > 0) {
            const diff = promOF - baseInicial;
            const signo = diff > 0 ? '+' : '';
            const colorClase = diff > 0 ? 'text-success' : (diff < 0 ? 'text-danger' : 'text-secondary');
            const icono = diff > 0 ? '▲' : (diff < 0 ? '▼' : '•');
            elDif.className = `fw-bold mb-0 ${colorClase}`;
            elDif.innerText = `${icono} ${signo}${diff.toFixed(2)}`;
        } else {
            elDif.className = 'fw-bold mb-0 text-muted';
            elDif.innerText = '-';
        }
    }
}

// Renderiza el gráfico mixto (Barras de Áreas + Línea Transversal de Promedio)
function renderizarGraficoEvolucion(datos, filtroArea = 'todas') {
    const ctx = document.getElementById('grafico-evolucion-etapas');
    if (!ctx) return;

    if (chartEvolucionInstancia) {
        chartEvolucionInstancia.destroy();
    }

    const etiquetasEtapas = [
        '1º Eval. Seguimiento (E.S.)',
        '2º Ensayo de Examen (E.E.)',
        '3º Examen de Ingreso Oficial'
    ];

    const mostrarMat = filtroArea === 'todas' || filtroArea === 'matematica';
    const mostrarLen = filtroArea === 'todas' || filtroArea === 'lengua';
    const mostrarDib = filtroArea === 'todas' || filtroArea === 'dibujo';
    const mostrarProm = filtroArea === 'todas' || filtroArea === 'promedio';

    const datasets = [];

    // Línea transversal (la agregamos con order: 0 para que se dibuje por encima de las barras)
    if (mostrarProm) {
        datasets.push({
            type: 'line',
            label: 'Promedio General de la Etapa',
            data: datos.promedio,
            borderColor: '#ffc107',
            backgroundColor: '#ffc107',
            borderWidth: 3,
            pointBackgroundColor: '#212529',
            pointBorderColor: '#ffc107',
            pointBorderWidth: 2,
            pointRadius: 6,
            pointHoverRadius: 8,
            tension: 0.25,
            order: 0
        });
    }

    if (mostrarMat) {
        datasets.push({
            type: 'bar',
            label: 'Matemática',
            data: datos.matematica,
            backgroundColor: 'rgba(172, 26, 33, 0.88)', // Bordó institucional
            borderColor: '#ac1a21',
            borderWidth: 1,
            borderRadius: 6,
            maxBarThickness: 55,
            order: 1
        });
    }

    if (mostrarLen) {
        datasets.push({
            type: 'bar',
            label: 'Lengua',
            data: datos.lengua,
            backgroundColor: 'rgba(27, 57, 106, 0.88)', // Azul institucional
            borderColor: '#1b396a',
            borderWidth: 1,
            borderRadius: 6,
            maxBarThickness: 55,
            order: 1
        });
    }

    if (mostrarDib) {
        datasets.push({
            type: 'bar',
            label: 'Dibujo',
            data: datos.dibujo,
            backgroundColor: 'rgba(73, 80, 87, 0.88)', // Gris institucional
            borderColor: '#495057',
            borderWidth: 1,
            borderRadius: 6,
            maxBarThickness: 55,
            order: 1
        });
    }

    chartEvolucionInstancia = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: etiquetasEtapas,
            datasets: datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    position: 'top',
                    labels: { usePointStyle: true, padding: 15 }
                },
                tooltip: {
                    callbacks: {
                        label: (context) => ` ${context.dataset.label}: ${Number(context.raw).toFixed(2)} pts`
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    max: 10,
                    title: { display: true, text: 'Calificación Promedio (Escala 0 - 10)' }
                }
            }
        }
    });
}

let alumnosEvolucionCache = [];

/**
 * Calcula la evolución neta de un postulante hacia el 3º Examen Oficial
 * comparando contra la 1º etapa ('1a3', E.S.) o la 2º etapa ('2a3', E.E.).
 */
export function calcularDeltaEvolucionAlumno(a, modo = '1a3') {
    const { es, ee, of } = a?.etapas || {};
    const baseCursillo = modo === '2a3'
        ? ((ee && ee.prom !== null && ee.prom !== undefined) ? ee.prom : null)
        : ((es && es.prom !== null && es.prom !== undefined) ? es.prom : null);

    if (baseCursillo !== null && of && of.prom !== null && of.prom !== undefined) {
        return of.prom - baseCursillo;
    }
    return null;
}

/** Ordena los alumnos de la Matriz Comparativa por Orden de Mérito o por Evolución Neta. */
export function ordenarAlumnosEvolucion(alumnosCruzados = [], criterio = 'merito', modoEvolucion = '1a3') {
    if (!Array.isArray(alumnosCruzados) || alumnosCruzados.length === 0) return [];
    const copia = [...alumnosCruzados];

    if (criterio === 'evolucion_desc' || criterio === 'evolucion_asc') {
        return copia.sort((a, b) => {
            const deltaA = calcularDeltaEvolucionAlumno(a, modoEvolucion);
            const deltaB = calcularDeltaEvolucionAlumno(b, modoEvolucion);

            if (deltaA === null && deltaB === null) {
                return (a.ordenMerito || 999999) - (b.ordenMerito || 999999);
            }
            if (deltaA === null) return 1;
            if (deltaB === null) return -1;

            const diff = criterio === 'evolucion_desc' ? (deltaB - deltaA) : (deltaA - deltaB);
            if (Math.abs(diff) > 1e-9) return diff;
            return (a.ordenMerito || 999999) - (b.ordenMerito || 999999);
        });
    }

    return copia.sort((a, b) => (a.ordenMerito || 999999) - (b.ordenMerito || 999999));
}

// Renderiza la tabla comparativa agrupada por etapas
function renderizarTablaEvolucion(alumnosCruzados) {
    alumnosEvolucionCache = Array.isArray(alumnosCruzados) ? alumnosCruzados : [];
    const tbody = document.getElementById('tbody-evolucion-cursillo');
    if (!tbody) return;

    const switchEtapa = document.getElementById('switch-evolucion-etapa');
    const modoEvolucion = switchEtapa?.checked ? '2a3' : '1a3';

    const lbl1a3 = document.getElementById('lbl-evo-1a3');
    const lbl2a3 = document.getElementById('lbl-evo-2a3');
    const marcarActivo = (el, activo) => {
        if (!el?.classList) return;
        el.classList.toggle('text-warning', activo);
        el.classList.toggle('fw-bold', activo);
        el.classList.toggle('text-white-50', !activo);
    };
    marcarActivo(lbl1a3, modoEvolucion === '1a3');
    marcarActivo(lbl2a3, modoEvolucion === '2a3');

    if (!alumnosEvolucionCache || alumnosEvolucionCache.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="16" class="text-center text-muted py-4">
                    No hay alumnos que coincidan con el filtro global actual.
                </td>
            </tr>`;
        return;
    }

    const criterioOrden = document.getElementById('select-orden-tabla-evolucion')?.value || 'merito';
    const listaOrdenada = ordenarAlumnosEvolucion(alumnosEvolucionCache, criterioOrden, modoEvolucion);
    const tooltipEvolucion = modoEvolucion === '2a3'
        ? 'Evolución 2º Ensayo (E.E.) → 3º Examen Ingreso'
        : 'Evolución 1º Seguimiento (E.S.) → 3º Examen Ingreso';

    tbody.innerHTML = listaOrdenada.map(a => {
        const apellido = a['Apellido/s del alumno'] || '';
        const nombre = a['Nombre/s del alumno'] || '';
        const comision = a['Comisión'] || a['Comision'] || a.comision || '-';
        const { es, ee, of } = a.etapas;

        // Cálculo de evolución individual según el modo seleccionado (1º→3º o 2º→3º)
        const delta = calcularDeltaEvolucionAlumno(a, modoEvolucion);
        let badgeEvolucion = `<span class="text-muted small" title="${tooltipEvolucion}">-</span>`;

        if (delta !== null) {
            if (delta > 0.1) {
                badgeEvolucion = `<span class="badge bg-success-subtle text-success border border-success-subtle" title="${tooltipEvolucion}">▲ +${delta.toFixed(2)}</span>`;
            } else if (delta < -0.1) {
                badgeEvolucion = `<span class="badge bg-danger-subtle text-danger border border-danger-subtle" title="${tooltipEvolucion}">▼ ${delta.toFixed(2)}</span>`;
            } else {
                badgeEvolucion = `<span class="badge bg-secondary-subtle text-secondary border" title="${tooltipEvolucion}">= ${delta.toFixed(2)}</span>`;
            }
        }

        return `
            <tr>
                <td class="text-center"><span class="badge bg-light text-dark border">#${a.ordenMerito || '-'}</span></td>
                <td class="text-start">
                    <div class="fw-semibold text-dark">${apellido}, ${nombre}</div>
                    <small class="text-muted" style="font-size: 0.7rem;">Insc. #${a.nroInsc || '-'}</small>
                </td>
                <td><span class="badge bg-light text-dark border">${comision}</span></td>

                <!-- ETAPA 1: E.S. -->
                <td class="border-start border-2">${formatearNotaCelda(es.mat)}</td>
                <td>${formatearNotaCelda(es.len)}</td>
                <td>${formatearNotaCelda(es.dib)}</td>
                <td class="bg-light fw-bold text-secondary">${es.prom !== null ? formatearPromedioTruncado(es.prom, 3) : '-'}</td>

                <!-- ETAPA 2: E.E. -->
                <td class="border-start border-2">${formatearNotaCelda(ee.mat)}</td>
                <td>${formatearNotaCelda(ee.len)}</td>
                <td>${formatearNotaCelda(ee.dib)}</td>
                <td class="bg-light fw-bold text-primary">${ee.prom !== null ? formatearPromedioTruncado(ee.prom, 3) : '-'}</td>

                <!-- ETAPA 3: OFICIAL -->
                <td class="border-start border-2">${formatearNotaCelda(of.mat)}</td>
                <td>${formatearNotaCelda(of.len)}</td>
                <td>${formatearNotaCelda(of.dib)}</td>
                <td class="bg-light fw-bold" style="color: #1b396a;">${of.prom !== null ? formatearPromedioTruncado(of.prom, 3) : '-'}</td>

                <!-- TENDENCIA / EVOLUCIÓN -->
                <td class="border-start border-2">${badgeEvolucion}</td>
            </tr>
        `;
    }).join('');
}

// Helper para leer qué botón de filtro del gráfico está activo
function obtenerFiltroAreaActivo() {
    const btnActivo = document.querySelector('#grupo-filtros-grafico-evo button.active');
    return btnActivo ? btnActivo.getAttribute('data-filtro-area') : 'todas';
}

// Inicializador de los botones de filtro del gráfico (llamar 1 sola vez al cargar el DOM)
// =================================================================
// TABLA DE PARTICIPACIÓN Y PRESENTISMO POR ETAPA (PADRÓN TOTAL)
// =================================================================
function formatearCeldaAsistencia(presentes, total, presentesEtapaPrevia = null) {
    if (!total || total <= 0) {
        return `<span class="text-muted">-</span>`;
    }

    const porcentaje = (presentes / total) * 100;
    const ausentes = Math.max(0, total - presentes);
    const porcAusentes = 100 - porcentaje;

    // Semáforo unificado de presentismo:
    // >= 85% presentes (< 15% ausentes) -> Verde
    // 70% a 84.9% presentes (15% a 30% ausentes) -> Amarillo (alerta moderada)
    // < 70% presentes (> 30% ausentes) -> Rojo (alerta alta de abandono)
    let colorBarra = 'bg-success';
    let claseBadge = 'bg-success-subtle text-success border-success-subtle';
    if (porcentaje < 70) {
        colorBarra = 'bg-danger';
        claseBadge = 'bg-danger-subtle text-danger border-danger-subtle';
    } else if (porcentaje < 85) {
        colorBarra = 'bg-warning';
        claseBadge = 'bg-warning-subtle text-warning-emphasis border-warning-subtle';
    }

    let badgePaso = '';
    if (presentesEtapaPrevia !== null && presentesEtapaPrevia > 0) {
        const delta = presentes - presentesEtapaPrevia;
        if (delta < 0) {
            badgePaso = `<span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-1" title="Variación respecto a la etapa anterior">▼ ${delta}</span>`;
        } else if (delta > 0) {
            badgePaso = `<span class="badge bg-success-subtle text-success border border-success-subtle ms-1" title="Variación respecto a la etapa anterior">▲ +${delta}</span>`;
        } else {
            badgePaso = `<span class="badge bg-light text-secondary border ms-1" title="Sin cambios respecto a la etapa anterior">= 0</span>`;
        }
    }

    return `
        <div class="px-2 py-1">
            <div class="d-flex justify-content-between align-items-baseline mb-1">
                <div>
                    <span class="fs-6 fw-bold text-dark">${presentes}</span>
                    <span class="text-muted small">/ ${total}</span>
                </div>
                ${badgePaso}
            </div>
            <div class="progress mb-1" style="height: 6px; background-color: #e9ecef;">
                <div class="progress-bar ${colorBarra}" role="progressbar" style="width: ${porcentaje.toFixed(1)}%"></div>
            </div>
            <div class="d-flex justify-content-between align-items-center" style="font-size: 0.76rem;">
                <span class="badge border ${claseBadge} fw-bold">${porcentaje.toFixed(1)}% rindieron</span>
                <span class="text-muted" title="Alumnos ausentes o con nota 0">${ausentes} aus. (${porcAusentes.toFixed(1)}%)</span>
            </div>
        </div>
    `;
}

export function renderizarTablaAsistenciaEtapas(alumnosTotales = [], datosCursillo = []) {
    const tbody = document.getElementById('tbody-asistencia-etapas');
    const badgeTotal = document.getElementById('badge-total-inscriptos-asistencia');
    if (!tbody) return;

    const totalInscriptos = Array.isArray(alumnosTotales) ? alumnosTotales.length : 0;
    if (badgeTotal) badgeTotal.textContent = totalInscriptos;

    if (totalInscriptos === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted py-4">No hay datos de inscriptos disponibles.</td></tr>`;
        return;
    }

    const mapaCursillo = new Map();
    if (Array.isArray(datosCursillo)) {
        datosCursillo.forEach(item => {
            const id = Number(item.nro_inscripcion);
            if (id > 0) mapaCursillo.set(id, item.cursillo);
        });
    }

    const conteo = {
        matematica: { es: 0, ee: 0, of: 0 },
        lengua: { es: 0, ee: 0, of: 0 },
        dibujo: { es: 0, ee: 0, of: 0 },
        completos: { es: 0, ee: 0, of: 0 }
    };

    alumnosTotales.forEach(alumno => {
        const nroInsc = Number(
            alumno['Nº de inscripcion'] ||
            alumno['N° de inscripcion'] ||
            alumno['Nº de inscripción'] ||
            alumno['N° de inscripción'] ||
            alumno.nro_inscripcion ||
            alumno.id_inscripcion ||
            alumno['N° de orden'] ||
            alumno['Nº de orden'] ||
            0
        );

        const cursilloAlumno = mapaCursillo.get(nroInsc) || {};
        const es = cursilloAlumno.evaluacion_seguimiento || {};
        const ee = cursilloAlumno.ensayo_examen || {};
        const ex = alumno.datos_examen_oficial || alumno.datos_examen || {};

        // 1º Evaluación de Seguimiento (nota > 0)
        const esMat = parseFloat(es.matematica) > 0;
        const esLen = parseFloat(es.lengua) > 0;
        const esDib = parseFloat(es.dibujo) > 0;
        if (esMat) conteo.matematica.es++;
        if (esLen) conteo.lengua.es++;
        if (esDib) conteo.dibujo.es++;
        if (esMat && esLen && esDib) conteo.completos.es++;

        // 2º Ensayo de Examen (nota > 0)
        const eeMat = parseFloat(ee.matematica) > 0;
        const eeLen = parseFloat(ee.lengua) > 0;
        const eeDib = parseFloat(ee.dibujo) > 0;
        if (eeMat) conteo.matematica.ee++;
        if (eeLen) conteo.lengua.ee++;
        if (eeDib) conteo.dibujo.ee++;
        if (eeMat && eeLen && eeDib) conteo.completos.ee++;

        // 3º Examen Ingreso Oficial (nota > 0)
        const ofMat = parseFloat(ex.nota_final_matematica) > 0;
        const ofLen = parseFloat(ex.nota_final_lengua) > 0;
        const ofDib = parseFloat(ex.nota_final_dibujo) > 0;
        if (ofMat) conteo.matematica.of++;
        if (ofLen) conteo.lengua.of++;
        if (ofDib) conteo.dibujo.of++;
        if (ofMat && ofLen && ofDib) conteo.completos.of++;
    });

    const filasConfig = [
        {
            clave: 'matematica',
            nombre: 'Matemática',
            colorPunto: '#ac1a21',
            icono: 'bi-calculator',
            esResumen: false
        },
        {
            clave: 'lengua',
            nombre: 'Lengua',
            colorPunto: '#1b396a',
            icono: 'bi-book',
            esResumen: false
        },
        {
            clave: 'dibujo',
            nombre: 'Dibujo',
            colorPunto: '#495057',
            icono: 'bi-pencil-square',
            esResumen: false
        },
        {
            clave: 'completos',
            nombre: 'Asistencia Completa (3 Áreas)',
            colorPunto: '#198754',
            icono: 'bi-check2-all',
            esResumen: true
        }
    ];

    tbody.innerHTML = filasConfig.map(cfg => {
        const c = conteo[cfg.clave];
        const claseFila = cfg.esResumen ? 'table-light border-top border-2' : '';

        return `
            <tr class="${claseFila}">
                <td class="text-start ps-3 fw-bold">
                    <span class="d-inline-flex align-items-center gap-2">
                        <span class="rounded-circle d-inline-block" style="width: 10px; height: 10px; background-color: ${cfg.colorPunto};"></span>
                        <i class="bi ${cfg.icono} text-secondary"></i>
                        <span style="color: ${cfg.esResumen ? '#1b396a' : '#212529'};">${cfg.nombre}</span>
                    </span>
                </td>
                <td>${formatearCeldaAsistencia(c.es, totalInscriptos, null)}</td>
                <td>${formatearCeldaAsistencia(c.ee, totalInscriptos, c.es)}</td>
                <td>${formatearCeldaAsistencia(c.of, totalInscriptos, c.ee)}</td>
            </tr>
        `;
    }).join('');

    renderizarTablaAbandonoComisiones(alumnosTotales, datosCursillo);
}

// =================================================================
// TABLA DE PRESENTISMO Y PARTICIPACIÓN POR COMISIÓN EN CADA ETAPA
// =================================================================
export function renderizarTablaAbandonoComisiones(alumnosTotales = [], datosCursillo = []) {
    const tbody = document.getElementById('tbody-abandono-comisiones');
    if (!tbody) return;

    if (!Array.isArray(alumnosTotales) || alumnosTotales.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">No hay datos de comisiones disponibles.</td></tr>`;
        return;
    }

    const mapaCursillo = new Map();
    if (Array.isArray(datosCursillo)) {
        datosCursillo.forEach(item => {
            const id = Number(item.nro_inscripcion);
            if (id > 0) mapaCursillo.set(id, item.cursillo);
        });
    }

    const mapaComisiones = {};

    alumnosTotales.forEach(alumno => {
        const comRaw = alumno['Comisión'] ?? alumno['Comision'] ?? alumno.comision;
        if (comRaw === undefined || comRaw === null || String(comRaw).trim() === '' || String(comRaw).trim() === '-') return;
        const com = String(comRaw).trim();

        if (!mapaComisiones[com]) {
            mapaComisiones[com] = {
                comision: com,
                inscriptos: 0,
                esPresentes: 0,
                eePresentes: 0,
                ofPresentes: 0
            };
        }

        mapaComisiones[com].inscriptos++;

        const nroInsc = Number(
            alumno['Nº de inscripcion'] ||
            alumno['N° de inscripcion'] ||
            alumno['Nº de inscripción'] ||
            alumno['N° de inscripción'] ||
            alumno.nro_inscripcion ||
            alumno.id_inscripcion ||
            alumno['N° de orden'] ||
            alumno['Nº de orden'] ||
            0
        );

        const cursilloAlumno = mapaCursillo.get(nroInsc) || {};
        const es = cursilloAlumno.evaluacion_seguimiento || {};
        const ee = cursilloAlumno.ensayo_examen || {};
        const ex = alumno.datos_examen_oficial || alumno.datos_examen || {};

        // Consideramos que el alumno asistió a la etapa si rindió con nota > 0 (al menos una asignatura evaluada)
        const rindioES = (parseFloat(es.matematica) > 0) || (parseFloat(es.lengua) > 0) || (parseFloat(es.dibujo) > 0);
        const rindioEE = (parseFloat(ee.matematica) > 0) || (parseFloat(ee.lengua) > 0) || (parseFloat(ee.dibujo) > 0);
        const rindioOF = (parseFloat(ex.nota_final_matematica) > 0) || (parseFloat(ex.nota_final_lengua) > 0) || (parseFloat(ex.nota_final_dibujo) > 0);

        if (rindioES) mapaComisiones[com].esPresentes++;
        if (rindioEE) mapaComisiones[com].eePresentes++;
        if (rindioOF) mapaComisiones[com].ofPresentes++;
    });

    const listaComisiones = Object.values(mapaComisiones).map(item => {
        const total = item.inscriptos || 1;
        return {
            ...item,
            porcAbandonoES: ((total - item.esPresentes) / total) * 100,
            porcAbandonoEE: ((total - item.eePresentes) / total) * 100,
            porcAbandonoOF: ((total - item.ofPresentes) / total) * 100,
            porcPresentismoOF: (item.ofPresentes / total) * 100
        };
    });

    const criterioOrden = document.getElementById('select-orden-abandono-comision')?.value || 'comision';
    listaComisiones.sort((a, b) => {
        switch (criterioOrden) {
            case 'abandono_of_desc':
                return (b.porcAbandonoOF - a.porcAbandonoOF) || (Number(a.comision) - Number(b.comision));
            case 'abandono_ee_desc':
                return (b.porcAbandonoEE - a.porcAbandonoEE) || (Number(a.comision) - Number(b.comision));
            case 'abandono_es_desc':
                return (b.porcAbandonoES - a.porcAbandonoES) || (Number(a.comision) - Number(b.comision));
            case 'presentismo_of_desc':
                return (b.porcPresentismoOF - a.porcPresentismoOF) || (Number(a.comision) - Number(b.comision));
            case 'comision':
            default:
                return Number(a.comision) - Number(b.comision);
        }
    });

    // Identificamos el mayor % de abandono en el examen final para resaltarlo si supera el 15%
    const maxAbandonoOF = listaComisiones.reduce((max, c) => Math.max(max, c.porcAbandonoOF), 0);

    tbody.innerHTML = listaComisiones.map(c => {
        const esMayorAbandono = maxAbandonoOF >= 15 && Math.abs(c.porcAbandonoOF - maxAbandonoOF) < 0.01;
        const badgeAlerta = esMayorAbandono
            ? `<span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-1" style="font-size: 0.7rem;" title="Comisión con mayor ausentismo en el Examen de Ingreso"><i class="bi bi-exclamation-triangle-fill me-1"></i>Mayor abandono</span>`
            : '';

        return `
        <tr class="${esMayorAbandono ? 'table-danger bg-opacity-10' : ''}">
            <td class="text-start ps-3 fw-bold">
                <div class="d-flex flex-column align-items-start gap-1">
                    <span class="badge bg-light text-dark border px-2 py-1 fs-6">Comisión ${c.comision}</span>
                    ${badgeAlerta}
                </div>
            </td>
            <td>
                <span class="fw-bold text-dark fs-6">${c.inscriptos}</span>
                <div class="text-muted" style="font-size: 0.72rem;">inscriptos</div>
            </td>
            <td>${formatearCeldaAsistencia(c.esPresentes, c.inscriptos, null)}</td>
            <td>${formatearCeldaAsistencia(c.eePresentes, c.inscriptos, c.esPresentes)}</td>
            <td>${formatearCeldaAsistencia(c.ofPresentes, c.inscriptos, c.eePresentes)}</td>
        </tr>
    `}).join('');
}

export function inicializarEventosExamenVsCursillo() {
    const selectOrdenEvolucion = document.getElementById('select-orden-tabla-evolucion');
    if (selectOrdenEvolucion) {
        selectOrdenEvolucion.addEventListener('change', () => {
            renderizarTablaEvolucion(alumnosEvolucionCache);
        });
    }

    const switchEvolucionEtapa = document.getElementById('switch-evolucion-etapa');
    if (switchEvolucionEtapa) {
        switchEvolucionEtapa.addEventListener('change', () => {
            renderizarTablaEvolucion(alumnosEvolucionCache);
        });
    }

    const contenedorBotones = document.getElementById('grupo-filtros-grafico-evo');
    if (!contenedorBotones) return;

    contenedorBotones.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-filtro-area]');
        if (!btn) return;

        // Actualizamos estado activo de los botones
        contenedorBotones.querySelectorAll('button').forEach(b => {
            b.classList.remove('active', 'btn-dark');
            if (!b.className.includes('btn-outline-')) {
                b.classList.add('btn-outline-dark');
            }
        });
        btn.classList.add('active');

        const filtro = btn.getAttribute('data-filtro-area');
        if (datosGraficoCache) {
            renderizarGraficoEvolucion(datosGraficoCache, filtro);
        }
    });
}

// =================================================================
// DESCARGA DE CALIFICACIONES DESDE LA SUBTABLA RESUMEN (PDF / EXCEL)
// =================================================================
export function descargarListadoNotasResumen(formato = 'pdf') {
    // Leemos los alumnos filtrados respetando los filtros globales, el modo y el orden activo de la tabla
    const alumnosFiltrados = Filtros.obtenerAlumnosFiltradosPorMerito(
        EstadoDashboard.alumnos,
        EstadoDashboard.cursillo
    );
    const criterioOrden = document.getElementById('select-orden-tabla-resumen')?.value || 'promedio';
    const modoTabla = document.getElementById('select-modo-tabla-resumen')?.value || 'general';
    const esModoCriterios = modoTabla === 'criterios_merito';
    const alumnos = ordenarAlumnosResumenPorCriterio(alumnosFiltrados, criterioOrden, modoTabla);

    if (!alumnos || alumnos.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Atención', 'No hay alumnos para exportar con los filtros actuales.', 'warning');
        } else {
            alert('No hay alumnos para exportar con los filtros actuales.');
        }
        return;
    }

    const etapaActiva = Filtros.obtenerEtapaSeleccionada ? Filtros.obtenerEtapaSeleccionada() : 'oficial';
    const nombresEtapas = {
        oficial: 'Examen de Ingreso',
        ensayo: '2º Ensayo de Examen',
        seguimiento: '1º Eval. Seguimiento'
    };
    const nombreEtapa = nombresEtapas[etapaActiva] || 'Examen de Ingreso';

    const comisionFiltro = (document.getElementById('filtro-global-comision')?.value || 'todas').trim();
    const infoComision = (comisionFiltro !== 'todas' && comisionFiltro !== '')
        ? `Comisión ${comisionFiltro}`
        : 'Todas las Comisiones';

    const esExamenOficial = etapaActiva === 'oficial';

    if (formato === 'excel') {
        exportarResumenCSV(alumnos, nombreEtapa, comisionFiltro, esExamenOficial, esModoCriterios);
    } else {
        exportarResumenPDF(alumnos, nombreEtapa, infoComision, esExamenOficial, esModoCriterios);
    }
}

function exportarResumenCSV(alumnos, nombreEtapa, comisionFiltro, esExamenOficial = true, esModoCriterios = false) {
    const cabeceras = ['Nº', 'Apellido y Nombre', 'Comisión', 'Matemática', 'Lengua', 'Dibujo', 'Promedio General'];
    const formatearNota = (ex, materia) => {
        if (!esPresenteEnMateriaResumen(ex, materia, esExamenOficial)) {
            return esExamenOficial ? 'A' : '-';
        }
        const val = parseFloat(String(ex[`nota_final_${materia}`] ?? '').replace(',', '.'));
        return Number.isFinite(val) ? val.toFixed(2) : '0.00';
    };

    const filas = alumnos.map((a, idx) => {
        const ex = a.datos_examen || {};
        const apellido = a['Apellido/s del alumno'] || a.apellido || '';
        const nombre = a['Nombre/s del alumno'] || a.nombre || '';
        const nombreCompleto = (apellido && nombre) ? `${apellido}, ${nombre}` : (a['Nombre y Apellido'] || a['Alumno'] || 'Sin Nombre');
        const com = a['Comisión'] || a['Comision'] || a.comision || '-';

        const notaMat = formatearNota(ex, 'matematica');
        const notaLen = formatearNota(ex, 'lengua');
        const notaDib = formatearNota(ex, 'dibujo');
        let prom;
        if (esModoCriterios) {
            const { calificaMerito } = evaluarCriterioMeritoResumen(a, esExamenOficial);
            prom = calificaMerito ? formatearPromedioTruncado(a.promedioGeneral, 3) : '-';
        } else {
            prom = esPresenteEnInstanciaResumen(a, esExamenOficial)
                ? formatearPromedioTruncado(a.promedioGeneral, 3)
                : 'Ausente';
        }

        return [
            esModoCriterios ? (a.posicionCriterioMerito ?? a.ordenMerito ?? (idx + 1)) : (idx + 1),
            nombreCompleto,
            com,
            notaMat,
            notaLen,
            notaDib,
            prom
        ];
    });

    let csvContent = "\uFEFF" + cabeceras.join(";") + "\n";
    filas.forEach(fila => {
        const linea = fila.map(val => `"${String(val).replace(/"/g, '""')}"`).join(";");
        csvContent += linea + "\n";
    });

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const sufijo = (comisionFiltro !== 'todas' && comisionFiltro !== '') ? `Comision_${comisionFiltro}` : 'General';
    link.setAttribute("href", url);
    link.setAttribute("download", `Notas_${nombreEtapa.replace(/\s+/g, '_')}_${sufijo}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function exportarResumenPDF(alumnos, nombreEtapa, infoComision, esExamenOficial = true, esModoCriterios = false) {
    if (!window.jspdf) {
        if (typeof Swal !== 'undefined') Swal.fire('Error', 'No se encontró la librería jsPDF.', 'error');
        return;
    }

    if (typeof Swal !== 'undefined') {
        Swal.fire({
            title: 'Generando PDF...',
            text: 'Por favor aguarde un momento.',
            didOpen: () => { Swal.showLoading(); }
        });
    }

    try {
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF('p', 'mm', 'a4');
        const anchoHoja = pdf.internal.pageSize.getWidth();
        const centroX = anchoHoja / 2;

        const cabeceras = [[esModoCriterios ? '#' : 'Nº', 'Apellido y Nombre', 'Comisión', 'Matemática', 'Lengua', 'Dibujo', 'Promedio']];
        const formatearNota = (ex, materia) => {
            if (!esPresenteEnMateriaResumen(ex, materia, esExamenOficial)) {
                return esExamenOficial ? 'A' : '-';
            }
            const val = parseFloat(String(ex[`nota_final_${materia}`] ?? '').replace(',', '.'));
            return Number.isFinite(val) ? val.toFixed(2) : '0.00';
        };

        const filas = alumnos.map((a, idx) => {
            const ex = a.datos_examen || {};
            const apellido = a['Apellido/s del alumno'] || a.apellido || '';
            const nombre = a['Nombre/s del alumno'] || a.nombre || '';
            const nombreCompleto = (apellido && nombre) ? `${apellido}, ${nombre}` : (a['Nombre y Apellido'] || a['Alumno'] || 'Sin Nombre');
            const com = a['Comisión'] || a['Comision'] || a.comision || '-';

            const notaMat = formatearNota(ex, 'matematica');
            const notaLen = formatearNota(ex, 'lengua');
            const notaDib = formatearNota(ex, 'dibujo');
            let prom;
            if (esModoCriterios) {
                const { calificaMerito } = evaluarCriterioMeritoResumen(a, esExamenOficial);
                prom = calificaMerito ? formatearPromedioTruncado(a.promedioGeneral, 3) : '-';
            } else {
                prom = esPresenteEnInstanciaResumen(a, esExamenOficial)
                    ? formatearPromedioTruncado(a.promedioGeneral, 3)
                    : 'Ausente';
            }

            return [
                esModoCriterios ? (a.posicionCriterioMerito ?? a.ordenMerito ?? (idx + 1)) : (idx + 1),
                nombreCompleto,
                com,
                notaMat,
                notaLen,
                notaDib,
                prom
            ];
        });

        const fechaHoy = new Date().toLocaleDateString('es-AR', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });

        // 1. Estampar logos y encabezados institucionales en la Página 1 (idéntico a los otros listados)
        if (typeof logoIT !== 'undefined') pdf.addImage(logoIT, 'PNG', 14, 8, 22, 22);
        if (typeof logoUNT !== 'undefined') pdf.addImage(logoUNT, 'PNG', anchoHoja - 32, 8, 18, 22);

        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(22);
        pdf.setTextColor(0, 0, 0);
        pdf.text("INSTITUTO TÉCNICO", centroX, 14, { align: "center" });

        pdf.setFont("times", "italic");
        pdf.setFontSize(13);
        pdf.setTextColor(0, 0, 0);
        pdf.text("Universidad Nacional de Tucumán", centroX, 20, { align: "center" });

        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(12);
        pdf.setTextColor(0, 48, 93);
        pdf.text(`CALIFICACIONES - ${nombreEtapa.toUpperCase()}`, centroX, 27, { align: "center" });

        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8.5);
        pdf.setTextColor(90, 90, 90);
        pdf.text(`Filtro: ${infoComision} | Aspirantes listados: ${alumnos.length} | Generado el: ${fechaHoy}`, centroX, 32, { align: "center" });

        pdf.setDrawColor(180, 180, 180);
        pdf.setLineWidth(0.5);
        pdf.line(14, 35, anchoHoja - 14, 35);

        pdf.autoTable({
            head: cabeceras,
            body: filas,
            startY: 38,
            margin: { top: 15, bottom: 12, left: 14, right: 14 },
            theme: 'grid',
            showHead: 'everyPage',
            headStyles: {
                fillColor: [0, 48, 93],
                textColor: [255, 255, 255],
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.2
            },
            styles: {
                fontSize: 8.5,
                cellPadding: 2,
                valign: 'middle',
                lineColor: [210, 210, 210],
                lineWidth: 0.1
            },
            alternateRowStyles: {
                fillColor: [248, 249, 250]
            },
            columnStyles: {
                0: { cellWidth: 12, halign: 'center' },
                1: { cellWidth: 'auto' },
                2: { cellWidth: 20, halign: 'center' },
                3: { cellWidth: 22, halign: 'center' },
                4: { cellWidth: 22, halign: 'center' },
                5: { cellWidth: 22, halign: 'center' },
                6: { cellWidth: 24, halign: 'center', fontStyle: 'bold' }
            },
            didDrawPage: function (data) {
                if (data.pageNumber > 1) {
                    // Encabezado compacto institucional en páginas subsiguientes
                    pdf.setFont("helvetica", "normal");
                    pdf.setFontSize(8);
                    pdf.setTextColor(110, 110, 110);
                    pdf.text(`INSTITUTO TÉCNICO - UNT | CALIFICACIONES - ${nombreEtapa.toUpperCase()} (${infoComision})`, 14, 9);
                    pdf.setDrawColor(200, 200, 200);
                    pdf.setLineWidth(0.3);
                    pdf.line(14, 11, anchoHoja - 14, 11);
                }

                // Pie de página con numeración
                const numPagina = data.pageNumber;
                pdf.setFontSize(8);
                pdf.setFont("helvetica", "normal");
                pdf.setTextColor(130, 130, 130);
                pdf.text(`Página ${numPagina}`, anchoHoja - 14, pdf.internal.pageSize.getHeight() - 6, { align: 'right' });
            }
        });

        if (typeof Swal !== 'undefined') Swal.close();
        const sufijo = infoComision.replace(/\s+/g, '_');
        pdf.save(`Notas_${nombreEtapa.replace(/\s+/g, '_')}_${sufijo}.pdf`);
    } catch (err) {
        console.error('Error generando PDF:', err);
        if (typeof Swal !== 'undefined') Swal.fire('Error', 'Ocurrió un error al generar el PDF: ' + err.message, 'error');
    }
}

// =================================================================
// LISTADOS OFICIALES EN PDF (PROVISORIOS, ORDEN DE MÉRITO FINAL Y NO ACCEDIERON)
// =================================================================

/**
 * Habilita o deshabilita las descargas de Resultados Finales y No Accedieron al Orden de Mérito
 * según el filtro activo de modo de tabla (`criterios_merito`).
 */
export function actualizarEstadoBotonesResultadosFinales() {
    if (typeof document === 'undefined') return false;
    const modoTabla = document.getElementById('select-modo-tabla-resumen')?.value || 'general';
    const esModoCriterios = modoTabla === 'criterios_merito';

    const configuraciones = [
        { btnId: 'btn-descargar-resultados-finales-pdf', hintId: 'hint-resultados-finales-modo' },
        { btnId: 'btn-descargar-no-orden-merito-pdf', hintId: 'hint-no-merito-modo' }
    ];

    configuraciones.forEach(({ btnId, hintId }) => {
        const btn = document.getElementById(btnId);
        const hint = document.getElementById(hintId);
        if (btn) {
            btn.disabled = !esModoCriterios;
            btn.setAttribute('aria-disabled', String(!esModoCriterios));
            btn.classList?.toggle('text-muted', !esModoCriterios);
            btn.classList?.toggle('opacity-50', !esModoCriterios);
            btn.title = esModoCriterios
                ? 'Descargar planilla en PDF'
                : 'Disponible al seleccionar Modo: Criterios de Orden de Mérito';
        }
        if (hint) {
            hint.classList?.toggle('d-none', esModoCriterios);
        }
    });

    [
        'orientacion-merito-vertical',
        'orientacion-merito-horizontal',
        'orientacion-no-merito-vertical',
        'orientacion-no-merito-horizontal'
    ].forEach((radioId) => {
        const radio = document.getElementById(radioId);
        if (radio) radio.disabled = !esModoCriterios;
    });
    ['wrap-orientacion-orden-merito', 'wrap-orientacion-no-merito'].forEach((wrapId) => {
        const wrap = document.getElementById(wrapId);
        if (wrap) wrap.classList?.toggle('opacity-50', !esModoCriterios);
    });

    return esModoCriterios;
}

function extraerIdentidadAlumnoResumen(a) {
    let apellido = String(a?.['Apellido/s del alumno'] ?? a?.apellido ?? '').trim();
    let nombre = String(a?.['Nombre/s del alumno'] ?? a?.nombre ?? '').trim();

    if (!apellido && !nombre) {
        const combinado = String(a?.['Nombre y Apellido'] ?? a?.['Alumno'] ?? '').trim();
        if (combinado.includes(',')) {
            const partes = combinado.split(',');
            apellido = partes[0].trim();
            nombre = partes.slice(1).join(',').trim();
        } else {
            apellido = combinado || 'Sin Apellido';
            nombre = '';
        }
    }

    const apellidoMayus = apellido.toLocaleUpperCase('es-AR');
    const apellidoYNombre = nombre ? `${apellidoMayus}, ${nombre}` : apellidoMayus;

    const dniRaw = a?.['Nº de documento del alumno (sin puntos)'] ??
        a?.['N° de documento del alumno (sin puntos)'] ??
        a?.['DNI'] ??
        a?.['Documento'] ??
        a?.dni ??
        '';

    return {
        apellido,
        nombre,
        apellidoYNombre,
        documento: formatearDniConPuntos(dniRaw)
    };
}

function compararAlumnosAlfabeticamente(a, b) {
    const na = extraerIdentidadAlumnoResumen(a);
    const nb = extraerIdentidadAlumnoResumen(b);
    const cmpAp = na.apellido.localeCompare(nb.apellido, 'es', { sensitivity: 'base' });
    if (cmpAp !== 0) return cmpAp;
    return na.nombre.localeCompare(nb.nombre, 'es', { sensitivity: 'base' });
}

function evaluarMateriaResumenPDF(ex, materia, esExamenOficial = true) {
    if (!esPresenteEnMateriaResumen(ex, materia)) {
        return { texto: esExamenOficial ? 'A' : '-', nota: null, presente: false, aprobo: false };
    }
    const val = parseFloat(String(ex[`nota_final_${materia}`] ?? '').replace(',', '.'));
    const num = Number.isFinite(val) ? val : 0;
    return { texto: num.toFixed(2), nota: num, presente: true, aprobo: num >= 4 };
}

function obtenerPromedioNumericoParaMerito(alumno, esExamenOficial = true) {
    if (typeof alumno?.promedioGeneral === 'number' && Number.isFinite(alumno.promedioGeneral)) {
        return alumno.promedioGeneral;
    }
    const ex = alumno?.datos_examen || {};
    const mat = evaluarMateriaResumenPDF(ex, 'matematica', esExamenOficial);
    const len = evaluarMateriaResumenPDF(ex, 'lengua', esExamenOficial);
    const dib = evaluarMateriaResumenPDF(ex, 'dibujo', esExamenOficial);
    if (mat.presente && len.presente && dib.presente) {
        return (mat.nota + len.nota + dib.nota) / 3;
    }
    return obtenerPromedioAlumno(alumno);
}

/**
 * Ordena alfabéticamente por Apellido y Nombre y construye las filas del listado oficial:
 * [Documento, Apellido y Nombre, Matemática, Lengua, Dibujo, Comentarios, Promedio Provisorio].
 */
export function construirFilasListadoAlfabeticoResumen(alumnos = [], esExamenOficial = true) {
    if (!Array.isArray(alumnos) || alumnos.length === 0) return [];

    const ordenados = [...alumnos].sort(compararAlumnosAlfabeticamente);

    return ordenados.map(a => {
        const ex = a.datos_examen || {};
        const { apellidoYNombre, documento } = extraerIdentidadAlumnoResumen(a);

        const mat = evaluarMateriaResumenPDF(ex, 'matematica', esExamenOficial);
        const len = evaluarMateriaResumenPDF(ex, 'lengua', esExamenOficial);
        const dib = evaluarMateriaResumenPDF(ex, 'dibujo', esExamenOficial);

        const tieneAusente = !mat.presente || !len.presente || !dib.presente;
        const aproboTres = !tieneAusente && mat.aprobo && len.aprobo && dib.aprobo;

        let comentarios;
        let promedio;
        if (tieneAusente) {
            comentarios = 'Ausente en al menos un examen';
            promedio = '-';
        } else if (aproboTres) {
            comentarios = 'Aprobó los 3 exámenes';
            promedio = `${formatearPromedioTruncado(obtenerPromedioNumericoParaMerito(a, esExamenOficial), 2)} (Prov.)`;
        } else {
            comentarios = 'Desaprobó al menos un examen';
            promedio = '- (Prov.)';
        }

        return [
            documento,
            apellidoYNombre,
            mat.texto,
            len.texto,
            dib.texto,
            comentarios,
            promedio
        ];
    });
}

/**
 * Filtra aspirantes aprobados en las 3 materias (>= 4), los ordena por promedio descendente
 * (desempate alfabético) y asigna orden de mérito correlativo (1°, 2°, ...).
 * Columnas: [DNI, Apellido y Nombre, Nota Examen Matemática, Nota Examen Lengua, Nota Examen Dibujo, Promedio, Orden de Mérito].
 */
export function construirFilasResultadosFinalesMerito(alumnos = [], esExamenOficial = true) {
    if (!Array.isArray(alumnos) || alumnos.length === 0) return [];

    const habilitados = alumnos
        .filter(a => evaluarCriterioMeritoResumen(a, esExamenOficial).calificaMerito)
        .sort((a, b) => {
            const diffProm = obtenerPromedioNumericoParaMerito(b, esExamenOficial) - obtenerPromedioNumericoParaMerito(a, esExamenOficial);
            if (Math.abs(diffProm) > 1e-9) return diffProm;
            return compararAlumnosAlfabeticamente(a, b);
        });

    return habilitados.map((a, idx) => {
        const ex = a.datos_examen || {};
        const { apellidoYNombre, documento } = extraerIdentidadAlumnoResumen(a);
        const mat = evaluarMateriaResumenPDF(ex, 'matematica', esExamenOficial);
        const len = evaluarMateriaResumenPDF(ex, 'lengua', esExamenOficial);
        const dib = evaluarMateriaResumenPDF(ex, 'dibujo', esExamenOficial);
        const promedio = formatearPromedioTruncado(obtenerPromedioNumericoParaMerito(a, esExamenOficial), 2);

        return [
            documento,
            apellidoYNombre,
            mat.texto,
            len.texto,
            dib.texto,
            promedio,
            `${idx + 1}°`
        ];
    });
}

/**
 * Filtra aspirantes que NO accedieron al orden de mérito (al menos una materia desaprobada < 4 o ausente)
 * y los ordena alfabéticamente por Apellido y Nombre.
 * Columnas: [DNI, Apellido y Nombre, Nota Examen Matemática, Nota Examen Lengua, Nota Examen Dibujo, Motivo / Estado].
 */
export function construirFilasNoAccedieronMerito(alumnos = [], esExamenOficial = true) {
    if (!Array.isArray(alumnos) || alumnos.length === 0) return [];

    const excluidos = alumnos
        .filter(a => !evaluarCriterioMeritoResumen(a, esExamenOficial).calificaMerito)
        .sort(compararAlumnosAlfabeticamente);

    return excluidos.map(a => {
        const ex = a.datos_examen || {};
        const ev = evaluarCriterioMeritoResumen(a, esExamenOficial);
        const { apellidoYNombre, documento } = extraerIdentidadAlumnoResumen(a);
        const mat = evaluarMateriaResumenPDF(ex, 'matematica', esExamenOficial);
        const len = evaluarMateriaResumenPDF(ex, 'lengua', esExamenOficial);
        const dib = evaluarMateriaResumenPDF(ex, 'dibujo', esExamenOficial);

        let motivo;
        if (ev.tieneAusente && ev.tieneDesaprobado) {
            motivo = 'Ausente y desaprobado';
        } else if (ev.tieneAusente) {
            motivo = 'Ausente en al menos un examen';
        } else {
            motivo = 'Desaprobado en al menos un examen';
        }

        return [
            documento,
            apellidoYNombre,
            mat.texto,
            len.texto,
            dib.texto,
            motivo
        ];
    });
}

/**
 * Renderiza y descarga una planilla PDF institucional A4 (horizontal o vertical) reutilizando
 * encabezado, marca de agua opcional y pie de página en todas las hojas.
 */
function generarPdfOficialResumenLandscape({
    orientacion = 'l',
    tituloCargaSwal,
    tituloEncabezado,
    cabeceras,
    filas,
    columnStyles,
    headFontSize,
    bodyFontSize,
    didParseCell,
    textoPieIzquierdo,
    textoPieCentro,
    lineasPieIzquierdo,
    nombreArchivo
}) {
    if (!window.jspdf) {
        if (typeof Swal !== 'undefined') Swal.fire('Error', 'No se encontró la librería jsPDF.', 'error');
        return false;
    }

    if (typeof Swal !== 'undefined') {
        Swal.fire({
            title: tituloCargaSwal,
            text: 'Por favor aguarde un momento.',
            didOpen: () => { Swal.showLoading(); }
        });
    }

    try {
        const { jsPDF } = window.jspdf;
        const esVertical = orientacion === 'p';
        const pdf = new jsPDF(esVertical ? 'p' : 'l', 'mm', 'a4');
        const anchoHoja = pdf.internal.pageSize.getWidth();
        const altoHoja = pdf.internal.pageSize.getHeight();
        const margenX = esVertical ? 10 : 12;
        const centroX = anchoHoja / 2;
        const incluirMarcaAgua = document.getElementById('chk-marca-agua-provisorios')?.checked ?? true;

        const fechaCreacion = new Date().toLocaleDateString('es-AR', {
            day: '2-digit', month: '2-digit', year: 'numeric'
        });

        const dibujarMarcaAguaHoja = () => {
            if (!incluirMarcaAgua || typeof logoIT === 'undefined') return;
            if (typeof pdf.GState !== 'function') return;
            const tamLogo = esVertical ? 96 : 108;
            const xLogo = centroX - tamLogo / 2;
            const yLogo = ((29 + (altoHoja - 18)) / 2) - tamLogo / 2;
            pdf.saveGraphicsState();
            pdf.setGState(new pdf.GState({ opacity: 0.11 }));
            pdf.addImage(logoIT, 'PNG', xLogo, yLogo, tamLogo, tamLogo);
            pdf.restoreGraphicsState();
        };

        const dibujarEncabezadoHoja = () => {
            const tamLogoIT = esVertical ? 16 : 18;
            const anchoLogoUNT = esVertical ? 13 : 15;
            const altoLogoUNT = esVertical ? 16 : 18;
            if (typeof logoIT !== 'undefined') pdf.addImage(logoIT, 'PNG', margenX, 6, tamLogoIT, tamLogoIT);
            if (typeof logoUNT !== 'undefined') pdf.addImage(logoUNT, 'PNG', anchoHoja - margenX - anchoLogoUNT, 6, anchoLogoUNT, altoLogoUNT);

            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(esVertical ? 17 : 19);
            pdf.setTextColor(0, 0, 0);
            pdf.text('INSTITUTO TÉCNICO', centroX, 12, { align: 'center' });

            pdf.setFont('times', 'italic');
            pdf.setFontSize(esVertical ? 11 : 12);
            pdf.setTextColor(0, 0, 0);
            pdf.text('Universidad Nacional de Tucumán', centroX, 17.5, { align: 'center' });

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(esVertical ? 9.5 : 11);
            pdf.setTextColor(0, 48, 93);
            pdf.text(tituloEncabezado, centroX, 23.5, { align: 'center' });

            pdf.setDrawColor(180, 180, 180);
            pdf.setLineWidth(0.45);
            pdf.line(margenX, 26.5, anchoHoja - margenX, 26.5);
        };

        pdf.autoTable({
            head: cabeceras,
            body: filas,
            startY: 29,
            margin: { top: 29, bottom: 18, left: margenX, right: margenX },
            theme: 'grid',
            showHead: 'everyPage',
            headStyles: {
                fillColor: [0, 48, 93],
                textColor: [255, 255, 255],
                halign: 'center',
                valign: 'middle',
                fontSize: headFontSize ?? (esVertical ? 8 : 10),
                cellPadding: esVertical
                    ? { top: 1.3, bottom: 1.3, left: 1.2, right: 1.2 }
                    : { top: 1.5, bottom: 1.5, left: 1.8, right: 1.8 },
                lineWidth: 0.2
            },
            styles: {
                fontSize: bodyFontSize ?? (esVertical ? 8.5 : 10),
                cellPadding: esVertical
                    ? { top: 1.0, bottom: 1.0, left: 1.2, right: 1.2 }
                    : { top: 1.1, bottom: 1.1, left: 1.8, right: 1.8 },
                valign: 'middle',
                lineColor: [210, 210, 210],
                lineWidth: 0.1
            },
            alternateRowStyles: {
                fillColor: [218, 228, 241]
            },
            columnStyles,
            didParseCell,
            didDrawPage: function () {
                dibujarEncabezadoHoja();
                dibujarMarcaAguaHoja();
            }
        });

        const totalPaginas = pdf.getNumberOfPages();
        const usarPieDosBloques = Array.isArray(lineasPieIzquierdo) && lineasPieIzquierdo.length > 0;

        for (let i = 1; i <= totalPaginas; i++) {
            pdf.setPage(i);

            pdf.setDrawColor(195, 195, 195);
            pdf.setLineWidth(0.3);
            pdf.line(margenX, altoHoja - 16, anchoHoja - margenX, altoHoja - 16);

            if (usarPieDosBloques) {
                const xSepPag = anchoHoja - margenX - 48;
                pdf.setDrawColor(220, 220, 220);
                pdf.setLineWidth(0.2);
                pdf.line(xSepPag, altoHoja - 14.5, xSepPag, altoHoja - 4.5);

                pdf.setFont('helvetica', 'normal');
                pdf.setFontSize(esVertical ? 7.8 : 8.2);
                pdf.setTextColor(85, 85, 85);
                lineasPieIzquierdo.forEach((linea, idxLinea) => {
                    pdf.text(String(linea), margenX, altoHoja - 11.2 + idxLinea * 4.2);
                });

                pdf.setFont('helvetica', 'bold');
                pdf.setFontSize(esVertical ? 8 : 8.5);
                pdf.setTextColor(90, 90, 90);
                pdf.text(`Página ${i} - ${totalPaginas} (${fechaCreacion})`, anchoHoja - margenX, altoHoja - 9, { align: 'right' });
            } else {
                pdf.setDrawColor(220, 220, 220);
                pdf.setLineWidth(0.2);
                pdf.line(120, altoHoja - 14.5, 120, altoHoja - 4.5);
                pdf.line(224, altoHoja - 14.5, 224, altoHoja - 4.5);

                pdf.setFont('helvetica', 'italic');
                pdf.setFontSize(8);
                pdf.setTextColor(95, 95, 95);
                const lineasSec1 = pdf.splitTextToSize(textoPieIzquierdo, 105);
                pdf.text(lineasSec1, margenX, altoHoja - 11.5);

                pdf.setFont('helvetica', 'normal');
                pdf.setFontSize(8);
                pdf.setTextColor(85, 85, 85);
                const lineasSec2 = pdf.splitTextToSize(textoPieCentro, 98);
                pdf.text(lineasSec2, 123, altoHoja - 11.5);

                pdf.setFont('helvetica', 'bold');
                pdf.setFontSize(8.5);
                pdf.setTextColor(90, 90, 90);
                pdf.text(`Página ${i} - ${totalPaginas} (${fechaCreacion})`, anchoHoja - margenX, altoHoja - 9, { align: 'right' });
            }
        }

        if (typeof Swal !== 'undefined') Swal.close();
        pdf.save(nombreArchivo);
        return true;
    } catch (err) {
        console.error('Error generando planilla oficial PDF:', err);
        if (typeof Swal !== 'undefined') Swal.fire('Error', 'Ocurrió un error al generar el PDF: ' + err.message, 'error');
        return false;
    }
}

function obtenerContextoExportacionResumen() {
    const etapaActiva = Filtros.obtenerEtapaSeleccionada ? Filtros.obtenerEtapaSeleccionada() : 'oficial';
    const nombresEtapas = {
        oficial: 'Examen de Ingreso',
        ensayo: '2º Ensayo de Examen',
        seguimiento: '1º Eval. Seguimiento'
    };
    const comisionFiltro = (document.getElementById('filtro-global-comision')?.value || 'todas').trim();
    const infoComision = (comisionFiltro !== 'todas' && comisionFiltro !== '')
        ? `Comisión ${comisionFiltro}`
        : 'Todas las Comisiones';

    return {
        etapaActiva,
        esExamenOficial: etapaActiva === 'oficial',
        nombreEtapa: nombresEtapas[etapaActiva] || 'Examen de Ingreso',
        infoComision,
        sufijoArchivo: infoComision.replace(/\s+/g, '_')
    };
}

/**
 * Genera y descarga el PDF del Listado Alfabético Oficial con encabezado institucional
 * y pie de página en 3 secciones en todas las hojas.
 */
export function descargarListadoAlfabeticoResumenPDF() {
    const alumnos = Filtros.obtenerAlumnosFiltradosPorMerito(
        EstadoDashboard.alumnos,
        EstadoDashboard.cursillo
    );

    if (!alumnos || alumnos.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Atención', 'No hay aspirantes para exportar con los filtros actuales.', 'warning');
        } else {
            alert('No hay aspirantes para exportar con los filtros actuales.');
        }
        return;
    }

    const { esExamenOficial, nombreEtapa, sufijoArchivo } = obtenerContextoExportacionResumen();
    const filas = construirFilasListadoAlfabeticoResumen(alumnos, esExamenOficial);

    generarPdfOficialResumenLandscape({
        tituloCargaSwal: 'Generando Resultados Provisorios PDF...',
        tituloEncabezado: 'RESULTADOS PROVISORIOS - Exámenes de ingreso al ciclo lectivo 2027',
        cabeceras: [['Documento', 'Apellido y Nombre', 'Matemática', 'Lengua', 'Dibujo', 'Comentarios', 'Promedio Provisorio']],
        filas,
        columnStyles: {
            0: { cellWidth: 27, halign: 'center' },
            1: { cellWidth: 78, halign: 'left' },
            2: { cellWidth: 25, halign: 'center' },
            3: { cellWidth: 21, halign: 'center' },
            4: { cellWidth: 21, halign: 'center' },
            5: { cellWidth: 61, halign: 'left' },
            6: { cellWidth: 40, halign: 'center', fontStyle: 'bold' }
        },
        didParseCell: function (data) {
            if (data.section !== 'body') return;
            const texto = String(data.cell.raw ?? '');
            if ((data.column.index === 2 || data.column.index === 3 || data.column.index === 4) && texto === 'A') {
                data.cell.styles.textColor = [180, 20, 20];
                data.cell.styles.fontStyle = 'bold';
            }
            if (data.column.index === 5) {
                if (texto === 'Aprobó los 3 exámenes') {
                    data.cell.styles.textColor = [20, 108, 67];
                    data.cell.styles.fontStyle = 'bold';
                } else if (texto === 'Ausente en al menos un examen') {
                    data.cell.styles.textColor = [180, 20, 20];
                    data.cell.styles.fontStyle = 'bold';
                } else {
                    data.cell.styles.textColor = [140, 40, 40];
                    data.cell.styles.fontStyle = 'bold';
                }
            }
            if (data.column.index === 6 && texto.startsWith('-')) {
                data.cell.styles.textColor = [115, 115, 115];
                data.cell.styles.fontStyle = 'normal';
            }
        },
        textoPieIzquierdo: 'Resultados provisorios: podrían modificarse de acuerdo a la revisión de exámenes, por posibles errores de corrección.',
        textoPieCentro: 'Nota de aprobación: 4 (cuatro) - Debe aprobar los tres exámenes para acceder al orden de mérito.',
        nombreArchivo: `Resultados_Provisorios_${nombreEtapa.replace(/\s+/g, '_')}_${sufijoArchivo}.pdf`
    });
}

function verificarModoCriteriosParaDescarga() {
    const modoTabla = document.getElementById('select-modo-tabla-resumen')?.value || 'general';
    if (modoTabla === 'criterios_merito') return true;
    if (typeof Swal !== 'undefined') {
        Swal.fire(
            'Modo requerido',
            'Para generar esta planilla debés seleccionar "Modo: Criterios de Orden de Mérito" en la tabla de calificaciones.',
            'info'
        );
    } else {
        alert('Debés seleccionar "Modo: Criterios de Orden de Mérito" para descargar esta planilla.');
    }
    return false;
}

/**
 * Genera y descarga el PDF de Resultados Finales con Orden de Mérito correlativo (x°)
 * exclusivo para aspirantes que aprobaron las 3 áreas (>= 4), activo únicamente en modo `criterios_merito`.
 */
export function descargarPlanillaResultadosFinalesPDF(orientacionParam = null) {
    if (!verificarModoCriteriosParaDescarga()) return;

    const alumnos = Filtros.obtenerAlumnosFiltradosPorMerito(
        EstadoDashboard.alumnos,
        EstadoDashboard.cursillo
    );

    if (!alumnos || alumnos.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Atención', 'No hay aspirantes para exportar con los filtros actuales.', 'warning');
        } else {
            alert('No hay aspirantes para exportar con los filtros actuales.');
        }
        return;
    }

    const { esExamenOficial, sufijoArchivo } = obtenerContextoExportacionResumen();
    const filas = construirFilasResultadosFinalesMerito(alumnos, esExamenOficial);

    if (filas.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Sin aspirantes habilitados', 'Ningún aspirante del recorte actual aprobó las 3 áreas para integrar el orden de mérito.', 'warning');
        }
        return;
    }

    const orientacionSeleccionada = orientacionParam
        || (typeof document !== 'undefined' ? document.querySelector?.('input[name="orientacion-orden-merito"]:checked')?.value : null)
        || 'p';
    const esVertical = orientacionSeleccionada === 'p';

    // Anchos calculados al milímetro para priorizar "Apellido y Nombre" sin saltos de línea:
    // Vertical A4 (190 mm útiles): 21 + 76 + 20 + 18 + 18 + 19 + 18 = 190 mm
    // Horizontal A4 (273 mm útiles): 28 + 85 + 34 + 32 + 32 + 30 + 32 = 273 mm
    const columnStyles = esVertical
        ? {
            0: { cellWidth: 21, halign: 'center' },
            1: { cellWidth: 76, halign: 'left' },
            2: { cellWidth: 20, halign: 'center' },
            3: { cellWidth: 18, halign: 'center' },
            4: { cellWidth: 18, halign: 'center' },
            5: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
            6: { cellWidth: 18, halign: 'center', fontStyle: 'bold', textColor: [0, 48, 93] }
        }
        : {
            0: { cellWidth: 28, halign: 'center' },
            1: { cellWidth: 85, halign: 'left' },
            2: { cellWidth: 34, halign: 'center' },
            3: { cellWidth: 32, halign: 'center' },
            4: { cellWidth: 32, halign: 'center' },
            5: { cellWidth: 30, halign: 'center', fontStyle: 'bold' },
            6: { cellWidth: 32, halign: 'center', fontStyle: 'bold', textColor: [0, 48, 93] }
        };

    const sufijoOrientacion = esVertical ? 'Vertical' : 'Horizontal';

    generarPdfOficialResumenLandscape({
        orientacion: esVertical ? 'p' : 'l',
        tituloCargaSwal: 'Generando Orden de Mérito Final PDF...',
        tituloEncabezado: 'ORDEN DE MÉRITO - Exámenes de ingreso al ciclo lectivo 2027',
        cabeceras: [['DNI', 'Apellido y Nombre', 'Nota Examen Matemática', 'Nota Examen Lengua', 'Nota Examen Dibujo', 'Promedio', 'Orden de Mérito']],
        filas,
        columnStyles,
        headFontSize: esVertical ? 7.8 : 10,
        bodyFontSize: esVertical ? 8.5 : 10,
        lineasPieIzquierdo: [
            'Planilla de orden de mérito definitiva, nota de aprobación >= 4',
            'Se necesita aprobar en las 3 áreas para acceder al orden de mérito'
        ],
        nombreArchivo: `Orden_de_Merito_Resultados_Finales_2027_${sufijoOrientacion}_${sufijoArchivo}.pdf`
    });
}

/**
 * Genera y descarga el PDF separado con todos los aspirantes que no accedieron al orden de mérito
 * (nota < 4 o ausente en al menos un área), ordenado alfabéticamente.
 */
export function descargarNoAccedieronMeritoPDF(orientacionParam = null) {
    if (!verificarModoCriteriosParaDescarga()) return;

    const alumnos = Filtros.obtenerAlumnosFiltradosPorMerito(
        EstadoDashboard.alumnos,
        EstadoDashboard.cursillo
    );

    if (!alumnos || alumnos.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Atención', 'No hay aspirantes para exportar con los filtros actuales.', 'warning');
        } else {
            alert('No hay aspirantes para exportar con los filtros actuales.');
        }
        return;
    }

    const { esExamenOficial, infoComision, sufijoArchivo } = obtenerContextoExportacionResumen();
    const filas = construirFilasNoAccedieronMerito(alumnos, esExamenOficial);

    if (filas.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Nómina vacía', 'Todos los aspirantes del recorte actual accedieron al orden de mérito.', 'info');
        }
        return;
    }

    const orientacionSeleccionada = orientacionParam
        || (typeof document !== 'undefined' ? document.querySelector?.('input[name="orientacion-no-orden-merito"]:checked')?.value : null)
        || 'p';
    const esVertical = orientacionSeleccionada === 'p';

    // Vertical A4 (190 mm útiles): 21 + 62 + 18 + 16 + 16 + 57 = 190 mm
    // Horizontal A4 (273 mm útiles): 28 + 81 + 34 + 32 + 32 + 66 = 273 mm
    const columnStyles = esVertical
        ? {
            0: { cellWidth: 21, halign: 'center' },
            1: { cellWidth: 62, halign: 'left' },
            2: { cellWidth: 18, halign: 'center' },
            3: { cellWidth: 16, halign: 'center' },
            4: { cellWidth: 16, halign: 'center' },
            5: { cellWidth: 57, halign: 'left', fontStyle: 'bold' }
        }
        : {
            0: { cellWidth: 28, halign: 'center' },
            1: { cellWidth: 81, halign: 'left' },
            2: { cellWidth: 34, halign: 'center' },
            3: { cellWidth: 32, halign: 'center' },
            4: { cellWidth: 32, halign: 'center' },
            5: { cellWidth: 66, halign: 'left', fontStyle: 'bold' }
        };

    const sufijoOrientacion = esVertical ? 'Vertical' : 'Horizontal';

    generarPdfOficialResumenLandscape({
        orientacion: esVertical ? 'p' : 'l',
        tituloCargaSwal: 'Generando Nómina Fuera de Orden de Mérito...',
        tituloEncabezado: 'NO ACCEDIERON AL ORDEN DE MÉRITO - Exámenes de ingreso al ciclo lectivo 2027',
        cabeceras: [['DNI', 'Apellido y Nombre', 'Nota Examen Matemática', 'Nota Examen Lengua', 'Nota Examen Dibujo', 'Motivo / Estado']],
        filas,
        columnStyles,
        headFontSize: esVertical ? 7.8 : 10,
        bodyFontSize: esVertical ? 8.5 : 10,
        didParseCell: function (data) {
            if (data.section !== 'body') return;
            const texto = String(data.cell.raw ?? '');
            if (data.column.index === 2 || data.column.index === 3 || data.column.index === 4) {
                const notaNum = parseFloat(texto.replace(',', '.'));
                if (texto === 'A' || (Number.isFinite(notaNum) && notaNum < 4)) {
                    data.cell.styles.textColor = [180, 20, 20];
                    data.cell.styles.fontStyle = 'bold';
                }
            }
            if (data.column.index === 5) {
                data.cell.styles.textColor = texto.includes('Ausente') ? [180, 20, 20] : [140, 40, 40];
            }
        },
        lineasPieIzquierdo: [
            `Nómina de aspirantes que no alcanzan los requisitos de ingreso (${infoComision}). Total listados: ${filas.length}.`,
            'Incluye aspirantes con al menos un área desaprobada (< 4) o ausente ("A"). Orden alfabético.'
        ],
        nombreArchivo: `No_Accedieron_Orden_de_Merito_2027_${sufijoOrientacion}_${sufijoArchivo}.pdf`
    });
}

// =================================================================
// PLANILLA DE REVISIÓN DOCENTE - TUTOR (LISTADO SÁBANA ALFABÉTICO PDF)
// =================================================================

const AREAS_PLANILLA_REVISION = {
    matematica: { key: 'matematica', titulo: 'Matemática', archivo: 'Matematica' },
    lengua: { key: 'lengua', titulo: 'Lengua', archivo: 'Lengua' },
    dibujo: { key: 'dibujo', titulo: 'Dibujo', archivo: 'Dibujo' }
};

function resolverConfigAreaRevision(area = 'matematica') {
    const norm = String(area || 'matematica')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
    return AREAS_PLANILLA_REVISION[norm] || AREAS_PLANILLA_REVISION.matematica;
}

/**
 * Ordena alfabéticamente por Apellido y Nombre y construye las filas de la
 * Planilla de Revisión Docente-Tutor por área:
 * [DNI, Apellido y Nombre, <Área>, Firma Tutor, Observaciones].
 */
export function construirFilasPlanillaRevisionDocenteTutor(alumnos = [], area = 'matematica') {
    if (!Array.isArray(alumnos) || alumnos.length === 0) return [];
    const areaKey = resolverConfigAreaRevision(area).key;

    const extraerNombreSeparado = (a) => {
        let apellido = String(a['Apellido/s del alumno'] ?? a.apellido ?? '').trim();
        let nombre = String(a['Nombre/s del alumno'] ?? a.nombre ?? '').trim();

        if (!apellido && !nombre) {
            const combinado = String(a['Nombre y Apellido'] ?? a['Alumno'] ?? '').trim();
            if (combinado.includes(',')) {
                const partes = combinado.split(',');
                apellido = partes[0].trim();
                nombre = partes.slice(1).join(',').trim();
            } else {
                apellido = combinado || 'Sin Apellido';
                nombre = '';
            }
        }
        return { apellido, nombre };
    };

    const ordenados = [...alumnos].sort((a, b) => {
        const na = extraerNombreSeparado(a);
        const nb = extraerNombreSeparado(b);
        const cmpAp = na.apellido.localeCompare(nb.apellido, 'es', { sensitivity: 'base' });
        if (cmpAp !== 0) return cmpAp;
        return na.nombre.localeCompare(nb.nombre, 'es', { sensitivity: 'base' });
    });

    return ordenados.map(a => {
        const { apellido, nombre } = extraerNombreSeparado(a);
        const apellidoMayus = apellido.toLocaleUpperCase('es-AR');
        const apellidoYNombre = nombre ? `${apellidoMayus}, ${nombre}` : apellidoMayus;

        const dniRaw = a['Nº de documento del alumno (sin puntos)'] ??
            a['N° de documento del alumno (sin puntos)'] ??
            a['DNI'] ??
            a['Documento'] ??
            a.dni ??
            '';
        const documento = formatearDniConPuntos(dniRaw);

        const ex = a.datos_examen_oficial || a.datos_examen || {};
        let notaArea;
        if (!esPresenteEnMateriaResumen(ex, areaKey)) {
            notaArea = 'A';
        } else {
            const val = parseFloat(String(ex[`nota_final_${areaKey}`] ?? '').replace(',', '.'));
            notaArea = Number.isFinite(val) ? val.toFixed(2) : '0.00';
        }

        return [documento, apellidoYNombre, notaArea, '', ''];
    });
}

/**
 * Genera y descarga el PDF sábana (listado alfabético completo) de la
 * Planilla de Revisión Docente-Tutor para el área indicada en orientación A4 vertical.
 */
export function descargarPlanillaRevisionDocenteTutorPDF(area = 'matematica') {
    const alumnos = EstadoDashboard.alumnos || [];

    if (!alumnos || alumnos.length === 0) {
        if (typeof Swal !== 'undefined') {
            Swal.fire('Atención', 'No hay aspirantes cargados para generar la planilla.', 'warning');
        } else {
            alert('No hay aspirantes cargados para generar la planilla.');
        }
        return;
    }

    if (!window.jspdf) {
        if (typeof Swal !== 'undefined') Swal.fire('Error', 'No se encontró la librería jsPDF.', 'error');
        return;
    }

    const cfg = resolverConfigAreaRevision(area);

    if (typeof Swal !== 'undefined') {
        Swal.fire({
            title: `Generando Planilla de Revisión (${cfg.titulo})...`,
            text: 'Por favor aguarde un momento.',
            didOpen: () => { Swal.showLoading(); }
        });
    }

    try {
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF('p', 'mm', 'a4');
        const anchoHoja = pdf.internal.pageSize.getWidth();
        const altoHoja = pdf.internal.pageSize.getHeight();
        const centroX = anchoHoja / 2;

        const cabeceras = [['DNI', 'Apellido y Nombre', cfg.titulo, 'Firma Tutor', 'Observaciones']];
        const filas = construirFilasPlanillaRevisionDocenteTutor(alumnos, cfg.key);
        const fechaCreacion = new Date().toLocaleDateString('es-AR', {
            day: '2-digit', month: '2-digit', year: 'numeric'
        });

        const dibujarEncabezadoHoja = () => {
            if (typeof logoIT !== 'undefined') pdf.addImage(logoIT, 'PNG', 10, 5.5, 17, 17);
            if (typeof logoUNT !== 'undefined') pdf.addImage(logoUNT, 'PNG', anchoHoja - 24.5, 5.5, 14.5, 17);

            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(18);
            pdf.setTextColor(0, 0, 0);
            pdf.text('INSTITUTO TÉCNICO', centroX, 11.5, { align: 'center' });

            pdf.setFont('times', 'italic');
            pdf.setFontSize(11.5);
            pdf.setTextColor(0, 0, 0);
            pdf.text('Universidad Nacional de Tucumán', centroX, 16.5, { align: 'center' });

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(10.5);
            pdf.setTextColor(0, 48, 93);
            pdf.text(`PLANILLA DE REVISIÓN DOCENTE - TUTOR | ÁREA: ${cfg.titulo.toUpperCase()}`, centroX, 22.5, { align: 'center' });

            pdf.setDrawColor(180, 180, 180);
            pdf.setLineWidth(0.45);
            pdf.line(10, 25, anchoHoja - 10, 25);
        };

        pdf.autoTable({
            head: cabeceras,
            body: filas,
            startY: 27.5,
            margin: { top: 27.5, bottom: 13, left: 10, right: 10 },
            theme: 'grid',
            showHead: 'everyPage',
            headStyles: {
                fillColor: [0, 48, 93],
                textColor: [255, 255, 255],
                halign: 'center',
                valign: 'middle',
                fontSize: 9.5,
                cellPadding: { top: 1.5, bottom: 1.5, left: 1.5, right: 1.5 },
                lineColor: [255, 255, 255],
                lineWidth: 0.2
            },
            styles: {
                fontSize: 9,
                minCellHeight: 10.5,
                cellPadding: { top: 1.8, bottom: 1.8, left: 1.8, right: 1.8 },
                valign: 'middle',
                lineColor: [140, 140, 140],
                lineWidth: 0.2,
                textColor: [20, 20, 20]
            },
            alternateRowStyles: {
                fillColor: [246, 248, 251]
            },
            columnStyles: {
                0: { cellWidth: 23, halign: 'center' },
                1: { cellWidth: 54, halign: 'left' },
                2: { cellWidth: 22, halign: 'center' },
                3: { cellWidth: 26, halign: 'center' },
                4: { cellWidth: 65, halign: 'left' }
            },
            didParseCell: function (data) {
                if (data.section === 'body' && data.column.index === 2 && String(data.cell.raw ?? '') === 'A') {
                    data.cell.styles.textColor = [180, 20, 20];
                    data.cell.styles.fontStyle = 'bold';
                }
            },
            didDrawPage: function () {
                dibujarEncabezadoHoja();
            }
        });

        const totalPaginas = pdf.getNumberOfPages();
        for (let i = 1; i <= totalPaginas; i++) {
            pdf.setPage(i);

            pdf.setDrawColor(195, 195, 195);
            pdf.setLineWidth(0.3);
            pdf.line(10, altoHoja - 11, anchoHoja - 10, altoHoja - 11);

            pdf.setFont('helvetica', 'italic');
            pdf.setFontSize(8);
            pdf.setTextColor(95, 95, 95);
            pdf.text(
                `Área: ${cfg.titulo} (A = Ausente) — Listado sábana alfabético.`,
                10,
                altoHoja - 6.5
            );

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8.5);
            pdf.setTextColor(90, 90, 90);
            pdf.text(`Página ${i} de ${totalPaginas} (${fechaCreacion})`, anchoHoja - 10, altoHoja - 6.5, { align: 'right' });
        }

        if (typeof Swal !== 'undefined') Swal.close();
        pdf.save(`Planilla_Revision_Docente_Tutor_${cfg.archivo}_Sabana.pdf`);
    } catch (err) {
        console.error('Error generando Planilla de Revisión Docente-Tutor PDF:', err);
        if (typeof Swal !== 'undefined') Swal.fire('Error', 'Ocurrió un error al generar el PDF: ' + err.message, 'error');
    }
}

// =================================================================
// GRÁFICO GRANDE: RENDIMIENTO POR COMISIÓN SEGÚN ENUNCIADO (EXÁMENES)
// =================================================================

/**
 * Calcula el promedio obtenido por cada comisión en un enunciado/inciso puntual
 * del Examen Oficial de Ingreso, junto con la media global del recorte.
 */
export function calcularRendimientoEnunciadoPorComision(alumnos = [], materia = 'matematica', incisoClave = '') {
    const areaKey = normalizarMateriaClave(materia);
    const mapaEstructura = obtenerMapaEstructuraMateria(areaKey);
    const clave = String(incisoClave ?? '').trim();
    const meta = mapaEstructura[clave] || { maximo: 10, descripcion: clave ? `Inciso ${clave}` : '' };
    const puntajeMaximo = meta.maximo > 0 ? meta.maximo : 10;

    if (!Array.isArray(alumnos) || alumnos.length === 0 || !clave) {
        return {
            inciso: clave,
            descripcion: meta.descripcion,
            puntajeMaximo,
            mediaGlobal: 0,
            porcentajeGlobal: 0,
            totalEvaluados: 0,
            comisiones: []
        };
    }

    const mapaComisiones = {};
    let sumaGlobal = 0;
    let totalEvaluados = 0;

    alumnos.forEach(alumno => {
        const ex = alumno?.datos_examen || {};
        if (!esPresenteEnMateriaResumen(ex, areaKey)) return;

        const incisos = ex[`incisos_${areaKey}`] || ex[`incisos_${materia}`];
        if (!incisos || typeof incisos !== 'object') return;
        if (!Object.prototype.hasOwnProperty.call(incisos, clave)) return;

        const val = parseFloat(String(incisos[clave] ?? '').replace(',', '.'));
        if (!Number.isFinite(val)) return;

        const comRaw = alumno['Comisión'] ?? alumno['Comision'] ?? alumno.comision;
        const com = (comRaw !== undefined && comRaw !== null && String(comRaw).trim() !== '' && String(comRaw).trim() !== '-')
            ? String(comRaw).trim()
            : 'Sin Com.';

        if (!mapaComisiones[com]) {
            mapaComisiones[com] = { comision: com, suma: 0, cantidad: 0 };
        }
        mapaComisiones[com].suma += val;
        mapaComisiones[com].cantidad += 1;

        sumaGlobal += val;
        totalEvaluados += 1;
    });

    const comisiones = Object.values(mapaComisiones).map(item => {
        const promedio = item.cantidad > 0 ? +(item.suma / item.cantidad).toFixed(2) : 0;
        const porcentajeLogro = puntajeMaximo > 0 ? +((promedio / puntajeMaximo) * 100).toFixed(1) : 0;
        return {
            comision: item.comision,
            promedio,
            porcentajeLogro,
            cantidad: item.cantidad
        };
    });

    const mediaGlobal = totalEvaluados > 0 ? +(sumaGlobal / totalEvaluados).toFixed(2) : 0;
    const porcentajeGlobal = puntajeMaximo > 0 ? +((mediaGlobal / puntajeMaximo) * 100).toFixed(1) : 0;

    return {
        inciso: clave,
        descripcion: meta.descripcion,
        puntajeMaximo,
        mediaGlobal,
        porcentajeGlobal,
        totalEvaluados,
        comisiones
    };
}

let materiaEnunciadoComisionPrevia = null;

/**
 * Sincroniza el selector de enunciados según la materia elegida y renderiza
 * el gráfico de barras comparando el promedio de cada comisión en ese enunciado.
 */
export function actualizarGraficoEnunciadoComisiones(alumnosFiltrados = [], etapaActiva = 'oficial') {
    const canvas = document.getElementById('graficoEnunciadoComisiones');
    const contenedor = document.getElementById('contenedor-grafico-enunciado-comision');
    const aviso = document.getElementById('aviso-enunciado-comision-solo-oficial');
    const selectMateria = document.getElementById('select-materia-enunciado-comision');
    const selectInciso = document.getElementById('select-inciso-enunciado-comision');
    const selectOrden = document.getElementById('select-orden-enunciado-comision');
    const badgeMaximo = document.getElementById('badge-enunciado-maximo');
    const badgeMedia = document.getElementById('badge-enunciado-media');

    if (!canvas) return;

    const chartExistente = Chart.getChart(canvas);
    if (chartExistente) chartExistente.destroy();

    if (etapaActiva !== 'oficial') {
        if (contenedor) contenedor.classList.add('d-none');
        if (aviso) {
            aviso.classList.remove('d-none');
            aviso.classList.add('d-flex');
        }
        if (badgeMaximo) badgeMaximo.textContent = 'Máx: -';
        if (badgeMedia) badgeMedia.textContent = 'Media global: -';
        return;
    }

    if (contenedor) contenedor.classList.remove('d-none');
    if (aviso) {
        aviso.classList.add('d-none');
        aviso.classList.remove('d-flex');
    }

    const materia = selectMateria?.value || 'matematica';
    const mapaEstructura = obtenerMapaEstructuraMateria(materia);
    const clavesOrdenadas = Object.keys(mapaEstructura).sort((a, b) => {
        const numA = parseFloat(a), numB = parseFloat(b);
        return (!isNaN(numA) && !isNaN(numB)) ? numA - numB : a.localeCompare(b);
    });

    if (selectInciso) {
        const seleccionActual = selectInciso.value;
        const cambioMateria = materiaEnunciadoComisionPrevia !== materia;
        materiaEnunciadoComisionPrevia = materia;

        if (clavesOrdenadas.length === 0) {
            selectInciso.innerHTML = '<option value="">Sin enunciados disponibles</option>';
        } else {
            selectInciso.innerHTML = clavesOrdenadas.map(clave => {
                const info = mapaEstructura[clave];
                const descCorta = info.descripcion.length > 68
                    ? `${info.descripcion.substring(0, 68)}...`
                    : info.descripcion;
                const maxTxt = info.maximo > 0 ? ` (Máx: ${info.maximo} pts)` : '';
                return `<option value="${clave}">Inciso ${clave} — ${descCorta}${maxTxt}</option>`;
            }).join('');

            if (!cambioMateria && clavesOrdenadas.includes(seleccionActual)) {
                selectInciso.value = seleccionActual;
            } else {
                selectInciso.value = clavesOrdenadas[0];
            }
        }
    }

    const incisoElegido = selectInciso?.value || clavesOrdenadas[0] || '';
    const resultado = calcularRendimientoEnunciadoPorComision(alumnosFiltrados, materia, incisoElegido);

    if (badgeMaximo) {
        badgeMaximo.textContent = incisoElegido ? `Máx: ${resultado.puntajeMaximo} pts` : 'Máx: -';
    }
    if (badgeMedia) {
        badgeMedia.textContent = resultado.totalEvaluados > 0
            ? `Media global: ${resultado.mediaGlobal.toFixed(2)} pts (${resultado.porcentajeGlobal.toFixed(1)}%)`
            : 'Media global: Sin datos';
    }

    const criterioOrden = selectOrden?.value || 'comision';
    const comisionesOrdenadas = [...resultado.comisiones].sort((a, b) => {
        if (criterioOrden === 'promedio_desc') {
            return (b.promedio - a.promedio) || (Number(a.comision) - Number(b.comision));
        }
        if (criterioOrden === 'promedio_asc') {
            return (a.promedio - b.promedio) || (Number(a.comision) - Number(b.comision));
        }
        const nA = Number(a.comision), nB = Number(b.comision);
        if (!isNaN(nA) && !isNaN(nB)) return nA - nB;
        return String(a.comision).localeCompare(String(b.comision));
    });

    const estilosMateria = {
        matematica: { fondo: 'rgba(172, 26, 33, 0.82)', borde: '#ac1a21' },
        lengua: { fondo: 'rgba(27, 57, 106, 0.82)', borde: '#1b396a' },
        dibujo: { fondo: 'rgba(73, 80, 87, 0.82)', borde: '#495057' }
    };
    const estilo = estilosMateria[normalizarMateriaClave(materia)] || estilosMateria.matematica;

    const etiquetas = comisionesOrdenadas.map(c =>
        c.comision === 'Sin Com.' ? 'Sin Com.' : `Comisión ${c.comision}`
    );
    const promedios = comisionesOrdenadas.map(c => c.promedio);
    const lineaMedia = comisionesOrdenadas.map(() => resultado.mediaGlobal);

    const ctx = canvas.getContext('2d');
    new Chart(ctx, {
        type: 'bar',
        data: {
            labels: etiquetas,
            datasets: [
                {
                    type: 'bar',
                    label: `Promedio Inciso ${incisoElegido || '-'}`,
                    data: promedios,
                    backgroundColor: estilo.fondo,
                    borderColor: estilo.borde,
                    borderWidth: 1.5,
                    borderRadius: 6,
                    maxBarThickness: 56,
                    order: 2
                },
                {
                    type: 'line',
                    label: `Media Global (${resultado.mediaGlobal.toFixed(2)} pts)`,
                    data: lineaMedia,
                    borderColor: '#f59e0b',
                    backgroundColor: '#f59e0b',
                    borderWidth: 2.5,
                    borderDash: [6, 4],
                    pointRadius: 0,
                    pointHoverRadius: 0,
                    fill: false,
                    order: 1
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            scales: {
                y: {
                    beginAtZero: true,
                    suggestedMax: resultado.puntajeMaximo,
                    max: resultado.puntajeMaximo,
                    grid: { color: 'rgba(0, 0, 0, 0.06)' },
                    title: {
                        display: true,
                        text: `Puntaje Promedio (Escala 0 - ${resultado.puntajeMaximo} pts)`,
                        font: { size: 11, weight: 'bold' }
                    }
                },
                x: {
                    grid: { display: false }
                }
            },
            plugins: {
                legend: {
                    position: 'top',
                    labels: { usePointStyle: true, padding: 14, font: { size: 11 } }
                },
                tooltip: {
                    callbacks: {
                        title: (items) => {
                            const idx = items[0].dataIndex;
                            const item = comisionesOrdenadas[idx];
                            return item
                                ? `${etiquetas[idx]} — Inciso ${incisoElegido}: ${resultado.descripcion}`
                                : '';
                        },
                        label: (context) => {
                            if (context.dataset.type === 'line') {
                                return ` Media Global: ${resultado.mediaGlobal.toFixed(2)} / ${resultado.puntajeMaximo} pts (${resultado.porcentajeGlobal.toFixed(1)}%)`;
                            }
                            const item = comisionesOrdenadas[context.dataIndex];
                            if (!item) return '';
                            return ` Promedio: ${item.promedio.toFixed(2)} / ${resultado.puntajeMaximo} pts (${item.porcentajeLogro.toFixed(1)}%) · ${item.cantidad} aspirante(s)`;
                        }
                    }
                }
            }
        }
    });
}