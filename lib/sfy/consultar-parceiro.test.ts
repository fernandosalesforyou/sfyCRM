import { describe, expect, it, vi } from "vitest";

import { escolherDestinoSemGastarRodizio } from "@/lib/sfy/distribuicao";

/** Cliente de banco de mentira: a função de escolha e as tabelas de pessoas. */
function banco(destino: Record<string, unknown>, pessoas: Record<string, { nome: string; whatsapp: string | null; email: string | null }>) {
  const rpc = vi.fn(async () => ({ data: destino, error: null }));
  const from = vi.fn((tabela: string) => {
    let id = "";
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (col: string, v: string) => {
        if (col === "id") id = v;
        return q;
      },
      maybeSingle: async () => ({ data: pessoas[`${tabela}:${id}`] ?? null }),
    };
    return q;
  });
  return { rpc, from } as never;
}

describe("crm_consultar_parceiro", () => {
  it("pede a escolha em simulação e devolve nome e telefone do parceiro", async () => {
    const supabase = banco(
      { motivo: "parceiro_unico", parceiro_id: "p1", supervisor_id: "s1" },
      {
        "sfy_parceiros:p1": { nome: "Parceiro Teste", whatsapp: "+5531900000000", email: null },
        "sfy_supervisores:s1": { nome: "Supervisor Teste", whatsapp: null, email: null },
      },
    );
    const r = await escolherDestinoSemGastarRodizio(supabase, "org", { categoria: "climabrisa", cidade: "Belo Horizonte", uf: "MG" });
    expect((supabase as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith(
      "fn_sfy_escolher_destino",
      expect.objectContaining({ p_simular: true }),
    );
    expect(r.encontrado).toBe(true);
    expect(r.parceiro).toBe("Parceiro Teste");
    expect(r.texto_para_o_cliente).toContain("Parceiro Teste");
    expect(r.texto_para_o_cliente).toContain("+5531900000000");
  });

  it("sem destino, não inventa ninguém", async () => {
    const supabase = banco({ motivo: "sem_destino", detalhe: "cidade_sem_cobertura" }, {});
    const r = await escolherDestinoSemGastarRodizio(supabase, "org", { categoria: "climabrisa", cidade: "Lugar", uf: "XX" });
    expect(r.encontrado).toBe(false);
    expect(r.texto_para_o_cliente).toBeUndefined();
  });
});
