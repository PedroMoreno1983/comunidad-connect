import sharp from 'sharp';
import { enforceAiBudget, estimateAiCostCents, estimateTokensFromText, isAiBudgetExceededError, recordAiUsage } from '@/lib/ai/budget';
import { estimatePdfTokens } from '@/lib/coco/pdfTokens';
import { extractPdfText } from '@/lib/coco/pdfText';
import { hasBillData, parsePersonalBill, pdfUsesTextPath, visionToPersonalBill } from './personalBill';
import type { PersonalBillExtract } from '@/lib/types';

/**
 * Lee una boleta personal. Si el PDF trae texto, usa el lector actual.
 * Una foto (JPG, PNG o HEIC) o un PDF escaneado se lee con Gemini, el mismo
 * proveedor que ya transcribe documentos de la comunidad. El titular confirma
 * después: aquí no se guarda nada.
 */

export const PDF_LIMIT = 3 * 1024 * 1024;
export const IMAGE_LIMIT = 4 * 1024 * 1024;
export const VISION_PERMISSION_REQUIRED = 'vision_permission_required';

const PROMPT = `Eres un lector de boletas chilenas de servicios del hogar (luz, agua, gas, internet, celular o autopistas).
Devuelve solo JSON:
{"customerNumber":"","company":"","amount":null,"dueDate":"","servicePeriod":""}
customerNumber es el n° de cliente, de servicio o de cuenta tal como aparece, con el guion verificador si lo tiene. No uses el RUT de la empresa ni el de un ejecutivo.
company es el nombre comercial de la empresa que cobra (Enel, Aguas Andinas, Metrogas, VTR, etc.).
amount es el total a pagar en pesos chilenos, entero. En Chile el punto separa miles y la coma los decimales. Si no está claro, null.
dueDate es el vencimiento en AAAA-MM-DD. Si no está claro, "".
servicePeriod es el mes consumido o facturado en AAAA-MM. Si el período cruza dos meses, usa el mes en que termina. Si no está claro, "".
No inventes. Si hay dos boletas o dos montos que se contradicen, deja ese campo vacío.`;

export class PersonalBillReadError extends Error {
    constructor(message: string, public status = 422, public retry = false, public code?: string) {
        super(message);
        this.name = 'PersonalBillReadError';
    }
}

export type BillFileKind = 'pdf' | 'jpeg' | 'png' | 'heic';

export function classifyBillFile(file: { name: string; type: string }): BillFileKind | null {
    const name = file.name.toLowerCase();
    const type = file.type.toLowerCase();
    if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
    if (type === 'image/jpeg' || name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpeg';
    if (type === 'image/png' || name.endsWith('.png')) return 'png';
    if (type === 'image/heic' || type === 'image/heif' || name.endsWith('.heic') || name.endsWith('.heif')) return 'heic';
    return null;
}

/** Firma del archivo, no el nombre: un .jpg que no es una foto no se manda al modelo. */
export function sniffBillBytes(bytes: Uint8Array): BillFileKind | null {
    if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('ascii') === '%PDF-') return 'pdf';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('ascii') === 'ftyp') {
        const brand = Buffer.from(bytes.subarray(8, 12)).toString('ascii');
        if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return 'heic';
    }
    return null;
}

export interface BillReadContext {
    userId: string;
    communityId: string | null;
    role: string | null;
}

export async function readPersonalBillFile(file: File, context: BillReadContext, options?: { pdf?: number; image?: number; allowVision?: boolean }): Promise<PersonalBillExtract> {
    const pdfLimit = options?.pdf ?? PDF_LIMIT;
    const imageLimit = options?.image ?? IMAGE_LIMIT;
    const declared = classifyBillFile(file);
    if (!declared) throw new PersonalBillReadError('Sube un PDF o una foto JPG, PNG o HEIC.', 400);
    const bytes = Buffer.from(await file.arrayBuffer());
    const sniffed = sniffBillBytes(bytes);
    if (!sniffed || sniffed !== declared) {
        throw new PersonalBillReadError('No pude abrir el archivo. Revisa que sea un PDF o una foto sin contraseña.', 422);
    }
    if (sniffed === 'pdf') {
        if (bytes.length > pdfLimit) throw new PersonalBillReadError('El PDF debe pesar hasta 3 MB.', 413);
        let text = '';
        try {
            text = (await extractPdfText(bytes)).text;
        } catch {
            throw new PersonalBillReadError('No pude abrir el PDF. Revisa que sea una boleta PDF sin contraseña.', 422);
        }
        const parsed = parsePersonalBill(text.slice(0, 120_000));
        if (pdfUsesTextPath(text, parsed)) {
            if (!hasBillData(parsed)) {
                throw new PersonalBillReadError('No encontré datos legibles. Descarga el PDF original de la empresa o completa los campos a mano.', 422);
            }
            return parsed;
        }
        requireVisionPermission(options?.allowVision);
        return readWithVision(bytes, 'application/pdf', context);
    }
    if (bytes.length > imageLimit) throw new PersonalBillReadError('La foto debe pesar hasta 4 MB.', 413);
    requireVisionPermission(options?.allowVision);
    const image = await imageForVision(bytes, sniffed);
    return readWithVision(image.bytes, image.mime, context);
}

