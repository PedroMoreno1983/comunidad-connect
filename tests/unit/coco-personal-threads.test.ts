import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/coco/threads/route';
import { PATCH, DELETE } from '@/app/api/coco/threads/[id]/route';
import { defaultChatKey } from '@/lib/coco/webChatProfile';

const db = vi.hoisted(() => ({
    auth: vi.fn(), read: vi.fn(), list: vi.fn(), save: vi.fn(), update: vi.fn(), remove: vi.fn(),
}));
vi.mock('@/lib/server/agentIdentity', () => ({ getAuthenticatedAgentProfile: db.auth }));
vi.mock('@/lib/coco/session-store', () => ({
    DEFAULT_THREAD_TITLE: 'Nueva conversación', MAX_WEB_THREADS: 100,
    getSession: db.read, listWebThreads: db.list, saveSession: db.save,
    updateWebThreadMeta: db.update, deleteWebThread: db.remove,
}));

const id = '5fcfc871-18db-4142-8568-c0918ccd3814';
const params = Promise.resolve({ id });
const request = () => new NextRequest('http://localhost/api/coco/threads/' + id, { method: 'PATCH', body: JSON.stringify({ pinned: true }) });

beforeEach(() => {
    vi.resetAllMocks();
    db.auth.mockResolvedValue({ id: 'persona', role: 'resident', community_id: null });
    db.list.mockResolvedValue([]);
});

it('crea un hilo personal de su titular sin asignar una comunidad y lo reutiliza si sigue vacío', async () => {
    const created = await POST();
    expect(created.status).toBe(201);
    const { thread } = await created.json();
    expect(db.save).toHaveBeenCalledWith('web:persona:' + thread.id, expect.objectContaining({
        user_context: expect.objectContaining({ user_id: 'persona', community_id: '', role: 'resident' }),
    }));
    db.list.mockResolvedValue([thread]);
    expect((await (await POST()).json()).thread.id).toBe(thread.id);
    expect(db.save).toHaveBeenCalledTimes(1);
    expect((await (await GET()).json()).threads).toEqual([thread]);
    expect(db.list).toHaveBeenCalledWith('persona', '');
    expect(db.read).toHaveBeenCalledWith('web:personal:persona');
    expect(defaultChatKey('persona', 'condominio')).toBe('web:persona');
});

it('limita los cambios al usuario y al contexto autenticados', async () => {
    db.update.mockResolvedValue(true);
    db.remove.mockResolvedValue(false);
    expect((await PATCH(request(), { params })).status).toBe(200);
    expect(db.update).toHaveBeenCalledWith('persona', id, { pinned: true }, '');
    expect((await DELETE(request(), { params })).status).toBe(404);
    expect(db.remove).toHaveBeenCalledWith('persona', id, '');
});

it.each([null, { id: 'staff', role: 'admin', community_id: null }])('no abre hilos sin perfil autorizado (%j)', async profile => {
    db.auth.mockResolvedValue(profile);
    for (const res of [await GET(), await POST(), await PATCH(request(), { params }), await DELETE(request(), { params })]) {
        expect(res.status).toBe(401);
    }
    expect(db.list).not.toHaveBeenCalled();
    expect(db.save).not.toHaveBeenCalled();
    expect(db.remove).not.toHaveBeenCalled();
});
