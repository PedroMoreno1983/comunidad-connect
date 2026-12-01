"use client";

import { PersonalBills } from "@/components/utilities/PersonalBills";
import { useAuth } from "@/lib/authContext";

export default function ResidentServicesPage() {
    const { user } = useAuth();
    return user ? <PersonalBills key={user.id} reminderChannel={user.communityId ? "app" : "email"} /> : null;
}
