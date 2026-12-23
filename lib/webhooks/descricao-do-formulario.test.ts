import { describe, expect, it } from "vitest";

import { descricaoDoFormulario, type WebhookFormField } from "@/lib/webhooks/formulario";

const campos: WebhookFormField[] = [
  { key: "ultima_ocupacao", label: "Qual a sua última ocupação?", type: "text", required: true },
  { key: "interesse", label: "Interesse", type: "select", required: false, options: ["Apenas venda", "Venda e instalação"] },
  { key: "aceite", label: "Aceita visita?", type: "checkbox", required: false },
  { key: "vazio", label: "Não respondida", type: "text", required: false },
];

describe("descricaoDoFormulario", () => {
  it("lista contato e respostas na ordem do formulário e pula o que ficou em branco", () => {
    const t = descricaoDoFormulario(
      { nome: "Maria", telefone: "+5511900000000", email: null },
      campos,
      { ultima_ocupacao: "Vendedora", interesse: "Apenas venda", aceite: "true", vazio: "  " },
    );
    expect(t).toBe(
      "Nome: Maria\nWhatsApp: +5511900000000\nQual a sua última ocupação?: Vendedora\nInteresse: Apenas venda\nAceita visita?: Sim",
    );
  });
  it("sem perguntas configuradas não mexe na descrição", () => {
    expect(descricaoDoFormulario({ nome: "Maria" }, [], { a: "b" })).toBeNull();
  });
  it("respeita o limite de 2000 caracteres", () => {
    const t = descricaoDoFormulario({}, [{ key: "texto", label: "Texto", type: "textarea", required: false }], { texto: "x".repeat(5000) });
    expect(t?.length).toBeLessThanOrEqual(2000);
  });
});