function requireVisionPermission(allowed: boolean | undefined) {
    if (!allowed) throw new PersonalBillReadError('Este archivo necesita lectura asistida. Puedes autorizarla o ingresar los datos a mano.', 422, false, VISION_PERMISSION_REQUIRED);
}

/** Deja la foto en un JPG chico. Si el teléfono manda HEIC y no se puede convertir, Gemini lo recibe igual. */
async function imageForVision(bytes: Buffer, kind: Exclude<BillFileKind, 'pdf'>): Promise<{ bytes: Buffer; mime: string }> {
    try {
        const jpeg = await sharp(bytes, { failOn: 'none', limitInputPixels: 24_000_000 })
            .rotate()
            .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 82 })
            .toBuffer();
        if (jpeg.length > 0 && jpeg.length <= PDF_LIMIT) return { bytes: jpeg, mime: 'image/jpeg' };
    } catch {
        if (kind === 'heic' && bytes.length <= PDF_LIMIT) return { bytes, mime: 'image/heic' };
        throw new PersonalBillReadError('No pude abrir la foto. Prueba con JPG o PNG.', 422);
    }
    if (kind === 'heic') {
        if (bytes.length <= PDF_LIMIT) return { bytes, mime: 'image/heic' };
        throw new PersonalBillReadError('La foto HEIC es muy pesada. En el teléfono, compártela como JPG.', 413);
    }
    return { bytes, mime: kind === 'png' ? 'image/png' : 'image/jpeg' };
}

async function readWithVision(bytes: Buffer, mime: string, context: BillReadContext): Promise<PersonalBillExtract> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
        throw new PersonalBillReadError('La lectura de fotos y PDF escaneados no está disponible ahora. Si tienes el PDF original, súbelo, o completa los datos a mano.', 503);
    }
    const model = process.env.GEMINI_EXTRACT_MODEL || 'gemini-2.5-flash-lite';
    const usage = {
        communityId: context.communityId, userId: context.userId, role: context.role,
        module: 'resident.personal_bill', provider: 'gemini' as const, model, actionType: 'extraction' as const,
    };
    // Una imagen ya achicada a 1600 px son ~1.600 tokens. Un PDF se cobra por página.
    const estimatedPrompt = estimateTokensFromText(PROMPT) + (mime === 'application/pdf' ? estimatePdfTokens(bytes.toString('base64')) : 1_600);
    try {
        await enforceAiBudget({ ...usage, estimatedPromptTokens: estimatedPrompt, estimatedCompletionTokens: 400 });
    } catch (error) {
        if (isAiBudgetExceededError(error)) throw new PersonalBillReadError(error.message, 429);
        throw error;
    }
    let response: Response;
    try {
        response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
                systemInstruction: { role: 'system', parts: [{ text: PROMPT }] },
                contents: [{ role: 'user', parts: [{ text: 'Lee esta boleta.' }, { inlineData: { mimeType: mime, data: bytes.toString('base64') } }] }],
                generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 800 },
            }),
            signal: AbortSignal.timeout(45_000),
        });
    } catch {
        throw new PersonalBillReadError('No pude leer la boleta ahora. Intenta de nuevo en unos minutos.', 502, true);
    }
    if (!response.ok) {
        const retry = response.status === 429 || response.status >= 500;
        throw new PersonalBillReadError(retry
            ? 'No pude leer la boleta ahora. Intenta de nuevo en unos minutos.'
            : 'No pude leer la foto. Completa los datos a mano.', retry ? 502 : 422, retry);
    }
    const payload = await response.json() as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const output = String(payload.candidates?.[0]?.content?.parts?.[0]?.text || '');
    const inputTokens = Number(payload.usageMetadata?.promptTokenCount ?? estimatedPrompt);
    const completionTokens = Number(payload.usageMetadata?.candidatesTokenCount ?? estimateTokensFromText(output));
    const recorded = {
        ...usage, promptTokens: inputTokens, completionTokens, totalTokens: inputTokens + completionTokens,
        estimatedCostCents: estimateAiCostCents({ provider: 'gemini', model, promptTokens: inputTokens, completionTokens }),
        metadata: { mime },
    };
    let parsed: PersonalBillExtract;
    try {
        const value = JSON.parse(output.replace(/^\s*```json\s*|\s*```$/g, '')) as unknown;
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('formato');
        parsed = visionToPersonalBill(value as Record<string, unknown>);
    } catch {
        await recordAiUsage({ ...recorded, status: 'error' });
        throw new PersonalBillReadError('No encontré datos legibles en la foto. Completa los campos a mano.', 422);
    }
    await recordAiUsage({ ...recorded, status: 'success' });
    if (!hasBillData(parsed)) {
        throw new PersonalBillReadError('No encontré datos legibles en la foto. Completa los campos a mano.', 422);
    }
    return parsed;
}
