import express from 'express';
import puppeteer from 'puppeteer';
import PDFMerger from 'pdf-merger-js';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import multer from 'multer';

const app = express();
const port = 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public')); // Servir archivos estáticos

// Configurar multer para archivos temporales (Multer 2.x)
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = './temp-uploads';
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        cb(null, `${Date.now()}-${file.originalname}`);
    }
});
const upload = multer({
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB límite
        files: 1 // Solo un archivo
    },
    fileFilter: function (req, file, cb) {
        // Solo archivos de texto y JSON
        const allowedTypes = ['text/plain', 'application/json', 'text/csv'];
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Solo se permiten archivos de texto, JSON o CSV'));
        }
    }
});

// Función para generar PDFs
async function generatePDFsFromUrls(urls, settings, progressCallback) {
    const browser = await puppeteer.launch({
        headless: 'new', // Nueva sintaxis para Puppeteer 24.x
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-web-security',
            '--disable-features=VizDisplayCompositor'
        ]
    });

    const pdfPaths = [];
    const tempDir = './temp-pdfs';

    // Crear directorio temporal
    if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
    }

    try {
        for (let i = 0; i < urls.length; i++) {
            const url = urls[i];

            // Progreso: mostrar inicio de procesamiento
            if (progressCallback) {
                progressCallback({
                    current: i + 1,
                    total: urls.length,
                    message: `Procesando URL ${i + 1}: ${url}`,
                    url: url
                });
            }

            console.log(`Procesando ${i + 1}/${urls.length}: ${url}`);

            const page = await browser.newPage();

            // Configurar viewport personalizado si settings.width/height o formato especial
            if (settings.width && settings.height) {
                await page.setViewport({ width: parseInt(settings.width), height: parseInt(settings.height) });
            } else if (settings.format === 'completo' || settings.format === 'continuo' || settings.fullPage) {
                await page.setViewport({ width: parseInt(settings.width) || 1920, height: 1080 });
            } else if (settings.format === 'ancho') {
                await page.setViewport({ width: 1920, height: 1080 });
            } else {
                await page.setViewport({ width: 1200, height: 800 });
            }

            // Configurar headers personalizados
            await page.setExtraHTTPHeaders({
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            });

            try {
                // Navegar a la URL
                await page.goto(url, {
                    waitUntil: 'networkidle2',
                    timeout: 60000
                });

                // Esperar tiempo adicional para JavaScript
                await new Promise(r => setTimeout(r, settings.waitTime || 2000));

                // Agregar encabezado con la URL al principio de cada página
                if (settings.includeUrlHeader !== false) {
                    await page.evaluate((url) => {
                        // Crear el encabezado con la URL
                        const header = document.createElement('div');
                        header.style.cssText = `
                            position: relative;
                            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                            color: white;
                            padding: 12px 20px;
                            margin: 0 0 20px 0;
                            border-radius: 8px;
                            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
                            font-size: 14px;
                            font-weight: 500;
                            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                            z-index: 9999;
                        `;
                        header.innerHTML = `
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-size: 16px;">🌐</span>
                                <span>Página web:</span>
                                <span style="font-weight: 600; opacity: 0.9;">${url}</span>
                            </div>
                        `;

                        // Insertar al principio del body
                        document.body.insertBefore(header, document.body.firstChild);
                    }, url);
                }

                // Si el formato es 'completo' o 'continuo', obtener la altura real del contenido
                let pageHeight = null;
                if (settings.format === 'completo' || settings.format === 'continuo' || settings.fullPage) {
                    pageHeight = await page.evaluate(() => {
                        return Math.max(
                            document.body.scrollHeight,
                            document.body.offsetHeight,
                            document.documentElement.clientHeight,
                            document.documentElement.scrollHeight,
                            document.documentElement.offsetHeight
                        );
                    });
                    console.log(`Altura detectada de la página: ${pageHeight}px`);
                }

                // Generar PDF
                const pdfPath = path.join(tempDir, `page-${i + 1}.pdf`);
                await page.pdf({
                    path: pdfPath,
                    // Si settings.width/height están definidos, usar tamaño personalizado
                    ...((settings.width && settings.height)
                        ? {
                            width: typeof settings.width === 'number' ? `${settings.width}px` : settings.width,
                            height: typeof settings.height === 'number' ? `${settings.height}px` : settings.height,
                            printBackground: settings.includeBackground !== false,
                            margin: {
                                top: `${settings.margins?.top || 20}px`,
                                right: `${settings.margins?.right || 20}px`,
                                bottom: `${settings.margins?.bottom || 20}px`,
                                left: `${settings.margins?.left || 20}px`
                            },
                            displayHeaderFooter: settings.includeFooter !== false,
                            headerTemplate: '<div></div>',
                            footerTemplate: settings.includeFooter !== false ?
                                `<div style="font-size:10px; text-align:center; width:100%; margin-top:10px;">
                                    Página <span class="pageNumber"></span> de <span class="totalPages"></span> - ${url}
                                </div>` : '<div></div>'
                        }
                        : (settings.format === 'completo' || settings.format === 'continuo' || settings.fullPage)
                            ? {
                                width: settings.width || '1920px',
                                height: pageHeight ? `${pageHeight + 40}px` : 'auto',
                                printBackground: settings.includeBackground !== false,
                                margin: {
                                    top: '0px',
                                    right: '0px',
                                    bottom: '0px',
                                    left: '0px'
                                },
                                displayHeaderFooter: false,
                                pageRanges: '', // Sin división de páginas para formato continuo
                                preferCSSPageSize: settings.format === 'continuo'
                            }
                            : (settings.format === 'ancho'
                                ? {
                                    width: '1920px',
                                    height: '1080px',
                                    printBackground: settings.includeBackground !== false,
                                    margin: {
                                        top: `${settings.margins?.top || 20}px`,
                                        right: `${settings.margins?.right || 20}px`,
                                        bottom: `${settings.margins?.bottom || 20}px`,
                                        left: `${settings.margins?.left || 20}px`
                                    },
                                    displayHeaderFooter: settings.includeFooter !== false,
                                    headerTemplate: '<div></div>',
                                    footerTemplate: settings.includeFooter !== false ?
                                        `<div style="font-size:10px; text-align:center; width:100%; margin-top:10px;">
                                            Página <span class="pageNumber"></span> de <span class="totalPages"></span> - ${url}
                                        </div>` : '<div></div>'
                                }
                                : {
                                    format: settings.format || 'A4',
                                    landscape: settings.orientation === 'landscape',
                                    printBackground: settings.includeBackground !== false,
                                    margin: {
                                        top: `${settings.margins?.top || 20}px`,
                                        right: `${settings.margins?.right || 20}px`,
                                        bottom: `${settings.margins?.bottom || 20}px`,
                                        left: `${settings.margins?.left || 20}px`
                                    },
                                    displayHeaderFooter: settings.includeFooter !== false,
                                    headerTemplate: '<div></div>',
                                    footerTemplate: settings.includeFooter !== false ?
                                        `<div style="font-size:10px; text-align:center; width:100%; margin-top:10px;">
                                            Página <span class="pageNumber"></span> de <span class="totalPages"></span> - ${url}
                                        </div>` : '<div></div>'
                                }
                            )
                    )
                });

                pdfPaths.push(pdfPath);
                // Mejor barra de progreso: mostrar avance por cada página
                if (progressCallback) {
                    progressCallback({
                        current: i + 1,
                        total: urls.length,
                        message: `PDF generado para ${url} (${i + 1}/${urls.length})`,
                        url: url
                    });
                }
                console.log(`✓ PDF ${i + 1} generado: ${pdfPath}`);

            } catch (pageError) {
                console.error(`Error procesando ${url}:`, pageError.message);
                if (progressCallback) {
                    progressCallback({
                        current: i + 1,
                        total: urls.length,
                        message: `Error procesando ${url}: ${pageError.message}`,
                        url: url
                    });
                }
                // Continuar con las siguientes URLs
            } finally {
                await page.close();
            }
        }

        await browser.close();

        // Progreso: mensaje final solo cuando realmente termina
        if (progressCallback) {
            progressCallback({
                current: urls.length,
                total: urls.length,
                message: `¡Todos los PDFs generados y fusionados correctamente!`,
                done: true
            });
        }

        if (pdfPaths.length === 0) {
            throw new Error('No se pudo generar ningún PDF');
        }

        // Fusionar PDFs
        if (progressCallback) {
            progressCallback({
                current: urls.length,
                total: urls.length,
                message: `Fusionando ${pdfPaths.length} PDFs...`
            });
        }

        console.log(`Fusionando ${pdfPaths.length} PDFs...`);
        const merger = new PDFMerger();

        for (const pdfPath of pdfPaths) {
            if (fs.existsSync(pdfPath)) {
                await merger.add(pdfPath);
            }
        }

        const finalPdfPath = path.join('./temp-pdfs', `${settings.filename || 'documento-final.pdf'}`);
        await merger.save(finalPdfPath);

        // Limpiar archivos temporales individuales
        pdfPaths.forEach(pdfPath => {
            try {
                if (fs.existsSync(pdfPath)) {
                    fs.unlinkSync(pdfPath);
                }
            } catch (err) {
                console.error(`Error eliminando archivo temporal ${pdfPath}:`, err);
            }
        });

        return finalPdfPath;

    } catch (error) {
        await browser.close();
        throw error;
    }
}

