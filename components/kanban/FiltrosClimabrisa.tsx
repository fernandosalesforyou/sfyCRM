"use client";

/**
 * sfy (Climabrisa): filtros do funil por supervisor, parceiro e período de criação.
 * As opções vêm dos campos do próprio funil (`settings.fields`); o filtro vai para a consulta
 * (ver `lib/sfy/filtros-do-funil.ts`), então funciona mesmo nos funis com o histórico inteiro.
 * Origem automática e manual (11/12/2026): as opções são as origens que existem no funil.
 * Só aparece no funil que tem os campos `supervisor`, `parceiro_responsavel` ou `fonte_manual`.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import type { LeadFilters } from "@/lib/kanban/filters";

interface Opcao {
  label: string;
  value: string;
}
interface Campo {
  key?: string;
  options?: Opcao[];
}

const estiloCampo =
  "h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring";

/**
 * Só o funil que tem os campos do sfy mostra a barra — e só ele paga a consulta das origens (que
 * exige o provider do react-query). Os demais funis (e as telas que montam a página sem provider)
 * nem chegam à barra.
 */
export function FiltrosClimabrisa(props: {
  filters: LeadFilters;
  onChange: (f: LeadFilters) => void;
  settings: unknown;
  pipelineId: string;
}) {
  const campos = ((props.settings as { fields?: Campo[] } | null)?.fields ?? []) as Campo[];
  const temCampo = (k: string) => (campos.find((c) => c.key === k)?.options ?? []).length > 0;
  const aparece = temCampo("supervisor") || temCampo("parceiro_responsavel") || campos.some((c) => c.key === "fonte_manual");
  if (!aparece) return null;
  return <BarraDeFiltros {...props} />;
}

