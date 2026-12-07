import { createCipheriv, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { consultarNfe, dataDoEvento, datasDeEmissao, derivarChave, linkPermitido, PonteIndisponivel } from "@/lib/sfy/microsys";

const ORIGEM = "https://ponte.exemplo.dev";
const SENHA = randomBytes(32).toString("base64url");
const ID = "A".repeat(43);
const LINK = `https://rastreio.empresa.test/r/${ID}`;
const AGORA = new Date("2026-12-04T15:00:00Z");

function fechar(chave: Buffer, dados: Buffer, aad: unknown[]) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave, iv);
  c.setAAD(Buffer.from(JSON.stringify(aad)));
  const cifra = Buffer.concat([c.update(dados), c.final(), c.getAuthTag()]);
  return { iv: iv.toString("base64url"), cifra: cifra.toString("base64url") };
}

/** Envelope v4 montado como a documentação descreve. */
function envelope(ficha: object, numeroNota = 123) {
  const V4 = "climabrisa.nuvem-msys-lote.v4";
  const info = ["/v1/notas", "chave", ORIGEM, "u"];
  const [acesso, lote] = [randomBytes(32), randomBytes(32)];
  const id = "00000000-0000-4000-8000-000000000002";
  const dia = "2026-11-30";
  const k = fechar(derivarChave(SENHA, info), acesso, info);
  const l = fechar(acesso, lote, [V4, "chave", ORIGEM, id, dia]);
  const r = fechar(lote, deflateRawSync(JSON.stringify(ficha)), [V4, "registro", ORIGEM, id, dia, 0]);
  return { formato: V4, numeroNota, dataEmissao: dia, lote: id, indice: 0, ...r, ivChave: k.iv, chaveCifrada: k.cifra, ivLote: l.iv, chaveLote: l.cifra };
}

const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
const cfg = (...respostas: Response[]) => ({
  url: `${ORIGEM}/`,
  usuario: "u",
  senha: SENHA,
  dominio: "empresa.test",
  fetchImpl: (async () => respostas.shift()!) as unknown as typeof fetch,
});

/** Posto falso: 404 na base publicada, aceita o pedido e responde cifrado. */
function posto(resposta: object) {
  let id = "";
  return {
    ...cfg(),
    intervaloMs: 1,
    fetchImpl: (async (_url: string, init: RequestInit) => {
      const corpo = JSON.parse(String(init.body ?? "{}"));
      if (!corpo.acao) return json(404, { erro: "NOTA_INDISPONIVEL" });
      if (corpo.acao === "pedirImediata") {
        id = corpo.id;
        return json(200, { confirmado: true, id, expira: Date.now() + 60_000 });
      }
      const base = ["/v1/notas", "consulta-imediata-v1", ORIGEM, "u"];
      const r = fechar(derivarChave(SENHA, base), Buffer.from(JSON.stringify(resposta)), [...base, id, "resposta"]);
      return json(200, { estado: "respondida", resposta: r });
    }) as unknown as typeof fetch,
  };
}
const resumo = (extra: object) => ({ id: ID, acesso: "link", expiraEm: AGORA.getTime() + 1000, servidorEm: AGORA.getTime(), foto: extra });

describe("ponte do Microsys", () => {
  it("link só https do domínio da empresa", () => {
    expect(linkPermitido(LINK, "empresa.test")).toBe(true);
    expect(linkPermitido(LINK, "")).toBe(false);
    expect(linkPermitido("https://empresa.test.golpe.com/r/x", "empresa.test")).toBe(false);
  });

  it("decifra a ficha e confere o resumo público; entrega com data", async () => {
    const r = await consultarNfe(
      cfg(json(200, envelope({ numeroNota: 5369, numeroNfe: 123, link: LINK })), json(200, resumo({ situacao: "entregue", entrega: "02/12/2026 10:00" }))),
      "123", "", AGORA,
    );
    expect(r).toMatchObject({ encontrado: true, link: LINK, vendaNumero: "5369", situacao: "Entregue ao destinatário" });
    expect(r.entregueEm).toEqual(dataDoEvento("2026-12-02"));
  });

  it("sem link na ficha, ou link vencido, devolve achada sem link", async () => {
    expect(await consultarNfe(cfg(json(200, envelope({ numeroNfe: 123, link: null }))), "123")).toMatchObject({ encontrado: true, link: null });
    expect(await consultarNfe(cfg(json(200, envelope({ numeroNfe: 123, link: LINK })), json(404, {})), "123")).toMatchObject({ encontrado: true, link: null });
  });

  it("nota indisponível ou de outro número não é achada", async () => {
    expect((await consultarNfe(posto({ erro: "NOTA_INDISPONIVEL_NA_MSYSAPI" }), "123")).encontrado).toBe(false);
    expect((await consultarNfe(cfg(json(200, envelope({ numeroNfe: 999 }))), "123")).encontrado).toBe(false);
  });

  it("fora da base publicada, busca no posto; ERP fora do ar vira motivo", async () => {
    expect(await consultarNfe(posto({ registro: { numeroNota: 5580, numeroNfe: 123, serieNfe: 2, link: null } }), "123", "2")).toMatchObject({
      encontrado: true,
      link: null,
      vendaNumero: "5580",
    });
    await expect(consultarNfe(posto({ erro: "MSYSAPI_INDISPONIVEL" }), "123")).rejects.toThrow("posto_msysapi_indisponivel");
  });

  it("datas prováveis de emissão: o dia do fechamento e os vizinhos, nunca no futuro", () => {
    expect(datasDeEmissao(new Date("2026-12-02T00:00:00Z"), AGORA)).toEqual(["2026-12-01", "2026-12-02", "2026-11-30"]);
    expect(datasDeEmissao(new Date("2026-12-04T15:00:00Z"), AGORA)).toEqual(["2026-12-04", "2026-12-03"]);
    expect(datasDeEmissao(null, AGORA)).toEqual([]);
  });

  it("pessoa física: acha o link pelo modo somente link, com a data", async () => {
    const c = posto({ dataEmissao: "2026-12-02", registro: { link: LINK, expiraEm: AGORA.getTime() + 1000 } });
    const original = c.fetchImpl;
    c.fetchImpl = (async (url: string, init: RequestInit) =>
      String(url).includes("/api/resultados/") ? json(200, resumo({ situacao: "em_transito" })) : original(url, init)) as unknown as typeof fetch;
    expect(await consultarNfe(c, "123", "2", AGORA, ["2026-12-02"])).toMatchObject({ encontrado: true, link: LINK, situacao: "Em trânsito" });
  });

  it("erros viram motivos claros", async () => {
    await expect(consultarNfe(cfg(json(401, {})), "1")).rejects.toThrow("ponte_recusou_o_token");
    await expect(consultarNfe(cfg(json(403, {})), "1")).rejects.toThrow("ponte_falta_aceite");
    await expect(consultarNfe(cfg(json(429, {})), "1")).rejects.toThrow("ponte_limite_de_consultas");
    await expect(consultarNfe(cfg(json(200, { numeroNota: 1 })), "1")).rejects.toThrow("ponte_resposta_invalida");
    await expect(consultarNfe({ ...cfg(), senha: "" }, "1")).rejects.toBeInstanceOf(PonteIndisponivel);
    await expect(consultarNfe({ ...cfg(), url: "http://inseguro.dev" }, "1")).rejects.toThrow("ponte_sem_https");
  });
});
