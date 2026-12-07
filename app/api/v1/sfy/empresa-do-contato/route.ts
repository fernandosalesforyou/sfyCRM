/**
 * sfy (Climabrisa, pedido da Mariana 02/12/2026) — a EMPRESA do negócio, em um passo.
 *
 * 90% das vendas da Climabrisa são B2B. O módulo "Empresas e pessoas" (crm_b2b) guarda a empresa
 * (nome, CNPJ, cidade, UF) e liga empresa → pessoa → contato. Para quem vende, isso são três telas;
 * aqui é um passo só, na ficha do negócio: escolher uma empresa já cadastrada ou cadastrar uma nova,
 * e o servidor cria a "pessoa" do contato quando ela ainda não existe.
 *
 *   GET  ?contato=<uuid>   → a empresa ligada ao contato (ou null) e se o módulo está ligado
 *   GET  ?busca=<texto>    → até 10 empresas pelo nome, nome fantasia ou CNPJ
 *   POST { contato, empresa_id } | { contato, nova: { nome, cidade?, uf?, cnpj? } } → liga (troca a anterior)
 *   DELETE ?contato=<uuid> → desliga o contato da empresa (a empresa continua cadastrada)
 *
 * Atendente pode (supervisor cadastra a empresa do cliente dele). Escrita pelo admin client, com a
 * organização SEMPRE da sessão em todo filtro; o contato é conferido na organização antes de tudo.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const UUID = z.string().uuid();
const corpoSchema = z
  .object({
    contato: UUID,
    empresa_id: UUID.optional(),
    nova: z
      .object({
        nome: z.string().trim().min(2).max(300),
        cidade: z.string().trim().max(120).optional().nullable(),
        uf: z.string().trim().length(2).optional().nullable(),
        cnpj: z.string().trim().max(20).optional().nullable(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((c) => !!c.empresa_id !== !!c.nova, { message: "Informe a empresa existente OU os dados da nova." });

const CAMPOS = "id, legal_name, trade_name, cnpj, city, state";

type Admin = ReturnType<typeof createAdminClient>;

async function contatoDaOrg(admin: Admin, org: string, contato: string) {
  const { data } = await admin
    .from("contacts")
    .select("id, person_id, name, display_name, phone_number, email")
    .eq("organization_id", org)
    .eq("id", contato)
    .maybeSingle();
  return data as
    | { id: string; person_id: string | null; name: string | null; display_name: string | null; phone_number: string | null; email: string | null }
    | null;
}

async function empresaDaPessoa(admin: Admin, org: string, pessoa: string | null) {
  if (!pessoa) return null;
  const { data } = await admin
    .from("company_people")
    .select(`company_id, companies!inner(${CAMPOS})`)
    .eq("organization_id", org)
    .eq("person_id", pessoa)
    .order("is_primary", { ascending: false })
    .limit(1);
  const linha = (data ?? [])[0] as { companies?: unknown } | undefined;
  return (linha?.companies ?? null) as Record<string, unknown> | null;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "companies" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const admin = createAdminClient();
  const ligado = await moduloLigado(admin, "crm_b2b");
  if (!ligado) return ok({ modulo: false, empresa: null, empresas: [] }, { requestId });

  const sp = req.nextUrl.searchParams;
  const busca = sp.get("busca")?.trim();
  if (busca !== undefined && busca !== null && sp.has("busca")) {
    if (busca.length < 2) return ok({ modulo: true, empresas: [] }, { requestId });
    const termo = busca.replace(/[%_,()]/g, " ").trim();
    const digitos = termo.replace(/\D/g, "");
    let q = admin.from("companies").select(CAMPOS).eq("organization_id", org).limit(10);
    q = digitos.length >= 8
      ? q.or(`legal_name.ilike.%${termo}%,trade_name.ilike.%${termo}%,normalized_cnpj.ilike.%${digitos}%`)
      : q.or(`legal_name.ilike.%${termo}%,trade_name.ilike.%${termo}%`);
    const { data, error } = await q;
    if (error) return fail("internal_error", error.message, 500, { requestId });
    return ok({ modulo: true, empresas: data ?? [] }, { requestId });
  }

  const contato = sp.get("contato");
  if (!contato || !UUID.safeParse(contato).success) {
    return fail("invalid_request", "Informe o contato.", 400, { requestId });
  }
  const c = await contatoDaOrg(admin, org, contato);
  if (!c) return fail("not_found", "Contato não encontrado.", 404, { requestId });
  return ok({ modulo: true, empresa: await empresaDaPessoa(admin, org, c.person_id) }, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "companies" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "crm_b2b"))) {
    return fail("not_found", "O cadastro de empresas está desligado.", 404, { requestId });
  }

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Campos inválidos.", 422, { requestId, details: parsed.error.flatten() });
  }
  const input = parsed.data;
  const c = await contatoDaOrg(admin, org, input.contato);
  if (!c) return fail("not_found", "Contato não encontrado.", 404, { requestId });

  // 1. A empresa: a escolhida (conferida na organização) ou uma nova.
  let empresaId = input.empresa_id ?? null;
  if (empresaId) {
    const { data } = await admin.from("companies").select("id").eq("organization_id", org).eq("id", empresaId).maybeSingle();
    if (!data) return fail("not_found", "Empresa não encontrada.", 404, { requestId });
  } else if (input.nova) {
    const cnpj = input.nova.cnpj?.replace(/\D/g, "") || null;
    const cnpjValido = cnpj && cnpj.length === 14 ? cnpj : null;
    const { data, error } = await admin
      .from("companies")
      .insert({
        organization_id: org,
        legal_name: input.nova.nome,
        trade_name: input.nova.nome,
        cnpj: cnpj,
        normalized_cnpj: cnpjValido,
        city: input.nova.cidade || null,
        state: input.nova.uf ? input.nova.uf.toUpperCase() : null,
        created_by: authz.user.id,
      })
      .select("id")
      .single();
    if (error || !data) {
      if (error?.code === "23505") return fail("conflict", "Já existe uma empresa com este CNPJ. Busque por ela.", 409, { requestId });
      return fail("internal_error", error?.message ?? "Erro ao cadastrar a empresa.", 500, { requestId });
    }
    empresaId = (data as { id: string }).id;
  }

  // 2. A pessoa do contato (criada a partir do contato, se ainda não existe).
  let pessoa = c.person_id;
  if (!pessoa) {
    const { data, error } = await admin
      .from("people")
      .insert({ organization_id: org, full_name: c.name || c.display_name || c.phone_number || "Contato", created_by: authz.user.id })
      .select("id")
      .single();
    if (error || !data) return fail("internal_error", error?.message ?? "Erro ao preparar o contato.", 500, { requestId });
    pessoa = (data as { id: string }).id;
    const { error: e2 } = await admin.from("contacts").update({ person_id: pessoa }).eq("organization_id", org).eq("id", c.id);
    if (e2) return fail("internal_error", e2.message, 500, { requestId });
  }

  // 3. Liga (troca a ligação anterior: um contato, uma empresa principal).
  await admin.from("company_people").delete().eq("organization_id", org).eq("person_id", pessoa).neq("company_id", empresaId!);
  const { data: jaLigado } = await admin
    .from("company_people")
    .select("company_id")
    .eq("organization_id", org)
    .eq("person_id", pessoa)
    .eq("company_id", empresaId!)
    .maybeSingle();
  if (!jaLigado) {
    const { error } = await admin
      .from("company_people")
      .insert({ organization_id: org, company_id: empresaId, person_id: pessoa, is_primary: true });
    if (error) return fail("internal_error", error.message, 500, { requestId });
  }

  // Pedido 9: o título dos negócios deste contato acompanha o nome da empresa.
  const { data: emp } = await admin
    .from("companies")
    .select("trade_name, legal_name")
    .eq("organization_id", org)
    .eq("id", empresaId!)
    .maybeSingle();
  const nomeDaEmpresa = ((emp as { trade_name?: string | null; legal_name?: string | null } | null)?.trade_name ||
    (emp as { legal_name?: string | null } | null)?.legal_name ||
    "").trim();
  if (nomeDaEmpresa.length >= 2) {
    await admin
      .from("crm_leads")
      .update({ title: nomeDaEmpresa.slice(0, 200) })
      .eq("organization_id", org)
      .eq("contact_id", c.id);
  }

  await audit({
    action: "sfy.contact_company_linked",
    actorUserId: authz.user.id,
    organizationId: org,
    resourceType: "contact",
    resourceId: c.id,
    requestId,
    metadata: { company_id: empresaId, nova: !!input.nova },
  });
  return ok({ empresa: await empresaDaPessoa(admin, org, pessoa) }, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "companies" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const contato = req.nextUrl.searchParams.get("contato");
  if (!contato || !UUID.safeParse(contato).success) return fail("invalid_request", "Informe o contato.", 400, { requestId });
  const admin = createAdminClient();
  const c = await contatoDaOrg(admin, org, contato);
  if (!c) return fail("not_found", "Contato não encontrado.", 404, { requestId });
  if (c.person_id) {
    await admin.from("company_people").delete().eq("organization_id", org).eq("person_id", c.person_id);
  }
  await audit({
    action: "sfy.contact_company_unlinked",
    actorUserId: authz.user.id,
    organizationId: org,
    resourceType: "contact",
    resourceId: c.id,
    requestId,
    metadata: {},
  });
  return ok({ empresa: null }, { requestId });
}
