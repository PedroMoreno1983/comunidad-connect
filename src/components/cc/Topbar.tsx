/* src/components/cc/Topbar.tsx ──────────────────────────────── */
"use client";

import * as React from "react";
import Link from "next/link";
import { CoCoMark } from "@/components/CoCo/CoCoMark";
import { Search, Plus } from "lucide-react";
import { NotificationCenter } from "@/components/NotificationCenter";
import { Tag } from "./Tag";
import { Button } from "./Button";

type TopbarProps = {
  building: string;
  roleLabel: string;
  /** Pass current date/time formatted in es-CL. */
  rightSubtitle: string;
  personal?: boolean;
  /** Optional search destination and label. */
  searchHref?: string;
  searchPlaceholder?: string;
  /** Optional CTA on the right. */
  cta?: { label: string; onClick?: () => void; href?: string };
};

export function Topbar({
  building,
  roleLabel,
  rightSubtitle,
  personal = false,
  searchHref = "/directorio",
  searchPlaceholder = "Buscar residentes, unidades, casos…",
  cta,
}: TopbarProps) {
  return (
    <header
      className="flex justify-between items-center border-b px-4 py-4 lg:px-8 gap-4 pl-16 lg:pl-8"
      style={{ borderColor: "var(--cc-line)" }}
    >
      <div className="flex items-center gap-3.5 min-w-0">
        <Tag tone="copper" solid dot>
          <span className="truncate max-w-[120px] sm:max-w-none">
            {personal ? roleLabel : `${building} · ${roleLabel}`}
          </span>
        </Tag>
        <div className="text-[12px] hidden sm:block truncate" style={{ color: "var(--cc-ink-tertiary)" }}>
          {rightSubtitle}
        </div>
      </div>

      {!personal && <div className="flex items-center gap-2.5 shrink-0">
        <Link
          href={searchHref}
          aria-label={searchPlaceholder}
          className="hidden md:flex items-center gap-2.5 rounded-md bg-paper"
          style={{ padding: "8px 14px", border: "1px solid var(--cc-line)", width: 280 }}
        >
          <Search size={14} color="var(--cc-ink-tertiary)" />
          <span className="flex-1 text-[12px] truncate" style={{ color: "var(--cc-ink-tertiary)" }}>
            {searchPlaceholder}
          </span>
          <span
            className="font-mono text-[10px] hidden lg:inline-block"
            style={{
              color: "var(--cc-ink-tertiary)",
              padding: "2px 6px",
              border: "1px solid var(--cc-line)",
              borderRadius: 4,
            }}
          >
            Abrir
          </span>
        </Link>
        {/* Acceso a CoCo igual en todas las pantallas del layout autenticado. */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("coco:compose", { detail: {} }))}
          aria-label="Preguntar a CoCo"
          title="Preguntar a CoCo sobre esta pantalla"
          className="flex items-center gap-1.5 rounded-md bg-paper text-[12px] font-semibold transition-colors hover:border-[var(--cc-line-strong)]"
          style={{ padding: "7px 10px", border: "1px solid var(--cc-line)", color: "var(--cc-ink)" }}
        >
          <CoCoMark size={15} color="var(--cc-copper)" />
          <span className="hidden sm:inline">Preguntar a CoCo</span>
        </button>
        <NotificationCenter />
        {cta?.href ? (
          <Link href={cta.href}>
            <Button variant="primary" size="sm">
              <Plus size={13} /> <span className="hidden sm:inline">{cta.label}</span>
            </Button>
          </Link>
        ) : cta ? (
          <Button variant="primary" size="sm" onClick={cta.onClick}>
            <Plus size={13} /> <span className="hidden sm:inline">{cta.label}</span>
          </Button>
        ) : null}
      </div>}
    </header>
  );
}
