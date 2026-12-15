/**
 * sfy (Climabrisa, pedido 18) — os negócios ligados a um contato ou a uma empresa.
 *
 *   GET ?contato=<uuid>  → negócios do contato
 *   GET ?empresa=<uuid>  → negócios de todos os contatos ligados à empresa, e os próprios contatos
 *                          (3ª rodada, pedido 18: a tela da empresa mostra os contatos dela)
 *
 * Os negócios são lidos com a SESSÃO de quem pede (RLS): quem só vê os próprios negócios continua
 * vendo só os próprios aqui. Abertos primeiro, depois os mais recentes. Teto de 200.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = z.string().uuid();

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "leads" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const sp = req.nextUrl.searchParams;
  const contato = sp.get("contato");
  const empresa = sp.get("empresa");

  let contatos: string[] = [];
  if (contato && UUID.safeParse(contato).success) {
    contatos = [contato];
  } else if (empresa && UUID.safeParse(empresa).success) {
    const admin = createAdminClient();
    const { data: elos } = await admin
      .from("company_people")
      .select("person_id")
      .eq("organization_id", org)
      .eq("company_id", empresa)
      .limit(500);
    const pessoas = (elos ?? []).map((e) => (e as { person_id: string }).person_id);
    if (pessoas.length > 0) {
      const { data: cs } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", org)
        .in("person_id", pessoas)
        .limit(500);
      contatos = (cs ?? []).map((c) => (c as { id: string }).id);
    }
  } else {
    return fail("invalid_request", "Informe o contato ou a empresa.", 400, { requestId });
  }
  if (contatos.length === 0) return ok({ negocios: [], contatos: [] }, { requestId });

  const supabase = await createClient();
  // Os contatos da empresa, lidos com a sessão (RLS), sem os anonimizados nem os mesclados.
  let contatosDaEmpresa: { id: string; nome: string; telefone: string | null; email: string | null }[] | undefined;
  if (!contato) {
    const { data: cs } = await supabase
      .from("contacts")
      .select("id, name, display_name, phone_number, email")
      .eq("organization_id", org)
      .in("id", contatos)
      .eq("is_anonymized", false)
      .is("is_merged_into", null)
      .limit(200);
    contatosDaEmpresa = ((cs ?? []) as { id: string; name: string | null; display_name: string | null; phone_number: string | null; email: string | null }[])
      .map((c) => ({ id: c.id, nome: rotuloDoContato(c), telefone: c.phone_number, email: c.email }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }
  const { data: leads, error } = await supabase
    .from("crm_leads")
    .select("id, title, status, value_cents, currency, created_at, closed_at, pipeline_id, stage_id")
    .eq("organization_id", org)
    .in("contact_id", contatos)
    .neq("status", "archived")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  type L = { id: string; status: string; pipeline_id: string; stage_id: string; created_at: string };
  const linhas = (leads ?? []) as unknown as (L & Record<string, unknown>)[];
  const funis = [...new Set(linhas.map((l) => l.pipeline_id))];
  const etapas = [...new Set(linhas.map((l) => l.stage_id))];
  const [{ data: ps }, { data: es }] = await Promise.all([
    funis.length
      ? supabase.from("crm_pipelines").select("id, name").in("id", funis)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    etapas.length
      ? supabase.from("crm_stages").select("id, name").in("id", etapas)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const nomeDoFunil = new Map((ps ?? []).map((p) => [(p as { id: string }).id, (p as { name: string }).name]));
  const nomeDaEtapa = new Map((es ?? []).map((e) => [(e as { id: string }).id, (e as { name: string }).name]));
  const negocios = linhas
    .map((l) => ({ ...l, funil: nomeDoFunil.get(l.pipeline_id) ?? "", etapa: nomeDaEtapa.get(l.stage_id) ?? "" }))
    .sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || b.created_at.localeCompare(a.created_at));
  return ok({ negocios, contatos: contatosDaEmpresa }, { requestId });
}
