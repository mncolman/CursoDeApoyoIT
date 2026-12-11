// =================================================================
// reporte-pdf.js — Exportador PDF Institucional A4 con Índice Clicable
// =================================================================
import { logoIT, logoUNT } from './assets.js';
import { generarImagenVennDataUrl } from './reporte-graficos.js';

const PAGE_W = 210;
const PAGE_H = 297;
const M_LEFT = 14;
const M_RIGHT = 14;
const W = PAGE_W - M_LEFT - M_RIGHT; // 182 mm
const Y_TOP = 24;
const Y_BOTTOM = 278;

const C_NAVY = [30, 58, 138];       // #1e3a8a
const C_NAVY_DARK = [15, 23, 42];   // #0f172a
const C_NAVY_MID = [30, 64, 175];   // #1e40af
const C_BLUE_BG = [239, 246, 255];  // #eff6ff
const C_BLUE_LINE = [191, 219, 254];// #bfdbfe
const C_SLATE = [71, 85, 105];      // #475569
const C_MUTED = [100, 116, 139];    // #64748b
const C_BORDER = [226, 232, 240];   // #e2e8f0
const C_BG_LIGHT = [248, 250, 252]; // #f8fafc
const C_GREEN = [21, 128, 61];      // #15803d
const C_RED = [185, 28, 28];        // #b91c1c
const C_WHITE = [255, 255, 255];

/**
 * Normaliza caracteres Unicode que Helvetica estándar (WinAnsi) no soporta,
 * evitando glifos corruptos en textos, tablas y observaciones.
 */
export function sanitizarTextoPDF(texto) {
    if (texto === null || texto === undefined) return '';
    return String(texto)
        .replace(/\r\n?/g, '\n')
        .replace(/→/g, '->')
        .replace(/←/g, '<-')
        .replace(/↔/g, '<->')
        .replace(/⇒/g, '=>')
        .replace(/≥/g, '>=')
        .replace(/≤/g, '<=')
        .replace(/≠/g, '!=')
        .replace(/≈/g, '~')
        .replace(/[•●◦▪▫]/g, '-')
        .replace(/[–—]/g, '-')
        .replace(/…/g, '...')
        .replace(/[“”«»]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/[^\u0009\u000A\u000D\u0020-\u00FF]/g, '');
}

function fmtNum(val, dec = 2) {
    const n = Number(val);
    return Number.isFinite(n) ? n.toFixed(dec) : '-';
}

function fmtInt(val) {
    const n = Number(val);
    return Number.isFinite(n) ? String(Math.round(n)) : '0';
}

function fmtPct(val, dec = 1) {
    const n = Number(val);
    return Number.isFinite(n) ? `${n.toFixed(dec)}%` : '-';
}

function esImagenDataUrl(url) {
    return typeof url === 'string' && url.startsWith('data:image');
}

function truncarTexto(texto, maxChars = 65) {
    const limpio = sanitizarTextoPDF(texto).replace(/\s+/g, ' ').trim();
    if (limpio.length <= maxChars) return limpio;
    return `${limpio.slice(0, maxChars - 3).trimEnd()}...`;
}

/**
 * Parsea un texto con soporte simple de negritas (**texto**) en segmentos sin dejar
 * asteriscos sueltos al renderizar líneas envueltas.
 */
function parsearSegmentosNegrita(linea) {
    const tokens = sanitizarTextoPDF(linea).split(/(\*\*[^*\n]+\*\*)/g);
    const palabras = [];
    for (const tok of tokens) {
        if (!tok) continue;
        const esBold = tok.startsWith('**') && tok.endsWith('**') && tok.length > 4;
        const contenido = esBold ? tok.slice(2, -2) : tok.replace(/\*\*/g, '');
        const partes = contenido.split(/(\s+)/);
        for (const parte of partes) {
            if (!parte) continue;
            palabras.push({ text: parte, bold: esBold });
        }
    }
    return palabras;
}

function envolverLineaSegmentada(pdf, linea, maxWidth, fontSize) {
    const esVinieta = /^\s*-\s+/.test(linea);
    const textoTrabajo = esVinieta ? linea.replace(/^\s*-\s+/, '') : linea;
    const palabras = parsearSegmentosNegrita(textoTrabajo);
    const anchoDisponible = esVinieta ? Math.max(20, maxWidth - 4.5) : maxWidth;

    const lineas = [];
    let actual = [];
    let anchoActual = 0;

    pdf.setFontSize(fontSize);

    for (const pal of palabras) {
        pdf.setFont('helvetica', pal.bold ? 'bold' : 'normal');
        const wPal = pdf.getTextWidth(pal.text);

        if (/^\s+$/.test(pal.text) && actual.length === 0) {
            continue;
        }

        if (actual.length > 0 && anchoActual + wPal > anchoDisponible && !/^\s+$/.test(pal.text)) {
            while (actual.length > 0 && /^\s+$/.test(actual[actual.length - 1].text)) {
                actual.pop();
            }
            lineas.push({
                esVinieta: esVinieta && lineas.length === 0,
                indentMm: esVinieta ? 4.5 : 0,
                segmentos: actual
            });
            actual = [{ ...pal }];
            anchoActual = wPal;
        } else {
            actual.push(pal);
            anchoActual += wPal;
        }
    }

    while (actual.length > 0 && /^\s+$/.test(actual[actual.length - 1].text)) {
        actual.pop();
    }

    if (actual.length > 0 || lineas.length === 0) {
        lineas.push({
            esVinieta: esVinieta && lineas.length === 0,
            indentMm: esVinieta ? 4.5 : 0,
            segmentos: actual
        });
    }

    return lineas;
}

function normalizarEtapasPresentismo(porEtapa) {
    if (Array.isArray(porEtapa) && porEtapa.length > 0 && (porEtapa[0].es || porEtapa[0].ee || porEtapa[0].of)) {
        return {
            multietapa: true,
            filas: porEtapa.map((it) => ({
                nombre: it.nombre || it.clave || '-',
                es: it.es || { presentes: 0, ausentes: 0, porcentaje: 0, delta: null },
                ee: it.ee || { presentes: 0, ausentes: 0, porcentaje: 0, delta: null },
                of: it.of || { presentes: 0, ausentes: 0, porcentaje: 0, delta: null }
            }))
        };
    }

    const etiquetasFallback = {
        es: '1° Etapa - Seguimiento',
        ee: '2° Etapa - Ensayo',
        of: '3° Etapa - Examen Oficial'
    };

    if (Array.isArray(porEtapa)) {
        return {
            multietapa: false,
            filas: porEtapa.map((it, idx) => ({
                nombre: it.nombre || etiquetasFallback[it.clave] || `Etapa ${idx + 1}`,
                presentes: it.presentes ?? 0,
                ausentes: it.ausentes ?? 0,
                porcentaje: it.porcentaje ?? 0,
                delta: it.delta ?? null
            }))
        };
    }

    if (porEtapa && typeof porEtapa === 'object') {
        return {
            multietapa: false,
            filas: ['es', 'ee', 'of']
                .filter((k) => porEtapa[k])
                .map((k) => {
                    const it = porEtapa[k];
                    return {
                        nombre: it.nombre || etiquetasFallback[k],
                        presentes: it.presentes ?? 0,
                        ausentes: it.ausentes ?? 0,
                        porcentaje: it.porcentaje ?? 0,
                        delta: it.delta ?? null
                    };
                })
        };
    }

    return { multietapa: false, filas: [] };
}

/**
 * Genera y descarga el PDF institucional A4 completo a partir del estado vivo del reporte.
 */
