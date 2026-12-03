import { providerServerService } from "@/lib/services/providerServerService";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { INTERNAL_SERVICE_PROVIDER_IDS } from "@/lib/config";
import { PersonalTechnicianRequest } from "@/components/services/PersonalTechnicianRequest";
import { ProviderProfileClient } from "@/components/services/ProviderProfileClient";

export const dynamic = 'force-dynamic';

export default async function ProviderProfilePage({
    params,
    searchParams,
}: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ contact?: string; review?: string }>;
}) {
    const [{ id }, { contact, review }, scope] = await Promise.all([params, searchParams, providerServerService.getViewerScope()]);
    if (!scope) notFound();
    const personal = scope === "personal";
    if (personal && INTERNAL_SERVICE_PROVIDER_IDS.includes(id)) notFound();

    const provider = await providerServerService.getById(id, personal);
    if (!provider) notFound();
    const providerReviews = await providerServerService.getReviews(id);

    return (
        <div className="mx-auto max-w-6xl space-y-6 px-4 pb-24 sm:px-6 lg:pb-0">
            {/* Back Button */}
            <Link
                href="/services"
                className="inline-flex items-center gap-2 text-sm font-semibold cc-text-secondary transition-colors hover:text-brand-700"
            >
                <ArrowLeft className="h-4 w-4" />
                {personal ? "Volver a Técnicos" : "Volver a Servicios"}
            </Link>

            {personal && <PersonalTechnicianRequest provider={provider} />}
            <ProviderProfileClient provider={provider} reviews={providerReviews} personal={personal} openContact={!personal && contact === "1"} openReview={!personal && review === "1"} />
        </div>
    );
}
