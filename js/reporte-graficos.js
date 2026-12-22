// =================================================================
// reporte-graficos.js — Renderizado HD offscreen con Chart.js y SVG Venn
// =================================================================

const COLOR_TEXTO = '#000000';
const COLOR_GRILLA = 'rgba(0, 0, 0, 0.16)';
const COLOR_GRILLA_RADAR = 'rgba(0, 0, 0, 0.24)';

export const PALETA_REPORTE = {
    navy: '#00305d',
    verde: '#198754',
    matematica: { borde: '#ac1a21', fondo: 'rgba(172, 26, 33, 0.28)', solido: 'rgba(172, 26, 33, 0.82)' },
    lengua: { borde: '#1b396a', fondo: 'rgba(27, 57, 106, 0.28)', solido: 'rgba(27, 57, 106, 0.82)' },
    dibujo: { borde: '#495057', fondo: 'rgba(73, 80, 87, 0.28)', solido: 'rgba(73, 80, 87, 0.82)' },
    etapas: {
        seguimiento: { borde: '#495057', fondo: 'rgba(108, 117, 125, 0.22)', solido: 'rgba(108, 117, 125, 0.82)' },
        ensayo: { borde: '#1b396a', fondo: 'rgba(27, 57, 106, 0.22)', solido: 'rgba(27, 57, 106, 0.84)' },
        oficial: { borde: '#ac1a21', fondo: 'rgba(172, 26, 33, 0.22)', solido: 'rgba(172, 26, 33, 0.86)' }
    }
};

const pluginFondoBlanco = {
    id: 'fondoBlancoReporte',
    beforeDraw(chart) {
        const ctx = chart.ctx;
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, chart.width, chart.height);
        ctx.restore();
    }
};

function obtenerColorArea(areaKey) {
    return PALETA_REPORTE[areaKey] || PALETA_REPORTE.lengua;
}

function envolverEtiqueta(texto, maxLen = 28) {
    const limpio = String(texto ?? '').trim();
    if (limpio.length <= maxLen) return limpio;
    return limpio.slice(0, maxLen - 1) + '…';
}

function dividirEtiquetaLineas(texto, maxLinea = 16) {
    const palabras = String(texto ?? '').trim().split(/\s+/).filter(Boolean);
    if (palabras.length <= 1) return envolverEtiqueta(texto, maxLinea);

    const lineas = [];
    let actual = '';
    for (const p of palabras) {
        const candidato = actual ? `${actual} ${p}` : p;
        if (candidato.length <= maxLinea) {
            actual = candidato;
        } else {
            if (actual) lineas.push(actual);
            actual = p.length > maxLinea ? envolverEtiqueta(p, maxLinea) : p;
        }
    }
    if (actual) lineas.push(actual);

    if (lineas.length > 2) {
        return [lineas[0], envolverEtiqueta(lineas.slice(1).join(' '), maxLinea)];
    }
    return lineas.length === 1 ? lineas[0] : lineas;
}

/**
 * Renderiza cualquier configuración de Chart.js sobre un canvas offscreen a escala 2x
 * con animación desactivada, fondo blanco y tipografía base negra nítida.
 */
export function renderChartToDataUrl(config, width = 640, height = 360) {
    if (typeof document === 'undefined' || typeof Chart === 'undefined') {
        return null;
    }

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');

    const pluginsExtra = Array.isArray(config.plugins) ? config.plugins : [];
    const chartConfig = {
        ...config,
        options: {
            responsive: false,
            maintainAspectRatio: false,
            animation: false,
            devicePixelRatio: scale,
            color: COLOR_TEXTO,
            ...(config.options || {})
        },
        plugins: [pluginFondoBlanco, ...pluginsExtra]
    };

    const instancia = new Chart(ctx, chartConfig);
    instancia.update('none');
    const dataUrl = canvas.toDataURL('image/png');
    instancia.destroy();
    return dataUrl;
}

/**
 * Gráfico radar de incisos por área (Promedio vs Máximo posible) para la sección Exámenes.
 */
