/**
 * sfy (fork Sales for You, etapa 10) — cliente da PONTE da TI na frente do Microsys
 * ("Central de Clientes", referência 0.11.0-r3).
 *
 * Protocolo: `POST /v1/notas` com Basic devolve a ficha da nota CIFRADA (AES-256-GCM, chaves
 * derivadas por HKDF da senha do acesso). A ficha traz o link do Rastreio Brisa; a situação e a
 * entrega vêm do resumo público do próprio link (`GET /api/resultados/{id}`, sem credencial).
 *
 * Dados pessoais da ficha (nome, CNPJ, e-mail, WhatsApp) são IGNORADOS de propósito: o contato é
 * sempre o do CRM. O link só é aceito se for https e do domínio da empresa
 * (SFY_DOMINIO_DA_EMPRESA): um erro (ou invasão) da ponte nunca faz o CRM mandar link estranho.
 */
import { createDecipheriv, hkdfSync } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export interface ConsultaNfe {
  encontrado: boolean;
  link: string | null;
  validoAte: Date | null;
  situacao: string;
  entregueEm: Date | null;
  vendaNumero: string;
}

export class PonteIndisponivel extends Error {
  constructor(motivo: string) {
    super(motivo);
    this.name = "PonteIndisponivel";
  }
}

export interface ConfigDaPonte {
  url: string;
  usuario: string;
  senha: string;
  /** Domínio da empresa: o único aceito no link de rastreio. */
  dominio: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const NAO_ACHADA: ConsultaNfe = { encontrado: false, link: null, validoAte: null, situacao: "", entregueEm: null, vendaNumero: "" };
const V4 = "climabrisa.nuvem-msys-lote.v4";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const texto = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

const SITUACOES: Record<string, string> = {
  pendente: "Pendente",
  em_andamento: "Em andamento",
  carregando: "Carregando",
  objeto_postado: "Objeto postado",
  documento_emitido: "Documento de transporte emitido",
  coletado: "Coletado",
  na_unidade: "Na unidade da transportadora",
  em_transito: "Em trânsito",
  saiu_entrega: "Em rota de entrega",
  aguardando_retirada: "Aguardando retirada",
  entregue: "Entregue ao destinatário",
  tentativa_entrega: "Tentativa de entrega",
  ocorrencia: "Ocorrência na entrega",
  devolvido: "Devolvido",
  cancelado: "Cancelado",
};

/** Só https e só o domínio informado (ou subdomínio dele). Sem domínio configurado, nada passa. */
export function linkPermitido(link: string, dominio: string): boolean {
  const alvo = dominio.trim().toLowerCase();
  if (!alvo) return false;
  try {
    const u = new URL(link);
    if (u.protocol !== "https:" || u.username || u.password) return false;
    return u.hostname === alvo || u.hostname.endsWith(`.${alvo}`);
  } catch {
    return false;
  }
}

export function derivarChave(senha: string, info: unknown[]): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.from(senha, "base64url"), Buffer.alloc(32), JSON.stringify(info), 32));
}

function abrir(chave: Buffer, iv: unknown, cifra: unknown, aad: unknown[]): Buffer {
  const dados = Buffer.from(texto(cifra), "base64url");
  const d = createDecipheriv("aes-256-gcm", chave, Buffer.from(texto(iv), "base64url"), { authTagLength: 16 });
  d.setAAD(Buffer.from(JSON.stringify(aad)));
  d.setAuthTag(dados.subarray(-16));
  return Buffer.concat([d.update(dados.subarray(0, -16)), d.final()]);
}

/** Decifra o envelope de `POST /v1/notas` (formato v4 e o anterior). */
export function decifrarFicha(envelope: unknown, origem: string, usuario: string, senha: string): Obj {
  const e = obj(envelope);
  const infoAcesso = ["/v1/notas", "chave", origem, usuario];
  const chaveAcesso = abrir(derivarChave(senha, infoAcesso), e.ivChave, e.chaveCifrada, infoAcesso);
  if (e.formato === V4) {
    const chaveLote = abrir(chaveAcesso, e.ivLote, e.chaveLote, [V4, "chave", origem, e.lote, e.dataEmissao]);
    const bruto = abrir(chaveLote, e.iv, e.cifra, [V4, "registro", origem, e.lote, e.dataEmissao, e.indice]);
    return obj(JSON.parse(inflateRawSync(bruto, { maxOutputLength: 8192 }).toString("utf8")));
  }
  const claro = abrir(chaveAcesso, e.iv, e.cifra, ["/v1/notas", origem, e.dataEmissao, e.numeroNota, e.lote]);
  return obj(JSON.parse(claro.toString("utf8")));
}

