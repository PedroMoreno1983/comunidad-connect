import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { QRInvitationGenerator } from "@/components/resident/QRInvitationGenerator";

vi.mock("@/lib/authContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/api", () => ({ InvitationService: {} }));

it("muestra las tildes del formulario de invitaciones", () => {
    const html = renderToStaticMarkup(createElement(QRInvitationGenerator, {}));
    expect(html).toContain("Vigencia automática de 24 horas.");
    expect(html).toContain("El acceso queda registrado en la bitácora.");
    expect(html).toContain("Ana García");
});
