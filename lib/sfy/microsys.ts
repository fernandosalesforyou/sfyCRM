/**
 * sfy (fork Sales for You, etapa 10) — cliente da PONTE da TI na frente do Microsys
 * ("Central de Clientes", referência 0.11.0-r3).
 *
 * Protocolo: `POST /v1/notas` com Basic devolve a ficha da nota CIFRADA (AES-256-GCM, chaves
 * derivadas por HKDF da senha do acesso). Nota fora da base publicada (o caso comum) é buscada na
 * "consulta imediata": um pedido cifrado que o posto da empresa responde em alguns segundos.
 * Nota de PESSOA FÍSICA não tem ficha: só o modo "somente link", que exige a data de emissão.
 * A ficha traz o link do Rastreio Brisa; a situação e a
 * entrega vêm do resumo público do próprio link (`GET /api/resultados/{id}`, sem credencial).
 *
 * Dados pessoais da ficha (nome, CNPJ, e-mail, WhatsApp) são IGNORADOS de propósito: o contato é
 * sempre o do CRM. O link só é aceito se for https e do domínio da empresa
 * (SFY_DOMINIO_DA_EMPRESA): um erro (ou invasão) da ponte nunca faz o CRM mandar link estranho.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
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
  /** Espera entre as leituras da consulta imediata. */
  intervaloMs?: number;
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

function conferirStatus(status: number): void {
  if (status === 429) throw new PonteIndisponivel("ponte_limite_de_consultas");
  if (status === 401) throw new PonteIndisponivel("ponte_recusou_o_token");
  if (status === 403) throw new PonteIndisponivel("ponte_falta_aceite");
  if (status === 503) throw new PonteIndisponivel("posto_indisponivel");
  if (status < 200 || status >= 300) throw new PonteIndisponivel(`ponte_http_${status}`);
}

/**
 * Busca a nota no ERP, pelo posto. Só LEITURA: nunca pede emissão de link (`gerarLinkRastreio`).
 * `null` = o ERP não tem nota faturada com esse número.
 */
async function consultaImediata(
  cfg: ConfigDaPonte,
  origem: string,
  pedir: (corpo: object) => Promise<Response>,
  filtros: object,
): Promise<Obj | null> {
  const base = ["/v1/notas", "consulta-imediata-v1", origem, cfg.usuario];
  const chave = derivarChave(cfg.senha, base);
  const id = randomUUID();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave, iv);
  c.setAAD(Buffer.from(JSON.stringify([...base, id, "pedido"])));
  const cifra = Buffer.concat([c.update(JSON.stringify(filtros)), c.final(), c.getAuthTag()]);

  const aceito = await pedir({ acao: "pedirImediata", id, iv: iv.toString("base64url"), cifra: cifra.toString("base64url") });
  if (aceito.status === 409) throw new PonteIndisponivel("ponte_fila_ocupada");
  conferirStatus(aceito.status);
  const expira = Number(obj(await aceito.json().catch(() => null)).expira) || Date.now() + 60_000;
  const limite = Math.min(expira, Date.now() + 60_000);

  while (Date.now() < limite) {
    await new Promise((r) => setTimeout(r, cfg.intervaloMs ?? 1500));
    const leitura = await pedir({ acao: "lerImediata", id });
    conferirStatus(leitura.status);
    const corpo = obj(await leitura.json().catch(() => null));
    if (corpo.estado !== "respondida") continue;
    let dados: Obj;
    try {
      const r = obj(corpo.resposta);
      dados = obj(JSON.parse(abrir(chave, r.iv, r.cifra, [...base, id, "resposta"]).toString("utf8")));
    } catch {
      throw new PonteIndisponivel("ponte_resposta_invalida");
    }
    const erro = texto(dados.erro);
    if (erro.startsWith("NOTA_")) return null;
    if (erro) throw new PonteIndisponivel(`posto_${erro.toLowerCase()}`.slice(0, 80));
    return obj(dados.registro);
  }
  throw new PonteIndisponivel("posto_demorou");
}

/**
 * Datas prováveis de emissão a partir do fechamento do negócio (na Climabrisa, fechamento =
 * faturamento). O dia em Brasília primeiro; depois os vizinhos, porque data gravada à meia-noite
 * UTC "volta" um dia. Nunca depois de hoje.
 */
export function datasDeEmissao(fechadoEm: Date | null, agora: Date): string[] {
  if (!fechadoEm || Number.isNaN(fechadoEm.getTime())) return [];
  const dia = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
  const hoje = dia(agora);
  return [0, 1, -1].map((n) => dia(new Date(fechadoEm.getTime() + n * 86_400_000))).filter((d) => d <= hoje);
}

export async function consultarNfe(cfg: ConfigDaPonte, numero: string, serie = "", agora: Date = new Date(), datas: string[] = []): Promise<ConsultaNfe> {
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

  const pedir = (corpo: object) =>
    chamar(`${origem}/v1/notas`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.usuario}:${cfg.senha}`).toString("base64")}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(corpo),
    });
  const filtros = { numeroNota, tipoNumero: "nfe", dataEmissao: null };

  const res = await pedir(filtros);
  // Mais de uma nota com o mesmo número: não adivinhar qual é a do cliente.
  if (res.status === 409) return NAO_ACHADA;
  let ficha: Obj | null = null;
  if (res.status === 404) {
    // Primeiro o modo "somente link" nas datas prováveis (vale para pessoa física e jurídica).
    for (const dataEmissao of datas) {
      const filtrosDoLink = { somenteLinkRastreio: true, gerarLinkRastreio: false, numeroNota, ...(serie ? { serieNfe: Number(serie) } : {}), dataEmissao };
      ficha = await consultaImediata(cfg, origem, pedir, filtrosDoLink);
      if (ficha) break;
    }
    // Sem data, ou nenhuma bateu: a ficha (só pessoa jurídica) acha sem data.
    ficha ??= await consultaImediata(cfg, origem, pedir, filtros);
    if (!ficha) return NAO_ACHADA;
  } else {
    conferirStatus(res.status);
    try {
      const envelope = obj(await res.json());
      if (envelope.numeroNota !== numeroNota) throw new Error("numero");
      ficha = decifrarFicha(envelope, origem, cfg.usuario, cfg.senha);
    } catch {
      throw new PonteIndisponivel("ponte_resposta_invalida");
    }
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