export async function generarReporteFinalPDF(estadoReporte, opciones = {}) {
    const onProgress = typeof opciones.onProgress === 'function' ? opciones.onProgress : () => {};
    const JsPDFCtor = opciones.jsPDFClass
        || (typeof window !== 'undefined' ? (window.jspdf?.jsPDF || window.jsPDF) : null);

    if (!JsPDFCtor) {
        throw new Error('No se encontró la librería jsPDF cargada en el navegador.');
    }

    const { config = {}, datos = {}, observaciones = {}, imagenesCache = {} } = estadoReporte || {};
    const secciones = config.secciones || {};
    const meta = datos.meta || {};

    onProgress(5, 'Preparando gráficos vectoriales y portada...');

    let vennPng = imagenesCache.vennPng || null;
    if (secciones.resumen !== false && !esImagenDataUrl(vennPng) && datos.resumen?.venn?.general) {
        try {
            vennPng = await generarImagenVennDataUrl(datos.resumen.venn.general);
        } catch (err) {
            console.warn('No se pudo renderizar diagrama de Venn para PDF:', err);
        }
    }

    const pdf = new JsPDFCtor({ orientation: 'p', unit: 'mm', format: 'a4' });
    pdf.setProperties?.({
        title: sanitizarTextoPDF(config.titulo || 'Informe Final del Cursillo de Ingreso'),
        subject: sanitizarTextoPDF(meta.etiquetaCorte || 'Análisis Académico'),
        author: 'Instituto Técnico - Universidad Nacional de Tucumán',
        creator: 'Sistema de Métricas CursoDeApoyoIT'
    });

    const estadoPDF = { y: Y_TOP };
    let numSeccion = 0;
    const registroIndice = [];

    const agregarPagina = (resetY = Y_TOP) => {
        pdf.addPage();
        estadoPDF.y = resetY;
    };

    const asegurarEspacio = (altoNecesario) => {
        if (estadoPDF.y + altoNecesario > Y_BOTTOM) {
            agregarPagina(Y_TOP);
            return true;
        }
        return false;
    };

    const iniciarSeccion = (titulo, subtitulo = '') => {
        numSeccion += 1;
        const tituloNumerado = sanitizarTextoPDF(`${numSeccion}. ${titulo}`);
        asegurarEspacio(subtitulo ? 54 : 48);

        const paginaActual = pdf.getNumberOfPages();
        const yDestino = estadoPDF.y;
        registroIndice.push({
            numero: numSeccion,
            titulo: tituloNumerado,
            pagina: paginaActual,
            y: yDestino
        });
        pdf.outline?.add?.(null, tituloNumerado, { pageNumber: paginaActual });

        // Barra vertical de acento institucional + título
        pdf.setFillColor(...C_BLUE_BG);
        pdf.roundedRect(M_LEFT, estadoPDF.y, W, subtitulo ? 14 : 10, 1.5, 1.5, 'F');
        pdf.setFillColor(...C_NAVY);
        pdf.rect(M_LEFT, estadoPDF.y, 2.5, subtitulo ? 14 : 10, 'F');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12.5);
        pdf.setTextColor(...C_NAVY_DARK);
        pdf.text(tituloNumerado, M_LEFT + 5.5, estadoPDF.y + 6.5);

        if (subtitulo) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.5);
            pdf.setTextColor(...C_SLATE);
            pdf.text(sanitizarTextoPDF(subtitulo), M_LEFT + 5.5, estadoPDF.y + 11.5);
            estadoPDF.y += 18;
        } else {
            estadoPDF.y += 14;
        }
    };

    const dibujarSubtitulo = (texto, extra = '') => {
        asegurarEspacio(16);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10.2);
        pdf.setTextColor(...C_NAVY_MID);
        pdf.text(sanitizarTextoPDF(texto), M_LEFT, estadoPDF.y + 4);

        if (extra) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.2);
            pdf.setTextColor(...C_MUTED);
            pdf.text(sanitizarTextoPDF(extra), M_LEFT + W, estadoPDF.y + 4, { align: 'right' });
        }

        pdf.setDrawColor(...C_BLUE_LINE);
        pdf.setLineWidth(0.35);
        pdf.line(M_LEFT, estadoPDF.y + 6, M_LEFT + W, estadoPDF.y + 6);
        estadoPDF.y += 9.5;
    };

    const dibujarObservacionPDF = (claveObs, etiqueta = 'Análisis y Observaciones') => {
        const bruto = observaciones?.[claveObs];
        if (!bruto || !String(bruto).trim()) return;

        const fontSize = 9;
        const lineH = 4.4;
        const padX = 5;
        const maxTextoW = W - padX * 2 - 2;
        const parrafos = sanitizarTextoPDF(String(bruto).trim()).split('\n');

        const lineasRender = [];
        for (const p of parrafos) {
            if (!p.trim()) {
                lineasRender.push({ vacia: true });
            } else {
                lineasRender.push(...envolverLineaSegmentada(pdf, p, maxTextoW, fontSize));
            }
        }

        if (lineasRender.length === 0) return;

        // Dividir en bloques si la observación cruza un salto de página
        let idx = 0;
        let primerBloque = true;

        while (idx < lineasRender.length) {
            const headerH = primerBloque ? 7 : 4;
            const minEspacio = headerH + lineH + 6;
            asegurarEspacio(minEspacio);

            const disponibleH = Y_BOTTOM - estadoPDF.y - headerH - 4;
            const maxLineas = Math.max(1, Math.floor(disponibleH / lineH));
            const trozo = lineasRender.slice(idx, idx + maxLineas);
            const boxH = headerH + trozo.length * lineH + 3.5;

            pdf.setFillColor(...C_BLUE_BG);
            pdf.setDrawColor(...C_BLUE_LINE);
            pdf.setLineWidth(0.3);
            pdf.roundedRect(M_LEFT, estadoPDF.y, W, boxH, 1.5, 1.5, 'FD');

            pdf.setFillColor(...C_NAVY);
            pdf.rect(M_LEFT, estadoPDF.y, 1.8, boxH, 'F');

            let cursorY = estadoPDF.y + 4.8;
            if (primerBloque) {
                pdf.setFont('helvetica', 'bold');
                pdf.setFontSize(8.2);
                pdf.setTextColor(...C_NAVY);
                pdf.text(sanitizarTextoPDF(etiqueta.toUpperCase()), M_LEFT + padX, cursorY);
                cursorY += 5.2;
            } else {
                cursorY += 0.5;
            }

            pdf.setFontSize(fontSize);
            pdf.setTextColor(...C_NAVY_DARK);

            for (const ln of trozo) {
                if (ln.vacia) {
                    cursorY += lineH;
                    continue;
                }
                let cursorX = M_LEFT + padX + (ln.indentMm || 0);
                if (ln.esVinieta) {
                    pdf.setFont('helvetica', 'bold');
                    pdf.text('-', M_LEFT + padX + 1, cursorY);
                }
                for (const seg of ln.segmentos) {
                    pdf.setFont('helvetica', seg.bold ? 'bold' : 'normal');
                    pdf.text(seg.text, cursorX, cursorY);
                    cursorX += pdf.getTextWidth(seg.text);
                }
                cursorY += lineH;
            }

            estadoPDF.y += boxH + 4;
            idx += trozo.length;
            primerBloque = false;
            if (idx < lineasRender.length) {
                agregarPagina(Y_TOP);
            }
        }
    };

    const dibujarTarjetasKPI = (tarjetas) => {
        if (!Array.isArray(tarjetas) || tarjetas.length === 0) return;
        const gap = 3;
        const count = tarjetas.length;
        const cardW = (W - gap * (count - 1)) / count;
        const cardH = 19;
        asegurarEspacio(cardH + 4);

        tarjetas.forEach((card, i) => {
            const x = M_LEFT + i * (cardW + gap);
            pdf.setFillColor(...C_WHITE);
            pdf.setDrawColor(...C_BORDER);
            pdf.setLineWidth(0.3);
            pdf.roundedRect(x, estadoPDF.y, cardW, cardH, 1.5, 1.5, 'FD');

            const acento = card.color || C_NAVY;
            pdf.setFillColor(...acento);
            pdf.rect(x, estadoPDF.y, cardW, 1.4, 'F');

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(7.2);
            pdf.setTextColor(...C_MUTED);
            pdf.text(sanitizarTextoPDF(card.label || '').toUpperCase(), x + 2.5, estadoPDF.y + 5.5);

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(12);
            pdf.setTextColor(...C_NAVY_DARK);
            pdf.text(sanitizarTextoPDF(String(card.value ?? '-')), x + 2.5, estadoPDF.y + 12.2);

            if (card.sub) {
                pdf.setFont('helvetica', 'normal');
                pdf.setFontSize(6.8);
                pdf.setTextColor(...C_SLATE);
                pdf.text(truncarTexto(card.sub, 26), x + 2.5, estadoPDF.y + 16.5);
            }
        });

        estadoPDF.y += cardH + 5;
    };

    const dibujarImagenCentrada = (dataUrl, anchoPx, altoPx, opts = {}) => {
        const { maxWidthMm = W, maxHeightMm = 105, caption = '' } = opts;
        if (!esImagenDataUrl(dataUrl)) return;

        let wImg = maxWidthMm;
        let hImg = (wImg * altoPx) / anchoPx;
        if (hImg > maxHeightMm) {
            hImg = maxHeightMm;
            wImg = (hImg * anchoPx) / altoPx;
        }

        const totalH = hImg + (caption ? 7 : 3);
        asegurarEspacio(totalH + 2);

        const xBox = M_LEFT + (W - wImg) / 2;
        pdf.setFillColor(...C_WHITE);
        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.25);
        pdf.roundedRect(xBox - 1.5, estadoPDF.y, wImg + 3, hImg + 2.5, 1.2, 1.2, 'FD');

        pdf.addImage(dataUrl, 'PNG', xBox, estadoPDF.y + 1.25, wImg, hImg, undefined, 'FAST');
        estadoPDF.y += hImg + 3.5;

        if (caption) {
            pdf.setFont('helvetica', 'italic');
            pdf.setFontSize(7.8);
            pdf.setTextColor(...C_MUTED);
            pdf.text(sanitizarTextoPDF(caption), PAGE_W / 2, estadoPDF.y + 2, { align: 'center' });
            estadoPDF.y += 5;
        }
    };

    const dibujarFilaTresImagenes = (items, opts = {}) => {
        const { maxHeightMm = 52 } = opts;
        const validos = (items || []).filter((it) => esImagenDataUrl(it.dataUrl));
        if (validos.length === 0) return;

        const gap = 3;
        const colW = (W - gap * 2) / 3;
        const primero = validos[0];
        const ratio = primero.altoPx / primero.anchoPx;
        const colH = Math.min(maxHeightMm, (colW - 2) * ratio);
        const totalH = colH + 11;

        asegurarEspacio(totalH);

        items.slice(0, 3).forEach((it, idx) => {
            const x = M_LEFT + idx * (colW + gap);
            pdf.setFillColor(...C_BG_LIGHT);
            pdf.setDrawColor(...C_BORDER);
            pdf.setLineWidth(0.25);
            pdf.roundedRect(x, estadoPDF.y, colW, colH + 8.5, 1.2, 1.2, 'FD');

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(7.6);
            pdf.setTextColor(...C_NAVY);
            pdf.text(sanitizarTextoPDF(it.titulo || ''), x + colW / 2, estadoPDF.y + 4.5, { align: 'center' });

            if (esImagenDataUrl(it.dataUrl)) {
                let wDraw = colW - 2;
                let hDraw = (wDraw * it.altoPx) / it.anchoPx;
                if (hDraw > colH) {
                    hDraw = colH;
                    wDraw = (hDraw * it.anchoPx) / it.altoPx;
                }
                const xDraw = x + (colW - wDraw) / 2;
                pdf.addImage(it.dataUrl, 'PNG', xDraw, estadoPDF.y + 6.5, wDraw, hDraw, undefined, 'FAST');
            }
        });

        estadoPDF.y += totalH + 3;
    };

    const dibujarTablaAuto = (head, body, extraOpts = {}) => {
        if (!Array.isArray(body) || body.length === 0) return;
        asegurarEspacio(24);

        const cleanHead = head.map((row) => row.map((c) => sanitizarTextoPDF(c)));
        const cleanBody = body.map((row) => row.map((c) => sanitizarTextoPDF(c)));

        const baseOpts = {
            startY: estadoPDF.y,
            margin: { left: M_LEFT, right: M_RIGHT, top: Y_TOP, bottom: 20 },
            theme: 'grid',
            headStyles: {
                fillColor: C_NAVY,
                textColor: C_WHITE,
                fontStyle: 'bold',
                fontSize: 7.8,
                halign: 'center',
                valign: 'middle',
                cellPadding: 2
            },
            bodyStyles: {
                fontSize: 7.5,
                textColor: C_NAVY_DARK,
                cellPadding: 1.8,
                valign: 'middle'
            },
            alternateRowStyles: {
                fillColor: C_BG_LIGHT
            },
            tableLineColor: C_BORDER,
            tableLineWidth: 0.2,
            head: cleanHead,
            body: cleanBody
        };

        const merged = {
            ...baseOpts,
            ...extraOpts,
            headStyles: { ...baseOpts.headStyles, ...(extraOpts.headStyles || {}) },
            bodyStyles: { ...baseOpts.bodyStyles, ...(extraOpts.bodyStyles || {}) }
        };

        if (typeof pdf.autoTable === 'function') {
            pdf.autoTable(merged);
            estadoPDF.y = (pdf.lastAutoTable?.finalY ?? estadoPDF.y + 18) + 5;
        }
    };

    // =========================================================================
    // PÁGINA 1: PORTADA INSTITUCIONAL
    // =========================================================================
    if (config.incluirPortada !== false) {
        // Banda superior institucional
        pdf.setFillColor(...C_NAVY);
        pdf.rect(0, 0, PAGE_W, 42, 'F');
        pdf.setFillColor(37, 99, 235);
        pdf.rect(0, 42, PAGE_W, 2.5, 'F');

        // Logos sobre banda blanca / tarjeta superior
        pdf.setFillColor(...C_WHITE);
        pdf.roundedRect(M_LEFT, 10, W, 38, 2.5, 2.5, 'F');
        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.3);
        pdf.roundedRect(M_LEFT, 10, W, 38, 2.5, 2.5, 'S');

        if (esImagenDataUrl(logoIT)) {
            pdf.addImage(logoIT, 'PNG', M_LEFT + 6, 15, 24, 24, undefined, 'FAST');
        }
        if (esImagenDataUrl(logoUNT)) {
            pdf.addImage(logoUNT, 'PNG', M_LEFT + W - 30, 15, 24, 24, undefined, 'FAST');
        }

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10.5);
        pdf.setTextColor(...C_NAVY);
        pdf.text('UNIVERSIDAD NACIONAL DE TUCUMAN', PAGE_W / 2, 23, { align: 'center' });

        pdf.setFontSize(13);
        pdf.setTextColor(...C_NAVY_DARK);
        pdf.text('INSTITUTO TECNICO', PAGE_W / 2, 30.5, { align: 'center' });

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.8);
        pdf.setTextColor(...C_SLATE);
        pdf.text('Cursillo de Nivelación e Ingreso - Secretaría Académica', PAGE_W / 2, 38, { align: 'center' });

        // Bloque central del título
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.5);
        pdf.setTextColor(...C_NAVY_MID);
        pdf.text('INFORME ACADÉMICO DE EVALUACIÓN', PAGE_W / 2, 82, { align: 'center' });

        pdf.setFontSize(22);
        pdf.setTextColor(...C_NAVY_DARK);
        const tituloPortada = pdf.splitTextToSize(
            sanitizarTextoPDF(config.titulo || 'Informe Final del Cursillo de Ingreso'),
            W - 14
        );
        pdf.text(tituloPortada, PAGE_W / 2, 96, { align: 'center' });

        const yPostTitulo = 96 + tituloPortada.length * 9.5;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(12);
        pdf.setTextColor(...C_SLATE);
        const subPortada = pdf.splitTextToSize(
            sanitizarTextoPDF(config.subtitulo || 'Instituto Técnico - Universidad Nacional de Tucumán'),
            W - 18
        );
        pdf.text(subPortada, PAGE_W / 2, yPostTitulo + 4, { align: 'center' });

        // Tarjeta resumen de cohorte y metadata
        const yMetaBox = 148;
        pdf.setFillColor(...C_BLUE_BG);
        pdf.setDrawColor(...C_BLUE_LINE);
        pdf.setLineWidth(0.4);
        pdf.roundedRect(M_LEFT + 6, yMetaBox, W - 12, 68, 2.5, 2.5, 'FD');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.5);
        pdf.setTextColor(...C_NAVY);
        pdf.text('PARÁMETROS DEL ANÁLISIS Y COHORTE', PAGE_W / 2, yMetaBox + 10, { align: 'center' });

        const detallesPortada = [
            ['Cohorte Analizada', meta.etiquetaCorte || 'Padrón Completo'],
            ['Población del Corte', `${fmtInt(meta.cantidadCorte)} de ${fmtInt(meta.totalPadron)} postulantes`],
            ['Comisión Filtrada', meta.comision && String(meta.comision).toLowerCase() !== 'todas' ? meta.comision : 'Todas las Comisiones'],
            ['Promedio General (Oficial)', fmtNum(datos.resumen?.promedioGeneral, 2)],
            ['Criterio Top / Procedencia', `Top ${meta.soloAprobados3 !== false ? 'Aprobados en 3 áreas' : 'General por Promedio'}`],
            ['Fecha de Emisión', meta.fechaGeneracion || new Date().toLocaleDateString('es-AR')]
        ];

        detallesPortada.forEach(([k, v], idx) => {
            const ry = yMetaBox + 20 + idx * 7.8;
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8.8);
            pdf.setTextColor(...C_SLATE);
            pdf.text(sanitizarTextoPDF(`${k}:`), M_LEFT + 14, ry);

            pdf.setFont('helvetica', 'normal');
            pdf.setTextColor(...C_NAVY_DARK);
            pdf.text(truncarTexto(v, 54), M_LEFT + 72, ry);
        });

        // Pie de portada
        pdf.setDrawColor(...C_BORDER);
        pdf.line(M_LEFT, 265, M_LEFT + W, 265);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.2);
        pdf.setTextColor(...C_MUTED);
        pdf.text(
            'Documento generado desde el Módulo de Métricas del Cursillo de Ingreso (IT - UNT)',
            PAGE_W / 2,
            273,
            { align: 'center' }
        );
    }

    // =========================================================================
    // PÁGINA RESERVADA DE ÍNDICE CLICABLE
    // =========================================================================
    let paginaIndice = null;
    if (config.incluirIndice !== false) {
        if (config.incluirPortada !== false) {
            agregarPagina(Y_TOP);
        }
        paginaIndice = pdf.getNumberOfPages();
        agregarPagina(Y_TOP);
    } else if (config.incluirPortada !== false) {
        agregarPagina(Y_TOP);
    }

    // Introducción opcional antes de la Sección 1
    if (observaciones?.obs_introduccion && String(observaciones.obs_introduccion).trim()) {
        dibujarObservacionPDF('obs_introduccion', 'Introducción y Contexto del Informe');
    }

    // =========================================================================
    // 1. RESUMEN EJECUTIVO Y APROBACIÓN POR ÁREA
    // =========================================================================
    if (secciones.resumen !== false && datos.resumen) {
        onProgress(15, 'Maquetando Resumen Ejecutivo e Intersección por Área...');
        const r = datos.resumen;
        iniciarSeccion(
            'Resumen Ejecutivo y Aprobación por Área',
            `Cohorte: ${meta.etiquetaCorte || ''} (${fmtInt(meta.cantidadCorte)} postulantes)`
        );

        dibujarTarjetasKPI([
            { label: 'Inscriptos Base', value: fmtInt(r.inscriptos), sub: 'En cohorte' },
            { label: 'Evaluados (OF)', value: fmtInt(r.rindieron), sub: 'Rindieron al menos 1' },
            { label: 'Ausentes Totales', value: fmtInt(r.ausentesTotales), sub: 'Sin nota oficial', color: C_RED },
            { label: 'Promedio Gral.', value: fmtNum(r.promedioGeneral, 2), sub: `Máx: ${fmtNum(r.maxGeneral, 2)}`, color: C_GREEN }
        ]);

        const areas = ['matematica', 'lengua', 'dibujo'].map((k) => r.porArea?.[k]).filter(Boolean);
        dibujarTablaAuto(
            [['Área Curricular', 'Presentes', 'Ausentes', 'Promedio', 'Máxima', 'Aprob. (>=6)', 'Desaprob.', '% Aprob.']],
            areas.map((a) => [
                a.nombre,
                fmtInt(a.presentes),
                fmtInt(a.ausentes),
                fmtNum(a.promedio, 2),
                fmtNum(a.max, 2),
                fmtInt(a.aprobados),
                fmtInt(a.desaprobados),
                fmtPct(a.pctAprobacion, 1)
            ]),
            {
                columnStyles: {
                    0: { fontStyle: 'bold', halign: 'left' },
                    1: { halign: 'center' },
                    2: { halign: 'center' },
                    3: { halign: 'center', fontStyle: 'bold' },
                    4: { halign: 'center' },
                    5: { halign: 'center' },
                    6: { halign: 'center' },
                    7: { halign: 'center', fontStyle: 'bold' }
                }
            }
        );

        if (esImagenDataUrl(vennPng)) {
            dibujarSubtitulo('Intersección de Aprobados por Área (Examen Oficial)');
            dibujarImagenCentrada(vennPng, 920, 710, {
                maxWidthMm: 148,
                maxHeightMm: 100,
                caption: 'Diagrama de Venn: Distribución conjunta de aprobación (>= 6,00) entre Matemática, Lengua y Dibujo.'
            });
        }

        const vg = r.venn?.general || {};
        const vv = r.venn?.varones || {};
        const vm = r.venn?.mujeres || {};
        const filasVenn = [
            ['Aprobó las 3 Áreas (Ingreso Pleno)', vg.lasTres, vv.lasTres, vm.lasTres],
            ['Matemática y Lengua', vg.lenguaYMatematica, vv.lenguaYMatematica, vm.lenguaYMatematica],
            ['Matemática y Dibujo', vg.matematicaYDibujo, vv.matematicaYDibujo, vm.matematicaYDibujo],
            ['Lengua y Dibujo', vg.lenguaYDibujo, vv.lenguaYDibujo, vm.lenguaYDibujo],
            ['Solo Matemática', vg.soloMatematica, vv.soloMatematica, vm.soloMatematica],
            ['Solo Lengua', vg.soloLengua, vv.soloLengua, vm.soloLengua],
            ['Solo Dibujo', vg.soloDibujo, vv.soloDibujo, vm.soloDibujo],
            ['Ninguna Área Aprobada', vg.ninguna, vv.ninguna, vm.ninguna]
        ];

        dibujarTablaAuto(
            [['Combinación de Áreas', 'Total Cohorte', 'Varones', 'Mujeres']],
            filasVenn.map(([lbl, tg, tv, tm]) => [lbl, fmtInt(tg), fmtInt(tv), fmtInt(tm)]),
            {
                columnStyles: {
                    0: { fontStyle: 'bold', halign: 'left' },
                    1: { halign: 'center', fontStyle: 'bold' },
                    2: { halign: 'center' },
                    3: { halign: 'center' }
                }
            }
        );

        dibujarObservacionPDF('obs_resumen', 'Observación — Resumen Ejecutivo');
    }

    // =========================================================================
    // 2. DESEMPEÑO POR EJES TEMÁTICOS (RADARES DE EXAMEN OFICIAL)
    // =========================================================================
    if (secciones.radares !== false) {
        onProgress(24, 'Agregando Radares por Ejes Temáticos...');
        iniciarSeccion(
            'Desempeño por Ejes Temáticos — Exámenes Oficiales',
            'Comparativa porcentual de logros alcanzados por eje evaluado en la 3° Etapa (OF)'
        );

        dibujarFilaTresImagenes(
            [
                { titulo: 'Matemática (Examen Oficial)', dataUrl: imagenesCache.radares?.matematica, anchoPx: 520, altoPx: 410 },
                { titulo: 'Lengua (Examen Oficial)', dataUrl: imagenesCache.radares?.lengua, anchoPx: 520, altoPx: 410 },
                { titulo: 'Dibujo Técnico (Examen Oficial)', dataUrl: imagenesCache.radares?.dibujo, anchoPx: 520, altoPx: 410 }
            ],
            { maxHeightMm: 62 }
        );

        dibujarObservacionPDF('obs_radares', 'Observación — Radares Temáticos');
    }

    // =========================================================================
    // 3. DISTRIBUCIÓN Y CALIFICACIONES (1° ETAPA | 2° ETAPA | EXAMEN OFICIAL)
    // =========================================================================
    if (secciones.distribucion !== false && datos.distribuciones3Etapas) {
        onProgress(34, 'Renderizando Distribución de Notas por 3 Etapas...');
        iniciarSeccion(
            'Distribución y Calificaciones por Etapa (1° vs 2° vs 3°)',
            'Evolución de la distribución de notas entre Seguimiento, Ensayo y Examen de Ingreso'
        );

        const ordenAreas = [
            { key: 'matematica', nombre: 'Matemática', obs: 'obs_dist_matematica' },
            { key: 'lengua', nombre: 'Lengua', obs: 'obs_dist_lengua' },
            { key: 'dibujo', nombre: 'Dibujo Técnico', obs: 'obs_dist_dibujo' }
        ];

        ordenAreas.forEach((ar) => {
            const distCache = imagenesCache.distribuciones?.[ar.key] || {};
            const distData = datos.distribuciones3Etapas[ar.key];
            dibujarSubtitulo(`Área: ${distData?.nombre || ar.nombre}`, '1° Etapa | 2° Etapa | Examen Oficial');

            dibujarFilaTresImagenes(
                [
                    { titulo: '1° Etapa (Seguimiento)', dataUrl: distCache.es, anchoPx: 460, altoPx: 310 },
                    { titulo: '2° Etapa (Ensayo)', dataUrl: distCache.ee, anchoPx: 460, altoPx: 310 },
                    { titulo: '3° Etapa (Examen Oficial)', dataUrl: distCache.of, anchoPx: 460, altoPx: 310 }
                ],
                { maxHeightMm: 50 }
            );

            if (distData && Array.isArray(distData.etiquetas) && distData.etiquetas.length > 0) {
                dibujarTablaAuto(
                    [['Rango de Nota', ...distData.etiquetas]],
                    [
                        ['1° Etapa (ES)', ...(distData.seguimiento || []).map((v) => fmtInt(v))],
                        ['2° Etapa (EE)', ...(distData.ensayo || []).map((v) => fmtInt(v))],
                        ['3° Etapa (OF)', ...(distData.oficial || []).map((v) => fmtInt(v))]
                    ],
                    {
                        headStyles: { fontSize: 7 },
                        bodyStyles: { fontSize: 7, halign: 'center' },
                        columnStyles: { 0: { fontStyle: 'bold', halign: 'left' } }
                    }
                );
            }

            dibujarObservacionPDF(ar.obs, `Observación — ${ar.nombre}`);
        });
    }

    // =========================================================================
    // 4. RANKING DE CONTENIDOS (ORDENADO POR % ÉXITO ALCANZADO)
    // =========================================================================
    if (secciones.ranking !== false && Array.isArray(datos.rankingContenidos)) {
        onProgress(43, 'Generando Ranking Completo de Contenidos...');
        iniciarSeccion(
            'Ranking de Contenidos Evaluados (Examen Oficial)',
            'Listado completo ordenado por porcentaje de éxito alcanzado'
        );

        dibujarTablaAuto(
            [['#', 'Área', 'Inciso', 'Contenido / Descripción', 'Punt. Máx.', 'Media Alc.', '% Éxito', 'Eval.']],
            datos.rankingContenidos.map((c, idx) => [
                idx + 1,
                c.materiaNombre || c.materiaKey,
                c.idInciso,
                truncarTexto(c.descripcion || '-', 62),
                fmtNum(c.puntajeMaximo, 2),
                fmtNum(c.puntuacionAlcanzada, 2),
                fmtPct(c.porcentajeExito, 1),
                fmtInt(c.presentes)
            ]),
            {
                columnStyles: {
                    0: { halign: 'center', cellWidth: 8 },
                    1: { halign: 'left', cellWidth: 22, fontStyle: 'bold' },
                    2: { halign: 'center', cellWidth: 16 },
                    3: { halign: 'left' },
                    4: { halign: 'center', cellWidth: 16 },
                    5: { halign: 'center', cellWidth: 16 },
                    6: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
                    7: { halign: 'center', cellWidth: 12 }
                }
            }
        );

        dibujarObservacionPDF('obs_ranking', 'Observación — Ranking de Contenidos');
    }

    // =========================================================================
    // 5. PARTICIPACIÓN Y PRESENTISMO POR ETAPA Y COMISIÓN
    // =========================================================================
    if (secciones.presentismo !== false && datos.participacionPresentismo) {
        onProgress(52, 'Agregando Participación y Presentismo...');
        const pres = datos.participacionPresentismo;
        iniciarSeccion(
            'Participación y Presentismo por Etapa y Comisión',
            `Base analizada: ${fmtInt(pres.totalBase)} alumnos inscriptos`
        );

        const etapasNorm = normalizarEtapasPresentismo(pres.porEtapa);
        if (etapasNorm.filas.length > 0) {
            dibujarSubtitulo('Evolución Global de Asistencia por Instancia');
            if (etapasNorm.multietapa) {
                dibujarTablaAuto(
                    [['Área / Indicador', '1° Et. Pres.', '1° Et. %', '2° Et. Pres.', '2° Et. %', '3° Et. Pres.', '3° Et. %', 'Var. ES->OF']],
                    etapasNorm.filas.map((row) => {
                        const d = row.of?.delta;
                        const deltaStr = d === null || d === undefined
                            ? '-'
                            : `${Number(d) >= 0 ? '+' : ''}${fmtPct(d, 1)}`;
                        return [
                            row.nombre,
                            fmtInt(row.es?.presentes),
                            fmtPct(row.es?.porcentaje, 1),
                            fmtInt(row.ee?.presentes),
                            fmtPct(row.ee?.porcentaje, 1),
                            fmtInt(row.of?.presentes),
                            fmtPct(row.of?.porcentaje, 1),
                            deltaStr
                        ];
                    }),
                    {
                        columnStyles: {
                            0: { fontStyle: 'bold', halign: 'left' },
                            1: { halign: 'center' },
                            2: { halign: 'center' },
                            3: { halign: 'center' },
                            4: { halign: 'center' },
                            5: { halign: 'center' },
                            6: { halign: 'center', fontStyle: 'bold' },
                            7: { halign: 'center', fontStyle: 'bold' }
                        }
                    }
                );
            } else {
                dibujarTablaAuto(
                    [['Instancia Evaluativa', 'Presentes', 'Ausentes', '% Presentismo', 'Variación (Delta)']],
                    etapasNorm.filas.map((e) => [
                        e.nombre,
                        fmtInt(e.presentes),
                        fmtInt(e.ausentes),
                        fmtPct(e.porcentaje, 1),
                        e.delta === null || e.delta === undefined ? '-' : `${Number(e.delta) >= 0 ? '+' : ''}${fmtPct(e.delta, 1)}`
                    ]),
                    {
                        columnStyles: {
                            0: { fontStyle: 'bold', halign: 'left' },
                            1: { halign: 'center' },
                            2: { halign: 'center' },
                            3: { halign: 'center', fontStyle: 'bold' },
                            4: { halign: 'center' }
                        }
                    }
                );
            }
        }

        if (Array.isArray(pres.porComision) && pres.porComision.length > 0) {
            dibujarSubtitulo('Presentismo y Retención por Comisión');
            dibujarTablaAuto(
                [['Comisión', 'Inscr.', 'ES Pres.', '% ES', 'EE Pres.', '% EE', 'OF Pres.', '% OF', '% Aband. OF']],
                pres.porComision.map((c) => [
                    c.comision,
                    fmtInt(c.inscriptos),
                    fmtInt(c.esPresentes),
                    fmtPct(c.pctES, 1),
                    fmtInt(c.eePresentes),
                    fmtPct(c.pctEE, 1),
                    fmtInt(c.ofPresentes),
                    fmtPct(c.pctOF, 1),
                    fmtPct(c.pctAbandonoOF, 1)
                ]),
                {
                    columnStyles: {
                        0: { fontStyle: 'bold', halign: 'left' },
                        1: { halign: 'center' },
                        2: { halign: 'center' },
                        3: { halign: 'center' },
                        4: { halign: 'center' },
                        5: { halign: 'center' },
                        6: { halign: 'center' },
                        7: { halign: 'center', fontStyle: 'bold' },
                        8: { halign: 'center' }
                    }
                }
            );
        }

        dibujarObservacionPDF('obs_presentismo', 'Observación — Presentismo y Retención');
    }

    // =========================================================================
    // 6. RENDIMIENTO POR COMISIÓN SEGÚN ENUNCIADO (OPCIONAL)
    // =========================================================================
    if (secciones.enunciados && Array.isArray(datos.enunciadosPorComision) && datos.enunciadosPorComision.length > 0) {
        onProgress(60, 'Incorporando Enunciados Seleccionados por Comisión...');
        iniciarSeccion(
            'Rendimiento por Comisión según Enunciado Seleccionado',
            `Detalle de ${datos.enunciadosPorComision.length} enunciado(s) incluido(s) en el reporte`
        );

        datos.enunciadosPorComision.forEach((item) => {
            dibujarSubtitulo(
                `${item.materiaNombre || item.materia} — Inciso ${item.inciso}`,
                `Puntaje Máx.: ${fmtNum(item.puntajeMaximo, 2)} | Media Global: ${fmtNum(item.mediaGlobal, 2)}`
            );

            if (item.descripcion) {
                asegurarEspacio(10);
                pdf.setFont('helvetica', 'normal');
                pdf.setFontSize(8.2);
                pdf.setTextColor(...C_SLATE);
                const descWrap = pdf.splitTextToSize(sanitizarTextoPDF(item.descripcion), W);
                pdf.text(descWrap, M_LEFT, estadoPDF.y + 2);
                estadoPDF.y += descWrap.length * 4 + 3;
            }

            const imgEnun = imagenesCache.enunciados?.[item.id];
            if (esImagenDataUrl(imgEnun)) {
                dibujarImagenCentrada(imgEnun, 800, 360, {
                    maxWidthMm: W,
                    maxHeightMm: 72
                });
            }

            dibujarObservacionPDF(`obs_enunciado_${item.id}`, `Observación — Inciso ${item.inciso}`);
        });
    }

    // =========================================================================
    // 7. COMPARATIVO POR COMISIONES (3 ETAPAS POR ÁREA + TABLA OFICIAL)
    // =========================================================================
    if (secciones.comisiones !== false && datos.comisiones3Etapas) {
        onProgress(68, 'Generando Comparativa por Comisiones en 3 Etapas...');
        const com = datos.comisiones3Etapas;
        iniciarSeccion(
            'Comparativo por Comisiones — Evolución en 3 Etapas',
            'Promedios comparados entre 1° Etapa (ES), 2° Etapa (EE) y Examen de Ingreso (OF)'
        );

        [
            { key: 'matematica', nombre: 'Matemática', obs: 'obs_com_matematica' },
            { key: 'lengua', nombre: 'Lengua', obs: 'obs_com_lengua' },
            { key: 'dibujo', nombre: 'Dibujo Técnico', obs: 'obs_com_dibujo' }
        ].forEach((ar) => {
            const imgCom = imagenesCache.comisiones?.[ar.key];
            if (esImagenDataUrl(imgCom)) {
                dibujarSubtitulo(`Evolución por Comisión — ${ar.nombre}`);
                dibujarImagenCentrada(imgCom, 840, 360, { maxWidthMm: W, maxHeightMm: 74 });
            }
            dibujarObservacionPDF(ar.obs, `Observación — Comisiones en ${ar.nombre}`);
        });

        if (Array.isArray(com.tablaDetalleOficial) && com.tablaDetalleOficial.length > 0) {
            dibujarSubtitulo('Detalle de Promedios por Comisión (Examen Oficial - Ordenado por Promedio General)');
            dibujarTablaAuto(
                [['Comisión', 'Evaluados', 'Prom. Matemática', 'Prom. Lengua', 'Prom. Dibujo', 'Promedio General']],
                com.tablaDetalleOficial.map((row) => [
                    row.comision,
                    fmtInt(row.totalAlumnos),
                    fmtNum(row.promMat, 2),
                    fmtNum(row.promLen, 2),
                    fmtNum(row.promDib, 2),
                    fmtNum(row.promGen, 2)
                ]),
                {
                    columnStyles: {
                        0: { fontStyle: 'bold', halign: 'left' },
                        1: { halign: 'center' },
                        2: { halign: 'center' },
                        3: { halign: 'center' },
                        4: { halign: 'center' },
                        5: { halign: 'center', fontStyle: 'bold' }
                    }
                }
            );
            dibujarObservacionPDF('obs_comisiones_tabla', 'Observación — Detalle General de Comisiones');
        }
    }

    // =========================================================================
    // 8. DOCENTES POR ÁREA (RADARES 3 ETAPAS + TABLA AUDITORÍA)
    // =========================================================================
    if (secciones.docentes !== false && datos.docentes3Etapas) {
        onProgress(76, 'Incluyendo Evaluación Docente en 3 Etapas...');
        const docData = datos.docentes3Etapas;
        const modoDoc = config.docentesModo === 'superpuesto' ? 'superpuesto' : 'separado';

        iniciarSeccion(
            'Desempeño por Docentes — Comparativo de 3 Etapas',
            modoDoc === 'superpuesto'
                ? 'Radares superpuestos por área (1° vs 2° vs Examen Oficial) y tabla de auditoría'
                : 'Radares paralelos por etapa (1° | 2° | Examen Oficial) por área y tabla de auditoría'
        );

        [
            { key: 'matematica', nombre: 'Matemática', obs: 'obs_doc_matematica' },
            { key: 'lengua', nombre: 'Lengua', obs: 'obs_doc_lengua' },
            { key: 'dibujo', nombre: 'Dibujo Técnico', obs: 'obs_doc_dibujo' }
        ].forEach((ar) => {
            const cacheArea = imagenesCache.docentes?.[ar.key] || {};
            dibujarSubtitulo(`Docentes — ${ar.nombre}`);

            if (modoDoc === 'superpuesto') {
                dibujarImagenCentrada(cacheArea.superpuesto, 680, 460, {
                    maxWidthMm: 145,
                    maxHeightMm: 95
                });
            } else {
                dibujarFilaTresImagenes(
                    [
                        { titulo: '1° Etapa (ES)', dataUrl: cacheArea.es, anchoPx: 460, altoPx: 380 },
                        { titulo: '2° Etapa (EE)', dataUrl: cacheArea.ee, anchoPx: 460, altoPx: 380 },
                        { titulo: '3° Etapa (OF)', dataUrl: cacheArea.of, anchoPx: 460, altoPx: 380 }
                    ],
                    { maxHeightMm: 54 }
                );
            }

            dibujarObservacionPDF(ar.obs, `Observación — Docentes de ${ar.nombre}`);
        });

        if (Array.isArray(docData.tablaAuditoriaOficial) && docData.tablaAuditoriaOficial.length > 0) {
            dibujarSubtitulo('Tabla Completa de Auditoría Docente (Ordenada por Promedio Oficial)');
            dibujarTablaAuto(
                [['Docente', 'Área', 'Comisiones', 'Alumnos', 'Prom. ES', 'Prom. EE', 'Prom. Oficial']],
                docData.tablaAuditoriaOficial.map((d) => [
                    d.docente,
                    d.area,
                    Array.isArray(d.comisiones) ? d.comisiones.join(', ') : (d.comisiones || '-'),
                    fmtInt(d.cantAlumnos),
                    fmtNum(d.promedioES, 2),
                    fmtNum(d.promedioEE, 2),
                    fmtNum(d.promedioGlobal, 2)
                ]),
                {
                    columnStyles: {
                        0: { fontStyle: 'bold', halign: 'left' },
                        1: { halign: 'left', cellWidth: 24 },
                        2: { halign: 'center' },
                        3: { halign: 'center' },
                        4: { halign: 'center' },
                        5: { halign: 'center' },
                        6: { halign: 'center', fontStyle: 'bold' }
                    }
                }
            );
            dibujarObservacionPDF('obs_docentes_tabla', 'Observación — Auditoría Docente');
        }
    }

    // =========================================================================
    // 9. PROCEDENCIA DE ALUMNOS (ESCUELAS TOP N Y DEPARTAMENTOS)
    // =========================================================================
    if (secciones.procedencia !== false && datos.procedenciaTop90) {
        onProgress(84, 'Agregando Análisis de Procedencia (Escuelas y Departamentos)...');
        const proc = datos.procedenciaTop90;
        const pMeta = proc.meta || {};
        const topTablaN = pMeta.topEscuelas ?? config.procedencia?.topEscuelas ?? 20;

        iniciarSeccion(
            `Procedencia de Alumnos — Mejores ${fmtInt(pMeta.cantidadCorte || pMeta.limite || 90)} Promedios`,
            `Base: ${fmtInt(pMeta.cantidadCorte)} destacados sobre ${fmtInt(pMeta.totalPadron)} (${pMeta.soloAprobados3 !== false ? 'Solo aprobados en 3 áreas' : 'General por promedio'})`
        );

        dibujarSubtitulo(
            'Escuelas de Procedencia (Principales Proveedoras)',
            `Ranking de tabla: Top ${fmtInt(topTablaN)}`
        );

        if (esImagenDataUrl(imagenesCache.procedencia?.escuelas)) {
            dibujarImagenCentrada(imagenesCache.procedencia.escuelas, 800, 400, {
                maxWidthMm: W,
                maxHeightMm: 82
            });
        }

        const filasEscuelas = proc.escuelas?.topTabla || proc.escuelas?.top10 || [];
        if (filasEscuelas.length > 0) {
            dibujarTablaAuto(
                [['#', 'Establecimiento de Procedencia', 'Total Padrón', 'En Corte Top', 'Fuera Corte', '% Efectividad']],
                filasEscuelas.map((esc, idx) => [
                    idx + 1,
                    truncarTexto(esc.nombre, 58),
                    fmtInt(esc.total),
                    fmtInt(esc.enCorte),
                    fmtInt(esc.fueraCorte),
                    fmtPct(esc.efectividad, 1)
                ]),
                {
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 9 },
                        1: { fontStyle: 'bold', halign: 'left' },
                        2: { halign: 'center', cellWidth: 22 },
                        3: { halign: 'center', cellWidth: 22, fontStyle: 'bold' },
                        4: { halign: 'center', cellWidth: 22 },
                        5: { halign: 'center', cellWidth: 24, fontStyle: 'bold' }
                    }
                }
            );
        }
        dibujarObservacionPDF('obs_proc_escuelas', 'Observación — Escuelas de Procedencia');

        dibujarSubtitulo('Distribución Geográfica por Departamento / Localidad');
        if (esImagenDataUrl(imagenesCache.procedencia?.departamentos)) {
            dibujarImagenCentrada(imagenesCache.procedencia.departamentos, 800, 400, {
                maxWidthMm: W,
                maxHeightMm: 82
            });
        }

        const filasDepts = proc.departamentos?.todos || proc.departamentos?.top10 || [];
        if (filasDepts.length > 0) {
            dibujarTablaAuto(
                [['Departamento / Jurisdicción', 'Total Padrón', 'En Corte Top', 'Fuera Corte', '% Efectividad']],
                filasDepts.map((dep) => [
                    dep.nombre,
                    fmtInt(dep.total),
                    fmtInt(dep.enCorte),
                    fmtInt(dep.fueraCorte),
                    fmtPct(dep.efectividad, 1)
                ]),
                {
                    columnStyles: {
                        0: { fontStyle: 'bold', halign: 'left' },
                        1: { halign: 'center' },
                        2: { halign: 'center', fontStyle: 'bold' },
                        3: { halign: 'center' },
                        4: { halign: 'center', fontStyle: 'bold' }
                    }
                }
            );
        }
        dibujarObservacionPDF('obs_proc_departamentos', 'Observación — Departamentos de Origen');
    }

    // =========================================================================
    // 10. EVOLUCIÓN CURSILLO VS EXAMEN DE INGRESO Y MATRIZ DESTACADA
    // =========================================================================
    if (secciones.evolucion !== false && datos.evolucionCursilloVsIngreso) {
        onProgress(90, 'Maquetando Curva de Evolución Cursillo vs Ingreso...');
        const ev = datos.evolucionCursilloVsIngreso;
        const pe = ev.promediosEtapa || {};
        const ap = ev.aprobacionPorEtapa || {};

        iniciarSeccion(
            'Evolución Académica: Cursillo vs Examen de Ingreso',
            'Progresión de promedio global, aprobación plena (3 áreas) y mejores evoluciones'
        );

        const d13 = Number(pe.evolucionNeta1a3 ?? 0);
        const d23 = Number(pe.evolucionNeta2a3 ?? 0);
        dibujarTarjetasKPI([
            { label: 'Promedio 1° Etapa (ES)', value: fmtNum(pe.es, 2), sub: `Aprob. 3 áreas: ${fmtPct(ap.es?.porcentaje, 1)}` },
            { label: 'Promedio 2° Etapa (EE)', value: fmtNum(pe.ee, 2), sub: `Aprob. 3 áreas: ${fmtPct(ap.ee?.porcentaje, 1)}` },
            { label: 'Promedio Examen (OF)', value: fmtNum(pe.of, 2), sub: `Aprob. 3 áreas: ${fmtPct(ap.of?.porcentaje, 1)}`, color: C_GREEN },
            {
                label: 'Evolución 1° -> 3°',
                value: `${d13 >= 0 ? '+' : ''}${fmtNum(d13, 2)}`,
                sub: `2° -> 3°: ${d23 >= 0 ? '+' : ''}${fmtNum(d23, 2)}`,
                color: d13 >= 0 ? C_GREEN : C_RED
            }
        ]);

        if (esImagenDataUrl(imagenesCache.curvaEvolucion)) {
            dibujarSubtitulo('Curva Comparativa de Rendimiento entre Etapas');
            dibujarImagenCentrada(imagenesCache.curvaEvolucion, 840, 360, {
                maxWidthMm: W,
                maxHeightMm: 78
            });
        }

        dibujarObservacionPDF('obs_evolucion_curva', 'Observación — Evolución Cursillo vs Ingreso');

        if (config.evolucion?.incluirMatriz !== false && Array.isArray(ev.mejoresEvoluciones) && ev.mejoresEvoluciones.length > 0) {
            const modoEtiqueta = config.evolucion?.modo === '2a3' ? '2° -> 3° Etapa' : '1° -> 3° Etapa';
            dibujarSubtitulo(
                `Matriz Comparativa — Mejores Evoluciones (${modoEtiqueta})`,
                `Mostrando Top ${ev.mejoresEvoluciones.length}`
            );

            dibujarTablaAuto(
                [['Orden Prom.', 'Postulante', 'Comisión', '1° Et. (ES)', '2° Et. (EE)', '3° Et. (OF)', `Delta (${modoEtiqueta})`]],
                ev.mejoresEvoluciones.map((al) => {
                    const d = Number(al.delta ?? 0);
                    return [
                        al.ordenMerito ?? '-',
                        `${al.apellido || ''}, ${al.nombre || ''}`.replace(/^,\s*/, ''),
                        al.comision || '-',
                        fmtNum(al.promES, 2),
                        fmtNum(al.promEE, 2),
                        fmtNum(al.promOF, 2),
                        `${d >= 0 ? '+' : ''}${fmtNum(d, 2)}`
                    ];
                }),
                {
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
                        1: { halign: 'left', fontStyle: 'bold' },
                        2: { halign: 'center', cellWidth: 20 },
                        3: { halign: 'center', cellWidth: 20 },
                        4: { halign: 'center', cellWidth: 20 },
                        5: { halign: 'center', cellWidth: 20, fontStyle: 'bold' },
                        6: { halign: 'center', cellWidth: 24, fontStyle: 'bold' }
                    }
                }
            );
            dibujarObservacionPDF('obs_evolucion_matriz', 'Observación — Mejores Evoluciones Individuales');
        }
    }

    // =========================================================================
    // 11. CONCLUSIÓN FINAL Y RECOMENDACIONES (SOLO SI TIENE TEXTO)
    // =========================================================================
    if (observaciones?.obs_conclusion && String(observaciones.obs_conclusion).trim()) {
        iniciarSeccion('Conclusión Final y Recomendaciones', 'Síntesis institucional de cierre del cursillo de ingreso');
        dibujarObservacionPDF('obs_conclusion', 'Conclusión General');
    }

    // =========================================================================
    // SEGUNDA PASADA: ESTAMPAR ÍNDICE CLICABLE Y ENCABEZADOS / PIES DE PÁGINA
    // =========================================================================
    onProgress(95, 'Generando Índice clicable y numeración de páginas...');
    const totalPaginas = pdf.getNumberOfPages();

    if (paginaIndice !== null && paginaIndice >= 1 && paginaIndice <= totalPaginas) {
        pdf.setPage(paginaIndice);

        pdf.setFillColor(...C_BLUE_BG);
        pdf.roundedRect(M_LEFT, Y_TOP, W, 18, 2, 2, 'F');
        pdf.setFillColor(...C_NAVY);
        pdf.rect(M_LEFT, Y_TOP, 3, 18, 'F');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(14);
        pdf.setTextColor(...C_NAVY_DARK);
        pdf.text('Índice General de Contenidos', M_LEFT + 7, Y_TOP + 8.5);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.8);
        pdf.setTextColor(...C_SLATE);
        pdf.text(
            sanitizarTextoPDF(`${config.titulo || 'Informe Final'} | ${meta.etiquetaCorte || ''}`),
            M_LEFT + 7,
            Y_TOP + 14.5
        );

        let rowY = Y_TOP + 28;
        const maxRowsSpace = 262 - rowY;
        const rowStep = Math.min(11.5, Math.max(8, maxRowsSpace / Math.max(registroIndice.length, 1)));

        registroIndice.forEach((item, idx) => {
            if (idx % 2 === 0) {
                pdf.setFillColor(...C_BG_LIGHT);
                pdf.roundedRect(M_LEFT, rowY - 5.2, W, rowStep - 1.2, 1, 1, 'F');
            }

            const labelText = truncarTexto(item.titulo, 74);
            const pagStr = `Pág. ${item.pagina}`;

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(10);
            pdf.setTextColor(...C_NAVY_DARK);
            pdf.text(labelText, M_LEFT + 3, rowY);

            pdf.setFont('helvetica', 'bold');
            pdf.setTextColor(...C_NAVY_MID);
            pdf.text(pagStr, M_LEFT + W - 3, rowY, { align: 'right' });

            // Línea de puntos guía entre título y número de página
            const titleW = pdf.getTextWidth(labelText);
            const pagW = pdf.getTextWidth(pagStr);
            const startDots = M_LEFT + 5 + titleW;
            const endDots = M_LEFT + W - 5 - pagW;
            if (endDots - startDots > 6) {
                pdf.setDrawColor(...C_BORDER);
                pdf.setLineWidth(0.25);
                pdf.line(startDots, rowY - 1, endDots, rowY - 1);
            }

            // Enlace interno directo hacia la página de la sección
            pdf.link(M_LEFT, rowY - 5.5, W, rowStep - 1, { pageNumber: item.pagina });

            rowY += rowStep;
        });

        pdf.setFont('helvetica', 'italic');
        pdf.setFontSize(8);
        pdf.setTextColor(...C_MUTED);
        pdf.text(
            'Nota: Haga clic sobre cualquier título del índice para saltar directamente a su sección en el visor PDF.',
            PAGE_W / 2,
            270,
            { align: 'center' }
        );
    }

    // Running Header y Running Footer en todas las páginas de contenido
    const headerIzq = 'INSTITUTO TECNICO - UNT | CURSILLO DE INGRESO';
    const headerDer = truncarTexto(config.titulo || 'Informe Final', 44);
    const footerIzq = truncarTexto(`${meta.etiquetaCorte || 'Informe'} - ${meta.fechaGeneracion || ''}`, 60);

    for (let p = 1; p <= totalPaginas; p += 1) {
        if (config.incluirPortada !== false && p === 1) continue;

        pdf.setPage(p);

        // Encabezado
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.4);
        pdf.setTextColor(...C_NAVY);
        pdf.text(headerIzq, M_LEFT, 12.5);

        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(...C_MUTED);
        pdf.text(headerDer, M_LEFT + W, 12.5, { align: 'right' });

        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.3);
        pdf.line(M_LEFT, 15.5, M_LEFT + W, 15.5);

        // Pie de página
        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.3);
        pdf.line(M_LEFT, 284, M_LEFT + W, 284);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.4);
        pdf.setTextColor(...C_MUTED);
        pdf.text(footerIzq, M_LEFT, 289);

        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(...C_NAVY_DARK);
        pdf.text(`Página ${p} de ${totalPaginas}`, M_LEFT + W, 289, { align: 'right' });
    }

    // Descargar PDF
    onProgress(100, 'Descargando archivo PDF...');
    const slugCorte = sanitizarTextoPDF(meta.tipoCorte || config.corte?.tipo || 'general')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'general';
    const fechaArchivo = new Date().toISOString().slice(0, 10);
    const nombreArchivo = `Informe_Final_Ingreso_IT_${slugCorte}_${fechaArchivo}.pdf`;

    pdf.save(nombreArchivo);

    return {
        nombreArchivo,
        totalPaginas,
        indice: registroIndice
    };
}
