"use client";
/**
 * sfy (fork Sales for You, Bloco A1) — chave "Vê todos os leads" do atendente,
 * na tabela de membros. Só aparece para Atendente: gerente, leitor e admin já
 * veem tudo pela regra do original. Quem aplica é o banco (migration 5002).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

const CHAVE = ["sfy", "permissoes-do-membro"] as const;
const ROTA = "/api/v1/sfy/permissoes-do-membro";

interface Permissao {
  user_id: string;
  ver_todos_os_leads: boolean;
  edita_so_os_seus?: boolean;
}

export function useSfyPermissoesDoMembro(habilitado: boolean) {
  return useQuery({
    queryKey: CHAVE,
    enabled: habilitado,
    queryFn: async () => (await apiClient.get<{ data: Permissao[] }>(ROTA)).data,
  });
}

export function SfyVerTodosDoMembro({
  userId,
  rotulo,
  podeEditar,
}: {
  userId: string;
  rotulo: string;
  podeEditar: boolean;
}) {
  const t = useT();
  const qc = useQueryClient();
  const { data } = useSfyPermissoesDoMembro(true);
  const ligado = data?.some((p) => p.user_id === userId && p.ver_todos_os_leads) ?? false;
  const soOsSeus = data?.some((p) => p.user_id === userId && p.edita_so_os_seus) ?? false;

  const mudar = useMutation({
    mutationFn: (mudanca: { ver_todos_os_leads?: boolean; edita_so_os_seus?: boolean }) =>
      apiClient.put(ROTA, { user_id: userId, ...mudanca }),
    onSuccess: () => {
      toast.success(t("Permissão atualizada."));
      void qc.invalidateQueries({ queryKey: CHAVE });
    },
    onError: showApiError,
  });

  if (!podeEditar) {
    return (
      <>
        {ligado && <div className="mt-1 text-xs text-muted-foreground">{t("Vê todos os leads")}</div>}
        {soOsSeus && <div className="mt-1 text-xs text-muted-foreground">{t("Edita só os seus")}</div>}
      </>
    );
  }

  return (
    <>
      <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={ligado}
          disabled={mudar.isPending || data === undefined}
          aria-label={`${t("Vê todos os leads")}: ${rotulo}`}
          onChange={(e) => mudar.mutate({ ver_todos_os_leads: e.target.checked })}
        />
        {t("Vê todos os leads")}
      </label>
      {/* sfy (5016): perfil comercial — vê todos, mas só altera os negócios dos quais é responsável. */}
      <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={soOsSeus}
          disabled={mudar.isPending || data === undefined}
          aria-label={`${t("Edita só os seus")}: ${rotulo}`}
          onChange={(e) => mudar.mutate({ edita_so_os_seus: e.target.checked })}
        />
        {t("Edita só os seus")}
      </label>
    </>
  );
}
