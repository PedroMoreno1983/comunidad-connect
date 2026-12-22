import { beforeEach, expect, it, vi } from 'vitest';
import { getWebChatProfile } from '@/lib/coco/webChatProfile';
import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';

const db = vi.hoisted(() => ({ user: vi.fn(), profile: vi.fn(), eq: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser: db.user } }) }));
vi.mock('@/lib/supabase/supabaseAdmin', () => ({
    getSupabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: db.eq }) }) }),
}));

beforeEach(() => {
    vi.resetAllMocks();
    db.user.mockResolvedValue({ data: { user: {
        id: 'personal', user_metadata: { role: 'admin', community_id: 'ajena', unit_id: 'otra' },
    } }, error: null });
    db.eq.mockReturnValue({ maybeSingle: db.profile });
    db.profile.mockResolvedValue({ data: null, error: null });
});

it('restringe la identidad sin fila al chat personal sin importar los metadatos', async () => {
    expect(await getAuthenticatedAgentProfile()).toBeNull();
    expect(await getWebChatProfile()).toEqual({ id: 'personal', role: 'resident', community_id: '', unit_id: null });
    expect(db.eq).toHaveBeenCalledWith('id', 'personal');
});

it('no convierte errores, usuarios anónimos o sesiones ausentes en cuentas personales', async () => {
    db.profile.mockResolvedValueOnce({ data: null, error: { code: 'TEST' } });
    expect(await getWebChatProfile()).toBeNull();
    db.user.mockResolvedValueOnce({ data: { user: { id: 'anon', is_anonymous: true } } });
    expect(await getWebChatProfile()).toBeNull();
    db.user.mockResolvedValueOnce({ data: { user: null }, error: { code: 'expired' } });
    expect(await getWebChatProfile()).toBeNull();
});

it('mantiene el perfil y la comunidad registrados cuando existen', async () => {
    db.profile.mockResolvedValue({ data: { id: 'personal', role: 'resident', community_id: 'propia', unit_id: 'u1' }, error: null });
    expect(await getWebChatProfile()).toMatchObject({ id: 'personal', role: 'resident', community_id: 'propia', unit_id: 'u1' });
});