export function generarGraficoRadarIncisos(areaKey, datosRadar = {}, titulo = '') {
    const etiquetas = datosRadar?.etiquetas || [];
    const promedios = datosRadar?.promedios || [];
    const maximos = datosRadar?.maximos || [];
    const color = obtenerColorArea(areaKey);

    if (etiquetas.length === 0) return null;

    if (etiquetas.length < 3) {
        const esColumnaAngosta = areaKey === 'dibujo';
        const ancho = esColumnaAngosta ? 270 : 540;
        const alto = 470;
        return renderChartToDataUrl({
            type: 'bar',
            data: {
                labels: etiquetas.map(e => `Inc. ${e}`),
                datasets: [
                    { label: 'Promedio', data: promedios, backgroundColor: color.solido, borderRadius: 4 },
                    { label: 'Máximo', data: maximos, backgroundColor: 'rgba(108, 117, 125, 0.45)', borderRadius: 4 }
                ]
            },
            options: {
                plugins: {
                    title: {
                        display: Boolean(titulo),
                        text: titulo,
                        color: COLOR_TEXTO,
                        font: { size: esColumnaAngosta ? 20 : 23, weight: 'bold' },
                        padding: { top: 6, bottom: 10 }
                    },
                    legend: {
                        position: 'bottom',
                        labels: {
                            boxWidth: esColumnaAngosta ? 12 : 14,
                            color: COLOR_TEXTO,
                            font: { size: esColumnaAngosta ? 13 : 15, weight: 'bold' }
                        }
                    }
                },
                scales: {
                    x: { ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                    y: { beginAtZero: true, ticks: { color: COLOR_TEXTO, font: { size: 14, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
                }
            }
        }, ancho, alto);
    }

    const techo = Math.max(1, ...maximos, ...promedios);
    return renderChartToDataUrl({
        type: 'radar',
        data: {
            labels: etiquetas.map(e => `Inc. ${e}`),
            datasets: [
                {
                    label: 'Promedio alcanzado',
                    data: promedios,
                    borderColor: color.borde,
                    backgroundColor: color.fondo,
                    borderWidth: 2.5,
                    pointRadius: 4,
                    pointBackgroundColor: color.borde
                },
                {
                    label: 'Máximo teórico',
                    data: maximos,
                    borderColor: 'rgba(73, 80, 87, 0.85)',
                    backgroundColor: 'rgba(108, 117, 125, 0.08)',
                    borderDash: [4, 4],
                    borderWidth: 1.8,
                    pointRadius: 2.8,
                    pointBackgroundColor: '#495057'
                }
            ]
        },
        options: {
            layout: { padding: { top: 4, bottom: 4, left: 6, right: 6 } },
            plugins: {
                title: {
                    display: Boolean(titulo),
                    text: titulo,
                    color: COLOR_TEXTO,
                    font: { size: 23, weight: 'bold' },
                    padding: { top: 6, bottom: 10 }
                },
                legend: {
                    position: 'bottom',
                    labels: { boxWidth: 14, color: COLOR_TEXTO, font: { size: 15, weight: 'bold' }, padding: 12 }
                }
            },
            scales: {
                r: {
                    beginAtZero: true,
                    suggestedMax: techo,
                    grid: { color: COLOR_GRILLA_RADAR },
                    angleLines: { color: COLOR_GRILLA_RADAR },
                    pointLabels: { color: COLOR_TEXTO, font: { size: 20, weight: 'bold' }, padding: 6 },
                    ticks: {
                        color: COLOR_TEXTO,
                        backdropColor: 'rgba(255, 255, 255, 0.85)',
                        font: { size: 14, weight: 'bold' }
                    }
                }
            }
        }
    }, 540, 470);
}

/**
 * Histograma de distribución de notas de una etapa con techo Y compartido por materia.
 */
export function generarGraficoDistribucionEtapa(areaKey, etiquetas = [], frecuencias = [], maxY = 10, tituloEtapa = '') {
    const color = obtenerColorArea(areaKey);
    const techoY = Math.max(2, Math.ceil(maxY * 1.12));

    return renderChartToDataUrl({
        type: 'bar',
        data: {
            labels: etiquetas,
            datasets: [{
                label: 'Aspirantes',
                data: frecuencias,
                backgroundColor: color.solido,
                borderColor: color.borde,
                borderWidth: 1.2,
                borderRadius: 3
            }]
        },
        options: {
            plugins: {
                title: {
                    display: Boolean(tituloEtapa),
                    text: tituloEtapa,
                    color: COLOR_TEXTO,
                    font: { size: 23, weight: 'bold' },
                    padding: { top: 4, bottom: 8 }
                },
                legend: { display: false }
            },
            scales: {
                x: {
                    ticks: { color: COLOR_TEXTO, font: { size: 14, weight: 'bold' }, maxRotation: 45, minRotation: 45 },
                    grid: { color: COLOR_GRILLA }
                },
                y: {
                    beginAtZero: true,
                    suggestedMax: techoY,
                    ticks: { precision: 0, color: COLOR_TEXTO, font: { size: 14, weight: 'bold' } },
                    grid: { color: COLOR_GRILLA }
                }
            }
        }
    }, 480, 340);
}

/**
 * Gráfico de barras por comisión para un enunciado específico con línea horizontal de Media Global.
 */
export function generarGraficoEnunciadoComision(itemEnunciado) {
    const coms = itemEnunciado?.comisiones || [];
    const color = obtenerColorArea(itemEnunciado?.materia);
    const labels = coms.map(c => `Com. ${c.comision}`);
    const values = coms.map(c => c.promedio);
    const media = itemEnunciado?.mediaGlobal ?? 0;
    const maxP = Math.max(itemEnunciado?.puntajeMaximo || 10, media, ...values, 1);

    const pluginMediaGlobal = {
        id: 'lineaMediaGlobalEnunciado',
        afterDatasetsDraw(chart) {
            const { ctx, chartArea, scales } = chart;
            if (!chartArea || !scales?.y) return;
            const yPix = scales.y.getPixelForValue(media);
            ctx.save();
            ctx.strokeStyle = PALETA_REPORTE.navy;
            ctx.lineWidth = 2.2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(chartArea.left, yPix);
            ctx.lineTo(chartArea.right, yPix);
            ctx.stroke();

            ctx.setLineDash([]);
            const texto = `Media global: ${Number(media).toFixed(2)}`;
            ctx.font = 'bold 14px sans-serif';
            const wText = ctx.measureText(texto).width + 14;
            const xBox = Math.max(chartArea.left + 4, chartArea.right - wText - 4);
            const yBox = Math.max(chartArea.top + 2, yPix - 24);
            ctx.fillStyle = PALETA_REPORTE.navy;
            ctx.fillRect(xBox, yBox, wText, 21);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(texto, xBox + 7, yBox + 15);
            ctx.restore();
        }
    };

    return renderChartToDataUrl({
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label: `Promedio (${itemEnunciado?.materiaNombre || ''} - Inc. ${itemEnunciado?.inciso || ''})`,
                data: values,
                backgroundColor: color.solido,
                borderColor: color.borde,
                borderWidth: 1.2,
                borderRadius: 4
            }]
        },
        options: {
            plugins: {
                title: {
                    display: true,
                    text: `${itemEnunciado?.materiaNombre || ''} · Inciso ${itemEnunciado?.inciso || ''} (Máx: ${itemEnunciado?.puntajeMaximo || '-'})`,
                    color: COLOR_TEXTO,
                    font: { size: 24, weight: 'bold' },
                    padding: { top: 6, bottom: 12 }
                },
                legend: { display: false }
            },
            scales: {
                x: { ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                y: { beginAtZero: true, suggestedMax: maxP, ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
            }
        },
        plugins: [pluginMediaGlobal]
    }, 860, 400);
}

/**
 * Comparativo de rendimiento por comisión en las 3 etapas (barras agrupadas por área).
 */
export function generarGraficoComisiones3Etapas(areaKey, datosArea = {}) {
    const etiquetas = datosArea?.etiquetas || [];
    const titulo = `Rendimiento por Comisión (3 Etapas) — ${datosArea?.nombre || areaKey}`;

    return renderChartToDataUrl({
        type: 'bar',
        data: {
            labels: etiquetas,
            datasets: [
                {
                    label: '1º Seguimiento (E.S.)',
                    data: datosArea?.seguimiento || [],
                    backgroundColor: PALETA_REPORTE.etapas.seguimiento.solido,
                    borderRadius: 3
                },
                {
                    label: '2º Ensayo (E.E.)',
                    data: datosArea?.ensayo || [],
                    backgroundColor: PALETA_REPORTE.etapas.ensayo.solido,
                    borderRadius: 3
                },
                {
                    label: '3º Examen Ingreso',
                    data: datosArea?.oficial || [],
                    backgroundColor: PALETA_REPORTE.etapas.oficial.solido,
                    borderRadius: 3
                }
            ]
        },
        options: {
            plugins: {
                title: {
                    display: true,
                    text: titulo,
                    color: COLOR_TEXTO,
                    font: { size: 24, weight: 'bold' },
                    padding: { top: 6, bottom: 10 }
                },
                legend: { position: 'bottom', labels: { boxWidth: 14, color: COLOR_TEXTO, font: { size: 16, weight: 'bold' } } }
            },
            scales: {
                x: { ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                y: { beginAtZero: true, max: 10, ticks: { stepSize: 2, color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
            }
        }
    }, 860, 400);
}

/**
 * Radar individual de docentes para una etapa y área específica (escala fija 0–10).
 * Si hay menos de 3 docentes en el área, usa barras horizontales como respaldo legible.
 */
export function generarGraficoRadarDocentesEtapa(areaKey, docentes = [], valores = [], tituloEtapa = '') {
    const color = obtenerColorArea(areaKey);
    if (!docentes || docentes.length === 0) return null;

    if (docentes.length < 3) {
        return renderChartToDataUrl({
            type: 'bar',
            data: {
                labels: docentes.map(d => envolverEtiqueta(d, 20)),
                datasets: [{
                    label: 'Promedio',
                    data: valores,
                    backgroundColor: color.solido,
                    borderRadius: 4
                }]
            },
            options: {
                indexAxis: 'y',
                plugins: {
                    title: {
                        display: Boolean(tituloEtapa),
                        text: tituloEtapa,
                        color: COLOR_TEXTO,
                        font: { size: 23, weight: 'bold' },
                        padding: { top: 4, bottom: 8 }
                    },
                    legend: { display: false }
                },
                scales: {
                    x: { beginAtZero: true, max: 10, ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                    y: { ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
                }
            }
        }, 480, 430);
    }

    return renderChartToDataUrl({
        type: 'radar',
        data: {
            labels: docentes.map(d => dividirEtiquetaLineas(d, 13)),
            datasets: [{
                label: tituloEtapa || 'Promedio',
                data: valores,
                borderColor: color.borde,
                backgroundColor: color.fondo,
                borderWidth: 2.4,
                pointRadius: 3.5,
                pointBackgroundColor: color.borde
            }]
        },
        options: {
            layout: { padding: { top: 4, bottom: 4, left: 4, right: 4 } },
            plugins: {
                title: {
                    display: Boolean(tituloEtapa),
                    text: tituloEtapa,
                    color: COLOR_TEXTO,
                    font: { size: 24, weight: 'bold' },
                    padding: { top: 4, bottom: 8 }
                },
                legend: { display: false }
            },
            scales: {
                r: {
                    beginAtZero: true,
                    min: 0,
                    max: 10,
                    grid: { color: COLOR_GRILLA_RADAR },
                    angleLines: { color: COLOR_GRILLA_RADAR },
                    ticks: {
                        stepSize: 2,
                        color: COLOR_TEXTO,
                        backdropColor: 'rgba(255, 255, 255, 0.85)',
                        font: { size: 14, weight: 'bold' }
                    },
                    pointLabels: { color: COLOR_TEXTO, font: { size: 20, weight: 'bold' }, padding: 4 }
                }
            }
        }
    }, 480, 430);
}

/**
 * Modo opcional superpuesto para comparar las 3 etapas de docentes de un área en un solo radar.
 */
export function generarGraficoRadarDocentesSuperpuesto(areaKey, datosArea = {}) {
    const docentes = datosArea?.docentes || [];
    if (docentes.length === 0) return null;

    if (docentes.length < 3) {
        return renderChartToDataUrl({
            type: 'bar',
            data: {
                labels: docentes.map(d => envolverEtiqueta(d, 22)),
                datasets: [
                    { label: '1º Seguimiento', data: datosArea.seguimiento || [], backgroundColor: PALETA_REPORTE.etapas.seguimiento.solido },
                    { label: '2º Ensayo', data: datosArea.ensayo || [], backgroundColor: PALETA_REPORTE.etapas.ensayo.solido },
                    { label: '3º Ingreso', data: datosArea.oficial || [], backgroundColor: PALETA_REPORTE.etapas.oficial.solido }
                ]
            },
            options: {
                plugins: {
                    title: {
                        display: true,
                        text: `Docentes (3 Etapas) — ${datosArea?.nombre || areaKey}`,
                        color: COLOR_TEXTO,
                        font: { size: 24, weight: 'bold' },
                        padding: { top: 6, bottom: 10 }
                    },
                    legend: { position: 'bottom', labels: { boxWidth: 14, color: COLOR_TEXTO, font: { size: 16, weight: 'bold' } } }
                },
                scales: {
                    x: { ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                    y: { beginAtZero: true, max: 10, ticks: { color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
                }
            }
        }, 720, 520);
    }

    return renderChartToDataUrl({
        type: 'radar',
        data: {
            labels: docentes.map(d => dividirEtiquetaLineas(d, 16)),
            datasets: [
                {
                    label: '1º Seguimiento',
                    data: datosArea.seguimiento || [],
                    borderColor: PALETA_REPORTE.etapas.seguimiento.borde,
                    backgroundColor: 'rgba(108, 117, 125, 0.08)',
                    borderDash: [4, 3],
                    borderWidth: 2,
                    pointRadius: 3
                },
                {
                    label: '2º Ensayo',
                    data: datosArea.ensayo || [],
                    borderColor: PALETA_REPORTE.etapas.ensayo.borde,
                    backgroundColor: 'rgba(27, 57, 106, 0.10)',
                    borderWidth: 2.2,
                    pointRadius: 3.5
                },
                {
                    label: '3º Ingreso',
                    data: datosArea.oficial || [],
                    borderColor: PALETA_REPORTE.etapas.oficial.borde,
                    backgroundColor: 'rgba(172, 26, 33, 0.12)',
                    borderWidth: 2.5,
                    pointRadius: 4
                }
            ]
        },
        options: {
            layout: { padding: { top: 4, bottom: 4, left: 6, right: 6 } },
            plugins: {
                title: {
                    display: true,
                    text: `Docentes (3 Etapas Superpuestas) — ${datosArea?.nombre || areaKey}`,
                    color: COLOR_TEXTO,
                    font: { size: 24, weight: 'bold' },
                    padding: { top: 6, bottom: 10 }
                },
                legend: { position: 'bottom', labels: { boxWidth: 14, color: COLOR_TEXTO, font: { size: 16, weight: 'bold' } } }
            },
            scales: {
                r: {
                    beginAtZero: true,
                    min: 0,
                    max: 10,
                    grid: { color: COLOR_GRILLA_RADAR },
                    angleLines: { color: COLOR_GRILLA_RADAR },
                    ticks: {
                        stepSize: 2,
                        color: COLOR_TEXTO,
                        backdropColor: 'rgba(255, 255, 255, 0.85)',
                        font: { size: 14, weight: 'bold' }
                    },
                    pointLabels: { color: COLOR_TEXTO, font: { size: 20, weight: 'bold' }, padding: 6 }
                }
            }
        }
    }, 720, 520);
}

/**
 * Gráfico de barras horizontales apiladas para Procedencia Top 90 (Escuelas / Departamentos).
 */
export function generarGraficoProcedencia(top10 = [], titulo = '') {
    if (!top10 || top10.length === 0) return null;
    const labels = top10.map(g => envolverEtiqueta(g.nombre, 32));
    const dentro = top10.map(g => g.enCorte);
    const fuera = top10.map(g => g.fueraCorte);

    return renderChartToDataUrl({
        type: 'bar',
        data: {
            labels,
            datasets: [
                {
                    label: 'En corte (Top)',
                    data: dentro,
                    backgroundColor: '#198754',
                    borderRadius: 2
                },
                {
                    label: 'Resto inscriptos',
                    data: fuera,
                    backgroundColor: '#adb5bd',
                    borderRadius: 2
                }
            ]
        },
        options: {
            indexAxis: 'y',
            plugins: {
                title: { display: Boolean(titulo), text: titulo, color: COLOR_TEXTO, font: { size: 22, weight: 'bold' }, padding: { top: 6, bottom: 10 } },
                legend: { position: 'bottom', labels: { boxWidth: 14, color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } } }
            },
            scales: {
                x: { stacked: true, beginAtZero: true, ticks: { precision: 0, color: COLOR_TEXTO, font: { size: 14, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                y: { stacked: true, ticks: { color: COLOR_TEXTO, font: { size: 14, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
            }
        }
    }, 820, 420);
}

/**
 * Gráfico de curva de rendimiento longitudinal across 1º Seguimiento, 2º Ensayo y 3º Ingreso.
 */
export function generarGraficoCurvaEvolucion(curva = {}) {
    return renderChartToDataUrl({
        type: 'line',
        data: {
            labels: ['1º Eval. Seguimiento', '2º Ensayo Examen', '3º Examen Ingreso'],
            datasets: [
                {
                    label: 'Promedio General',
                    data: curva.promedio || [0, 0, 0],
                    borderColor: '#198754',
                    backgroundColor: 'rgba(25, 135, 84, 0.14)',
                    borderWidth: 3.2,
                    pointRadius: 5,
                    tension: 0.25,
                    fill: false
                },
                {
                    label: 'Matemática',
                    data: curva.matematica || [0, 0, 0],
                    borderColor: PALETA_REPORTE.matematica.borde,
                    borderWidth: 2.5,
                    pointRadius: 4.5,
                    tension: 0.25
                },
                {
                    label: 'Lengua',
                    data: curva.lengua || [0, 0, 0],
                    borderColor: PALETA_REPORTE.lengua.borde,
                    borderWidth: 2.5,
                    pointRadius: 4.5,
                    tension: 0.25
                },
                {
                    label: 'Dibujo',
                    data: curva.dibujo || [0, 0, 0],
                    borderColor: PALETA_REPORTE.dibujo.borde,
                    borderWidth: 2.5,
                    pointRadius: 4.5,
                    tension: 0.25
                }
            ]
        },
        options: {
            plugins: {
                title: {
                    display: true,
                    text: 'Curva de Rendimiento Académico (3 Etapas)',
                    color: COLOR_TEXTO,
                    font: { size: 24, weight: 'bold' },
                    padding: { top: 6, bottom: 10 }
                },
                legend: { position: 'bottom', labels: { boxWidth: 14, color: COLOR_TEXTO, font: { size: 16, weight: 'bold' } } }
            },
            scales: {
                x: { ticks: { color: COLOR_TEXTO, font: { size: 16, weight: 'bold' } }, grid: { color: COLOR_GRILLA } },
                y: { beginAtZero: true, max: 10, ticks: { stepSize: 1, color: COLOR_TEXTO, font: { size: 15, weight: 'bold' } }, grid: { color: COLOR_GRILLA } }
            }
        }
    }, 860, 400);
}

/**
 * Construye un SVG independiente (con estilos en línea) del Diagrama de Venn
 * para vista previa instantánea y rasterización nítida en el PDF.
 */
export function construirSvgVennReporte(venn = {}) {
    const v = {
        soloLengua: venn?.soloLengua ?? 0,
        soloMatematica: venn?.soloMatematica ?? 0,
        soloDibujo: venn?.soloDibujo ?? 0,
        lenguaYMatematica: venn?.lenguaYMatematica ?? 0,
        lenguaYDibujo: venn?.lenguaYDibujo ?? 0,
        matematicaYDibujo: venn?.matematicaYDibujo ?? 0,
        lasTres: venn?.lasTres ?? 0
    };

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 355" width="460" height="355" style="width:100%;max-width:440px;height:auto;font-family:Helvetica,Arial,sans-serif;user-select:none;">
        <rect x="0" y="0" width="460" height="355" fill="#ffffff"/>
        <text x="115" y="26" text-anchor="middle" font-size="16" font-weight="700" fill="#081e42">LENGUA</text>
        <text x="345" y="26" text-anchor="middle" font-size="16" font-weight="700" fill="#ac1a21">MATEMÁTICA</text>
        <text x="230" y="347" text-anchor="middle" font-size="16" font-weight="700" fill="#495057">DIBUJO</text>

        <circle cx="175" cy="138" r="98" fill="rgba(27, 57, 106, 0.24)" stroke="#081e42" stroke-width="2.5"/>
        <circle cx="285" cy="138" r="98" fill="rgba(172, 26, 33, 0.24)" stroke="#ac1a21" stroke-width="2.5"/>
        <circle cx="230" cy="230" r="98" fill="rgba(73, 80, 87, 0.24)" stroke="#495057" stroke-width="2.5"/>

        <text x="132" y="124" text-anchor="middle" font-size="18" font-weight="700" fill="#081e42">${v.soloLengua}</text>
        <text x="132" y="140" text-anchor="middle" font-size="9.5" font-weight="600" fill="#081e42" opacity="0.85">Solo Len.</text>

        <text x="328" y="124" text-anchor="middle" font-size="18" font-weight="700" fill="#8b1218">${v.soloMatematica}</text>
        <text x="328" y="140" text-anchor="middle" font-size="9.5" font-weight="600" fill="#8b1218" opacity="0.85">Solo Mat.</text>

        <text x="230" y="276" text-anchor="middle" font-size="18" font-weight="700" fill="#343a40">${v.soloDibujo}</text>
        <text x="230" y="292" text-anchor="middle" font-size="9.5" font-weight="600" fill="#343a40" opacity="0.85">Solo Dib.</text>

        <text x="230" y="106" text-anchor="middle" font-size="16" font-weight="700" fill="#2b1b42">${v.lenguaYMatematica}</text>
        <text x="230" y="120" text-anchor="middle" font-size="8.5" font-weight="600" fill="#2b1b42" opacity="0.85">Len + Mat</text>

        <text x="174" y="198" text-anchor="middle" font-size="16" font-weight="700" fill="#1b3047">${v.lenguaYDibujo}</text>
        <text x="174" y="212" text-anchor="middle" font-size="8.5" font-weight="600" fill="#1b3047" opacity="0.85">Len + Dib</text>

        <text x="286" y="198" text-anchor="middle" font-size="16" font-weight="700" fill="#5e2124">${v.matematicaYDibujo}</text>
        <text x="286" y="212" text-anchor="middle" font-size="8.5" font-weight="600" fill="#5e2124" opacity="0.85">Mat + Dib</text>

        <circle cx="230" cy="171" r="28" fill="rgba(255, 255, 255, 0.94)" stroke="#198754" stroke-width="2.5"/>
        <text x="230" y="174" text-anchor="middle" font-size="20" font-weight="800" fill="#198754">${v.lasTres}</text>
        <text x="230" y="188" text-anchor="middle" font-size="8.5" font-weight="700" fill="#146c43">3 áreas</text>
    </svg>`;
}

/**
 * Convierte el Diagrama de Venn SVG a un PNG DataURL a escala 2x para reutilizar en PDF.
 */
export async function generarImagenVennDataUrl(venn = {}) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof Image === 'undefined') {
        return null;
    }
    const svg = construirSvgVennReporte(venn);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    try {
        const img = await new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = reject;
            image.src = url;
        });

        const canvas = document.createElement('canvas');
        canvas.width = 920;
        canvas.height = 710;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
    } catch (_err) {
        return null;
    } finally {
        URL.revokeObjectURL(url);
    }
}
