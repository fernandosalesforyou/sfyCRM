/**
 * sfy (Climabrisa, documento da IA de 11/12/2026) — leva o negócio da conversa ao funil do ASSUNTO.
 *
 * A IA diz só o assunto; o CRM decide funil, etapa e supervisor por esta tabela. É troca no próprio
 * negócio (não clona), para o Vendas não ganhar um "Perdido" a cada pedido de peça ou currículo.
 * Só mexe em negócio que ainda NÃO tem parceiro nem supervisor: quem já está em negociação e
 * pergunta outra coisa fica onde está, e a conversa vai para a equipe.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { avisarDaDistribuicao, type ResumoDosAvisos } from "@/lib/sfy/avisos";
import { normalizaTexto, type ContextoDaDistribuicao } from "@/lib/sfy/distribuicao";
import { createAdminClient } from "@/lib/supabase/admin";

export const ASSUNTOS = [
  "pecas",
  "licitacao",
  "internacional",
  "administrativo",
  "assistencia_tecnica",
  "reclamacao",
  "curriculo",
  "candidato_a_parceiro",
  "nao_qualificado",
] as const;
export type Assunto = (typeof ASSUNTOS)[number];

interface Destino {
  funil: string;
  etapa: string;
  supervisor?: string;
}

const VENDAS = "vendas principal";
const POR_SUPERVISOR = "em negociacao por supervisor";

export const DESTINO_DO_ASSUNTO: Readonly<Record<Assunto, Destino>> = {
  pecas: { funil: "pecas", etapa: POR_SUPERVISOR, supervisor: "marcio" },
  licitacao: { funil: VENDAS, etapa: POR_SUPERVISOR, supervisor: "mayk" },
  internacional: { funil: VENDAS, etapa: POR_SUPERVISOR, supervisor: "mayk" },
  administrativo: { funil: "adm", etapa: "em atendimento" },
  assistencia_tecnica: { funil: "adm", etapa: "em atendimento" },
  reclamacao: { funil: "adm", etapa: "em atendimento" },
  curriculo: { funil: "adm", etapa: "resolvido" },
  candidato_a_parceiro: { funil: "candidatos a representante", etapa: "novo" },
  nao_qualificado: { funil: VENDAS, etapa: "desqualificado" },
};

export interface ResultadoDoAssunto {
  encaminhado: boolean;
  motivo?: string;
  funil?: string;
  etapa?: string;
  supervisor?: string | null;
  avisos?: ResumoDosAvisos;
  texto_para_o_cliente?: string | null;
}

export async function encaminharAssunto(
  supabase: SupabaseClient,
  ctx: ContextoDaDistribuicao,
  entrada: { lead_id: string; assunto: Assunto; cidade?: string; uf?: string },
): Promise<ResultadoDoAssunto> {
  const org = ctx.organization_id;
  const { data: lead } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id, stage_id, status, contact_id, custom_fields")
    .eq("organization_id", org)
    .eq("id", entrada.lead_id)
    .maybeSingle();
  if (!lead) return { encaminhado: false, motivo: "negocio_nao_encontrado" };

  const campos = { ...((lead.custom_fields as Record<string, unknown> | null) ?? {}) };
  if (lead.status !== "open" || campos.parceiro_responsavel || campos.supervisor) {
    return { encaminhado: false, motivo: "negocio_ja_em_andamento" };
  }

  const regra = DESTINO_DO_ASSUNTO[entrada.assunto];
  const [{ data: funis }, { data: supervisores }] = await Promise.all([
    supabase
      .from("crm_pipelines")
      .select("id, name, crm_stages!crm_stages_pipeline_id_fkey(id, name, is_archived)")
      .eq("organization_id", org)
      .eq("is_archived", false),
    supabase.from("sfy_supervisores").select("id, nome, user_id").eq("organization_id", org).eq("ativo", true),
  ]);
  const funil = (funis ?? []).find((f) => normalizaTexto(f.name) === regra.funil);
  const etapa = ((funil?.crm_stages ?? []) as { id: string; name: string; is_archived: boolean }[]).find(
    (e) => !e.is_archived && normalizaTexto(e.name) === regra.etapa,
  );
  if (!funil || !etapa) return { encaminhado: false, motivo: "destino_nao_configurado" };
  const supervisor = regra.supervisor
    ? ((supervisores ?? []).find((s) => normalizaTexto(s.nome) === regra.supervisor) ?? null)
    : null;
  if (regra.supervisor && !supervisor) return { encaminhado: false, motivo: "supervisor_nao_encontrado" };

  if (supervisor) campos.supervisor = supervisor.nome;
  if (regra.supervisor && !campos.categoria) campos.categoria = "Climabrisa";
  if (entrada.cidade && !campos.cidade) campos.cidade = entrada.cidade;
  if (entrada.uf && !campos.uf) campos.uf = entrada.uf.toUpperCase();

  const agora = new Date().toISOString();
  const { data: gravado, error } = await supabase
    .from("crm_leads")
    .update({
      pipeline_id: funil.id,
      stage_id: etapa.id,
      stage_changed_at: agora,
      custom_fields: campos,
      ...(supervisor?.user_id ? { owner_user_id: supervisor.user_id } : {}),
    } as never)
    .eq("organization_id", org)
    .eq("id", lead.id)
    // Trava: se alguém mexeu na etapa no meio do caminho, não passa por cima.
    .eq("stage_id", lead.stage_id)
    .select("id, status")
    .maybeSingle();
  if (error || !gravado) return { encaminhado: false, motivo: "nao_gravado" };

  await createAdminClient().rpc("emit_event", {
    p_event_type: "lead.stage_changed",
    p_entity_kind: "crm_lead",
    p_entity_id: lead.id,
    p_payload: {
      pipeline_id: funil.id,
      from_stage_id: lead.stage_id,
      to_stage_id: etapa.id,
      status: (gravado as { status: string }).status,
    },
    p_metadata: { request_id: ctx.requestId, actor_type: ctx.actor.type },
    p_organization_id: org,
  });
  await emitLeadActivity(supabase, {
    organizationId: org,
    leadId: lead.id,
    contactId: lead.contact_id,
    type: "stage_changed",
    sourceModule: "crm",
    sourceId: lead.id,
    actor: ctx.actor,
    reason: `Encaminhado pelo assunto da conversa (${entrada.assunto}): ${funil.name} / ${etapa.name}`,
    payload: { from_stage_id: lead.stage_id, to_stage_id: etapa.id, pipeline_id: funil.id },
  });

  if (!supervisor) return { encaminhado: true, funil: funil.name, etapa: etapa.name };

  // Mesmo fluxo de avisos da distribuição (nada sai com a regra desligada). Falha aqui não desfaz.
  try {
    const { texto_para_o_cliente, ...avisos } = await avisarDaDistribuicao(supabase, {
      organization_id: org,
      lead_id: lead.id,
      categoria: "climabrisa",
      cidade: entrada.cidade ?? "cidade não informada",
      uf: entrada.uf ?? "--",
      destino: { motivo: "supervisor_padrao", supervisor_id: supervisor.id, supervisor_nome: supervisor.nome },
    });
    return { encaminhado: true, funil: funil.name, etapa: etapa.name, supervisor: supervisor.nome, avisos, texto_para_o_cliente };
  } catch {
    return { encaminhado: true, funil: funil.name, etapa: etapa.name, supervisor: supervisor.nome };
  }
}
