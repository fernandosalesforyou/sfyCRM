import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: vi.fn(async () => ({ error: null })) }) }));
vi.mock("@/lib/sfy/avisos", () => ({
  avisarDaDistribuicao: vi.fn(async () => ({ enviados: [], falhas: [], pulados: ["avisos_desligados"], texto_para_o_cliente: "T" })),
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({ updateLeadHandler: vi.fn(), moveLeadHandler: vi.fn() }));

import { encaminharAssunto } from "./encaminhar-assunto";

const FUNIS = [
  { id: "v", name: "Vendas Principal", crm_stages: [{ id: "v0", name: "Desqualificado", is_archived: false }, { id: "v1", name: "Em negociação por supervisor", is_archived: false }] },
  { id: "p", name: "Peças", crm_stages: [{ id: "p1", name: "Em negociação por supervisor", is_archived: false }] },
  { id: "a", name: "ADM", crm_stages: [{ id: "a2", name: "Em atendimento", is_archived: false }, { id: "a3", name: "Resolvido", is_archived: false }] },
  { id: "c", name: "Candidatos a representante", crm_stages: [{ id: "c1", name: "Novo", is_archived: false }] },
];

function banco(campos: Record<string, unknown> = {}) {
  const gravados: Record<string, unknown>[] = [];
  const respostas: Record<string, unknown> = {
    crm_leads: { id: "l", pipeline_id: "v", stage_id: "v1", status: "open", contact_id: "x", custom_fields: campos },
    crm_pipelines: FUNIS,
    sfy_supervisores: [{ id: "s1", nome: "Marcio", user_id: null }, { id: "s2", nome: "Mayk", user_id: "u2" }],
  };
  const cliente = {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      q.update = (v: Record<string, unknown>) => (gravados.push(v), q);
      q.maybeSingle = async () => ({ data: respostas[tabela], error: null });
      q.then = (ok: (v: unknown) => unknown) => ok({ data: respostas[tabela], error: null });
      return q;
    },
  };
  return { cliente: cliente as never, gravados };
}
const ctx = { organization_id: "o", requestId: "r", actor: { type: "ai_agent", id: "ag" } } as never;

describe("encaminharAssunto", () => {
  it.each([
    ["pecas", "p", "p1", "Marcio"],
    ["licitacao", "v", "v1", "Mayk"],
    ["administrativo", "a", "a2", undefined],
    ["curriculo", "a", "a3", undefined],
    ["candidato_a_parceiro", "c", "c1", undefined],
    ["nao_qualificado", "v", "v0", undefined],
  ] as const)("%s vai ao funil e à etapa certos", async (assunto, funil, etapa, supervisor) => {
    const b = banco();
    const r = await encaminharAssunto(b.cliente, ctx, { lead_id: "l", assunto });
    expect(r.encaminhado).toBe(true);
    expect(b.gravados[0]).toMatchObject({ pipeline_id: funil, stage_id: etapa });
    expect((b.gravados[0]?.custom_fields as Record<string, unknown>).supervisor).toBe(supervisor);
  });

  it("não tira do lugar o negócio que já tem parceiro ou supervisor", async () => {
    const b = banco({ supervisor: "Carol" });
    const r = await encaminharAssunto(b.cliente, ctx, { lead_id: "l", assunto: "administrativo" });
    expect(r).toEqual({ encaminhado: false, motivo: "negocio_ja_em_andamento" });
    expect(b.gravados).toHaveLength(0);
  });
});
