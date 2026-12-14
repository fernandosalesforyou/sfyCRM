/**
 * GET /api/v1/sfy/origens?funil=<uuid> — as origens (automática e manual) que existem num funil.
 *
 * Alimenta os filtros do funil (Climabrisa, pedido de 11/12/2026). Só nomes de origem, sem dado de
 * pessoa. A função é só do servidor: papel conferido antes, e a organização sai da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "leads" });
  if (!authz.ok) return authz.response;

  const funil = z.string().uuid().safeParse(req.nextUrl.searchParams.get("funil"));
  if (!funil.success) return fail("validation_failed", "funil", 422, { requestId });

  const { data, error } = await createAdminClient().rpc("fn_sfy_origens_do_funil" as never, {
    p_org: authz.org.orgId,
    p_funil: funil.data,
  } as never);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const linhas = (data ?? []) as { tipo: string; valor: string | null }[];
  const lista = (tipo: string) =>
    linhas
      .filter((l) => l.tipo === tipo && l.valor)
      .map((l) => l.valor as string)
      .sort((a, b) => a.localeCompare(b, "pt-BR"));
  return ok({ automatica: lista("automatica"), manual: lista("manual") }, { requestId });
}
