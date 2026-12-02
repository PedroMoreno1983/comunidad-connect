import { beforeEach, describe, expect, it, vi } from "vitest";
import { providerServerService } from "@/lib/services/providerServerService";

const { mockCreateClient } = vi.hoisted(() => ({ mockCreateClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));

const providerRow = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Técnico de prueba",
    community_id: null,
    verified: false,
    contact_phone: "+56900000000",
    email: "tecnico@example.test",
};

const makeClient = (role = "resident", community: string | null = null) => {
    const providers = {
        select: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [providerRow] }),
        maybeSingle: vi.fn().mockResolvedValue({ data: providerRow }),
    };
    const profiles = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { role, community_id: community } }),
    };
    const photos = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [] }),
    };
    const client = {
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "viewer" } } }) },
        from: vi.fn((table: string) => table === "profiles" ? profiles : table === "service_providers" ? providers : photos),
    };
    mockCreateClient.mockResolvedValue(client);
    return { client, providers };
};

describe("personal technician directory", () => {
    beforeEach(() => vi.resetAllMocks());

    it("scopes viewers based on their authenticated profile", async () => {
        makeClient();
        expect(await providerServerService.getViewerScope()).toBe("personal");
        makeClient("admin", "test-community");
        expect(await providerServerService.getViewerScope()).toBe("community");
        makeClient("concierge", "test-community");
        expect(await providerServerService.getViewerScope()).toBeNull();
        const { client } = makeClient();
        client.auth.getUser.mockResolvedValueOnce({ data: { user: null } });
        expect(await providerServerService.getViewerScope()).toBeNull();
    });

    it("queries only the general network and omits contact fields from the catalog", async () => {
        const { providers } = makeClient();
        const [result] = await providerServerService.getAll(true);
        expect(providers.is).toHaveBeenCalledWith("community_id", null);
        expect(result).toMatchObject({ network: true, contactPhone: "" });
        expect(result.email).toBeUndefined();
    });

    it("does not expose an unverified technician's contact or fetch a private provider", async () => {
        const { client, providers } = makeClient();
        const result = await providerServerService.getById(providerRow.id, true);
        expect(providers.is).toHaveBeenCalledWith("community_id", null);
        expect(result?.contactPhone).toBe("");
        expect(result?.email).toBeUndefined();
        providers.maybeSingle.mockResolvedValueOnce({ data: { ...providerRow, verified: true } });
        const verified = await providerServerService.getById(providerRow.id, true);
        expect(verified?.contactPhone).toBe(providerRow.contact_phone);
        client.from.mockClear();
        providers.maybeSingle.mockResolvedValueOnce({ data: null });
        expect(await providerServerService.getById(providerRow.id, true)).toBeNull();
        expect(client.from).not.toHaveBeenCalledWith("service_provider_photos");
    });
});