// Endpoint para generar PDFs
app.post('/generate-pdf', async (req, res) => {
    try {
        const { urls, settings } = req.body;

        if (!urls || !Array.isArray(urls) || urls.length === 0) {
            return res.status(400).json({ error: 'Se requiere un array de URLs' });
        }

        // Filtrar URLs válidas
        const validUrls = urls.filter(url => {
            try {
                new URL(url);
                return true;
            } catch {
                return false;
            }
        });

        if (validUrls.length === 0) {
            return res.status(400).json({ error: 'No se encontraron URLs válidas' });
        }

        console.log(`Iniciando generación de PDF para ${validUrls.length} URLs`);

        const pdfPath = await generatePDFsFromUrls(validUrls, settings || {});

        // Verificar que el archivo existe
        if (!fs.existsSync(pdfPath)) {
            throw new Error('El archivo PDF no se generó correctamente');
        }

        // Leer el archivo
        const pdfBuffer = fs.readFileSync(pdfPath);
        const filename = settings?.filename || 'documento-final.pdf';

        // Configurar headers para descarga
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', pdfBuffer.length);

        // Enviar el archivo
        res.send(pdfBuffer);

        // Limpiar archivo temporal después de enviarlo
        setTimeout(() => {
            try {
                if (fs.existsSync(pdfPath)) {
                    fs.unlinkSync(pdfPath);
                }
            } catch (err) {
                console.error('Error limpiando archivo temporal:', err);
            }
        }, 5000);

    } catch (error) {
        console.error('Error generando PDF:', error);
        res.status(500).json({
            error: 'Error generando PDF',
            message: error.message
        });
    }
});

