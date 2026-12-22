import { getAuthenticatedAgentProfile } from '@/lib/server/agentIdentity';

// En el contexto JSON del chat, '' identifica una cuenta personal. No es un
// identificador de comunidad ni se sustituye por el del condominio demo.
export async function getWebChatProfile() {
    const profile = await getAuthenticatedAgentProfile({ personalChat: true });
    if (!profile?.id || (!profile.community_id && profile.role !== 'resident')) return null;
    return { ...profile, community_id: profile.community_id || '' };
}

export function defaultChatKey(userId: string, communityId: string) {
    return communityId ? `web:${userId}` : `web:personal:${userId}`;
}