function BarraDeFiltros({
  filters,
  onChange,
  settings,
  pipelineId,
}: {
  filters: LeadFilters;
  onChange: (f: LeadFilters) => void;
  settings: unknown;
  pipelineId: string;
}) {
  const t = useT();
  const { supervisores, parceiros, categorias, statusDoLead, tiposDoLead, origensManuais, feiras, temOrigem } = useMemo(() => {
    const campos = ((settings as { fields?: Campo[] } | null)?.fields ?? []) as Campo[];
    const opcoes = (k: string) =>
      [...(campos.find((c) => c.key === k)?.options ?? [])].sort((a, b) =>
        a.label.localeCompare(b.label, "pt-BR"),
      );
    return {
      supervisores: opcoes("supervisor"),
      parceiros: opcoes("parceiro_responsavel"),
      categorias: opcoes("categoria"),
      statusDoLead: opcoes("status_lead"),
      tiposDoLead: opcoes("tipo_lead"),
      origensManuais: campos.find((c) => c.key === "fonte_manual")?.options ?? [],
      feiras: campos.find((c) => c.key === "feira_evento")?.options ?? [],
      temOrigem: campos.some((c) => c.key === "fonte_manual"),
    };
  }, [settings]);

  const origens = useQuery({
    queryKey: ["sfy", "origens", pipelineId],
    enabled: temOrigem,
    staleTime: 60_000,
    queryFn: async () =>
      (
        await apiClient.get<{ data: { automatica: string[]; manual: string[] } }>(
          `/api/v1/sfy/origens?funil=${pipelineId}`,
        )
      ).data,
  });
  const comoOpcao = (v: string): Opcao => ({ label: v, value: v });
  const automaticas = (origens.data?.automatica ?? []).map(comoOpcao);
  // As opções do campo primeiro; depois as que vieram repetidas da origem automática.
  const manuais = [
    ...origensManuais,
    ...(origens.data?.manual ?? []).filter((v) => !origensManuais.some((o) => o.value === v)).map(comoOpcao),
  ];

  const rotuloDoFiltro = parceiros.find((o) => o.value === filters.parceiro)?.label ?? "";
  const [textoParceiro, setTextoParceiro] = useState(rotuloDoFiltro);
  useEffect(() => {
    if (!filters.parceiro) setTextoParceiro("");
    else if (rotuloDoFiltro) setTextoParceiro(rotuloDoFiltro);
  }, [filters.parceiro, rotuloDoFiltro]);

  if (supervisores.length === 0 && parceiros.length === 0 && !temOrigem) return null;

  const muda = (parcial: Partial<LeadFilters>) => onChange({ ...filters, ...parcial });
  const ativo = !!(
    filters.supervisor ||
    filters.parceiro ||
    filters.categoriaDoNegocio ||
    filters.statusDoLead ||
    filters.tipoDoLead ||
    filters.origemAutomatica ||
    filters.origemManual ||
    filters.feiraOuEvento ||
    filters.de ||
    filters.ate
  );
  const seletor = (
    rotulo: string,
    opcoes: Opcao[],
    valor: string | undefined,
    aoMudar: (v: string | undefined) => void,
    todos: string,
  ) =>
    opcoes.length > 0 ? (
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        {rotulo}
        <select className={`${estiloCampo} max-w-56`} value={valor ?? ""} onChange={(e) => aoMudar(e.target.value || undefined)}>
          <option value="">{todos}</option>
          {opcoes.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 px-3 py-2">
      {supervisores.length > 0 && (
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Supervisor
          <select
            className={`${estiloCampo} min-w-40`}
            value={filters.supervisor ?? ""}
            onChange={(e) => muda({ supervisor: e.target.value || undefined })}
          >
            <option value="">{t("Todos")}</option>
            {supervisores.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {parceiros.length > 0 && (
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Parceiro
          {/* Digita parte do nome (ou o código) e escolhe: com 120+ parceiros, rolar uma lista não serve. */}
          <input
            type="search"
            list="sfy-parceiros-do-funil"
            placeholder="Digite o nome do parceiro"
            className={`${estiloCampo} min-w-56 max-w-72`}
            value={textoParceiro}
            onChange={(e) => {
              const texto = e.target.value;
              setTextoParceiro(texto);
              const n = texto.trim().toLowerCase();
              if (!n) {
                if (filters.parceiro) muda({ parceiro: undefined });
                return;
              }
              const achado = parceiros.find((o) => o.label.toLowerCase() === n || o.value === texto.trim());
              if (achado && achado.value !== filters.parceiro) muda({ parceiro: achado.value });
            }}
          />
          <datalist id="sfy-parceiros-do-funil">
            {parceiros.map((o) => (
              <option key={o.value} value={o.label} />
            ))}
          </datalist>
        </label>
      )}
      {seletor("Categoria", categorias, filters.categoriaDoNegocio, (v) => muda({ categoriaDoNegocio: v }), t("Todas"))}
      {seletor("Status do lead", statusDoLead, filters.statusDoLead, (v) => muda({ statusDoLead: v }), t("Todos"))}
      {seletor("Tipo do lead", tiposDoLead, filters.tipoDoLead, (v) => muda({ tipoDoLead: v }), t("Todos"))}
      {seletor(t("Origem automática"), automaticas, filters.origemAutomatica, (v) => muda({ origemAutomatica: v }), t("Todas"))}
      {seletor("Origem manual", temOrigem ? manuais : [], filters.origemManual, (v) => muda({ origemManual: v }), t("Todas"))}
      {seletor("Feira ou evento", feiras, filters.feiraOuEvento, (v) => muda({ feiraOuEvento: v }), t("Todos"))}
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Criado de
        <input
          type="date"
          className={estiloCampo}
          value={filters.de ?? ""}
          max={filters.ate}
          onChange={(e) => muda({ de: e.target.value || undefined })}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        {t("até")}
        <input
          type="date"
          className={estiloCampo}
          value={filters.ate ?? ""}
          min={filters.de}
          onChange={(e) => muda({ ate: e.target.value || undefined })}
        />
      </label>
      {ativo && (
        <button
          type="button"
          className="h-8 rounded-md px-3 text-sm font-medium text-primary hover:underline"
          onClick={() =>
            muda({
              supervisor: undefined,
              parceiro: undefined,
              categoriaDoNegocio: undefined,
              statusDoLead: undefined,
              tipoDoLead: undefined,
              origemAutomatica: undefined,
              origemManual: undefined,
              feiraOuEvento: undefined,
              de: undefined,
              ate: undefined,
            })
          }
        >
          Limpar
        </button>
      )}
    </div>
  );
}