// Endpoint con progreso en tiempo real usando Server-Sent Events
app.post('/generate-pdf-stream', (req, res) => {
    const { urls, settings } = req.body;

    if (!urls || !Array.isArray(urls) || urls.length === 0) {
        return res.status(400).json({ error: 'Se requiere un array de URLs' });
    }

    // Configurar Server-Sent Events
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Cache-Control'
    });

    const sendProgress = (data) => {
        res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    // Filtrar URLs válidas
    const validUrls = urls.filter(url => {
        try {
            new URL(url);
            return true;
        } catch {
            return false;
        }
    });

    if (validUrls.length === 0) {
        sendProgress({ error: 'No se encontraron URLs válidas' });
        res.end();
        return;
    }

    generatePDFsFromUrls(validUrls, settings || {}, sendProgress)
        .then(pdfPath => {
            // Leer el archivo y enviarlo como base64
            const pdfBuffer = fs.readFileSync(pdfPath);
            const base64Pdf = pdfBuffer.toString('base64');

            sendProgress({
                completed: true,
                filename: settings?.filename || 'documento-final.pdf',
                data: base64Pdf
            });

            // Limpiar archivo temporal
            setTimeout(() => {
                try {
                    if (fs.existsSync(pdfPath)) {
                        fs.unlinkSync(pdfPath);
                    }
                } catch (err) {
                    console.error('Error limpiando archivo temporal:', err);
                }
            }, 5000);

            res.end();
        })
        .catch(error => {
            sendProgress({ error: error.message });
            res.end();
        });
});

