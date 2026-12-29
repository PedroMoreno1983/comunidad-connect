'use client';

import { Loader2, Mic, Square } from 'lucide-react';
import { useVoiceNote } from '@/hooks/useVoiceNote';

/** Botón de micrófono del chat: graba, transcribe y deja el texto en la caja para revisarlo. */
export function VoiceNoteButton({ onText, onError, disabled, className = '' }: {
    onText: (text: string) => void;
    onError: (message: string) => void;
    disabled?: boolean;
    className?: string;
}) {
    const { state, toggle } = useVoiceNote({ onText, onError });
    const label = state === 'recording' ? 'Terminar nota de voz' : state === 'transcribing' ? 'Transcribiendo la nota de voz' : 'Grabar nota de voz';
    return (
        <button
            type="button"
            onClick={toggle}
            disabled={state === 'transcribing' || (disabled && state !== 'recording')}
            aria-label={label}
            aria-pressed={state === 'recording'}
            title={state === 'idle' ? 'Graba hasta 2 minutos. El texto queda en la caja para que lo revises antes de enviarlo.' : label}
            className={`${className} ${state === 'recording' ? 'animate-pulse text-[var(--cc-rose-text)]' : ''}`}
        >
            {state === 'transcribing' ? <Loader2 className="h-4 w-4 animate-spin" /> : state === 'recording' ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
        </button>
    );
}
