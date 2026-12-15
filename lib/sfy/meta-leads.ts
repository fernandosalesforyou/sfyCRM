/**
 * sfy (Climabrisa, Bloco B): leads dos formulários instantâneos da Meta direto no CRM, sem Make.
 *
 * A cada poucos minutos o CRM pergunta à Meta, página por página, quais leads novos chegaram nos
 * formulários e entrega cada um à fonte de webhook de entrada já configurada (mesmo funil, mesma
 * etapa, mesma regra de duplicidade e de atribuição do caminho genérico). Nada de código paralelo
 * para criar contato ou negócio: reaproveita `/api/v1/webhooks/in/{token}`.
 *
 * Configuração por organização em `settings.sfy.meta_leads` (nasce desligado):
 *   { "ligado": true, "fonte_id": "<webhook_sources.id>", "paginas": ["<page_id>", ...], "desde": <epoch s> }
 * O token (usuário de sistema do Business Manager com leads_retrieval e acesso às páginas) fica
 * na variável `SFY_META_LEADS_TOKEN` do servidor, nunca no banco.
 */
import { createHmac } from "node:crypto";

import { graphBaseUrl } from "@/lib/channels/meta/graph-base";

export interface ConfigMetaLeads {
  ligado?: boolean;
  fonte_id?: string;
  paginas?: string[];
  desde?: number;
}

export interface LeadDaMeta {
  id: string;
  created_time: string;
  field_data?: { name: string; values?: string[] }[];
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  platform?: string;
  is_organic?: boolean;
}

/** Nomes de pergunta da Meta → chaves que o CRM já entende. O resto passa como veio. */
const RENOMEAR: Record<string, string> = {
  full_name: "name",
  nome_completo: "name",
  phone_number: "phone",
  telefone: "phone",
  email: "email",
  city: "cidade",
  cidade: "cidade",
  state: "uf",
  estado: "uf",
  province: "uf",
};

function chave(nome: string): string {
  const k = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return RENOMEAR[k] ?? k;
}

/** Converte o lead da Meta no corpo que a fonte de entrada aceita (campos + utm + ids de anúncio). */
export function corpoDoLead(lead: LeadDaMeta, nomeDoFormulario?: string): Record<string, string> {
  const corpo: Record<string, string> = {};
  for (const campo of lead.field_data ?? []) {
    const valor = (campo.values ?? []).join(", ").trim();
    if (valor) corpo[chave(campo.name)] = valor;
  }
  if (corpo.uf && corpo.uf.length === 2) corpo.uf = corpo.uf.toUpperCase();
  const instagram = (lead.platform ?? "").toLowerCase() === "ig";
  corpo.utm_source = instagram ? "instagram" : "facebook";
  corpo.utm_medium = lead.is_organic ? "lead_ads_organico" : "lead_ads";
  if (lead.campaign_name) corpo.utm_campaign = lead.campaign_name;
  if (lead.adset_name) corpo.utm_term = lead.adset_name;
  if (lead.ad_name) corpo.utm_content = lead.ad_name;
  if (lead.ad_id) corpo.ad_id = lead.ad_id;
  if (lead.adset_id) corpo.adset_id = lead.adset_id;
  if (lead.campaign_id) corpo.campaign_id = lead.campaign_id;
  if (nomeDoFormulario) corpo.formulario_meta = nomeDoFormulario;
  corpo.meta_lead_id = lead.id;
  return corpo;
}

export function assinatura(corpo: string, segredo: string): string {
  return createHmac("sha256", segredo).update(corpo).digest("hex");
}

async function graph<T>(caminho: string, token: string): Promise<T> {
  const url = `${graphBaseUrl()}/${caminho}${caminho.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const j = (await r.json()) as T & { error?: { message?: string } };
  if (!r.ok || j.error) throw new Error(j.error?.message ?? `HTTP ${r.status}`);
  return j;
}

/** Lê os leads criados depois de `desde` (epoch em segundos) em todas as páginas e formulários. */
export async function lerLeadsNovos(
  token: string,
  paginas: string[],
  desde: number,
): Promise<{ leads: { lead: LeadDaMeta; formulario?: string }[]; falhas: string[] }> {
  const leads: { lead: LeadDaMeta; formulario?: string }[] = [];
  const falhas: string[] = [];
  const filtro = encodeURIComponent(
    JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: desde }]),
  );
  const campos =
    "id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform,is_organic";
  for (const pagina of paginas) {
    try {
      const { access_token: tokenDaPagina } = await graph<{ access_token?: string }>(
        `${pagina}?fields=access_token`,
        token,
      );
      const tk = tokenDaPagina ?? token;
      const forms = await graph<{ data: { id: string; name?: string }[] }>(
        `${pagina}/leadgen_forms?fields=id,name&limit=100`,
        tk,
      );
      for (const f of forms.data ?? []) {
        let proximo: string | null = `${f.id}/leads?fields=${campos}&filtering=${filtro}&limit=100`;
        let voltas = 0;
        while (proximo && voltas < 20) {
          voltas += 1;
          const pg: { data: LeadDaMeta[]; paging?: { next?: string } } = await graph(proximo, tk);
          for (const lead of pg.data ?? []) leads.push({ lead, formulario: f.name });
          const next = pg.paging?.next;
          proximo = next ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "").replace(/([?&])access_token=[^&]*&?/, "$1") : null;
        }
      }
    } catch (e) {
      falhas.push(`${pagina}: ${(e as Error).message}`);
    }
  }
  leads.sort((a, b) => Date.parse(a.lead.created_time) - Date.parse(b.lead.created_time));
  return { leads, falhas };
}
