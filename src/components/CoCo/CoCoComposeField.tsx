"use client";

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

const MAX_HEIGHT = 160;

/**
 * Campo para escribirle a CoCo: crece con el texto. Enter envía; Shift + Enter baja de línea.
 * Sin contorno propio: quien lo usa marca el foco una sola vez. Va con "!" porque el
 * contorno global (*:focus-visible) le gana a la clase normal.
 */
export const CoCoComposeField = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
    function CoCoComposeField({ className = "", ...props }, ref) {
        const field = useRef<HTMLTextAreaElement>(null);
        useImperativeHandle(ref, () => field.current as HTMLTextAreaElement);
        useLayoutEffect(() => {
            const element = field.current;
            if (!element) return;
            element.style.height = "auto";
            element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
        }, [props.value]);
        return (
            <textarea
                {...props}
                ref={field}
                rows={2}
                onKeyDown={event => {
                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                }}
                className={`block w-full resize-none overflow-y-auto !outline-hidden ${className}`}
            />
        );
    },
);
