/** sfy (Climabrisa): agradecimento do formulário público. Sem dado de ninguém aqui. */
import type { Metadata } from "next";

import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";

import { Cabecalho, Cartao, Destaque, Rodape } from "../../_marca";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Obrigado() {
  const idioma = await idiomaDoVisitante(null);
  const t = (texto: string) => traduzir(texto, idioma);
  return (
    <div className="min-h-screen bg-[#F3F3F5] text-[#191919]">
      <Cabecalho />
      <main>
        <Destaque titulo={t("Recebemos o seu cadastro")} subtitulo={t("Obrigado pelo interesse em ser parceiro da Climabrisa.")} />
        <Cartao>
          <h2 className="text-xl font-semibold">{t("Próximos passos")}</h2>
          <p className="mt-3 text-[#191919]">{t("Obrigado! A nossa equipe analisará as informações e entrará em contato.")}</p>
          <a
            href="https://climabrisa.com.br"
            className="mt-6 inline-block rounded-md bg-[#006FBC] px-5 py-3 text-base font-semibold text-white hover:bg-[#005A99]"
          >
            {t("Conhecer a Climabrisa")}
          </a>
        </Cartao>
      </main>
      <Rodape />
    </div>
  );
}
