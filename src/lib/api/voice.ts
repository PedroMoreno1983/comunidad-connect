/** Notas de voz del chat de CoCo: del audio al texto que la persona revisa antes de enviar. */
export const VoiceService = {
    async transcribe(wav: ArrayBuffer): Promise<string> {
        const response = await fetch('/api/coco/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
        const data = await response.json().catch(() => ({})) as { text?: string; error?: string };
        if (!response.ok || !data.text) throw new Error(data.error || 'No pude transcribir el audio. Escribe tu mensaje.');
        return data.text;
    },
};
