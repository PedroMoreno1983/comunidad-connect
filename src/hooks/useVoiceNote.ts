'use client';

import { useEffect, useRef, useState } from 'react';
import { VoiceService } from '@/lib/api';
import { encodeWav, MAX_VOICE_SECONDS, VOICE_SAMPLE_RATE } from '@/lib/coco/voiceRules';

export type VoiceNoteState = 'idle' | 'recording' | 'transcribing';

/** La grabación del navegador (webm u mp4), como WAV mono de 16 kHz. */
async function toWav(recording: Blob): Promise<ArrayBuffer> {
    const context = new AudioContext();
    try {
        const decoded = await context.decodeAudioData(await recording.arrayBuffer());
        const seconds = Math.min(decoded.duration, MAX_VOICE_SECONDS);
        const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(seconds * VOICE_SAMPLE_RATE)), VOICE_SAMPLE_RATE);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        return encodeWav((await offline.startRendering()).getChannelData(0));
    } finally {
        void context.close();
    }
}

/**
 * Graba con el micrófono y entrega el texto. Se detiene sola a los 2 minutos.
 * El micrófono se suelta al terminar, al cancelar y al salir de la pantalla.
 */
export function useVoiceNote({ onText, onError }: { onText: (text: string) => void; onError: (message: string) => void }) {
    const [state, setState] = useState<VoiceNoteState>('idle');
    const recorder = useRef<MediaRecorder | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const starting = useRef(false);
    const mounted = useRef(true);

    const release = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        recorder.current?.stream.getTracks().forEach(track => track.stop());
        recorder.current = null;
    };

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            release();
        };
    }, []);

    const start = async () => {
        if (state !== 'idle' || starting.current) return;
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            onError('Este dispositivo no permite grabar aquí. Escribe tu mensaje.');
            return;
        }
        starting.current = true;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!mounted.current) {
                stream.getTracks().forEach(track => track.stop());
                return;
            }
            const current = new MediaRecorder(stream);
            const chunks: Blob[] = [];
            current.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
            current.onstop = async () => {
                release();
                if (!mounted.current) return;
                setState('transcribing');
                try {
                    const text = await VoiceService.transcribe(await toWav(new Blob(chunks, { type: current.mimeType })));
                    if (mounted.current) onText(text);
                } catch (error) {
                    if (mounted.current) onError(error instanceof Error && error.name === 'Error' ? error.message : 'No pude leer la grabación. Inténtalo de nuevo.');
                } finally {
                    if (mounted.current) setState('idle');
                }
            };
            recorder.current = current;
            current.start();
            timer.current = setTimeout(() => { if (current.state === 'recording') current.stop(); }, MAX_VOICE_SECONDS * 1000);
            setState('recording');
        } catch (error) {
            release();
            onError(error instanceof DOMException && error.name === 'NotAllowedError'
                ? 'Necesito permiso para usar el micrófono. Actívalo en los ajustes del navegador o de la app.'
                : 'No pude usar el micrófono. Revisa que esté conectado o escribe tu mensaje.');
        } finally {
            starting.current = false;
        }
    };

    const stop = () => { if (recorder.current?.state === 'recording') recorder.current.stop(); };

    return { state, toggle: () => state === 'recording' ? stop() : void start() };
}