// Endpoint para obtener información de una URL
app.post('/url-info', async (req, res) => {
    try {
        const { url } = req.body;

        if (!url) {
            return res.status(400).json({ error: 'URL requerida' });
        }

        const browser = await puppeteer.launch({
            headless: 'new',
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage'
            ]
        });

        const page = await browser.newPage();

        try {
            await page.goto(url, {
                waitUntil: 'domcontentloaded',
                timeout: 30000
            });

            const info = await page.evaluate(() => {
                return {
                    title: document.title,
                    description: document.querySelector('meta[name="description"]')?.content || '',
                    favicon: document.querySelector('link[rel="icon"]')?.href ||
                        document.querySelector('link[rel="shortcut icon"]')?.href || ''
                };
            });

            await browser.close();
            res.json(info);

        } catch (pageError) {
            await browser.close();
            res.status(400).json({
                error: 'Error accediendo a la URL',
                message: pageError.message
            });
        }

    } catch (error) {
        res.status(500).json({
            error: 'Error del servidor',
            message: error.message
        });
    }
});

// Limpiar archivos temporales al iniciar
function cleanupTempFiles() {
    const dirs = ['./temp-pdfs', './temp-uploads'];

    dirs.forEach(dir => {
        if (fs.existsSync(dir)) {
            const files = fs.readdirSync(dir);
            files.forEach(file => {
                const filePath = path.join(dir, file);
                try {
                    fs.unlinkSync(filePath);
                } catch (err) {
                    console.error(`Error eliminando ${filePath}:`, err);
                }
            });
        }
    });
}

// Endpoint para subir lista de URLs desde archivo
app.post('/upload-urls', upload.single('urlFile'), (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No se subió ningún archivo' });
        }

        const fileContent = fs.readFileSync(req.file.path, 'utf8');

        // Parsear URLs del archivo (puede ser TXT con una URL por línea, o JSON)
        let urls = [];

        if (req.file.mimetype === 'application/json') {
            const jsonData = JSON.parse(fileContent);
            urls = Array.isArray(jsonData) ? jsonData : jsonData.urls || [];
        } else {
            // Asumir archivo de texto con una URL por línea
            urls = fileContent.split('\n')
                .map(line => line.trim())
                .filter(line => line && !line.startsWith('#'));
        }

        // Limpiar archivo subido
        fs.unlinkSync(req.file.path);

        // Validar URLs
        const validUrls = urls.filter(url => {
            try {
                new URL(url);
                return true;
            } catch {
                return false;
            }
        });

        res.json({
            urls: validUrls,
            total: urls.length,
            valid: validUrls.length,
            invalid: urls.length - validUrls.length
        });

    } catch (error) {
        // Limpiar archivo en caso de error
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }

        res.status(500).json({
            error: 'Error procesando archivo',
            message: error.message
        });
    }
});

