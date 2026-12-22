import { describe, expect, it, vi } from "vitest";

import { escolherDestinoSemGastarRodizio } from "@/lib/sfy/distribuicao";

/** Cliente de banco de mentira: a função de escolha e as tabelas de pessoas. */
function banco(
  destino: Record<string, unknown>,
  pessoas: Record<string, { nome: string; whatsapp: string | null; email: string | null }>,
  municipios: { uf: string }[] = [{ uf: "MG" }, { uf: "XX" }],
) {
  const rpc = vi.fn(async () => ({ data: destino, error: null }));
  const from = vi.fn((tabela: string) => {
    let id = "";
    if (tabela === "sfy_municipios") {
      const m: Record<string, unknown> = { select: () => m, eq: () => m, then: (ok: (v: unknown) => void) => ok({ data: municipios, error: null }) };
      return m;
    }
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
    expect(r.texto_para_o_cliente).toContain("+55 31 90000-0000");
  });

  it("sem destino, não inventa ninguém", async () => {
    const supabase = banco({ motivo: "sem_destino", detalhe: "cidade_sem_cobertura" }, {});
    const r = await escolherDestinoSemGastarRodizio(supabase, "org", { categoria: "climabrisa", cidade: "Lugar", uf: "XX" });
    expect(r.encontrado).toBe(false);
    expect(r.texto_para_o_cliente).toBeUndefined();
  });

  it("cidade que não existe no estado informado não escolhe ninguém e diz onde ela existe", async () => {
    const supabase = banco({ motivo: "parceiro_unico" }, {}, [{ uf: "AM" }]);
    const r = await escolherDestinoSemGastarRodizio(supabase, "org", { categoria: "climabrisa", cidade: "Maraã", uf: "MA" });
    expect(r.encontrado).toBe(false);
    expect(r.detalhe).toBe("cidade_nao_confere_com_o_estado");
    expect(r.estados_da_cidade).toEqual(["AM"]);
    expect((supabase as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled();
  });
});

describe("telefoneParaOCliente", () => {
  it("padroniza celular e fixo e deixa o resto como veio", async () => {
    const { telefoneParaOCliente } = await import("@/lib/sfy/avisos");
    expect(telefoneParaOCliente("+5546991366906")).toBe("+55 46 99136-6906");
    expect(telefoneParaOCliente("+554635508218")).toBe("+55 46 3550-8218");
    expect(telefoneParaOCliente("(46) 99136-6906")).toBe("(46) 99136-6906");
    expect(telefoneParaOCliente(null)).toBe("");
  });
});
