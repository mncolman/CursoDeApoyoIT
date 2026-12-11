// =================================================================
// reporte-datos.js — Capa pura multi-etapa para el Reporte Final
// =================================================================
import { proyectarAlumnosPorEtapa } from './filters.js';
import {
    calcularInterseccionAprobados,
    normalizarSexoAspirante,
    evaluarCriterioMeritoResumen,
    calcularDistribucionNotas,
    calcularDeltaEvolucionAlumno,
    esPresenteEnMateriaResumen
} from './ui-metricas.js';

const AREAS_CONFIG = [
    { clave: 'matematica', nombre: 'Matemática', campoMerito: 'nota_final_matematica' },
    { clave: 'lengua', nombre: 'Lengua', campoMerito: 'nota_final_lengua' },
    { clave: 'dibujo', nombre: 'Dibujo', campoMerito: 'nota_final_dibujo' }
];

function normalizarTextoBase(str) {
    return String(str ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function normalizarMateria(materia) {
    const m = normalizarTextoBase(materia);
    if (m.includes('mat')) return 'matematica';
    if (m.includes('len')) return 'lengua';
    if (m.includes('dib')) return 'dibujo';
    return m;
}

function leerNumero(valor, fallback = NaN) {
    if (typeof valor === 'number') return Number.isFinite(valor) ? valor : fallback;
    const n = parseFloat(String(valor ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
}

function obtenerComisionAlumno(alumno) {
    return String(alumno?.['Comisión'] ?? alumno?.['Comision'] ?? alumno?.comision ?? '').trim();
}

function obtenerApellidoNombre(alumno) {
    let apellido = String(alumno?.['Apellido/s del alumno'] ?? alumno?.apellido ?? '').trim();
    let nombre = String(alumno?.['Nombre/s del alumno'] ?? alumno?.nombre ?? '').trim();
    if (!apellido && !nombre) {
        const combinado = String(alumno?.['Nombre y Apellido'] ?? alumno?.['Alumno'] ?? '').trim();
        if (combinado.includes(',')) {
            const partes = combinado.split(',');
            apellido = partes[0].trim();
            nombre = partes.slice(1).join(',').trim();
        } else {
            apellido = combinado || 'Sin Apellido';
        }
    }
    return { apellido, nombre };
}

function normalizarDepartamentoPure(deptoRaw) {
    if (!deptoRaw) return 'Sin especificar';
    const limpio = String(deptoRaw).trim();
    const check = normalizarTextoBase(limpio);
    if (check.includes('tucunan') || check.includes('tucuman') || check.includes('san miguel') || check === 'capital' || check.includes('s.m.')) {
        return 'San Miguel de Tucumán';
    }
    return limpio || 'Sin especificar';
}

function promedioLista(arr, decimales = 2) {
    if (!arr || arr.length === 0) return 0;
    const sum = arr.reduce((acc, v) => acc + v, 0);
    return Number((sum / arr.length).toFixed(decimales));
}

function compararClavesInciso(a, b) {
    const numA = parseFloat(a);
    const numB = parseFloat(b);
    return (!isNaN(numA) && !isNaN(numB)) ? numA - numB : String(a).localeCompare(String(b));
}

/**
 * Extrae una clave estable y determinística para identificar al aspirante
 * a lo largo de las 3 etapas (Seguimiento, Ensayo, Examen Oficial).
 */
export function extraerClaveAlumnoReporte(alumno, fallbackIdx = 0) {
    if (!alumno || typeof alumno !== 'object') return `idx_${fallbackIdx}`;
    const camposId = [
        'Nº de inscripcion', 'N° de inscripcion', 'Nº de inscripción', 'N° de inscripción',
        'nro_inscripcion', 'id_inscripcion', 'N° de orden', 'Nº de orden'
    ];
    for (const campo of camposId) {
        const v = alumno[campo];
        if (v !== undefined && v !== null && String(v).trim() !== '' && Number(v) !== 0) {
            return `id_${String(v).trim()}`;
        }
    }
    const dni = alumno['Nº de documento del alumno (sin puntos)'] ??
        alumno['N° de documento del alumno (sin puntos)'] ??
        alumno.dni ??
        alumno['DNI'];
    if (dni !== undefined && dni !== null && String(dni).trim() !== '') {
        return `dni_${String(dni).replace(/\D/g, '') || String(dni).trim()}`;
    }
    return `idx_${fallbackIdx}`;
}

/**
 * Construye de forma pura el mapa de incisos (descripción y puntaje máximo teórico)
 * para una materia a partir de la estructura del examen y del respaldo del padrón.
 */
function obtenerMapaEstructuraPure(materia, estructuraExamenes = {}, alumnosTotal = []) {
    const areaKey = normalizarMateria(materia);
    let estructuraMateria = null;

    if (estructuraExamenes && typeof estructuraExamenes === 'object') {
        for (const [k, v] of Object.entries(estructuraExamenes)) {
            if (normalizarMateria(k) === areaKey) {
                estructuraMateria = v;
                break;
            }
        }
    }

    const mapa = {};
    if (Array.isArray(estructuraMateria)) {
        estructuraMateria.forEach(item => {
            const clave = String(item?.inciso ?? item?.id ?? item?.numero ?? '').trim();
            if (!clave) return;
            const maxVal = leerNumero(item.puntaje_maximo ?? item.puntos ?? item.maximo ?? item.max ?? item.puntaje ?? item.valor, 0);
            const desc = String(item.descripcion ?? item.enunciado ?? item.tema ?? item.contenido ?? '').trim();
            mapa[clave] = {
                maximo: maxVal > 0 ? maxVal : 0,
                descripcion: desc || `Inciso ${clave}`
            };
        });
    } else if (typeof estructuraMateria === 'object' && estructuraMateria !== null) {
        Object.entries(estructuraMateria).forEach(([claveRaw, val]) => {
            const clave = String(claveRaw).trim();
            if (!clave) return;
            if (typeof val === 'object' && val !== null) {
                const maxVal = leerNumero(val.puntaje_maximo ?? val.puntos ?? val.maximo ?? val.max ?? val.puntaje ?? val.valor, 0);
                const desc = String(val.descripcion ?? val.enunciado ?? val.tema ?? val.contenido ?? '').trim();
                mapa[clave] = {
                    maximo: maxVal > 0 ? maxVal : 0,
                    descripcion: desc || `Inciso ${clave}`
                };
            } else {
                const maxVal = leerNumero(val, 0);
                mapa[clave] = {
                    maximo: maxVal > 0 ? maxVal : 0,
                    descripcion: `Inciso ${clave}`
                };
            }
        });
    }

    (alumnosTotal || []).forEach(al => {
        const ex = al?.datos_examen_oficial || al?.datos_examen;
        const incisos = ex?.[`incisos_${areaKey}`];
        if (incisos && typeof incisos === 'object') {
            Object.entries(incisos).forEach(([idInciso, valor]) => {
                const pts = leerNumero(valor, NaN);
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

/**
 * Devuelve el catálogo ordenado de todos los enunciados/incisos disponibles
 * agrupados por Matemática, Lengua y Dibujo.
 */
export function obtenerCatalogoEnunciados(estructuraExamenes = {}, alumnosTotal = []) {
    const catalogo = [];
    AREAS_CONFIG.forEach(area => {
        const mapa = obtenerMapaEstructuraPure(area.clave, estructuraExamenes, alumnosTotal);
        const claves = Object.keys(mapa).sort(compararClavesInciso);
        claves.forEach(inciso => {
            const info = mapa[inciso];
            catalogo.push({
                id: `${area.clave}::${inciso}`,
                materia: area.clave,
                materiaNombre: area.nombre,
                inciso,
                descripcion: info?.descripcion || `Inciso ${inciso}`,
                maximo: info?.maximo > 0 ? info.maximo : 10
            });
        });
    });
    return catalogo;
}

/**
 * Proyecta el padrón a las 3 etapas y recorta según tipo ('todos', 'top90', 'rango'),
 * manteniendo la cohorte longitudinal idéntica en Seguimiento, Ensayo y Oficial.
 */
export function seleccionarCorteAlumnos(alumnosBase = [], datosCursillo = [], opciones = {}) {
    const listaBase = Array.isArray(alumnosBase) ? alumnosBase : [];
    const cursillo = Array.isArray(datosCursillo) ? datosCursillo : [];

    const tipo = opciones?.tipo || 'todos';
    const soloAprobados3 = opciones?.soloAprobados3 !== undefined
        ? Boolean(opciones.soloAprobados3)
        : tipo === 'top90';
    const comisionFiltro = String(opciones?.comision ?? 'todas').trim();

    const oficialRaw = proyectarAlumnosPorEtapa(listaBase, cursillo, 'oficial').map((a, idx) => ({
        ...a,
        _claveReporte: extraerClaveAlumnoReporte(a, idx)
    }));
    const ensayoRaw = proyectarAlumnosPorEtapa(listaBase, cursillo, 'ensayo').map((a, idx) => ({
        ...a,
        _claveReporte: extraerClaveAlumnoReporte(a, idx)
    }));
    const seguimientoRaw = proyectarAlumnosPorEtapa(listaBase, cursillo, 'seguimiento').map((a, idx) => ({
        ...a,
        _claveReporte: extraerClaveAlumnoReporte(a, idx)
    }));

    const filtrarPorComision = (arr) => {
        if (comisionFiltro === 'todas' || comisionFiltro === '') return arr;
        return arr.filter(a => obtenerComisionAlumno(a) === comisionFiltro);
    };

    const padronOficial = filtrarPorComision(oficialRaw)
        .sort((a, b) => {
            const diffProm = (b.promedioGeneral || 0) - (a.promedioGeneral || 0);
            if (Math.abs(diffProm) > 1e-9) return diffProm;
            return (a.ordenMeritoOficial ?? 999999) - (b.ordenMeritoOficial ?? 999999);
        })
        .map((a, idx) => ({
            ...a,
            ordenMerito: a.ordenMeritoOficial ?? (idx + 1)
        }));

    const padronEnsayo = filtrarPorComision(ensayoRaw);
    const padronSeguimiento = filtrarPorComision(seguimientoRaw);

    const poolOficial = soloAprobados3
        ? padronOficial.filter(a => evaluarCriterioMeritoResumen(a, true).calificaMerito)
        : padronOficial;

    let corteOficial;
    let etiquetaCorte;
    if (tipo === 'top90') {
        corteOficial = poolOficial.slice(0, 90);
        etiquetaCorte = soloAprobados3
            ? 'Top 90 Mejores Promedios (Aprobados 3 áreas)'
            : 'Top 90 Mejores Promedios';
    } else if (tipo === 'rango') {
        const desde = Math.max(1, parseInt(opciones?.desde, 10) || 1);
        const hasta = Math.max(desde, parseInt(opciones?.hasta, 10) || poolOficial.length);
        corteOficial = poolOficial.slice(desde - 1, hasta);
        etiquetaCorte = `Rango ${desde} al ${hasta}${soloAprobados3 ? ' (Aprobados 3 áreas)' : ''}`;
    } else {
        corteOficial = [...poolOficial];
        etiquetaCorte = soloAprobados3 ? 'Aprobados (3 áreas)' : 'Padrón Completo';
    }

    if (comisionFiltro !== 'todas' && comisionFiltro !== '') {
        etiquetaCorte += ` · Comisión ${comisionFiltro}`;
    }

    const clavesCorte = new Set(corteOficial.map(a => a._claveReporte));
    const corteEnsayo = padronEnsayo.filter(a => clavesCorte.has(a._claveReporte));
    const corteSeguimiento = padronSeguimiento.filter(a => clavesCorte.has(a._claveReporte));

    return {
        padronOficial,
        padronEnsayo,
        padronSeguimiento,
        corteOficial,
        corteEnsayo,
        corteSeguimiento,
        totalPadron: padronOficial.length,
        soloAprobados3,
        etiquetaCorte
    };
}

function calcularResumenReporte(corteOficial) {
    const inscriptos = corteOficial.length;
    const rindieron = corteOficial.filter(a => {
        const ex = a.datos_examen || {};
        return esPresenteEnMateriaResumen(ex, 'matematica') ||
            esPresenteEnMateriaResumen(ex, 'lengua') ||
            esPresenteEnMateriaResumen(ex, 'dibujo');
    });

    const promediosRindieron = rindieron.map(a => leerNumero(a.promedioGeneral, 0));
    const promedioGeneral = promediosRindieron.length > 0 ? promedioLista(promediosRindieron, 2) : 0;
    const maxGeneral = promediosRindieron.length > 0 ? Number(Math.max(...promediosRindieron).toFixed(2)) : 0;

    const porArea = {};
    AREAS_CONFIG.forEach(area => {
        const presentes = corteOficial.filter(a => esPresenteEnMateriaResumen(a.datos_examen, area.clave));
        const notas = presentes.map(a => leerNumero(a.datos_examen?.[area.campoMerito], 0));
        const aprobados = notas.filter(n => n >= 4).length;
        const desaprobados = notas.filter(n => n < 4).length;
        porArea[area.clave] = {
            nombre: area.nombre,
            presentes: presentes.length,
            ausentes: Math.max(0, inscriptos - presentes.length),
            promedio: notas.length > 0 ? promedioLista(notas, 2) : 0,
            max: notas.length > 0 ? Number(Math.max(...notas).toFixed(2)) : 0,
            aprobados,
            desaprobados,
            pctAprobacion: presentes.length > 0 ? Number(((aprobados / presentes.length) * 100).toFixed(1)) : 0
        };
    });

    const listaM = corteOficial.filter(a => normalizarSexoAspirante(a) === 'M');
    const listaF = corteOficial.filter(a => normalizarSexoAspirante(a) === 'F');
    const listaX = corteOficial.filter(a => normalizarSexoAspirante(a) === 'X');

    return {
        inscriptos,
        rindieron: rindieron.length,
        ausentesTotales: Math.max(0, inscriptos - rindieron.length),
        promedioGeneral,
        maxGeneral,
        porArea,
        venn: {
            general: calcularInterseccionAprobados(corteOficial),
            varones: calcularInterseccionAprobados(listaM),
            mujeres: calcularInterseccionAprobados(listaF),
            otros: calcularInterseccionAprobados(listaX)
        }
    };
}

function calcularRadarIncisosPure(materia, alumnosOficial = [], estructuraExamenes = {}, alumnosTotal = []) {
    const areaKey = normalizarMateria(materia);
    const mapaEstructura = obtenerMapaEstructuraPure(areaKey, estructuraExamenes, alumnosTotal);

    const acumulador = {};
    alumnosOficial.forEach(a => {
        const ex = a.datos_examen || {};
        if (String(ex[`estado_${areaKey}`] || '').toLowerCase() !== 'presente') return;
        const incisosAlumno = ex[`incisos_${areaKey}`] || {};
        Object.entries(incisosAlumno).forEach(([inciso, valor]) => {
            const pts = leerNumero(valor, NaN);
            if (isNaN(pts)) return;
            if (!acumulador[inciso]) acumulador[inciso] = { suma: 0, count: 0 };
            acumulador[inciso].suma += pts;
            acumulador[inciso].count += 1;
        });
    });

    const claves = Array.from(new Set([...Object.keys(mapaEstructura), ...Object.keys(acumulador)])).sort(compararClavesInciso);
    if (claves.length === 0) {
        return { etiquetas: [], descripciones: {}, promedios: [], maximos: [], counts: [] };
    }

    const etiquetas = [];
    const descripciones = {};
    const promedios = [];
    const maximos = [];
    const counts = [];

    claves.forEach(inciso => {
        const info = mapaEstructura[inciso] || { maximo: 10, descripcion: `Inciso ${inciso}` };
        const data = acumulador[inciso];
        const prom = (data && data.count > 0) ? data.suma / data.count : 0;
        etiquetas.push(inciso);
        descripciones[inciso] = info.descripcion;
        promedios.push(Number(prom.toFixed(2)));
        maximos.push(info.maximo > 0 ? info.maximo : 10);
        counts.push(data?.count || 0);
    });

    return { etiquetas, descripciones, promedios, maximos, counts };
}

function calcularRankingContenidosPure(corteOficial, estructuraExamenes, alumnosTotal) {
    const lista = [];
    AREAS_CONFIG.forEach(area => {
        const radar = calcularRadarIncisosPure(area.clave, corteOficial, estructuraExamenes, alumnosTotal);
        radar.etiquetas.forEach((idInciso, idx) => {
            const puntajeMaximo = radar.maximos[idx];
            const puntuacionAlcanzada = radar.promedios[idx];
            const presentes = radar.counts[idx];
            if (presentes === 0 && !estructuraExamenes?.[area.clave]?.[idInciso]) return;
            const porcentajeExito = puntajeMaximo > 0 ? Number(((puntuacionAlcanzada / puntajeMaximo) * 100).toFixed(1)) : 0;
            lista.push({
                materiaKey: area.clave,
                materiaNombre: area.nombre,
                idInciso,
                descripcion: radar.descripciones[idInciso],
                puntajeMaximo,
                puntuacionAlcanzada,
                porcentajeExito,
                presentes
            });
        });
    });
    return lista.sort((a, b) => (b.porcentajeExito - a.porcentajeExito) || a.materiaNombre.localeCompare(b.materiaNombre) || compararClavesInciso(a.idInciso, b.idInciso));
}

function calcularParticipacionPresentismoPure(corteSeguimiento, corteEnsayo, corteOficial) {
    const totalBase = corteOficial.length;
    const mapByKey = (arr) => new Map(arr.map(a => [a._claveReporte, a.datos_examen || {}]));
    const mapES = mapByKey(corteSeguimiento);
    const mapEE = mapByKey(corteEnsayo);
    const mapOF = mapByKey(corteOficial);

    const conteo = {
        matematica: { es: 0, ee: 0, of: 0 },
        lengua: { es: 0, ee: 0, of: 0 },
        dibujo: { es: 0, ee: 0, of: 0 },
        completos: { es: 0, ee: 0, of: 0 }
    };

    const mapaComisiones = {};

    corteOficial.forEach(al => {
        const key = al._claveReporte;
        const exES = mapES.get(key) || {};
        const exEE = mapEE.get(key) || {};
        const exOF = mapOF.get(key) || {};

        const esM = leerNumero(exES.nota_final_matematica, 0) > 0;
        const esL = leerNumero(exES.nota_final_lengua, 0) > 0;
        const esD = leerNumero(exES.nota_final_dibujo, 0) > 0;
        if (esM) conteo.matematica.es++;
        if (esL) conteo.lengua.es++;
        if (esD) conteo.dibujo.es++;
        if (esM && esL && esD) conteo.completos.es++;

        const eeM = leerNumero(exEE.nota_final_matematica, 0) > 0;
        const eeL = leerNumero(exEE.nota_final_lengua, 0) > 0;
        const eeD = leerNumero(exEE.nota_final_dibujo, 0) > 0;
        if (eeM) conteo.matematica.ee++;
        if (eeL) conteo.lengua.ee++;
        if (eeD) conteo.dibujo.ee++;
        if (eeM && eeL && eeD) conteo.completos.ee++;

        const ofM = leerNumero(exOF.nota_final_matematica, 0) > 0;
        const ofL = leerNumero(exOF.nota_final_lengua, 0) > 0;
        const ofD = leerNumero(exOF.nota_final_dibujo, 0) > 0;
        if (ofM) conteo.matematica.of++;
        if (ofL) conteo.lengua.of++;
        if (ofD) conteo.dibujo.of++;
        if (ofM && ofL && ofD) conteo.completos.of++;

        const com = obtenerComisionAlumno(al);
        if (com && com !== '-') {
            if (!mapaComisiones[com]) {
                mapaComisiones[com] = { comision: com, inscriptos: 0, esPresentes: 0, eePresentes: 0, ofPresentes: 0 };
            }
            mapaComisiones[com].inscriptos++;
            if (esM || esL || esD) mapaComisiones[com].esPresentes++;
            if (eeM || eeL || eeD) mapaComisiones[com].eePresentes++;
            if (ofM || ofL || ofD) mapaComisiones[com].ofPresentes++;
        }
    });

    const armarCelda = (pres, prev = null) => ({
        presentes: pres,
        ausentes: Math.max(0, totalBase - pres),
        porcentaje: totalBase > 0 ? Number(((pres / totalBase) * 100).toFixed(1)) : 0,
        delta: prev !== null ? pres - prev : null
    });

    const filasDef = [
        { clave: 'matematica', nombre: 'Matemática' },
        { clave: 'lengua', nombre: 'Lengua' },
        { clave: 'dibujo', nombre: 'Dibujo' },
        { clave: 'completos', nombre: 'Asistencia Completa (3 Áreas)' }
    ];

    const porEtapa = filasDef.map(f => {
        const c = conteo[f.clave];
        return {
            clave: f.clave,
            nombre: f.nombre,
            es: armarCelda(c.es, null),
            ee: armarCelda(c.ee, c.es),
            of: armarCelda(c.of, c.ee)
        };
    });

    const porComision = Object.values(mapaComisiones)
        .map(item => {
            const tot = item.inscriptos || 1;
            const pctES = Number(((item.esPresentes / tot) * 100).toFixed(1));
            const pctEE = Number(((item.eePresentes / tot) * 100).toFixed(1));
            const pctOF = Number(((item.ofPresentes / tot) * 100).toFixed(1));
            return {
                ...item,
                pctES,
                pctEE,
                pctOF,
                pctAbandonoOF: Number((100 - pctOF).toFixed(1))
            };
        })
        .sort((a, b) => (Number(a.comision) || 999) - (Number(b.comision) || 999));

    return { totalBase, porEtapa, porComision };
}

function calcularEnunciadosSeleccionadosPure(seleccionados = [], corteOficial = [], estructuraExamenes = {}, alumnosTotal = []) {
    if (!Array.isArray(seleccionados) || seleccionados.length === 0) return [];
    const nombresArea = { matematica: 'Matemática', lengua: 'Lengua', dibujo: 'Dibujo' };

    return seleccionados.map(idRaw => {
        const [matRaw, incisoRaw] = String(idRaw || '').split('::');
        const materia = normalizarMateria(matRaw);
        const inciso = String(incisoRaw ?? '').trim();
        if (!materia || !inciso) return null;

        const mapaEst = obtenerMapaEstructuraPure(materia, estructuraExamenes, alumnosTotal);
        const meta = mapaEst[inciso] || { maximo: 10, descripcion: `Inciso ${inciso}` };
        const puntajeMaximo = meta.maximo > 0 ? meta.maximo : 10;

        const acumCom = {};
        let sumaGlobal = 0;
        let cantGlobal = 0;

        corteOficial.forEach(a => {
            const com = obtenerComisionAlumno(a);
            if (!com || com === '-') return;
            const ex = a.datos_examen || {};
            if (String(ex[`estado_${materia}`] || '').toLowerCase() !== 'presente') return;
            const val = leerNumero(ex[`incisos_${materia}`]?.[inciso], NaN);
            if (isNaN(val)) return;

            if (!acumCom[com]) acumCom[com] = { suma: 0, count: 0 };
            acumCom[com].suma += val;
            acumCom[com].count++;
            sumaGlobal += val;
            cantGlobal++;
        });

        const comisiones = Object.keys(acumCom)
            .sort((a, b) => (Number(a) || 999) - (Number(b) || 999))
            .map(com => {
                const { suma, count } = acumCom[com];
                const prom = count > 0 ? Number((suma / count).toFixed(2)) : 0;
                return {
                    comision: com,
                    promedio: prom,
                    porcentajeExito: puntajeMaximo > 0 ? Number(((prom / puntajeMaximo) * 100).toFixed(1)) : 0,
                    presentes: count
                };
            });

        const mediaGlobal = cantGlobal > 0 ? Number((sumaGlobal / cantGlobal).toFixed(2)) : 0;
        return {
            id: `${materia}::${inciso}`,
            materia,
            materiaNombre: nombresArea[materia] || materia,
            inciso,
            descripcion: meta.descripcion,
            puntajeMaximo,
            mediaGlobal,
            comisiones
        };
    }).filter(Boolean);
}

function calcularComisiones3EtapasPure(corteSeguimiento, corteEnsayo, corteOficial) {
    const acumularEtapa = (alumnosEtapa) => {
        const mapa = {};
        alumnosEtapa.forEach(a => {
            const com = obtenerComisionAlumno(a) || 'Sin Comisión';
            if (!mapa[com]) {
                mapa[com] = { totalAlumnos: 0, matSuma: 0, matCant: 0, lenSuma: 0, lenCant: 0, dibSuma: 0, dibCant: 0, genSuma: 0, genCant: 0 };
            }
            const d = mapa[com];
            d.totalAlumnos++;
            const ex = a.datos_examen || {};
            AREAS_CONFIG.forEach(({ clave, campoMerito }) => {
                const v = leerNumero(ex[campoMerito], NaN);
                if (ex[`estado_${clave}`] === 'Presente' && !isNaN(v)) {
                    const pref = clave.slice(0, 3);
                    d[`${pref}Suma`] += v;
                    d[`${pref}Cant`]++;
                }
            });
            const prom = leerNumero(a.promedioGeneral, 0);
            if (prom > 0) {
                d.genSuma += prom;
                d.genCant++;
            }
        });

        const res = {};
        Object.entries(mapa).forEach(([com, d]) => {
            res[com] = {
                totalAlumnos: d.totalAlumnos,
                promMat: d.matCant > 0 ? Number((d.matSuma / d.matCant).toFixed(2)) : 0,
                promLen: d.lenCant > 0 ? Number((d.lenSuma / d.lenCant).toFixed(2)) : 0,
                promDib: d.dibCant > 0 ? Number((d.dibSuma / d.dibCant).toFixed(2)) : 0,
                promGen: d.genCant > 0 ? Number((d.genSuma / d.genCant).toFixed(2)) : 0
            };
        });
        return res;
    };

    const mES = acumularEtapa(corteSeguimiento);
    const mEE = acumularEtapa(corteEnsayo);
    const mOF = acumularEtapa(corteOficial);

    const comisionesOrdenNum = Array.from(new Set([...Object.keys(mOF), ...Object.keys(mEE), ...Object.keys(mES)]))
        .filter(c => c !== 'Sin Comisión')
        .sort((a, b) => (Number(a) || 999) - (Number(b) || 999));

    const etiquetasComisiones = comisionesOrdenNum.map(c => `Com. ${c}`);
    const graficosPorArea = {};
    AREAS_CONFIG.forEach(area => {
        const prop = area.clave === 'matematica' ? 'promMat' : (area.clave === 'lengua' ? 'promLen' : 'promDib');
        graficosPorArea[area.clave] = {
            nombre: area.nombre,
            etiquetas: etiquetasComisiones,
            seguimiento: comisionesOrdenNum.map(c => mES[c]?.[prop] ?? 0),
            ensayo: comisionesOrdenNum.map(c => mEE[c]?.[prop] ?? 0),
            oficial: comisionesOrdenNum.map(c => mOF[c]?.[prop] ?? 0)
        };
    });

    const tablaDetalleOficial = Object.entries(mOF)
        .map(([comision, d]) => ({ comision, ...d }))
        .sort((a, b) => (b.promGen - a.promGen) || ((Number(a.comision) || 999) - (Number(b.comision) || 999)));

    return { etiquetasComisiones, graficosPorArea, tablaDetalleOficial };
}

function procesarDocentesEtapaPure(alumnosEtapa = [], bancoDocentes = {}) {
    const docentes = bancoDocentes?.docentes || {};
    const mapaComisionMateria = bancoDocentes?.mapaComisionMateria || {};
    const listado = [];

    Object.entries(docentes).forEach(([nombreDocente, info]) => {
        const area = info.area || '';
        const areaKey = normalizarMateria(area);
        const comisionesDocente = (info.comisiones || []).map(Number);

        const detalleComisiones = {};
        comisionesDocente.forEach(c => {
            detalleComisiones[c] = { suma: 0, cant: 0, promedio: 0 };
        });

        let suma = 0;
        let cant = 0;

        alumnosEtapa.forEach(alumno => {
            const comNum = Number(obtenerComisionAlumno(alumno));
            if (isNaN(comNum) || !comisionesDocente.includes(comNum)) return;

            const asignados = mapaComisionMateria[`${comNum}_${areaKey}`] || mapaComisionMateria[`${comNum}_${area.toLowerCase()}`] || [];
            if (asignados.length > 0 && !asignados.includes(nombreDocente)) return;

            const ex = alumno.datos_examen || {};
            const estado = ex[`estado_${areaKey}`] || ex[`estado_${area.toLowerCase()}`];
            const nota = leerNumero(ex[`nota_final_${areaKey}`] ?? ex[`nota_final_${area.toLowerCase()}`], NaN);

            if (estado === 'Presente' && !isNaN(nota)) {
                detalleComisiones[comNum].suma += nota;
                detalleComisiones[comNum].cant++;
                suma += nota;
                cant++;
            }
        });

        Object.values(detalleComisiones).forEach(d => {
            d.promedio = d.cant > 0 ? Number((d.suma / d.cant).toFixed(2)) : 0;
        });

        listado.push({
            docente: nombreDocente,
            area,
            areaKey,
            comisiones: comisionesDocente,
            detalleComisiones,
            cantAlumnos: cant,
            promedioGlobal: cant > 0 ? Number((suma / cant).toFixed(2)) : 0
        });
    });

    return listado;
}

function calcularDocentes3EtapasPure(corteSeguimiento, corteEnsayo, corteOficial, bancoDocentes) {
    const listaES = procesarDocentesEtapaPure(corteSeguimiento, bancoDocentes);
    const listaEE = procesarDocentesEtapaPure(corteEnsayo, bancoDocentes);
    const listaOF = procesarDocentesEtapaPure(corteOficial, bancoDocentes);

    const mapES = new Map(listaES.map(d => [`${d.areaKey}::${d.docente}`, d]));
    const mapEE = new Map(listaEE.map(d => [`${d.areaKey}::${d.docente}`, d]));

    const porArea = {};
    AREAS_CONFIG.forEach(area => {
        const docsArea = listaOF
            .filter(d => d.areaKey === area.clave)
            .sort((a, b) => b.promedioGlobal - a.promedioGlobal || a.docente.localeCompare(b.docente));
        porArea[area.clave] = {
            nombre: area.nombre,
            docentes: docsArea.map(d => d.docente),
            seguimiento: docsArea.map(d => mapES.get(`${d.areaKey}::${d.docente}`)?.promedioGlobal ?? 0),
            ensayo: docsArea.map(d => mapEE.get(`${d.areaKey}::${d.docente}`)?.promedioGlobal ?? 0),
            oficial: docsArea.map(d => d.promedioGlobal)
        };
    });

    const tablaAuditoriaOficial = listaOF
        .map(d => ({
            ...d,
            promedioES: mapES.get(`${d.areaKey}::${d.docente}`)?.promedioGlobal ?? 0,
            promedioEE: mapEE.get(`${d.areaKey}::${d.docente}`)?.promedioGlobal ?? 0
        }))
        .sort((a, b) => b.promedioGlobal - a.promedioGlobal || a.docente.localeCompare(b.docente));

    return { porArea, tablaAuditoriaOficial };
}

function calcularProcedenciaTopPure(padronOficial = [], cfgProcedencia = {}) {
    const limite = Math.max(1, parseInt(cfgProcedencia?.limite, 10) || 90);
    const topEscuelas = Math.max(1, parseInt(cfgProcedencia?.topEscuelas, 10) || 20);
    const soloAprobados3 = cfgProcedencia?.soloAprobados3 !== undefined ? Boolean(cfgProcedencia.soloAprobados3) : true;

    const poolElegible = soloAprobados3
        ? padronOficial.filter(a => evaluarCriterioMeritoResumen(a, true).calificaMerito)
        : padronOficial;

    const universoTop = poolElegible.slice(0, limite);
    const clavesTop = new Set(universoTop.map(a => a._claveReporte));

    const agrupar = (extraerClave) => {
        const mapa = {};
        padronOficial.forEach(a => {
            const clave = extraerClave(a);
            if (!mapa[clave]) mapa[clave] = { nombre: clave, total: 0, enCorte: 0 };
            mapa[clave].total++;
            if (clavesTop.has(a._claveReporte)) mapa[clave].enCorte++;
        });

        const todas = Object.values(mapa)
            .map(g => ({
                nombre: g.nombre,
                total: g.total,
                enCorte: g.enCorte,
                fueraCorte: Math.max(0, g.total - g.enCorte),
                efectividad: g.total > 0 ? Number(((g.enCorte / g.total) * 100).toFixed(1)) : 0
            }))
            .sort((a, b) => (b.enCorte - a.enCorte) || (b.total - a.total) || a.nombre.localeCompare(b.nombre));

        return { top10: todas.slice(0, 10), todas };
    };

    const escuelas = agrupar(a => String(a['Establecimiento escolar de donde proviene'] || a.colegio || 'Sin especificar').trim() || 'Sin especificar');
    const departamentos = agrupar(a => normalizarDepartamentoPure(a['Departamento'] || a.departamento));

    return {
        meta: {
            cantidadCorte: universoTop.length,
            totalPadron: padronOficial.length,
            limite,
            topEscuelas,
            soloAprobados3
        },
        escuelas: {
            top10: escuelas.top10,
            topTabla: escuelas.todas.slice(0, topEscuelas),
            todas: escuelas.todas
        },
        departamentos: { top10: departamentos.top10, todos: departamentos.todas }
    };
}

function calcularEvolucionPure(corteSeguimiento, corteEnsayo, corteOficial, cfgEvolucion = {}) {
    const topN = Math.max(1, parseInt(cfgEvolucion?.topN, 10) || 15);
    const soloAprobados3 = cfgEvolucion?.soloAprobados3 !== undefined ? Boolean(cfgEvolucion.soloAprobados3) : true;
    const modo = cfgEvolucion?.modo === '2a3' ? '2a3' : '1a3';

    const mapES = new Map(corteSeguimiento.map(a => [a._claveReporte, a]));
    const mapEE = new Map(corteEnsayo.map(a => [a._claveReporte, a]));

    const acum = {
        es: { mat: [], len: [], dib: [], prom: [] },
        ee: { mat: [], len: [], dib: [], prom: [] },
        of: { mat: [], len: [], dib: [], prom: [] }
    };

    let aprobES = 0;
    let aprobEE = 0;
    let aprobOF = 0;

    const filasEvolucion = [];

    corteOficial.forEach(alOF => {
        const key = alOF._claveReporte;
        const alES = mapES.get(key);
        const alEE = mapEE.get(key);

        if (alES && evaluarCriterioMeritoResumen(alES, false).calificaMerito) aprobES++;
        if (alEE && evaluarCriterioMeritoResumen(alEE, false).calificaMerito) aprobEE++;
        const calificaOF = evaluarCriterioMeritoResumen(alOF, true).calificaMerito;
        if (calificaOF) aprobOF++;

        const leerEtapa = (al, esOficial) => {
            const ex = al?.datos_examen || {};
            const matV = leerNumero(ex.nota_final_matematica, 0);
            const lenV = leerNumero(ex.nota_final_lengua, 0);
            const dibV = leerNumero(ex.nota_final_dibujo, 0);

            const mat = (esOficial ? ex.estado_matematica === 'Presente' : true) && matV > 0 ? matV : null;
            const len = (esOficial ? ex.estado_lengua === 'Presente' : true) && lenV > 0 ? lenV : null;
            const dib = (esOficial ? ex.estado_dibujo === 'Presente' : true) && dibV > 0 ? dibV : null;

            const notas = [mat, len, dib].filter(n => n !== null);
            let prom = null;
            if (esOficial) {
                const pOf = leerNumero(ex.promedio_general ?? al?.promedioGeneral, NaN);
                prom = (!isNaN(pOf) && pOf > 0) ? pOf : (notas.length > 0 ? notas.reduce((x, y) => x + y, 0) / 3 : null);
            } else {
                prom = notas.length > 0 ? notas.reduce((x, y) => x + y, 0) / 3 : null;
            }
            return { mat, len, dib, prom };
        };

        const etES = leerEtapa(alES, false);
        const etEE = leerEtapa(alEE, false);
        const etOF = leerEtapa(alOF, true);

        [['es', etES], ['ee', etEE], ['of', etOF]].forEach(([k, et]) => {
            if (et.mat) acum[k].mat.push(et.mat);
            if (et.len) acum[k].len.push(et.len);
            if (et.dib) acum[k].dib.push(et.dib);
            if (et.prom) acum[k].prom.push(et.prom);
        });

        if (!soloAprobados3 || calificaOF) {
            const delta = calcularDeltaEvolucionAlumno({ etapas: { es: etES, ee: etEE, of: etOF } }, modo);
            if (delta !== null) {
                const { apellido, nombre } = obtenerApellidoNombre(alOF);
                filasEvolucion.push({
                    ordenMerito: alOF.ordenMerito,
                    apellido,
                    nombre,
                    comision: obtenerComisionAlumno(alOF) || '-',
                    promES: etES.prom !== null ? Number(etES.prom.toFixed(2)) : null,
                    promEE: etEE.prom !== null ? Number(etEE.prom.toFixed(2)) : null,
                    promOF: etOF.prom !== null ? Number(etOF.prom.toFixed(2)) : null,
                    delta: Number(delta.toFixed(2)),
                    modo
                });
            }
        }
    });

    const pES = promedioLista(acum.es.prom, 2);
    const pEE = promedioLista(acum.ee.prom, 2);
    const pOF = promedioLista(acum.of.prom, 2);

    const totalCohorte = corteOficial.length;
    const pct = (cant) => totalCohorte > 0 ? Number(((cant / totalCohorte) * 100).toFixed(1)) : 0;

    filasEvolucion.sort((a, b) => (b.delta - a.delta) || ((b.promOF || 0) - (a.promOF || 0)));

    return {
        promediosEtapa: {
            es: pES,
            ee: pEE,
            of: pOF,
            evolucionNeta1a3: Number((pOF - pES).toFixed(2)),
            evolucionNeta2a3: Number((pOF - pEE).toFixed(2))
        },
        aprobacionPorEtapa: {
            es: { aprobados3: aprobES, total: totalCohorte, porcentaje: pct(aprobES) },
            ee: { aprobados3: aprobEE, total: totalCohorte, porcentaje: pct(aprobEE) },
            of: { aprobados3: aprobOF, total: totalCohorte, porcentaje: pct(aprobOF) }
        },
        curva: {
            matematica: [promedioLista(acum.es.mat), promedioLista(acum.ee.mat), promedioLista(acum.of.mat)],
            lengua: [promedioLista(acum.es.len), promedioLista(acum.ee.len), promedioLista(acum.of.len)],
            dibujo: [promedioLista(acum.es.dib), promedioLista(acum.ee.dib), promedioLista(acum.of.dib)],
            promedio: [pES, pEE, pOF]
        },
        mejoresEvoluciones: filasEvolucion.slice(0, topN)
    };
}

/**
 * Construye el paquete completo de datos puros (10 secciones) para la Vista Previa y el PDF del Reporte Final.
 */
export function construirDatosReporteFinal(estadoDatos = {}, config = {}) {
    const alumnos = Array.isArray(estadoDatos?.alumnos) ? estadoDatos.alumnos : [];
    const cursillo = Array.isArray(estadoDatos?.cursillo) ? estadoDatos.cursillo : [];
    const examenes = estadoDatos?.examenes || {};
    const docentes = estadoDatos?.docentes || { mapaComisionMateria: {}, docentes: {} };

    const cfgCorte = {
        tipo: 'todos',
        desde: 1,
        hasta: 90,
        comision: 'todas',
        ...(config?.corte || {})
    };
    const corte = seleccionarCorteAlumnos(alumnos, cursillo, cfgCorte);

    const distribuciones3Etapas = {};
    AREAS_CONFIG.forEach(area => {
        const es = calcularDistribucionNotas(corte.corteSeguimiento, area.clave);
        const ee = calcularDistribucionNotas(corte.corteEnsayo, area.clave);
        const of = calcularDistribucionNotas(corte.corteOficial, area.clave);
        distribuciones3Etapas[area.clave] = {
            nombre: area.nombre,
            etiquetas: of.etiquetas,
            seguimiento: es.frecuencias,
            ensayo: ee.frecuencias,
            oficial: of.frecuencias,
            maxFrecuencia: Math.max(1, ...es.frecuencias, ...ee.frecuencias, ...of.frecuencias)
        };
    });

    const fechaGeneracion = new Date().toLocaleDateString('es-AR', {
        day: '2-digit', month: '2-digit', year: 'numeric'
    });

    return {
        meta: {
            fechaGeneracion,
            etiquetaCorte: corte.etiquetaCorte,
            tipoCorte: cfgCorte.tipo,
            cantidadCorte: corte.corteOficial.length,
            totalPadron: corte.totalPadron,
            comision: cfgCorte.comision,
            soloAprobados3: corte.soloAprobados3
        },
        resumen: calcularResumenReporte(corte.corteOficial),
        radaresExamen: {
            matematica: calcularRadarIncisosPure('matematica', corte.corteOficial, examenes, alumnos),
            lengua: calcularRadarIncisosPure('lengua', corte.corteOficial, examenes, alumnos),
            dibujo: calcularRadarIncisosPure('dibujo', corte.corteOficial, examenes, alumnos)
        },
        distribuciones3Etapas,
        rankingContenidos: calcularRankingContenidosPure(corte.corteOficial, examenes, alumnos),
        participacionPresentismo: calcularParticipacionPresentismoPure(corte.corteSeguimiento, corte.corteEnsayo, corte.corteOficial),
        enunciadosCatalogo: obtenerCatalogoEnunciados(examenes, alumnos),
        enunciadosPorComision: calcularEnunciadosSeleccionadosPure(config?.enunciadosSeleccionados || [], corte.corteOficial, examenes, alumnos),
        comisiones3Etapas: calcularComisiones3EtapasPure(corte.corteSeguimiento, corte.corteEnsayo, corte.corteOficial),
        docentes3Etapas: calcularDocentes3EtapasPure(corte.corteSeguimiento, corte.corteEnsayo, corte.corteOficial, docentes),
        procedenciaTop90: calcularProcedenciaTopPure(corte.padronOficial, config?.procedencia || { limite: 90, topEscuelas: 20, soloAprobados3: true }),
        evolucionCursilloVsIngreso: calcularEvolucionPure(corte.corteSeguimiento, corte.corteEnsayo, corte.corteOficial, config?.evolucion || { topN: 15, soloAprobados3: true, modo: '1a3' })
    };
}