// Endpoint para obtener plantillas de configuración
app.get('/config-templates', (req, res) => {
    const templates = {
        web_article: {
            name: 'Artículo Web',
            settings: {
                format: 'A4',
                orientation: 'portrait',
                margins: { top: 25, right: 20, bottom: 25, left: 20 },
                waitTime: 3000,
                includeBackground: true,
                includeFooter: true
            }
        },
        presentation: {
            name: 'Presentación',
            settings: {
                format: 'A4',
                orientation: 'landscape',
                margins: { top: 15, right: 15, bottom: 15, left: 15 },
                waitTime: 4000,
                includeBackground: true,
                includeFooter: false
            }
        },
        documentation: {
            name: 'Documentación',
            settings: {
                format: 'A4',
                orientation: 'portrait',
                margins: { top: 30, right: 25, bottom: 30, left: 25 },
                waitTime: 2000,
                includeBackground: false,
                includeFooter: true
            }
        },
        report: {
            name: 'Reporte',
            settings: {
                format: 'Letter',
                orientation: 'portrait',
                margins: { top: 25, right: 25, bottom: 25, left: 25 },
                waitTime: 2500,
                includeBackground: true,
                includeFooter: true
            }
        }
    };

    res.json(templates);
});

// Endpoint para health check
app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage()
    });
});

// Endpoint para estadísticas
app.get('/stats', (req, res) => {
    const stats = {
        tempFiles: 0,
        tempDirSize: 0
    };

    try {
        if (fs.existsSync('./temp-pdfs')) {
            const files = fs.readdirSync('./temp-pdfs');
            stats.tempFiles = files.length;

            files.forEach(file => {
                const filePath = path.join('./temp-pdfs', file);
                const fileStats = fs.statSync(filePath);
                stats.tempDirSize += fileStats.size;
            });
        }
    } catch (err) {
        console.error('Error obteniendo estadísticas:', err);
    }

    res.json(stats);
});

