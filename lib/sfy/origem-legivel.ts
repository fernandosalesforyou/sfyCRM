/**
 * sfy (Climabrisa, pedido 16) — a ORIGEM AUTOMÁTICA do negócio em palavras.
 *
 * `source = "importado"` não diz nada a quem vende: aqui ele abre na base de onde o negócio veio
 * (Salesforce parceiros / venda direta, RD Station) e, quando o RD guardou, na fonte real.
 * Espelho de `fn_sfy_origem_legivel` (migration 5022), que os relatórios usam.
 */
export function origemLegivel(source: string | null | undefined, meta: Record<string, unknown> | null | undefined): string {
  const m = meta ?? {};
  const texto = (k: string) => (typeof m[k] === "string" ? (m[k] as string).trim() : "");
  const s = (source ?? "").trim();
  if (s === "importado") {
    const fonte = texto("fonte_rd");
    if (fonte && fonte !== "Desconhecido") return `RD Station: ${fonte}`;
    const base = texto("origem_base").toLowerCase();
    if (base.startsWith("rd")) return "RD Station";
    if (base.includes("venda direta")) return "Salesforce (venda direta)";
    if (base.startsWith("sf")) return "Salesforce (parceiros)";
    return "Importado";
  }
  if (s === "webhook") {
    const utm = texto("utm_source").toLowerCase();
    if ("ad_id" in m || "campaign_id" in m || /facebook|meta|instagram|^fb$|^ig$/.test(utm)) return "Meta Ads (formulário)";
  }
  if (s === "manual" || s === "sem_identificacao") return "Cadastro manual";
  if (s === "whatsapp" || s === "whatsapp_operador") return "WhatsApp";
  return s;
}
