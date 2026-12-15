import { readStatement } from './statement';

// Cliente solamente. Ningún archivo se sube al servidor o al chat.
export async function readStatementPdf(file: File, signal: AbortSignal) {
    if (!file.size || file.size > 8 * 1024 * 1024) throw new Error('size');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('format');
    const pdf = await import('pdfjs-dist');
    signal.throwIfAborted();
    pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;
    const task = pdf.getDocument({
        data: bytes, isEvalSupported: false, disableFontFace: true, useWorkerFetch: false,
        useSystemFonts: false, stopAtErrors: true, verbosity: 0,
    });
    const cancel = () => { void task.destroy().catch(() => undefined); };
    signal.addEventListener('abort', cancel, { once:true });
    try {
        const doc = await task.promise;
        if (doc.numPages > 20) throw new Error('pages');
        let text = '';
        for (let index = 1; index <= doc.numPages; index++) {
            signal.throwIfAborted();
            const page = await doc.getPage(index);
            const content = await page.getTextContent();
            for (const item of content.items) {
                if (!('str' in item)) continue;
                text += item.str + (item.hasEOL ? '\n' : ' ');
                if (text.length > 100000) throw new Error('length');
            }
            text += '\n';
            page.cleanup();
        }
        return readStatement(text);
    } finally {
        signal.removeEventListener('abort', cancel);
        if (!signal.aborted) await task.destroy();
    }
}