// Servir página HTML principal
app.get('/', (req, res) => {
    const htmlContent = `
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Generador de PDF desde URLs</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; }
        .gradient-bg { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); }
        .card-shadow { box-shadow: 0 10px 25px rgba(0,0,0,0.1); }
    </style>
</head>
<body class="bg-gray-100">
    <div class="min-h-screen">
        <!-- Header -->
        <header class="gradient-bg text-white py-6">
            <div class="container mx-auto px-6">
                <h1 class="text-3xl font-bold text-center">🔄 Generador de PDF desde URLs</h1>
                <p class="text-center mt-2 opacity-90">Convierte páginas web en documentos PDF profesionales</p>
            </div>
        </header>

        <!-- Main Content -->
        <main class="container mx-auto px-6 py-8">
            <div class="max-w-4xl mx-auto">
                <!-- URL Input Card -->
                <div class="bg-white rounded-lg card-shadow p-6 mb-6">
                    <h2 class="text-xl font-semibold mb-4 text-gray-800">📋 URLs a Convertir</h2>
                    
                    <div id="url-container">
                        <div class="url-input-group mb-3 flex items-center gap-3">
                            <span class="bg-blue-100 text-blue-600 px-3 py-1 rounded-full text-sm font-medium">1</span>
                            <input type="url" class="flex-1 px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500" placeholder="https://ejemplo.com">
                            <button onclick="removeUrl(this)" class="text-red-500 hover:text-red-700 px-2">❌</button>
                        </div>
                    </div>
                    
                    <button onclick="addUrl()" class="text-blue-600 hover:text-blue-800 font-medium">+ Agregar URL</button>
                </div>

                <!-- Configuration Card -->
                <div class="bg-white rounded-lg card-shadow p-6 mb-6">
                    <h2 class="text-xl font-semibold mb-4 text-gray-800">⚙️ Configuración</h2>
                    
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-2">Nombre del archivo</label>
                            <input type="text" id="filename" value="documento-final.pdf" class="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500">
                        </div>
                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-2">Formato</label>
                            <select id="format" class="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500">
                                <option value="A4">A4</option>
                                <option value="A3">A3</option>
                                <option value="Letter">Letter</option>
                                <option value="Legal">Legal</option>
                                <option value="ancho" selected>Ancho (1920x1080)</option>
                                <option value="continuo">Continuo (sin cortes)</option>
                                <option value="completo">Completo (página completa)</option>
                            </select>
                        </div>
                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-2">Orientación</label>
                            <select id="orientation" class="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500">
                                <option value="portrait">Vertical</option>
                                <option value="landscape">Horizontal</option>
                            </select>
                        </div>
                        <div>
                            <label class="block text-sm font-medium text-gray-700 mb-2">Tiempo de espera (ms)</label>
                            <input type="number" id="waitTime" value="2000" min="1000" max="10000" step="500" class="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500">
                        </div>
                        <div class="col-span-2">
                            <label class="flex items-center space-x-3">
                                <input type="checkbox" id="includeUrlHeader" checked class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500">
                                <span class="text-sm font-medium text-gray-700">Incluir URL al inicio de cada página</span>
                            </label>
                        </div>
                        <!-- Tamaño personalizado (solo se muestra cuando se selecciona formato personalizado) -->
                        <div id="custom-size-section" class="col-span-2">
                            <h4 class="text-sm font-medium text-gray-700 mb-3">Tamaño personalizado</h4>
                            <div class="grid grid-cols-2 gap-4">
                                <div>
                                    <label class="block text-sm font-medium text-gray-700 mb-2">Ancho (px)</label>
                                    <input type="number" id="customWidth" value="1920" min="100" max="5000" class="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500">
                                </div>
                                <div>
                                    <label class="block text-sm font-medium text-gray-700 mb-2">Alto (px) - opcional</label>
                                    <input type="number" id="customHeight" value="1080" min="100" max="10000" class="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500">
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Progress Card (initially hidden) -->
                <div id="progress-card" class="bg-white rounded-lg card-shadow p-6 mb-6 hidden">
                    <h2 class="text-xl font-semibold mb-4 text-gray-800">📊 Progreso</h2>
                    <div class="w-full bg-gray-200 rounded-full h-4 mb-4">
                        <div id="progress-bar" class="bg-blue-600 h-4 rounded-full transition-all duration-300" style="width: 0%"></div>
                    </div>
                    <p id="progress-text" class="text-gray-600">Preparando...</p>
                </div>

                <!-- Generate Button -->
                <div class="text-center">
                    <button onclick="generatePDF()" id="generate-btn" class="bg-gradient-to-r from-blue-600 to-purple-600 text-white px-8 py-3 rounded-lg font-semibold hover:from-blue-700 hover:to-purple-700 transition-all duration-300 shadow-lg">
                        🚀 Generar PDF
                    </button>
                </div>
            </div>
        </main>
    </div>

    <script>
        let urlCounter = 1;

        function addUrl() {
            urlCounter++;
            const container = document.getElementById('url-container');
            const newGroup = document.createElement('div');
            newGroup.className = 'url-input-group mb-3 flex items-center gap-3';
            newGroup.innerHTML = \`
                <span class="bg-blue-100 text-blue-600 px-3 py-1 rounded-full text-sm font-medium">\${urlCounter}</span>
                <input type="url" class="flex-1 px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500" placeholder="https://ejemplo.com">
                <button onclick="removeUrl(this)" class="text-red-500 hover:text-red-700 px-2">❌</button>
            \`;
            container.appendChild(newGroup);
            updateUrlNumbers();
        }

        function removeUrl(button) {
            const groups = document.querySelectorAll('.url-input-group');
            if (groups.length > 1) {
                button.closest('.url-input-group').remove();
                updateUrlNumbers();
            }
        }

        function updateUrlNumbers() {
            const groups = document.querySelectorAll('.url-input-group');
            groups.forEach((group, index) => {
                const span = group.querySelector('span');
                span.textContent = index + 1;
            });
            urlCounter = groups.length;
        }

        function getUrls() {
            const inputs = document.querySelectorAll('.url-input-group input');
            return Array.from(inputs)
                .map(input => input.value.trim())
                .filter(url => url);
        }

        function getSettings() {
            const settings = {
                filename: document.getElementById('filename').value,
                format: document.getElementById('format').value,
                orientation: document.getElementById('orientation').value,
                waitTime: parseInt(document.getElementById('waitTime').value),
                includeBackground: true,
                includeFooter: true,
                includeUrlHeader: document.getElementById('includeUrlHeader').checked,
                margins: {
                    top: 20,
                    right: 20,
                    bottom: 20,
                    left: 20
                }
            };

            // Agregar ancho y alto personalizado si están definidos
            const customWidth = document.getElementById('customWidth').value;
            const customHeight = document.getElementById('customHeight').value;
            
            if (customWidth) {
                settings.width = customWidth;
            }
            if (customHeight) {
                settings.height = customHeight;
            }

            return settings;
        }

        async function generatePDF() {
            const urls = getUrls();
            const settings = getSettings();

            if (urls.length === 0) {
                alert('Por favor ingresa al menos una URL');
                return;
            }

            const generateBtn = document.getElementById('generate-btn');
            const progressCard = document.getElementById('progress-card');
            const progressBar = document.getElementById('progress-bar');
            const progressText = document.getElementById('progress-text');

            // Mostrar progreso
            generateBtn.disabled = true;
            generateBtn.textContent = '⏳ Generando...';
            progressCard.classList.remove('hidden');

            try {
                const response = await fetch('/generate-pdf', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ urls, settings })
                });

                if (!response.ok) {
                    const error = await response.json();
                    throw new Error(error.message || 'Error generando PDF');
                }

                // Crear enlace de descarga
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = settings.filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                window.URL.revokeObjectURL(url);

                // Actualizar progreso
                progressBar.style.width = '100%';
                progressText.textContent = '✅ ¡PDF generado exitosamente!';

                setTimeout(() => {
                    progressCard.classList.add('hidden');
                    progressBar.style.width = '0%';
                }, 3000);

            } catch (error) {
                console.error('Error:', error);
                alert('Error generando PDF: ' + error.message);
                progressText.textContent = '❌ Error: ' + error.message;
            } finally {
                generateBtn.disabled = false;
                generateBtn.textContent = '🚀 Generar PDF';
            }
        }

        // Simular progreso (en una implementación real, usarías Server-Sent Events)
        function simulateProgress() {
            const progressBar = document.getElementById('progress-bar');
            const progressText = document.getElementById('progress-text');
            
            let progress = 0;
            const interval = setInterval(() => {
                progress += Math.random() * 20;
                if (progress >= 90) {
                    progress = 90;
                    clearInterval(interval);
                }
                progressBar.style.width = progress + '%';
                progressText.textContent = \`Procesando... \${Math.round(progress)}%\`;
            }, 500);
        }

        // Mostrar/ocultar campos personalizados según el formato seleccionado
        document.getElementById('format').addEventListener('change', function() {
            const formatValue = this.value;
            const customSizeSection = document.getElementById('custom-size-section');
            
            if (formatValue === 'ancho' || formatValue === 'continuo' || formatValue === 'completo') {
                customSizeSection.classList.remove('hidden');
            } else {
                customSizeSection.classList.add('hidden');
            }
        });
    </script>
</body>
</html>
    `;

    res.send(htmlContent);
});

