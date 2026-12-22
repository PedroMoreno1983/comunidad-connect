import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ThemeProviders } from "@/components/ThemeProviders";
import { AppProviders } from "@/components/AppProviders";
import { publicGaMeasurementId, publicLeadClickListenerSource } from "@/lib/analytics/publicSite";
import { CANONICAL_SITE_URL } from "@/lib/config";
import { editorialFontClassName } from "@/lib/fonts";
import { headers } from "next/headers";

const structuredData = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Convive Connect",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  description:
    "Plataforma de bienestar comunitario para condominios: gastos comunes, reservas, conserjería, votaciones, CoCo IA, WhatsApp y convivencia vecinal.",
  offers: {
    "@type": "Offer",
    priceCurrency: "CLP",
    // Mínimo mensual del Plan Esencial (docs/ventas/propuesta-precios.md)
    price: "39000",
    priceSpecification: {
      "@type": "UnitPriceSpecification",
      price: "39000",
      priceCurrency: "CLP",
      unitText: "mes",
      valueAddedTaxIncluded: false,
    },
  },
  publisher: {
    "@type": "Organization",
    name: "Convive Connect",
    url: CANONICAL_SITE_URL,
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: "soporte@conviveconnect.com",
      areaServed: "CL",
      availableLanguage: ["es-CL"],
    },
  },
};

const faqStructuredData = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: [
    {
      "@type": "Question",
      name: "Qué permite gestionar Convive Connect?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Convive Connect centraliza gastos comunes, reservas, comunicaciones, votaciones, marketplace vecinal, soporte por WhatsApp, CoCo IA y herramientas de convivencia comunitaria para condominios en Chile.",
      },
    },
    {
      "@type": "Question",
      name: "Convive Connect sirve para administradores y residentes?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Sí. La plataforma separa permisos para administradores, residentes, conserjería y superadministración, con acceso por rol y datos protegidos.",
      },
    },
    {
      "@type": "Question",
      name: "CoCo IA puede ayudar por WhatsApp?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Sí. CoCo puede operar por WhatsApp mediante Twilio, con verificación por teléfono, opt-in del residente y unidad asociada.",
      },
    },
  ],
};

const GA_ID = publicGaMeasurementId(process.env.NEXT_PUBLIC_GA_ID);
const PUBLIC_TITLE = "Convive Connect - Tu edificio, en una sola conversación";

export const metadata: Metadata = {
  metadataBase: new URL(CANONICAL_SITE_URL),
  title: {
    default: PUBLIC_TITLE,
    template: "%s | Convive Connect",
  },
  description:
    "Plataforma de bienestar comunitario para condominios. Gastos comunes, reservas, conserjería, votaciones, marketplace y CoCo IA en una sola experiencia.",
  alternates: {
    canonical: "/",
  },
  keywords: [
    "condominio",
    "gestión comunitaria",
    "comunidad",
    "marketplace",
    "amenidades",
    "gastos comunes",
    "agua",
    "administración",
    "Ley 21.442",
    "administración de condominios Chile",
    "software para condominios",
    "WhatsApp para comunidades",
    "mediación vecinal",
  ],
  authors: [{ name: "Convive Connect" }],
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Convive Connect",
  },
  openGraph: {
    type: "website",
    locale: "es_CL",
    siteName: "Convive Connect",
    title: PUBLIC_TITLE,
    description:
      "Gastos comunes, reservas, conserjería, votaciones, marketplace y CoCo IA para comunidades residenciales.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Convive Connect",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: PUBLIC_TITLE,
    description: "Gestión comunitaria, CoCo IA, WhatsApp y convivencia vecinal para condominios en Chile.",
    images: ["/opengraph-image"],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FBF8F3" },
    { media: "(prefers-color-scheme: dark)", color: "#1E1E24" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") || undefined;
  const loadPublicAnalytics = Boolean(GA_ID) && requestHeaders.get("x-cc-public-analytics") === "1";
  return (
    <html lang="es" className={editorialFontClassName} suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#FBF8F3" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#1E1E24" media="(prefers-color-scheme: dark)" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        {/*
          JSON-LD blocks are data, not executable code, so CSP script-src never
          gates them and they need no nonce. Passing one only guaranteed a
          hydration mismatch: browsers blank the nonce attribute in the DOM, so
          the client always read "" where the server had sent a value.
        */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(faqStructuredData) }}
        />
        {/* Public pages only. The click listener shares this script's nonce, so CSP stays strict-dynamic. */}
        {loadPublicAnalytics && GA_ID ? (
          <>
            <script nonce={nonce} async suppressHydrationWarning src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`} />
            <script
              nonce={nonce}
              suppressHydrationWarning
              dangerouslySetInnerHTML={{
                __html: `
                  window.dataLayer = window.dataLayer || [];
                  function gtag(){dataLayer.push(arguments);}
                  gtag('js', new Date());
                  gtag('config', ${JSON.stringify(GA_ID)}, { anonymize_ip: true });
                  ${publicLeadClickListenerSource()}
                `,
              }}
            />
          </>
        ) : null}
      </head>
      <body className="antialiased">
        <ThemeProviders nonce={nonce}>
          <AppProviders>
            {children}
          </AppProviders>
        </ThemeProviders>
        {/*
          These scripts do execute, so they keep their nonce. The browser blanks
          the attribute in the DOM once CSP has read it, which React would
          otherwise report as a hydration mismatch on every page load.
        */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js').catch(console.error);
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
