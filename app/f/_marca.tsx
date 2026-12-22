/**
 * sfy (Climabrisa): identidade visual das páginas públicas de formulário (`/f/...`).
 * Cores e logo do site oficial (azul #006FBC, texto #191919, cartões #F3F3F5); arquivos em `public/climabrisa/`.
 */
import Image from "next/image";
import type { ReactNode } from "react";

const AZUL = "#006FBC";

export function Cabecalho() {
  return (
    <header className="bg-white">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
        <a href="https://climabrisa.com.br" aria-label="Climabrisa">
          <Image src="/climabrisa/logo.svg" alt="Climabrisa" width={190} height={24} priority unoptimized />
        </a>
        <span className="hidden text-sm text-[#616A70] sm:block">Climatização para empresas e agro</span>
      </div>
    </header>
  );
}

export function Destaque({ titulo, subtitulo }: { titulo: string; subtitulo: string }) {
  return (
    <section className="relative isolate overflow-hidden bg-[#005A99]">
      <Image src="/climabrisa/capa.jpg" alt="" fill priority sizes="100vw" className="-z-20 object-cover" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#00436F]/95 via-[#005A99]/85 to-[#006FBC]/55" />
      <div className="mx-auto max-w-3xl px-5 pb-28 pt-12 text-white sm:pb-32 sm:pt-16">
        <p className="text-sm font-medium uppercase tracking-wider text-white/80">Desde 1993 · Fábrica própria no Paraná</p>
        <h1 className="mt-3 max-w-xl text-3xl font-semibold leading-tight sm:text-4xl">{titulo}</h1>
        <p className="mt-4 max-w-xl text-base text-white/90 sm:text-lg">{subtitulo}</p>
      </div>
    </section>
  );
}

export function Cartao({ children }: { children: ReactNode }) {
  return (
    <div className="relative z-10 mx-auto -mt-20 max-w-3xl px-5 sm:-mt-24">
      <div className="rounded-[10px] bg-white p-6 shadow-[0_2px_6px_rgba(25,25,25,0.06),0_18px_48px_rgba(25,25,25,0.16)] sm:p-9">
        {children}
      </div>
    </div>
  );
}

export function Selos() {
  const itens = [
    ["+30 anos", "de história em climatização"],
    ["Fábrica própria", "em Renascença, no Paraná"],
    ["Empresas e agro", "soluções para cada ambiente"],
  ];
  return (
    <ul className="mx-auto mt-8 grid max-w-3xl grid-cols-1 gap-3 px-5 sm:grid-cols-3">
      {itens.map(([a, b]) => (
        <li key={a} className="rounded-[10px] bg-white px-4 py-3 text-center ring-1 ring-[#E3E5E8]">
          <p className="text-base font-semibold" style={{ color: AZUL }}>
            {a}
          </p>
          <p className="text-sm text-[#616A70]">{b}</p>
        </li>
      ))}
    </ul>
  );
}

export function Rodape() {
  return (
    <footer className="mt-12 border-t border-[#E3E5E8] bg-white">
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-5 py-8 text-sm text-[#616A70] sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Image src="/climabrisa/logo.svg" alt="Climabrisa" width={150} height={19} unoptimized />
          <p className="mt-3">Renasul Indústria de Equipamentos para Climatização LTDA · CNPJ 05.428.195/0001-99</p>
        </div>
        <div className="sm:text-right">
          <p>(46) 3550-8200</p>
          <p>climabrisa@climabrisa.com.br</p>
          <a className="underline" href="https://climabrisa.com.br/politica-de-privacidade/">
            Política de privacidade
          </a>
        </div>
      </div>
    </footer>
  );
}

export const classeDoCampo =
  "mt-1.5 w-full rounded-md border border-[#C9CED3] bg-white px-3.5 py-2.5 text-base text-[#191919] placeholder:text-[#9AA1A7] focus:border-[#006FBC] focus:ring-2 focus:ring-[#006FBC]/25 focus:outline-hidden";