// Middleware de manejo de errores
app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(500).json({
        error: 'Error interno del servidor',
        message: err.message
    });
});

// Limpiar archivos temporales al iniciar
cleanupTempFiles();

// Limpiar archivos temporales periódicamente (cada hora)
setInterval(cleanupTempFiles, 60 * 60 * 1000);

// Iniciar servidor
app.listen(port, () => {
    console.log(`🚀 Servidor iniciado en http://localhost:${port}`);
    console.log(`📋 Endpoints disponibles:`);
    console.log(`   GET  /                    - Interfaz web`);
    console.log(`   POST /generate-pdf       - Generar PDF`);
    console.log(`   POST /generate-pdf-stream - Generar PDF con progreso`);
    console.log(`   POST /url-info          - Información de URL`);
    console.log(`   POST /upload-urls       - Subir archivo de URLs`);
    console.log(`   GET  /config-templates  - Plantillas de configuración`);
    console.log(`   GET  /health            - Estado del servidor`);
    console.log(`   GET  /stats             - Estadísticas`);
});

// Manejo de cierre limpio
process.on('SIGTERM', () => {
    console.log('🔄 Cerrando servidor...');
    cleanupTempFiles();
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('🔄 Cerrando servidor...');
    cleanupTempFiles();
    process.exit(0);
});