import { useEffect, useRef, useState } from 'react';

export function useCoCoMotion(loading: boolean) {
    const [typing, setTyping] = useState(false);
    const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timeout.current), []);
    function noteTyping(value: string) {
        clearTimeout(timeout.current);
        setTyping(Boolean(value.trim()));
        if (value.trim()) timeout.current = setTimeout(() => setTyping(false), 1050);
    }
    const motion = loading ? 'thinking' : typing ? 'typing' : 'idle';
    return { motion, noteTyping } as const;
}