/** "DD/MM/AAAA" ou "AAAA-MM-DD", com horário opcional. Fica ao meio-dia UTC: só o dia interessa. */
export function dataDoEvento(v: unknown): Date | null {
  const t = texto(v);
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  const partes = br ? [br[3], br[2], br[1]] : iso ? [iso[1], iso[2], iso[3]] : null;
  if (!partes) return null;
  const d = new Date(`${partes.join("-")}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const dosMilissegundos = (v: unknown): Date | null => (typeof v === "number" && v > 0 ? new Date(v) : null);

export interface Resumo {
  validoAte: Date;
  situacao: string;
  entregueEm: Date | null;
}

/** Resumo público do link. `null` = o link não está vigente (não compartilhar). */
export function lerResumo(corpo: unknown, id: string, agora: Date): Resumo | null {
  const r = obj(corpo);
  const expira = dosMilissegundos(r.expiraEm);
  const servidor = dosMilissegundos(r.servidorEm) ?? agora;
  if (r.id !== id || r.acesso !== "link" || !expira || expira.getTime() <= servidor.getTime()) return null;
  const foto = obj(r.foto);
  const codigo = texto(foto.situacao);
  let entregueEm: Date | null = null;
  if (codigo === "entregue") {
    const eventos = Array.isArray(foto.historico) ? foto.historico.map(obj).filter((h) => h.situacao === "entregue") : [];
    entregueEm = dataDoEvento(foto.entrega) ?? dataDoEvento(eventos.at(-1)?.data) ?? agora;
  }
  return { validoAte: expira, situacao: SITUACOES[codigo] ?? "", entregueEm };
}

export async function consultarNfe(cfg: ConfigDaPonte, numero: string, serie = "", agora: Date = new Date()): Promise<ConsultaNfe> {
  if (!cfg.url || !cfg.usuario || !cfg.senha || !cfg.dominio) throw new PonteIndisponivel("ponte_nao_configurada");
  const origem = cfg.url.replace(/\/+$/, "");
  // http só para teste local (ponte falsa em localhost); em qualquer outro endereço exige https.
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origem);
  if (!origem.startsWith("https://") && !local) throw new PonteIndisponivel("ponte_sem_https");
  const numeroNota = Number(numero);
  if (!Number.isInteger(numeroNota) || numeroNota <= 0 || numeroNota > 999_999_999) return NAO_ACHADA;

  const chamar = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await (cfg.fetchImpl ?? fetch)(url, { ...init, signal: AbortSignal.timeout(cfg.timeoutMs ?? 8000), cache: "no-store", redirect: "error" });
    } catch (e) {
      throw new PonteIndisponivel(e instanceof Error && e.name === "TimeoutError" ? "ponte_demorou" : "ponte_fora_do_ar");
    }
  };

  const res = await chamar(`${origem}/v1/notas`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${cfg.usuario}:${cfg.senha}`).toString("base64")}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ numeroNota, tipoNumero: "nfe", dataEmissao: null }),
  });
  if (res.status === 404) return NAO_ACHADA;
  // Mais de uma nota com o mesmo número: não adivinhar qual é a do cliente.
  if (res.status === 409) return NAO_ACHADA;
  if (res.status === 429) throw new PonteIndisponivel("ponte_limite_de_consultas");
  if (res.status === 401) throw new PonteIndisponivel("ponte_recusou_o_token");
  if (res.status === 403) throw new PonteIndisponivel("ponte_falta_aceite");
  if (!res.ok) throw new PonteIndisponivel(`ponte_http_${res.status}`);

  let ficha: Obj;
  try {
    const envelope = obj(await res.json());
    if (envelope.numeroNota !== numeroNota) throw new Error("numero");
    ficha = decifrarFicha(envelope, origem, cfg.usuario, cfg.senha);
  } catch {
    throw new PonteIndisponivel("ponte_resposta_invalida");
  }
  // A ficha tem de ser desta NF-e (e série, quando informada).
  const nfe = texto(ficha.numeroNfe).replace(/^0+/, "");
  if (nfe && nfe !== String(numeroNota)) return NAO_ACHADA;
  if (serie && texto(ficha.serieNfe) && texto(ficha.serieNfe) !== serie) return NAO_ACHADA;

  const achada: ConsultaNfe = { ...NAO_ACHADA, encontrado: true, vendaNumero: texto(ficha.numeroNota).slice(0, 40) };
  const bruto = texto(ficha.link);
  const id = /\/r\/([A-Za-z0-9_-]+)\/?$/.exec(bruto)?.[1];
  // Sem link na ficha = transportadora sem rastreio (ou link ainda não publicado).
  if (!id || !linkPermitido(bruto, cfg.dominio)) return achada;

  const publico = await chamar(`${new URL(bruto).origin}/api/resultados/${id}`, { headers: { Accept: "application/json" } });
  if (publico.status === 404) return achada; // vencido, revogado ou suspenso: não compartilhar
  if (!publico.ok) throw new PonteIndisponivel(`rastreio_http_${publico.status}`);
  const resumo = lerResumo(await publico.json().catch(() => null), id, agora);
  if (!resumo) return achada;
  return { ...achada, link: bruto, validoAte: resumo.validoAte, situacao: resumo.situacao, entregueEm: resumo.entregueEm };
}
