/**
 * sfy (Climabrisa): filtros do funil por supervisor, parceiro e período, aplicados NA CONSULTA.
 *
 * O quadro lê os negócios numa leitura só, e o PostgREST corta em 1.000 linhas: num funil com o
 * histórico importado (mais de 12 mil negócios), filtrar só em memória esconderia quase tudo.
 * Por isso o quadro e a lista mandam `sup`, `parc`, `de` e `ate` para a rota, que filtra no banco.
 * As datas são dias de Brasília (o dia inteiro de `ate` entra).
 */
interface ConsultaFiltravel {
  eq(coluna: string, valor: string): ConsultaFiltravel;
  gte(coluna: string, valor: string): ConsultaFiltravel;
  lt(coluna: string, valor: string): ConsultaFiltravel;
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const FUSO = "-03:00";

function diaSeguinte(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function temFiltrosSfy(sp: URLSearchParams): boolean {
  return ["sup", "parc", "cg", "sl", "tl", "oa", "om", "fe", "de", "ate"].some((k) => !!sp.get(k));
}

export function aplicarFiltrosSfy<T>(consulta: T, sp: URLSearchParams): T {
  let q = consulta as unknown as ConsultaFiltravel;
  const sup = sp.get("sup")?.trim();
  const parc = sp.get("parc")?.trim();
  const de = sp.get("de");
  const ate = sp.get("ate");
  if (sup) q = q.eq("custom_fields->>supervisor", sup);
  if (parc) q = q.eq("custom_fields->>parceiro_responsavel", parc);
  // Pedidos 14 e 17: categoria (Climabrisa x Agro), status do lead e tipo do lead.
  const cg = sp.get("cg")?.trim();
  const sl = sp.get("sl")?.trim();
  const tl = sp.get("tl")?.trim();
  if (cg) q = q.eq("custom_fields->>categoria", cg);
  if (sl) q = q.eq("custom_fields->>status_lead", sl);
  if (tl) q = q.eq("custom_fields->>tipo_lead", tl);
  // Pedidos de 11/12/2026: origem automática (coluna calculada, migration 5022), origem manual e feira.
  const oa = sp.get("oa")?.trim();
  const om = sp.get("om")?.trim();
  const fe = sp.get("fe")?.trim();
  if (oa) q = q.eq("origem_automatica", oa);
  if (om) q = q.eq("custom_fields->>fonte_manual", om);
  if (fe) q = q.eq("custom_fields->>feira_evento", fe);
  if (de && DIA.test(de)) q = q.gte("created_at", `${de}T00:00:00${FUSO}`);
  if (ate && DIA.test(ate)) q = q.lt("created_at", `${diaSeguinte(ate)}T00:00:00${FUSO}`);
  return q as unknown as T;
}
