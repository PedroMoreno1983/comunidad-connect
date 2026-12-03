import { supabase } from '@/lib/supabase';
import type { ServiceProvider, ServiceProviderDatabaseRow } from '@/lib/types';
import { realPhotoUrl } from '@/lib/utils/stockPhoto';

const getSupabase = () => supabase;

function mapProvider(p: ServiceProviderDatabaseRow): ServiceProvider {
    return {
        id: p.id,
        name: p.name,
        category: p.category,
        rating: p.rating,
        reviewCount: p.review_count,
        contactPhone: p.contact_phone,
        email: p.email,
        photo: realPhotoUrl(p.photo),
        bio: p.bio,
        yearsExperience: p.years_experience,
        specialties: p.specialties,
        certifications: p.certifications,
        hourlyRate: p.hourly_rate,
        availability: p.availability,
        responseTime: p.response_time,
        completedJobs: p.completed_jobs,
        verified: p.verified,
        network: p.community_id === null
    };
}

/**
 * Service Providers CRUD operations
 */
export const providersService = {
    async getAll(): Promise<ServiceProvider[]> {
        try {
            const { data, error } = await supabase
                .from('service_providers')
                .select('*')
                .order('rating', { ascending: false });
            if (error) throw error;

            return (data || []).map(mapProvider);
        } catch (error) {
            console.warn('[providersService] Providers unavailable:', error);
            return [];
        }
    },

    async getByCategory(category: string): Promise<ServiceProvider[]> {
        try {
            const { data, error } = await supabase
                .from('service_providers')
                .select('*')
                .eq('category', category)
                .order('rating', { ascending: false });
            if (error) throw error;

            return (data || []).map(mapProvider);
        } catch (error) {
            console.warn('[providersService] Category providers unavailable:', error);
            return [];
        }
    },

    async getById(id: string): Promise<ServiceProvider | null> {
        if (!id || id === 'undefined') return null;

        // maybeSingle(): 0 filas -> data null sin error. Con single() un proveedor
        // inexistente (p. ej. una notificación con id obsoleto) lanzaba error y
        // reventaba la página en el ErrorBoundary en vez de mostrar un 404 limpio.
        const { data: p, error } = await supabase
            .from('service_providers')
            .select('*')
            .eq('id', id)
            .maybeSingle();
        if (error) throw error;
        if (!p) return null;

        return {
            id: p.id,
            name: p.name,
            category: p.category,
            rating: p.rating,
            reviewCount: p.review_count,
            contactPhone: p.contact_phone,
            email: p.email,
            photo: realPhotoUrl(p.photo),
            bio: p.bio,
            yearsExperience: p.years_experience,
            specialties: p.specialties,
            certifications: p.certifications,
            hourlyRate: p.hourly_rate,
            availability: p.availability,
            responseTime: p.response_time,
            completedJobs: p.completed_jobs,
            verified: p.verified
        };
    },

    async getByUser(userId: string): Promise<ServiceProvider[]> {
        if (!userId) return [];
        const { data, error } = await supabase
            .from('service_providers')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

        if (error) throw error;

        return (data || []).map(mapProvider);
    },

    async getFeatured(limit: number = 6): Promise<ServiceProvider[]> {
        const { data, error } = await supabase
            .from('service_providers')
            .select('*')
            .gte('rating', 4.5)
            .order('rating', { ascending: false })
            .limit(limit);
        if (error) throw error;
        
        return (data || []).map(mapProvider);
    },

    async search(query: string): Promise<ServiceProvider[]> {
        const { data, error } = await supabase
            .from('service_providers')
            .select('*')
            .or(`name.ilike.%${query}%,bio.ilike.%${query}%,specialties.cs.{${query}}`)
            .order('rating', { ascending: false });
        if (error) throw error;
        return data || [];
    },
};
/**
 * Service Requests operations
 */
export const serviceRequestsService = {
    async getByUser(userId: string) {
        const supabase = getSupabase();
        const { data, error } = await supabase
            .from('service_requests')
            .select(`
                *,
                service_providers (
                  name,
                  category,
                  contact_phone
                )
            `)
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

        if (error) throw error;
        return data || [];
    },

    async getByProvider(providerId: string) {
        const supabase = getSupabase();
        const { data, error } = await supabase
            .from('service_requests')
            .select('*')
            .eq('provider_id', providerId)
            .order('created_at', { ascending: false });

        if (error) throw error;

        const requests = data || [];
        const userIds = Array.from(new Set(requests.map((request: { user_id?: string }) => request.user_id).filter(Boolean)));

        if (userIds.length === 0) {
            return requests;
        }

        const { data: profiles } = await supabase
            .from('profiles')
            .select('id, name, email')
            .in('id', userIds);

        const profileById = new Map((profiles || []).map((profile: { id: string; name?: string; email?: string }) => [profile.id, profile]));

        return requests.map((request: { user_id?: string }) => ({
            ...request,
            profiles: request.user_id ? profileById.get(request.user_id) || null : null,
        }));
    },

    async updateStatus(requestId: string, status: import('@/lib/types').ServiceRequestStatus) {
        const response = await fetch(`/api/service-requests/${requestId}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(typeof payload.error === 'string' ? payload.error : 'No se pudo actualizar la solicitud.');
        }
        return payload.request ?? payload;
    },

    async cancel(requestId: string) {
        return this.updateStatus(requestId, 'cancelled');
    },

    async reschedule(requestId: string, preferredDate: string, preferredTime: string) {
        const response = await fetch(`/api/service-requests/${requestId}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                status: 'pending',
                preferred_date: preferredDate,
                preferred_time: preferredTime,
            }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(typeof payload.error === 'string' ? payload.error : 'No se pudo reagendar la solicitud.');
        }
        return payload.request ?? payload;
    },
};
