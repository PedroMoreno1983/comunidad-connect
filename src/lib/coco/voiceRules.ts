/**
 * Notas de voz del chat, reglas compartidas por el navegador y el servidor
 * (módulo puro). El navegador graba, convierte a WAV mono de 16 kHz (lo aceptan
 * todos los transcriptores; el formato original cambia entre Chrome y Safari) y
 * el texto vuelve a la caja de mensaje: la persona lo revisa y lo envía.
 */
export const VOICE_SAMPLE_RATE = 16_000;
export const MAX_VOICE_SECONDS = 120;
/** 2 minutos a 16 bits son 3,84 MB; Vercel corta los cuerpos en 4,5 MB. */
export const MAX_VOICE_BYTES = 44 + VOICE_SAMPLE_RATE * 2 * (MAX_VOICE_SECONDS + 5);

/** WAV PCM de 16 bits, mono, desde muestras entre -1 y 1. */
export function encodeWav(samples: Float32Array, sampleRate = VOICE_SAMPLE_RATE): ArrayBuffer {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const ascii = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
    ascii(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    ascii(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, index) => {
        const value = Math.max(-1, Math.min(1, sample));
        view.setInt16(44 + index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    });
    return buffer;
}

export function isWav(bytes: Uint8Array): boolean {
    const tag = (start: number) => String.fromCharCode(...bytes.subarray(start, start + 4));
    return bytes.length > 44 && tag(0) === 'RIFF' && tag(8) === 'WAVE';
}
