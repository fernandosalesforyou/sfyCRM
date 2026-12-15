"use client";
/**
 * sfy (Climabrisa, pedido 18) — lista dos negócios de um contato ou de uma empresa, para as telas
 * de contato e de empresa. Abertos primeiro. Cada linha abre a ficha do negócio.
 */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

interface Negocio {
  id: string;
  title: string;
  status: "open" | "won" | "lost" | string;
  value_cents: number | null;
  currency: string | null;
  created_at: string;
  closed_at: string | null;
  funil: string;
  etapa: string;
}

const dia = (iso: string, tag: string) =>
  new Intl.DateTimeFormat(tag, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(
    new Date(iso),
  );

interface ContatoDaEmpresa {
  id: string;
  nome: string;
  telefone: string | null;
  email: string | null;
}

function useLigados(alvo: string | null) {
  return useQuery({
    queryKey: ["sfy", "negocios-ligados", alvo],
    enabled: !!alvo,
    queryFn: async () =>
      (
        await apiClient.get<{ data: { negocios: Negocio[]; contatos?: ContatoDaEmpresa[] } }>(
          `/api/v1/sfy/negocios-ligados?${alvo}`,
        )
      ).data,
  });
}

/** sfy (3ª rodada, pedido 18): os contatos ligados a uma empresa, para a tela da empresa. */
export function ContatosDaEmpresa({ companyId }: { companyId: string }) {
  const t = useT();
  const q = useLigados(`empresa=${companyId}`);
  const contatos = q.data?.contatos ?? [];
  return (
    <div className="space-y-2" data-testid="contatos-da-empresa">
      <h2 className="font-medium">
        {t("Contatos")}{" "}
        <span className="text-sm font-normal text-muted-foreground">{q.isLoading ? "" : `(${contatos.length})`}</span>
      </h2>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
      ) : contatos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Nenhum contato ligado.")}</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {contatos.map((c) => (
            <li key={c.id}>
              <Link href={`/app/contacts/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-muted">
                <span className="font-medium">{c.nome}</span>
                <span className="text-xs text-muted-foreground">{[c.telefone, c.email].filter(Boolean).join(" · ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NegociosLigados({ contactId, companyId }: { contactId?: string | null; companyId?: string | null }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const alvo = contactId ? `contato=${contactId}` : companyId ? `empresa=${companyId}` : null;
  const q = useLigados(alvo);
  if (!alvo) return null;
  const negocios = q.data?.negocios ?? [];
  const abertos = negocios.filter((n) => n.status === "open").length;
  const rotulo = (s: string) => (s === "open" ? t("Em aberto") : s === "won" ? t("Ganho") : s === "lost" ? t("Perdido") : s);
  const cor = (s: string) =>
    s === "open" ? "bg-sky-100 text-sky-800" : s === "won" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800";

  return (
    <div className="space-y-2" data-testid="negocios-ligados">
      <h2 className="font-medium">
        {t("Negócios")}{" "}
        <span className="text-sm font-normal text-muted-foreground">
          {q.isLoading ? "" : `(${negocios.length}${abertos ? `, ${abertos} ${t("em aberto")}` : ""})`}
        </span>
      </h2>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
      ) : negocios.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Nenhum negócio ligado.")}</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {negocios.map((n) => (
            <li key={n.id}>
              <Link href={`/app/leads/${n.id}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-muted">
                <span className="min-w-0">
                  <span className="font-medium">{n.title}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {n.funil}
                    {n.etapa ? ` · ${n.etapa}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {n.value_cents ? (
                    <span className="tabular-nums">
                      {(n.value_cents / 100).toLocaleString("pt-BR", { style: "currency", currency: n.currency || "BRL" })}
                    </span>
                  ) : null}
                  <span>
                    {t("Criado em")} {dia(n.created_at, tag)}
                  </span>
                  <span className={`rounded-md px-1.5 py-0.5 font-medium ${cor(n.status)}`}>{rotulo(n.status)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
