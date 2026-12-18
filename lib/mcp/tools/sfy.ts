/**
 * sfy (fork Sales for You, Bloco C) — ferramenta do agente para encaminhar o negócio.
 *
 * `crm_distribuir_lead`: a IA informa categoria, cidade e UF colhidas na conversa; o CRM
 * escolhe o parceiro e o supervisor pela regra do banco (migration 5005) e aplica no negócio.
 * A IA NÃO escolhe o destino. Para o cliente, volta só `texto_para_o_cliente`: nome e telefone
 * do parceiro (é ele quem procura o cliente) ou, sem parceiro, os contatos do supervisor.
 */
import { z } from "zod";

import { distribuirNegocio, escolherDestinoSemGastarRodizio } from "@/lib/sfy/distribuicao";
import { ASSUNTOS, encaminharAssunto } from "@/lib/sfy/encaminhar-assunto";
import type { McpToolDefinition } from "../types";

const entrada = {
  lead_id: z.string().uuid(),
  categoria: z.enum(["climabrisa", "agro"]).describe("climabrisa (conforto humano, indústria, comércio) ou agro (estufa, pecuária de leite)"),
  cidade: z.string().min(1).max(120).describe("Cidade do cliente, como ele informou"),
  uf: z.string().length(2).describe("Sigla do estado, duas letras"),
};

export const crmDistribuirLead: McpToolDefinition<typeof entrada> = {
  name: "crm_distribuir_lead",
  description:
    "Encaminha o negócio ao parceiro ou ao supervisor responsável pela cidade do cliente. Use só depois de saber " +
    "o ambiente, algum dado do espaço, a cidade e o estado, e quando o cliente pedir preço ou orçamento. " +
    "Você informa categoria, cidade e UF; o CRM escolhe o destino e move o negócio. Se voltar `distribuido: false`, " +
    "não prometa nada ao cliente: diga que vai passar para a equipe e peça o atendimento humano.",
  inputSchema: entrada,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const r = await distribuirNegocio(
      ctx.supabase,
      { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
      input,
    );
    // Sem `destino` (carrega contatos): o modelo recebe só o resumo.
    const { destino: _omitido, ...resumo } = r;
    return resumo;
  },
};

const entradaDoAssunto = {
  lead_id: z.string().uuid(),
  assunto: z
    .enum(ASSUNTOS)
    .describe(
      "pecas; licitacao; internacional (cliente fora do Brasil); administrativo (pedido, nota, outros setores); " +
        "assistencia_tecnica; reclamacao; curriculo; candidato_a_parceiro; nao_qualificado (só quer ar condicionado ou não quer seguir)",
    ),
  cidade: z.string().min(1).max(120).optional(),
  uf: z.string().length(2).optional(),
};

/** sfy (documento da IA de 11/12/2026): leva o negócio ao funil do assunto. Orçamento usa `crm_distribuir_lead`. */
export const crmEncaminharAssunto: McpToolDefinition<typeof entradaDoAssunto> = {
  name: "crm_encaminhar_assunto",
  description:
    "Leva o negócio da conversa ao funil certo quando o assunto NÃO é um orçamento comum de climatização. " +
    "Você informa o assunto; o CRM escolhe funil, etapa e supervisor. Se voltar `texto_para_o_cliente`, " +
    "entregue esse texto. Se voltar `encaminhado: false`, não prometa nada: peça o atendimento humano.",
  inputSchema: entradaDoAssunto,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    encaminharAssunto(
      ctx.supabase,
      { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
      input,
    ),
};

const entradaDaConsulta = {
  categoria: z.enum(["climabrisa", "agro"]).describe("climabrisa (conforto humano, indústria, comércio) ou agro (estufa, pecuária de leite)"),
  cidade: z.string().min(1).max(120).describe("Cidade informada pela pessoa"),
  uf: z.string().length(2).describe("Sigla do estado, duas letras"),
};

/**
 * Só CONSULTA quem atenderia a cidade: não mexe no negócio, não gasta a vez do parceiro no rodízio e
 * não avisa ninguém. Serve para a pessoa que pergunta "tem parceiro em tal cidade?" antes de qualquer cadastro.
 */
export const crmConsultarParceiro: McpToolDefinition<typeof entradaDaConsulta> = {
  name: "crm_consultar_parceiro",
  description:
    "Consulta quem atende uma cidade (parceiro autorizado ou, sem parceiro, o supervisor), SEM encaminhar o pedido, " +
    "sem alterar o negócio e sem gastar a vez do parceiro. Use quando a pessoa só quiser saber se há parceiro na cidade. " +
    "Entregue o `texto_para_o_cliente`. Se a pessoa quiser seguir, colete os dados e use crm_distribuir_lead.",
  inputSchema: entradaDaConsulta,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => escolherDestinoSemGastarRodizio(ctx.supabase, ctx.organizationId, input),
};
