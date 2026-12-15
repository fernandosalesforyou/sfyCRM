"use client";
/**
 * sfy (Climabrisa, pedido da Mariana 02/12/2026) — a EMPRESA do negócio, na ficha.
 *
 * Mostra a empresa ligada ao contato do negócio (nome, cidade/UF, link para a ficha da empresa)
 * e deixa ligar uma empresa já cadastrada (busca pelo nome ou CNPJ) ou cadastrar uma nova ali
 * mesmo. A "pessoa" do módulo de empresas é criada por trás (rota /api/v1/sfy/empresa-do-contato).
 * Some quando o módulo "Empresas e pessoas" está desligado.
 */
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

const ROTA = "/api/v1/sfy/empresa-do-contato";

interface Empresa {
  id: string;
  legal_name: string | null;
  trade_name: string | null;
  cnpj: string | null;
  city: string | null;
  state: string | null;
}

function nomeDaEmpresa(e: Empresa): string {
  return e.trade_name || e.legal_name || "Empresa";
}
function lugarDaEmpresa(e: Empresa): string {
  return [e.city, e.state].filter(Boolean).join(" / ");
}

export function EmpresaDoNegocio({
  contactId,
  podeEditar,
  titulo,
}: {
  contactId: string | null;
  podeEditar: boolean;
  titulo?: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const chave = ["sfy", "empresa-do-contato", contactId] as const;
  const [modo, setModo] = useState<"ver" | "buscar" | "nova">("ver");
  const [busca, setBusca] = useState("");
  const [termo, setTermo] = useState("");
  const [nova, setNova] = useState({ nome: "", cidade: "", uf: "", cnpj: "" });

  useEffect(() => {
    const id = setTimeout(() => setTermo(busca.trim()), 300);
    return () => clearTimeout(id);
  }, [busca]);

  const atual = useQuery({
    queryKey: chave,
    enabled: !!contactId,
    queryFn: async () =>
      (await apiClient.get<{ data: { modulo: boolean; empresa: Empresa | null } }>(`${ROTA}?contato=${contactId}`)).data,
  });

  const resultados = useQuery({
    queryKey: ["sfy", "empresa-busca", termo],
    enabled: modo === "buscar" && termo.length >= 2,
    queryFn: async () =>
      (await apiClient.get<{ data: { empresas: Empresa[] } }>(`${ROTA}?busca=${encodeURIComponent(termo)}`)).data.empresas,
  });

  const ligar = useMutation({
    mutationFn: async (corpo: Record<string, unknown>) =>
      (await apiClient.post<{ data: { empresa: Empresa | null } }>(ROTA, { contato: contactId, ...corpo })).data,
    onSuccess: () => {
      toast.success(t("Empresa ligada ao contato."));
      setModo("ver");
      setBusca("");
      setNova({ nome: "", cidade: "", uf: "", cnpj: "" });
      void qc.invalidateQueries({ queryKey: chave });
    },
    onError: (e) => showApiError(e),
  });

  const desligar = useMutation({
    mutationFn: async () => apiClient.delete(`${ROTA}?contato=${contactId}`),
    onSuccess: () => {
      toast.success(t("Empresa desligada do contato."));
      void qc.invalidateQueries({ queryKey: chave });
    },
    onError: (e) => showApiError(e),
  });

  if (!contactId || !atual.data?.modulo) return null;
  const empresa = atual.data.empresa;

  function cadastrar(ev: FormEvent) {
    ev.preventDefault();
    if (nova.nome.trim().length < 2) return;
    ligar.mutate({
      nova: {
        nome: nova.nome.trim(),
        cidade: nova.cidade.trim() || null,
        uf: nova.uf.trim().length === 2 ? nova.uf.trim().toUpperCase() : null,
        cnpj: nova.cnpj.trim() || null,
      },
    });
  }

  return (
    <div className="space-y-2 rounded-md border px-3 py-2 text-sm" data-testid="empresa-do-negocio">
      {titulo ? <div className="text-xs font-semibold uppercase text-text-muted">{titulo}</div> : null}
      {empresa ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Link href={`/app/companies/${empresa.id}`} className="font-medium text-primary hover:underline">
              {nomeDaEmpresa(empresa)}
            </Link>
            {lugarDaEmpresa(empresa) ? <span className="text-text-muted"> · {lugarDaEmpresa(empresa)}</span> : null}
          </div>
          {podeEditar && modo === "ver" ? (
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setModo("buscar")}>
                {t("Trocar")}
              </Button>
              <Button size="sm" variant="ghost" disabled={desligar.isPending} onClick={() => desligar.mutate()}>
                {t("Desligar")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : modo === "ver" ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-text-muted">{t("Nenhuma empresa ligada a este contato.")}</span>
          {podeEditar ? (
            <Button size="sm" variant="outline" onClick={() => setModo("buscar")}>
              {t("Ligar empresa")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {modo === "buscar" ? (
        <div className="space-y-2">
          <Input
            autoFocus
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder={t("Digite o nome ou o CNPJ da empresa")}
          />
          {termo.length >= 2 ? (
            <ul className="divide-y rounded-md border">
              {(resultados.data ?? []).map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className="w-full px-2 py-1.5 text-left hover:bg-muted"
                    disabled={ligar.isPending}
                    onClick={() => ligar.mutate({ empresa_id: e.id })}
                  >
                    <span className="font-medium">{nomeDaEmpresa(e)}</span>
                    {lugarDaEmpresa(e) ? <span className="text-text-muted"> · {lugarDaEmpresa(e)}</span> : null}
                  </button>
                </li>
              ))}
              {resultados.data && resultados.data.length === 0 ? (
                <li className="px-2 py-1.5 text-text-muted">{t("Nenhuma empresa encontrada.")}</li>
              ) : null}
            </ul>
          ) : null}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setNova((n) => ({ ...n, nome: busca.trim() }));
                setModo("nova");
              }}
            >
              {t("Cadastrar nova empresa")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setModo("ver")}>
              {t("Cancelar")}
            </Button>
          </div>
        </div>
      ) : null}

      {modo === "nova" ? (
        <form onSubmit={cadastrar} className="space-y-2">
          <Input
            autoFocus
            value={nova.nome}
            onChange={(e) => setNova({ ...nova, nome: e.target.value })}
            placeholder={t("Nome da empresa")}
            required
          />
          <div className="flex gap-2">
            <Input
              value={nova.cidade}
              onChange={(e) => setNova({ ...nova, cidade: e.target.value })}
              placeholder={t("Cidade")}
            />
            <Input
              className="w-20"
              maxLength={2}
              value={nova.uf}
              onChange={(e) => setNova({ ...nova, uf: e.target.value })}
              placeholder={t("UF")}
            />
          </div>
          <Input
            value={nova.cnpj}
            onChange={(e) => setNova({ ...nova, cnpj: e.target.value })}
            placeholder={t("CNPJ (opcional)")}
          />
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={ligar.isPending}>
              {t("Salvar e ligar")}
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setModo("buscar")}>
              {t("Voltar")}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
