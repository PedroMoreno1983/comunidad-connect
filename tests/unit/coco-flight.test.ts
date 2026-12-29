import { describe, expect, it } from 'vitest';
import { flightPoint, readPoint } from '@/components/CoCo/flight';

describe('CoCo flight', () => {
    const center = { x: .5, y: .5 };
    it('moves relative to the usable area, including keyboard steps', () => {
        expect(flightPoint(center, 16, -48, 160, 240)).toEqual({ x: .6, y: .3 });
    });
    it('keeps the button visible at the edges', () => {
        expect(flightPoint(center, -1000, 1000, 240, 500)).toEqual({ x: 0, y: 1 });
        expect(flightPoint(center, 1000, -1000, 0, 0)).toEqual({ x: 1, y: 0 });
    });
    it('restores normalized positions and rejects malformed preferences', () => {
        expect(readPoint(JSON.stringify(center))).toEqual(center);
        expect(readPoint('{"x":-2,"y":10}')).toEqual({ x: 0, y: 1 });
        for (const value of [null, 'null', '{', '{}', '{"x":"x","y":1}']) expect(readPoint(value)).toBeNull();
    });
});
