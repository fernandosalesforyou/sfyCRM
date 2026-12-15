/**
 * sfy (Climabrisa, Bloco B) — a cada 5 minutos, traz os leads novos dos formulários da Meta e os
 * entrega à fonte de webhook de entrada configurada (ver `lib/sfy/meta-leads.ts`). Sem Make.
 *
 * Só organizações com `settings.sfy.meta_leads.ligado = true` e com `SFY_META_LEADS_TOKEN` no
 * servidor. O ponteiro `desde` só avança até o último lead entregue com sucesso: se a entrega
 * falhar, o lead volta na próxima rodada.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { HEADER_ASSINATURA_DE_ENTRADA } from "@/lib/webhooks/assinatura";
import { assinatura, corpoDoLead, lerLeadsNovos, type ConfigMetaLeads } from "@/lib/sfy/meta-leads";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const PRIMEIRA_JANELA_S = 24 * 60 * 60; // ao ligar sem `desde`: só o último dia

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }
  const token = process.env.SFY_META_LEADS_TOKEN?.trim();
  if (!token) return ok({ pulado: "sem_token" }, { requestId });

  const admin = createAdminClient();
  // Organização suspensa/parada não gasta nem fala: fica fora da rodada (o ponteiro `desde` não
  // avança, então os leads voltam quando ela for reativada).
  const paradas = new Set(await idsDeOrgsParadas(admin));
  const { data: todas, error } = await admin
    .from("organizations")
    .select("id, settings")
    .eq("settings->sfy->meta_leads->>ligado", "true")
    .limit(20);
  if (error) return fail("internal_error", error.message, 500, { requestId });
  const orgs = (todas ?? []).filter((o) => !paradas.has(o.id as string));

  const base = `http://127.0.0.1:${process.env.PORT ?? "3000"}`;
  let entregues = 0;
  let falhas = 0;
  for (const org of orgs ?? []) {
    const settings = (org.settings ?? {}) as Record<string, unknown>;
    const sfy = (settings.sfy ?? {}) as Record<string, unknown>;
    const cfg = (sfy.meta_leads ?? {}) as ConfigMetaLeads;
    if (!cfg.fonte_id || !cfg.paginas?.length) continue;

    const { data: fonte } = await admin
      .from("webhook_sources")
      .select("path_token, secret_encrypted, is_active")
      .eq("id", cfg.fonte_id)
      .eq("organization_id", org.id)
      .maybeSingle();
    if (!fonte?.is_active) {
      logger.warn("[sfy-meta-leads] fonte inativa ou inexistente", { organizationId: org.id, requestId });
      continue;
    }
    const segredo = fonte.secret_encrypted
      ? await decryptWebhookSecret(admin, fonte.secret_encrypted as unknown as string)
      : null;

    const desde = cfg.desde ?? Math.floor(Date.now() / 1000) - PRIMEIRA_JANELA_S;
    const { leads, falhas: falhasDeLeitura } = await lerLeadsNovos(token, cfg.paginas, desde);
    if (falhasDeLeitura.length) {
      falhas += falhasDeLeitura.length;
      logger.warn("[sfy-meta-leads] falha ao ler a Meta", { organizationId: org.id, falhas: falhasDeLeitura, requestId });
    }

    let novoDesde = desde;
    for (const { lead, formulario } of leads) {
      const criadoEm = Math.floor(Date.parse(lead.created_time) / 1000);
      // A Meta pode devolver de novo o lead da borda do filtro de data: confere o id antes de entregar.
      if (criadoEm < desde) continue;
      const { data: jaExiste } = await admin
        .from("crm_leads")
        .select("id")
        .eq("organization_id", org.id)
        .eq("custom_fields->>meta_lead_id", lead.id)
        .limit(1);
      if (jaExiste && jaExiste.length > 0) {
        novoDesde = Math.max(novoDesde, criadoEm);
        continue;
      }
      const corpo = JSON.stringify(corpoDoLead(lead, formulario));
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (segredo) headers[HEADER_ASSINATURA_DE_ENTRADA] = assinatura(corpo, segredo);
      try {
        const r = await fetch(`${base}/api/v1/webhooks/in/${fonte.path_token as string}`, {
          method: "POST",
          headers,
          body: corpo,
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        entregues += 1;
        novoDesde = Math.max(novoDesde, Math.floor(Date.parse(lead.created_time) / 1000));
      } catch (e) {
        falhas += 1;
        logger.warn("[sfy-meta-leads] entrega falhou; volta na próxima rodada", {
          organizationId: org.id,
          erro: (e as Error).message,
          requestId,
        });
        break; // mantém a ordem: não pula um lead que falhou
      }
    }

    if (novoDesde !== cfg.desde) {
      const novo = { ...settings, sfy: { ...sfy, meta_leads: { ...cfg, desde: novoDesde } } };
      await admin.from("organizations").update({ settings: novo }).eq("id", org.id);
    }
  }
  return ok({ organizacoes: orgs?.length ?? 0, entregues, falhas }, { requestId });
}

export const GET = handle;
export const POST = handle;
