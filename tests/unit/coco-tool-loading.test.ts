/**
 * Herramientas que se cargan solo al necesitarlas, y el ciclo con Sonnet 5.6
 * (no admite obligar una herramienta ni reenviar razonamiento de otro contexto).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type Anthropic from '@anthropic-ai/sdk';
import { TOOL_DEFINITIONS, isToolOfferedFor } from '@/lib/coco/tools';
import { CORE_TOOLS, loadTools, withKnownReferences } from '@/lib/coco/toolLoading';
import { conversationForModel, traceForStorage } from '@/lib/coco/turnMemory';
import type { ConversationMessage } from '@/lib/coco/session-store';

type Tool = { name: string; description: string; input_schema: Record<string, unknown> };
type Sent = Tool & { defer_loading?: boolean; type?: string };
const offeredTo = (role: string) => (TOOL_DEFINITIONS as unknown as Tool[]).filter(tool => isToolOfferedFor(tool.name, role, 'web'));

const search = (names: string[]) => [
    { type: 'server_tool_use', id: 'srv1', name: 'tool_search_tool_regex', input: { pattern: names.join('|') } },
    { type: 'tool_search_tool_result', tool_use_id: 'srv1', content: { type: 'tool_search_tool_search_result', tool_references: names.map(name => ({ type: 'tool_reference', tool_name: name })) } },
];

beforeEach(() => vi.unstubAllEnvs());

describe('carga de herramientas', () => {
    it('las frecuentes existen en el catálogo', () => {
        const names = new Set(TOOL_DEFINITIONS.map(tool => tool.name as string));
        expect([...CORE_TOOLS].filter(name => !names.has(name))).toEqual([]);
    });

    it.each(['resident', 'concierge', 'admin'])('%s: no se pierde ninguna herramienta y las diferidas están en el índice', role => {
        const offered = offeredTo(role);
        const { tools, index } = loadTools(offered);
        const sent = tools as unknown as Sent[];
        expect(sent[0].type).toBe('tool_search_tool_regex_20251119');
        expect(sent[0].defer_loading).toBeUndefined();
        expect(sent.slice(1).map(tool => tool.name).sort()).toEqual(offered.map(tool => tool.name).sort());
        const listed = new Set(index.split('\n').at(-1)!.split(', '));
        expect(sent.slice(1).filter(tool => Boolean(tool.defer_loading) !== listed.has(tool.name))).toEqual([]);
    });

    it.each(['resident', 'concierge', 'admin'])('%s: lo que ocupa contexto baja a menos de la mitad', role => {
        const offered = offeredTo(role);
        const { tools, index } = loadTools(offered);
        const loaded = JSON.stringify((tools as unknown as Sent[]).filter(tool => !tool.defer_loading)).length + index.length;
        expect(loaded).toBeLessThan(JSON.stringify(offered).length / 2);
    });

    it('con pocas herramientas (cuenta personal) van todas cargadas, sin buscador', () => {
        const few = offeredTo('resident').slice(0, 6);
        expect(loadTools(few)).toMatchObject({ tools: few, index: '' });
    });
});

describe('búsquedas guardadas', () => {
    const history = (names: string[]) => [{ role: 'assistant', content: [...search(names), { type: 'tool_use', id: 't', name: names[0], input: {} }] }] as unknown as Anthropic.MessageParam[];

    it('la búsqueda se guarda con el turno, sin razonamiento', () => {
        const stored = traceForStorage([
            { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }, ...search(['search_parking']), { type: 'tool_use', id: 't', name: 'search_parking', input: {} }] },
            { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: '{}' }] },
        ]);
        expect((stored[0].content as Array<{ type: string }>).map(block => block.type)).toEqual(['server_tool_use', 'tool_search_tool_result', 'tool_use']);
    });

    it('quita la cita a una herramienta que ya no se ofrece', () => {
        const text = JSON.stringify(withKnownReferences(history(['search_parking', 'book_parking']), new Set(['search_parking'])));
        expect(text).toContain('"tool_name":"search_parking"');
        expect(text).not.toContain('"tool_name":"book_parking"');
    });

    it('sin buscador en el turno, quita la búsqueda y deja la llamada', () => {
        const [message] = withKnownReferences(history(['search_parking']), new Set());
        expect((message.content as Array<{ type: string }>).map(block => block.type)).toEqual(['tool_use']);
    });

    it('una tarjeta pendiente se retoma sin el razonamiento de otro contexto', () => {
        const waiting: ConversationMessage[] = [
            { role: 'user', content: 'Registra a Paula' },
            { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'v', name: 'register_visitor', input: {} }] },
        ];
        expect((conversationForModel(waiting)[1].content as Array<{ type: string }>).map(block => block.type)).toEqual(['tool_use']);
    });
});
