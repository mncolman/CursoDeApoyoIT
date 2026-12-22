// =================================================================
// reporte-pdf.js — Exportador PDF Institucional A4 con Índice Clicable
// =================================================================
import { logoIT, logoUNT } from './assets.js';
import { generarImagenVennDataUrl } from './reporte-graficos.js';

const PAGE_W = 210;
const PAGE_H = 297;
const M_LEFT = 8;
const M_RIGHT = 8;
const W = PAGE_W - M_LEFT - M_RIGHT; // 194 mm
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
        of: '3° Etapa - Examen de Ingreso'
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

    const vennImgs = {
        es: imagenesCache.vennEtapas?.es || null,
        ee: imagenesCache.vennEtapas?.ee || null,
        of: imagenesCache.vennEtapas?.of || imagenesCache.vennPng || null
    };
    if (secciones.resumen !== false) {
        const vpe = datos.resumen?.vennPorEtapa || {};
        const fallbacks = {
            es: vpe.es?.general || null,
            ee: vpe.ee?.general || null,
            of: vpe.of?.general || datos.resumen?.venn?.general || null
        };
        for (const k of ['es', 'ee', 'of']) {
            if (!esImagenDataUrl(vennImgs[k]) && fallbacks[k]) {
                try {
                    vennImgs[k] = await generarImagenVennDataUrl(fallbacks[k]);
                } catch (err) {
                    console.warn(`No se pudo renderizar diagrama de Venn (${k}) para PDF:`, err);
                }
            }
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
        pdf.setFontSize(11.2);
        pdf.setTextColor(...C_NAVY_MID);
        pdf.text(sanitizarTextoPDF(texto), M_LEFT, estadoPDF.y + 4.2);

        if (extra) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.6);
            pdf.setTextColor(...C_MUTED);
            pdf.text(sanitizarTextoPDF(extra), M_LEFT + W, estadoPDF.y + 4.2, { align: 'right' });
        }

        pdf.setDrawColor(...C_BLUE_LINE);
        pdf.setLineWidth(0.35);
        pdf.line(M_LEFT, estadoPDF.y + 6.4, M_LEFT + W, estadoPDF.y + 6.4);
        estadoPDF.y += 10;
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
        const { maxHeightMm = 54, weights = null } = opts;
        const lista = (items || []).slice(0, 3);
        const validos = lista.filter((it) => esImagenDataUrl(it.dataUrl));
        if (validos.length === 0) return;

        const gap = 3;
        const count = lista.length;
        const totalAvailW = W - gap * Math.max(0, count - 1);

        let pesosNorm;
        if (Array.isArray(weights) && weights.length === count) {
            const sumaP = weights.reduce((acc, v) => acc + (Number(v) > 0 ? Number(v) : 0), 0) || count;
            pesosNorm = weights.map((v) => (Number(v) > 0 ? Number(v) : 1) / sumaP);
        } else {
            pesosNorm = lista.map(() => 1 / count);
        }

        const colWidths = pesosNorm.map((p) => totalAvailW * p);

        let colH = 0;
        lista.forEach((it, idx) => {
            if (!esImagenDataUrl(it.dataUrl)) return;
            const cw = colWidths[idx];
            const ratio = (it.altoPx || 340) / (it.anchoPx || 480);
            const hCand = Math.min(maxHeightMm, (cw - 2) * ratio);
            if (hCand > colH) colH = hCand;
        });
        if (colH <= 0) colH = Math.min(maxHeightMm, 45);

        const headerH = 8.2;
        const boxH = colH + headerH + 2.5;
        asegurarEspacio(boxH + 3);

        let cursorX = M_LEFT;
        lista.forEach((it, idx) => {
            const colW = colWidths[idx];
            const x = cursorX;
            cursorX += colW + gap;

            pdf.setFillColor(...C_BG_LIGHT);
            pdf.setDrawColor(...C_BORDER);
            pdf.setLineWidth(0.25);
            pdf.roundedRect(x, estadoPDF.y, colW, boxH, 1.2, 1.2, 'FD');

            const titLimpio = sanitizarTextoPDF(it.titulo || '');
            pdf.setFont('helvetica', 'bold');
            let titSize = 9.5;
            pdf.setFontSize(titSize);
            while (titSize > 7.5 && pdf.getTextWidth(titLimpio) > colW - 3) {
                titSize -= 0.4;
                pdf.setFontSize(titSize);
            }
            pdf.setTextColor(...C_NAVY);
            pdf.text(titLimpio, x + colW / 2, estadoPDF.y + 5.6, { align: 'center' });

            if (esImagenDataUrl(it.dataUrl)) {
                let wDraw = colW - 2;
                let hDraw = (wDraw * it.altoPx) / it.anchoPx;
                if (hDraw > colH) {
                    hDraw = colH;
                    wDraw = (hDraw * it.anchoPx) / it.altoPx;
                }
                const xDraw = x + (colW - wDraw) / 2;
                const yDraw = estadoPDF.y + headerH + (colH - hDraw) / 2;
                pdf.addImage(it.dataUrl, 'PNG', xDraw, yDraw, wDraw, hDraw, undefined, 'FAST');
            }
        });

        estadoPDF.y += boxH + 3.5;
    };

    const limpiarCeldaAutoTable = (c) => {
        if (c !== null && typeof c === 'object' && !Array.isArray(c)) {
            return { ...c, content: sanitizarTextoPDF(c.content ?? '') };
        }
        return sanitizarTextoPDF(c);
    };

    const dibujarTablaAuto = (head, body, extraOpts = {}) => {
        if (!Array.isArray(body) || body.length === 0) return;
        asegurarEspacio(24);

        const cleanHead = head.map((row) => row.map(limpiarCeldaAutoTable));
        const cleanBody = body.map((row) => row.map(limpiarCeldaAutoTable));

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
        pdf.text('Curso de Apoyo Instituto Técnico 2026 - Coordinación', PAGE_W / 2, 38, { align: 'center' });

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
        const hMetaBox = 60;
        pdf.setFillColor(...C_BLUE_BG);
        pdf.setDrawColor(...C_BLUE_LINE);
        pdf.setLineWidth(0.4);
        pdf.roundedRect(M_LEFT + 6, yMetaBox, W - 12, hMetaBox, 2.5, 2.5, 'FD');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.5);
        pdf.setTextColor(...C_NAVY);
        pdf.text('PARÁMETROS DEL ANÁLISIS Y COHORTE', PAGE_W / 2, yMetaBox + 10, { align: 'center' });

        const detallesPortada = [
            ['Cohorte Analizada', meta.etiquetaCorte || 'Padrón Completo'],
            ['Población del Corte', `${fmtInt(meta.cantidadCorte)} de ${fmtInt(meta.totalPadron)} postulantes`],
            ['Comisión Filtrada', meta.comision && String(meta.comision).toLowerCase() !== 'todas' ? meta.comision : 'Todas las Comisiones'],
            ['Promedio General (Examen de Ingreso)', fmtNum(datos.resumen?.promedioGeneral, 2)],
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
            pdf.text(truncarTexto(v, 54), M_LEFT + 76, ry);
        });

        // Tarjeta de referencias / nomenclatura de etapas (ES, EE, EI)
        const yRefBox = yMetaBox + hMetaBox + 8; // 216 mm
        const hRefBox = 39;
        pdf.setFillColor(...C_BG_LIGHT);
        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.35);
        pdf.roundedRect(M_LEFT + 6, yRefBox, W - 12, hRefBox, 2.5, 2.5, 'FD');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.2);
        pdf.setTextColor(...C_NAVY);
        pdf.text('REFERENCIAS Y NOMENCLATURA DE ETAPAS', PAGE_W / 2, yRefBox + 9, { align: 'center' });

        const referenciasEtapas = [
            ['ES (1° Etapa)', 'Evaluación de Seguimiento (instancia diagnóstica del cursillo)'],
            ['EE (2° Etapa)', 'Ensayo de Examen (simulacro integrador del cursillo)'],
            ['EI (3° Etapa)', 'Examen de Ingreso (instancia evaluativa definitiva)']
        ];

        referenciasEtapas.forEach(([sigla, desc], idx) => {
            const ry = yRefBox + 18 + idx * 7.2;
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8.6);
            pdf.setTextColor(...C_NAVY_DARK);
            pdf.text(sanitizarTextoPDF(`${sigla}:`), M_LEFT + 14, ry);

            pdf.setFont('helvetica', 'normal');
            pdf.setTextColor(...C_SLATE);
            pdf.text(sanitizarTextoPDF(desc), M_LEFT + 44, ry);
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
    // 1. RESUMEN DEL EXAMEN DE INGRESO Y APROBACIÓN POR ÁREA
    // =========================================================================
    if (secciones.resumen !== false && datos.resumen) {
        onProgress(15, 'Maquetando Resumen del Examen de Ingreso e Intersección por Área...');
        const r = datos.resumen;
        iniciarSeccion(
            'Resumen del Examen de Ingreso y Aprobación por Área',
            `Cohorte: ${meta.etiquetaCorte || ''} (${fmtInt(meta.cantidadCorte)} postulantes)`
        );

        dibujarTarjetasKPI([
            { label: 'Inscriptos Base', value: fmtInt(r.inscriptos), sub: 'En cohorte' },
            { label: 'Evaluados (EI)', value: fmtInt(r.rindieron), sub: 'Rindieron al menos 1' },
            { label: 'Ausentes Totales', value: fmtInt(r.ausentesTotales), sub: 'Sin nota de ingreso', color: C_RED },
            { label: 'Promedio Gral.', value: fmtNum(r.promedioGeneral, 2), sub: `Máx: ${fmtNum(r.maxGeneral, 2)}`, color: C_GREEN }
        ]);

        const areas = ['matematica', 'lengua', 'dibujo'].map((k) => r.porArea?.[k]).filter(Boolean);
        dibujarTablaAuto(
            [['Área Curricular', 'Presentes', 'Ausentes', 'Promedio', 'Máxima', 'Aprob. (>=4)', 'Desaprob.', '% Aprob.']],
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

        const vpe = r.vennPorEtapa || { es: r.venn, ee: r.venn, of: r.venn };
        const etapasVennPDF = [
            {
                key: 'es',
                titulo: 'Intersección de Aprobados por Área — 1° Evaluación de Seguimiento (ES)',
                labelTres: 'Aprobó las 3 Áreas'
            },
            {
                key: 'ee',
                titulo: 'Intersección de Aprobados por Área — 2° Ensayo de Examen (EE)',
                labelTres: 'Aprobó las 3 Áreas'
            },
            {
                key: 'of',
                titulo: 'Intersección de Aprobados por Área — 3° Examen de Ingreso (EI)',
                labelTres: 'Aprobó las 3 Áreas (Ingreso Pleno)'
            }
        ];

        etapasVennPDF.forEach((et) => {
            const vEtapa = vpe[et.key] || {};
            const vg = vEtapa.general || {};
            const vv = vEtapa.varones || {};
            const vm = vEtapa.mujeres || {};
            const filasVenn = [
                [et.labelTres, vg.lasTres, vv.lasTres, vm.lasTres],
                ['Matemática y Lengua', vg.lenguaYMatematica, vv.lenguaYMatematica, vm.lenguaYMatematica],
                ['Matemática y Dibujo', vg.matematicaYDibujo, vv.matematicaYDibujo, vm.matematicaYDibujo],
                ['Lengua y Dibujo', vg.lenguaYDibujo, vv.lenguaYDibujo, vm.lenguaYDibujo],
                ['Solo Matemática', vg.soloMatematica, vv.soloMatematica, vm.soloMatematica],
                ['Solo Lengua', vg.soloLengua, vv.soloLengua, vm.soloLengua],
                ['Solo Dibujo', vg.soloDibujo, vv.soloDibujo, vm.soloDibujo],
                ['Ninguna Área Aprobada', vg.ninguna, vv.ninguna, vm.ninguna]
            ];
            const imgVenn = vennImgs[et.key];

            if (esImagenDataUrl(imgVenn)) {
                asegurarEspacio(76);
                dibujarSubtitulo(et.titulo, 'Aprobación >= 4,00 por área');

                const yBloque = estadoPDF.y;
                const wBox = 78;
                const hBox = 60.2;

                pdf.setFillColor(...C_WHITE);
                pdf.setDrawColor(...C_BORDER);
                pdf.setLineWidth(0.25);
                pdf.roundedRect(M_LEFT, yBloque, wBox, hBox, 1.2, 1.2, 'FD');
                pdf.addImage(imgVenn, 'PNG', M_LEFT + 1, yBloque + 1, wBox - 2, hBox - 2, undefined, 'FAST');

                dibujarTablaAuto(
                    [['Combinación de Áreas', 'Total Cohorte', 'Varones', 'Mujeres']],
                    filasVenn.map(([lbl, tg, tv, tm]) => [lbl, fmtInt(tg), fmtInt(tv), fmtInt(tm)]),
                    {
                        startY: yBloque,
                        margin: { left: M_LEFT + 82, right: M_RIGHT, top: Y_TOP, bottom: 20 },
                        headStyles: { fontSize: 7.2, cellPadding: 1.5 },
                        bodyStyles: { fontSize: 7.2, cellPadding: 1.5 },
                        columnStyles: {
                            0: { fontStyle: 'bold', halign: 'left' },
                            1: { halign: 'center', fontStyle: 'bold', cellWidth: 18 },
                            2: { halign: 'center', cellWidth: 15 },
                            3: { halign: 'center', cellWidth: 15 }
                        }
                    }
                );

                estadoPDF.y = Math.max(yBloque + hBox, estadoPDF.y) + 4;
            } else {
                dibujarSubtitulo(et.titulo, 'Aprobación >= 4,00 por área');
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
            }
        });

        dibujarObservacionPDF('obs_resumen', 'Observación — Resumen del Examen de Ingreso');
    }

    // =========================================================================
    // 2. DISTRIBUCIÓN Y CALIFICACIONES (1° ETAPA | 2° ETAPA | EXAMEN OFICIAL)
    // =========================================================================
    if (secciones.distribucion !== false && datos.distribuciones3Etapas) {
        onProgress(24, 'Renderizando Distribución de Notas por 3 Etapas...');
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
            dibujarSubtitulo(`Área: ${distData?.nombre || ar.nombre}`, '1° Etapa | 2° Etapa | Examen de Ingreso');

            dibujarFilaTresImagenes(
                [
                    { titulo: '1° Etapa (Seguimiento)', dataUrl: distCache.es, anchoPx: 480, altoPx: 340 },
                    { titulo: '2° Etapa (Ensayo)', dataUrl: distCache.ee, anchoPx: 480, altoPx: 340 },
                    { titulo: '3° Etapa (Examen de Ingreso)', dataUrl: distCache.of, anchoPx: 480, altoPx: 340 }
                ],
                { maxHeightMm: 54 }
            );

            if (distData && Array.isArray(distData.etiquetas) && distData.etiquetas.length > 0) {
                dibujarTablaAuto(
                    [['Rango de Nota', ...distData.etiquetas]],
                    [
                        ['1° Etapa (ES)', ...(distData.seguimiento || []).map((v) => fmtInt(v))],
                        ['2° Etapa (EE)', ...(distData.ensayo || []).map((v) => fmtInt(v))],
                        ['3° Etapa (EI)', ...(distData.oficial || []).map((v) => fmtInt(v))]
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
    // 3. DESEMPEÑO POR EJES TEMÁTICOS (RADARES DE EXAMEN OFICIAL)
    // =========================================================================
    if (secciones.radares !== false) {
        onProgress(34, 'Agregando Radares por Ejes Temáticos...');
        iniciarSeccion(
            'Desempeño por Ejes Temáticos — Exámenes de Ingreso',
            'Comparativa porcentual de logros alcanzados por eje evaluado en la 3° Etapa (EI)'
        );

        const dibujoEsBarras = (datos.radaresExamen?.dibujo?.etiquetas?.length ?? 0) < 3;
        dibujarFilaTresImagenes(
            [
                { titulo: 'Matemática (Examen de Ingreso)', dataUrl: imagenesCache.radares?.matematica, anchoPx: 540, altoPx: 470 },
                { titulo: 'Lengua (Examen de Ingreso)', dataUrl: imagenesCache.radares?.lengua, anchoPx: 540, altoPx: 470 },
                {
                    titulo: dibujoEsBarras ? 'Dibujo Técnico' : 'Dibujo Técnico (Examen de Ingreso)',
                    dataUrl: imagenesCache.radares?.dibujo,
                    anchoPx: dibujoEsBarras ? 270 : 540,
                    altoPx: 470
                }
            ],
            dibujoEsBarras
                ? { maxHeightMm: 76, weights: [0.40, 0.40, 0.20] }
                : { maxHeightMm: 66 }
        );

        dibujarObservacionPDF('obs_radares', 'Observación — Radares Temáticos');
    }

    // =========================================================================
    // 4. RANKING DE CONTENIDOS (ORDENADO POR % ÉXITO ALCANZADO)
    // =========================================================================
    if (secciones.ranking !== false && Array.isArray(datos.rankingContenidos)) {
        onProgress(43, 'Generando Ranking Completo de Contenidos...');
        iniciarSeccion(
            'Ranking de Contenidos Evaluados (Examen de Ingreso)',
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
                    [['Área / Indicador', '1° Et. Pres.', '1° Et. %', '2° Et. Pres.', '2° Et. %', '3° Et. Pres.', '3° Et. %', 'Var. ES->EI']],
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
            const fmtPctExact = (val) => {
                const n = Number(val);
                return Number.isFinite(n) ? `${n}%` : '-';
            };
            dibujarSubtitulo('B. Presentismo y Desgranamiento por Comisión');
            dibujarTablaAuto(
                [['Comisión', 'Inscriptos', '1° Seg.', '2° Ensayo', '3° Ingreso', 'Abandono al Ingreso']],
                pres.porComision.map((c) => {
                    const comLabel = /^com\.?/i.test(String(c.comision || '').trim())
                        ? String(c.comision).trim()
                        : `Com. ${c.comision}`;
                    return [
                        comLabel,
                        fmtInt(c.inscriptos),
                        `${fmtInt(c.esPresentes)} (${fmtPctExact(c.pctES)})`,
                        `${fmtInt(c.eePresentes)} (${fmtPctExact(c.pctEE)})`,
                        `${fmtInt(c.ofPresentes)} (${fmtPctExact(c.pctOF)})`,
                        fmtPctExact(c.pctAbandonoOF)
                    ];
                }),
                {
                    columnStyles: {
                        0: { fontStyle: 'bold', halign: 'center' },
                        1: { halign: 'center' },
                        2: { halign: 'center' },
                        3: { halign: 'center' },
                        4: { halign: 'center', fontStyle: 'bold' },
                        5: { halign: 'center', fontStyle: 'bold', textColor: C_RED }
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
                dibujarImagenCentrada(imgEnun, 860, 400, {
                    maxWidthMm: W,
                    maxHeightMm: 80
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
            'Promedios comparados entre 1° Etapa (ES), 2° Etapa (EE) y Examen de Ingreso (EI)'
        );

        [
            { key: 'matematica', nombre: 'Matemática', obs: 'obs_com_matematica' },
            { key: 'lengua', nombre: 'Lengua', obs: 'obs_com_lengua' },
            { key: 'dibujo', nombre: 'Dibujo Técnico', obs: 'obs_com_dibujo' }
        ].forEach((ar) => {
            const imgCom = imagenesCache.comisiones?.[ar.key];
            if (esImagenDataUrl(imgCom)) {
                dibujarSubtitulo(`Evolución por Comisión — ${ar.nombre}`);
                dibujarImagenCentrada(imgCom, 860, 400, { maxWidthMm: W, maxHeightMm: 82 });
            }
            dibujarObservacionPDF(ar.obs, `Observación — Comisiones en ${ar.nombre}`);
        });

        if (Array.isArray(com.tablaDetalleOficial) && com.tablaDetalleOficial.length > 0) {
            dibujarSubtitulo('Detalle de Promedios por Comisión (Examen de Ingreso - Ordenado por Promedio General)');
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

        if (Array.isArray(com.tablaIngresantesTop90) && com.tablaIngresantesTop90.length > 0) {
            dibujarSubtitulo(
                'Detalle de Comisiones con Mayor Tasa de Ingresantes (Ordenado por Cantidad)',
                `Limitado a Top ${fmtInt(com.totalTop90 || 90)} mejores promedios`
            );
            dibujarTablaAuto(
                [['#', 'Comisión', 'Ingresantes', 'Tasa Ingr.', 'Prom. Mat.', 'Prom. Len.', 'Prom. Dib.', 'Prom. Gral.']],
                com.tablaIngresantesTop90.map((row, idx) => [
                    idx + 1,
                    row.comision,
                    `${fmtInt(row.totalAlumnos)} / ${fmtInt(row.totalComision)}`,
                    fmtPct(row.tasaIngresantes, 1),
                    row.totalAlumnos > 0 ? fmtNum(row.promMat, 2) : '-',
                    row.totalAlumnos > 0 ? fmtNum(row.promLen, 2) : '-',
                    row.totalAlumnos > 0 ? fmtNum(row.promDib, 2) : '-',
                    row.totalAlumnos > 0 ? fmtNum(row.promGen, 2) : '-'
                ]),
                {
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 9 },
                        1: { fontStyle: 'bold', halign: 'left' },
                        2: { halign: 'center', fontStyle: 'bold' },
                        3: { halign: 'center', fontStyle: 'bold' },
                        4: { halign: 'center' },
                        5: { halign: 'center' },
                        6: { halign: 'center' },
                        7: { halign: 'center', fontStyle: 'bold' }
                    }
                }
            );
            dibujarObservacionPDF('obs_comisiones_top90', 'Observación — Comisiones con Mayor Tasa de Ingresantes (Top 90)');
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
                ? 'Radares superpuestos por área (1° vs 2° vs Examen de Ingreso) y tabla de auditoría'
                : 'Radares paralelos por etapa (1° | 2° | Examen de Ingreso) por área y tabla de auditoría'
        );

        [
            { key: 'matematica', nombre: 'Matemática', obs: 'obs_doc_matematica' },
            { key: 'lengua', nombre: 'Lengua', obs: 'obs_doc_lengua' },
            { key: 'dibujo', nombre: 'Dibujo Técnico', obs: 'obs_doc_dibujo' }
        ].forEach((ar) => {
            const cacheArea = imagenesCache.docentes?.[ar.key] || {};
            dibujarSubtitulo(`Docentes — ${ar.nombre}`);

            if (modoDoc === 'superpuesto') {
                dibujarImagenCentrada(cacheArea.superpuesto, 720, 520, {
                    maxWidthMm: 166,
                    maxHeightMm: 115
                });
            } else {
                dibujarFilaTresImagenes(
                    [
                        { titulo: '1° Etapa (ES)', dataUrl: cacheArea.es, anchoPx: 480, altoPx: 430 },
                        { titulo: '2° Etapa (EE)', dataUrl: cacheArea.ee, anchoPx: 480, altoPx: 430 },
                        { titulo: '3° Etapa (EI)', dataUrl: cacheArea.of, anchoPx: 480, altoPx: 430 }
                    ],
                    { maxHeightMm: 62 }
                );
            }

            dibujarObservacionPDF(ar.obs, `Observación — Docentes de ${ar.nombre}`);
        });

        if (Array.isArray(docData.tablaAuditoriaOficial) && docData.tablaAuditoriaOficial.length > 0) {
            dibujarSubtitulo('Tabla Completa de Auditoría Docente (Ordenada por Promedio en Examen de Ingreso)');
            dibujarTablaAuto(
                [['Docente', 'Área', 'Comisiones', 'Alumnos', 'Prom. ES', 'Prom. EE', 'Prom. EI']],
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

        if (Array.isArray(docData.tablaAuditoriaTop90) && docData.tablaAuditoriaTop90.length > 0) {
            dibujarSubtitulo(
                'Tabla de Auditoría Docente con Mayor Tasa de Ingresantes (Ordenada por Cantidad)',
                `Limitado a Top ${fmtInt(docData.totalTop90 || 90)} mejores promedios`
            );
            dibujarTablaAuto(
                [['#', 'Docente', 'Área', 'Com.', 'Ingresantes', 'Tasa', 'Prom. ES', 'Prom. EE', 'Prom. EI']],
                docData.tablaAuditoriaTop90.map((d, idx) => [
                    idx + 1,
                    d.docente,
                    d.area,
                    Array.isArray(d.comisiones) ? d.comisiones.join(', ') : (d.comisiones || '-'),
                    `${fmtInt(d.cantAlumnos)} / ${fmtInt(d.totalAlumnosPadron)}`,
                    fmtPct(d.tasaIngresantes, 1),
                    d.cantAlumnos > 0 ? fmtNum(d.promedioES, 2) : '-',
                    d.cantAlumnos > 0 ? fmtNum(d.promedioEE, 2) : '-',
                    d.cantAlumnos > 0 ? fmtNum(d.promedioGlobal, 2) : '-'
                ]),
                {
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 8 },
                        1: { fontStyle: 'bold', halign: 'left' },
                        2: { halign: 'left', cellWidth: 21 },
                        3: { halign: 'center', cellWidth: 18 },
                        4: { halign: 'center', fontStyle: 'bold' },
                        5: { halign: 'center', fontStyle: 'bold' },
                        6: { halign: 'center' },
                        7: { halign: 'center' },
                        8: { halign: 'center', fontStyle: 'bold' }
                    }
                }
            );
            dibujarObservacionPDF('obs_docentes_top90', 'Observación — Auditoría Docente Ingresantes (Top 90)');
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

        // Tarjetas destacadas en grilla 2x2 para máxima legibilidad
        const gapEvoX = 4;
        const gapEvoY = 4;
        const cardEvoW = (W - gapEvoX) / 2;
        const cardEvoH = 29;
        asegurarEspacio(cardEvoH * 2 + gapEvoY + 5);

        const dibujarTarjetaEtapaEvo = (x, y, titulo, promVal, apObj, acentoColor) => {
            pdf.setFillColor(...C_BG_LIGHT);
            pdf.setDrawColor(...C_BORDER);
            pdf.setLineWidth(0.35);
            pdf.roundedRect(x, y, cardEvoW, cardEvoH, 2, 2, 'FD');

            pdf.setFillColor(...acentoColor);
            pdf.rect(x, y, cardEvoW, 1.8, 'F');

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8.8);
            pdf.setTextColor(...acentoColor);
            pdf.text(sanitizarTextoPDF(titulo).toUpperCase(), x + cardEvoW / 2, y + 7.5, { align: 'center' });

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(14);
            pdf.setTextColor(...C_NAVY_DARK);
            pdf.text(sanitizarTextoPDF(`Prom.: ${fmtNum(promVal, 2)}`), x + cardEvoW / 2, y + 16.5, { align: 'center' });

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9.2);
            pdf.setTextColor(...C_SLATE);
            const lineaAprob = `${fmtInt(apObj?.aprobados3)}/${fmtInt(apObj?.total)} (${fmtPct(apObj?.porcentaje, 1)}) aprobación 3 áreas`;
            pdf.text(sanitizarTextoPDF(lineaAprob), x + cardEvoW / 2, y + 24, { align: 'center' });
        };

        const yFila1 = estadoPDF.y;
        const yFila2 = estadoPDF.y + cardEvoH + gapEvoY;
        const xCol1 = M_LEFT;
        const xCol2 = M_LEFT + cardEvoW + gapEvoX;

        dibujarTarjetaEtapaEvo(xCol1, yFila1, '1° Seguimiento', pe.es, ap.es, C_SLATE);
        dibujarTarjetaEtapaEvo(xCol2, yFila1, '2° Ensayo', pe.ee, ap.ee, C_NAVY);
        dibujarTarjetaEtapaEvo(xCol1, yFila2, '3° Examen Ingreso', pe.of, ap.of, C_RED);

        // Cuarta tarjeta: Evolución Neta apilada con idéntico formato arriba (1°->3°) y abajo (2°->3°)
        pdf.setFillColor(...C_BG_LIGHT);
        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.35);
        pdf.roundedRect(xCol2, yFila2, cardEvoW, cardEvoH, 2, 2, 'FD');

        pdf.setFillColor(...C_GREEN);
        pdf.rect(xCol2, yFila2, cardEvoW, 1.8, 'F');

        // Mitad superior: 1° -> 3°
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.2);
        pdf.setTextColor(...C_NAVY);
        pdf.text('EVOLUCIÓN NETA (1° -> 3°)', xCol2 + cardEvoW / 2, yFila2 + 6.8, { align: 'center' });

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12.5);
        pdf.setTextColor(...(d13 >= 0 ? C_GREEN : C_RED));
        pdf.text(`${d13 >= 0 ? '+' : ''}${fmtNum(d13, 2)}`, xCol2 + cardEvoW / 2, yFila2 + 12.8, { align: 'center' });

        // Separador intermedio
        pdf.setDrawColor(...C_BORDER);
        pdf.setLineWidth(0.3);
        pdf.line(xCol2 + 6, yFila2 + 15.2, xCol2 + cardEvoW - 6, yFila2 + 15.2);

        // Mitad inferior: 2° -> 3° (mismo formato)
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.2);
        pdf.setTextColor(...C_NAVY);
        pdf.text('EVOLUCIÓN NETA (2° -> 3°)', xCol2 + cardEvoW / 2, yFila2 + 20.2, { align: 'center' });

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12.5);
        pdf.setTextColor(...(d23 >= 0 ? C_GREEN : C_RED));
        pdf.text(`${d23 >= 0 ? '+' : ''}${fmtNum(d23, 2)}`, xCol2 + cardEvoW / 2, yFila2 + 26.2, { align: 'center' });

        estadoPDF.y = yFila2 + cardEvoH + 6;

        if (esImagenDataUrl(imagenesCache.curvaEvolucion)) {
            dibujarSubtitulo('Curva Comparativa de Rendimiento entre Etapas');
            dibujarImagenCentrada(imagenesCache.curvaEvolucion, 860, 400, {
                maxWidthMm: W,
                maxHeightMm: 84
            });
        }

        dibujarObservacionPDF('obs_evolucion_curva', 'Observación — Evolución Cursillo vs Ingreso');

        const celdaNotaComparadaPDF = (notaIzq, notaDer) => {
            const texto = fmtNum(notaDer, 2);
            const ni = Number(notaIzq);
            const nd = Number(notaDer);
            if (notaIzq === null || notaIzq === undefined || notaDer === null || notaDer === undefined) return texto;
            if (!Number.isFinite(ni) || !Number.isFinite(nd)) return texto;
            const diff = nd - ni;
            if (diff > 1e-6) {
                return {
                    content: texto,
                    styles: { fillColor: [220, 252, 231], textColor: C_GREEN, fontStyle: 'bold', halign: 'center' }
                };
            }
            if (diff < -1e-6) {
                return {
                    content: texto,
                    styles: { fillColor: [254, 226, 226], textColor: C_RED, fontStyle: 'bold', halign: 'center' }
                };
            }
            return {
                content: texto,
                styles: { fillColor: [241, 245, 249], textColor: C_MUTED, fontStyle: 'bold', halign: 'center' }
            };
        };

        const dibujarTablaEvolucionPDF = (filasEvo, { tituloSeccion, etapaIzq, etapaIzqTituloPDF, colorHeaderIzq, modoEtiqueta, obsKey, obsTitulo }) => {
            if (!Array.isArray(filasEvo) || filasEvo.length === 0) return;
            dibujarSubtitulo(tituloSeccion, `Mostrando Top ${filasEvo.length}`);

            dibujarTablaAuto(
                [
                    [
                        { content: 'Orden Prom.', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                        { content: 'Postulante', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
                        { content: 'Com.', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                        { content: etapaIzqTituloPDF, colSpan: 4, styles: { fillColor: colorHeaderIzq, halign: 'center' } },
                        { content: '3° Examen de Ingreso (EI)', colSpan: 4, styles: { fillColor: [155, 29, 32], halign: 'center' } },
                        { content: `Delta (${modoEtiqueta})`, rowSpan: 2, styles: { halign: 'center', valign: 'middle' } }
                    ],
                    ['Mat', 'Len', 'Dib', 'Prom.', 'Mat', 'Len', 'Dib', 'Prom.']
                ],
                filasEvo.map((al) => {
                    const izMat = etapaIzq === 'es' ? al.matES : al.matEE;
                    const izLen = etapaIzq === 'es' ? al.lenES : al.lenEE;
                    const izDib = etapaIzq === 'es' ? al.dibES : al.dibEE;
                    const izProm = etapaIzq === 'es' ? al.promES : al.promEE;
                    const d = Number(al.delta ?? 0);
                    return [
                        al.ordenMerito ?? '-',
                        `${al.apellido || ''}, ${al.nombre || ''}`.replace(/^,\s*/, ''),
                        al.comision || '-',
                        fmtNum(izMat, 2),
                        fmtNum(izLen, 2),
                        fmtNum(izDib, 2),
                        fmtNum(izProm, 2),
                        celdaNotaComparadaPDF(izMat, al.matOF),
                        celdaNotaComparadaPDF(izLen, al.lenOF),
                        celdaNotaComparadaPDF(izDib, al.dibOF),
                        fmtNum(al.promOF, 2),
                        {
                            content: `${d >= 0 ? '+' : ''}${fmtNum(d, 2)}`,
                            styles: { textColor: d >= 0 ? C_GREEN : C_RED, fontStyle: 'bold', halign: 'center' }
                        }
                    ];
                }),
                {
                    headStyles: { fontSize: 6.9, cellPadding: 1.5 },
                    bodyStyles: { fontSize: 6.9, cellPadding: 1.4 },
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 13, fontStyle: 'bold' },
                        1: { halign: 'left', fontStyle: 'bold' },
                        2: { halign: 'center', cellWidth: 12 },
                        3: { halign: 'center', cellWidth: 12 },
                        4: { halign: 'center', cellWidth: 12 },
                        5: { halign: 'center', cellWidth: 12 },
                        6: { halign: 'center', cellWidth: 13.5, fontStyle: 'bold', fillColor: C_BG_LIGHT },
                        7: { halign: 'center', cellWidth: 12 },
                        8: { halign: 'center', cellWidth: 12 },
                        9: { halign: 'center', cellWidth: 12 },
                        10: { halign: 'center', cellWidth: 13.5, fontStyle: 'bold', fillColor: C_BG_LIGHT },
                        11: { halign: 'center', cellWidth: 18, fontStyle: 'bold' }
                    }
                }
            );
            dibujarObservacionPDF(obsKey, obsTitulo);
        };

        if (config.evolucion?.incluirMatriz !== false) {
            dibujarTablaEvolucionPDF(
                ev.mejoresEvoluciones1a3 || ev.mejoresEvoluciones,
                {
                    tituloSeccion: 'Matriz Comparativa — Mejores Evoluciones (1° Seguimiento -> 3° Ingreso · Sin ausentes)',
                    etapaIzq: 'es',
                    etapaIzqTituloPDF: '1° Eval. Seguimiento (ES)',
                    colorHeaderIzq: C_SLATE,
                    modoEtiqueta: '1° -> 3°',
                    obsKey: 'obs_evolucion_matriz',
                    obsTitulo: 'Observación — Mejores Evoluciones (1° Seguimiento -> 3° Ingreso)'
                }
            );
            dibujarTablaEvolucionPDF(
                ev.mejoresEvoluciones2a3,
                {
                    tituloSeccion: 'Matriz Comparativa — Mejores Evoluciones (2° Ensayo -> 3° Ingreso · Sin ausentes)',
                    etapaIzq: 'ee',
                    etapaIzqTituloPDF: '2° Ensayo de Examen (EE)',
                    colorHeaderIzq: [27, 57, 106],
                    modoEtiqueta: '2° -> 3°',
                    obsKey: 'obs_evolucion_matriz_2a3',
                    obsTitulo: 'Observación — Mejores Evoluciones (2° Ensayo -> 3° Ingreso)'
                }
            );
            dibujarTablaEvolucionPDF(
                ev.peoresEvoluciones2a3,
                {
                    tituloSeccion: 'Matriz Comparativa — Peores 20 Evoluciones (2° Ensayo -> 3° Ingreso · Sin ausentes)',
                    etapaIzq: 'ee',
                    etapaIzqTituloPDF: '2° Ensayo de Examen (EE)',
                    colorHeaderIzq: [27, 57, 106],
                    modoEtiqueta: '2° -> 3°',
                    obsKey: 'obs_evolucion_peores_2a3',
                    obsTitulo: 'Observación — Peores 20 Evoluciones (2° Ensayo -> 3° Ingreso)'
                }
            );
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
