import { providerServerService } from "@/lib/services/providerServerService";
import { INTERNAL_SERVICE_PROVIDER_IDS } from "@/lib/config";
import { ServiceProvider } from "@/lib/types";
import { ServicesCatalogClient } from "@/components/services/ServicesCatalogClient";
import { MyRequestsClient } from "@/components/services/MyRequestsClient";
import { notFound } from "next/navigation";

const CATEGORIES: { id: ServiceProvider['category']; name: string; iconName: 'wrench' | 'zap' | 'key' | 'cleaning' | 'toolbox'; gradient: string; description: string }[] = [
    {
        id: 'plumbing',
        name: 'Gasfitería',
        iconName: 'wrench',
        gradient: 'from-blue-500 to-cyan-600',
        description: 'Fugas, grifería, flexibles y mantención preventiva'
    },
    {
        id: 'electrical',
        name: 'Electricidad',
        iconName: 'zap',
        gradient: 'from-yellow-500 to-orange-600',
        description: 'Tableros, enchufes, luminarias y certificaciones'
    },
    {
        id: 'locksmith',
        name: 'Cerrajería',
        iconName: 'key',
        gradient: 'from-purple-500 to-pink-600',
        description: 'Aperturas, cambios de chapa y control de accesos'
    },
    {
        id: 'cleaning',
        name: 'Limpieza',
        iconName: 'cleaning',
        gradient: 'from-[#10B981] to-[#0D9488]',
        description: 'Aseo profundo, post mudanza y espacios comunes'
    },
    {
        id: 'general',
        name: 'Multiservicios',
        iconName: 'toolbox',
        gradient: 'from-orange-500 to-red-600',
        description: 'Reparaciones menores y mantención del hogar'
    }
];

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
    const [{ view }, scope] = await Promise.all([searchParams, providerServerService.getViewerScope()]);
    if (!scope) notFound();
    const personal = scope === "personal";
    if (view === "requests" && !personal) return <MyRequestsClient />;

    const allProviders = (await providerServerService.getAll(personal))
        .filter(provider => !INTERNAL_SERVICE_PROVIDER_IDS.includes(provider.id));
    const categoryCounts = CATEGORIES.map(category => ({
        ...category,
        count: allProviders.filter(provider => provider.category === category.id).length
    }));

    return <ServicesCatalogClient categories={categoryCounts} providers={allProviders} personal={personal} />;
}
