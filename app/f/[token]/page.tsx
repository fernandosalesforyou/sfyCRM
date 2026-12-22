/**
 * sfy (Climabrisa): formulário público hospedado pelo CRM.
 *
 * Mostra, em uma página com endereço próprio (`/f/<token>`), as perguntas que a
 * fonte de webhook já guarda em `form_fields`. O envio é um POST comum para a
 * rota que já existe (`/api/v1/webhooks/in/<token>`): cria o contato e o
 * negócio no funil e na etapa da fonte, grava as respostas nos campos
 * personalizados e, se a fonte tiver `redirect_to`, volta para a página de
 * agradecimento. Nada de lógica nova de captação: só a vitrine.
 *
 * O token é o mesmo que já protege o formulário embutido em outros sites; o
 * endereço de envio sempre foi público.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";
import { webhookFormFieldsSchema, type WebhookFormField } from "@/lib/webhooks/formulario";

import { Cabecalho, Cartao, Destaque, Rodape, Selos, classeDoCampo } from "../_marca";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ token: string }> };

const campo = classeDoCampo;

function Pergunta({ field, t }: { field: WebhookFormField; t: (texto: string) => string }) {
  const id = `f-${field.key}`;
  const rotulo = (
    <>
      {field.label}
      {field.required ? <span aria-hidden> *</span> : null}
    </>
  );
  if (field.type === "checkbox") {
    return (
      <div className="flex items-start gap-2">
        <input type="hidden" name={field.key} value="false" />
        <input id={id} type="checkbox" name={field.key} value="true" required={field.required} className="mt-1" />
        <label htmlFor={id} className="text-sm text-[#191919]">
          {rotulo}
        </label>
      </div>
    );
  }
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-[#191919]">
        {rotulo}
      </label>
      {field.type === "textarea" ? (
        <textarea id={id} name={field.key} rows={4} required={field.required} className={campo} />
      ) : field.type === "select" ? (
        <select id={id} name={field.key} required={field.required} defaultValue="" className={campo}>
          <option value="">{t("Selecione")}</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          name={field.key}
          type="text"
          inputMode={field.type === "number" || field.type === "currency" ? "decimal" : undefined}
          required={field.required}
          className={campo}
        />
      )}
    </div>
  );
}

export default async function FormularioPublico({ params }: Props) {
  const { token } = await params;
  const idioma = await idiomaDoVisitante(null);
  const t = (texto: string) => traduzir(texto, idioma);
  const admin = createAdminClient();
  const { data: fonte } = await admin
    .from("webhook_sources")
    .select("name, organization_id, form_fields, is_active")
    .eq("path_token", token)
    .maybeSingle();
  if (!fonte || !fonte.is_active) notFound();

  const campos = webhookFormFieldsSchema.safeParse(fonte.form_fields ?? []);
  const perguntas = campos.success ? campos.data : [];

  const { data: org } = await admin
    .from("organizations")
    .select("display_name")
    .eq("id", fonte.organization_id as string)
    .maybeSingle();
  const empresa = (org?.display_name as string | undefined) ?? "";

  return (
    <div className="min-h-screen bg-[#F3F3F5] text-[#191919]">
      <Cabecalho />
      <main>
        <Destaque
          titulo={fonte.name as string}
          subtitulo={t("Preencha o cadastro abaixo. Nossa equipe analisa as informações e entra em contato com você.")}
        />
        <Cartao>
          {empresa ? <p className="text-sm font-medium text-[#616A70]">{empresa}</p> : null}
          <h2 className="text-xl font-semibold text-[#191919]">{t("Seu cadastro")}</h2>
          <form action={`/api/v1/webhooks/in/${token}`} method="POST" className="mt-6 space-y-5">
            <div>
              <label htmlFor="f-nome" className="block text-sm font-medium text-[#191919]">
                {t("Nome completo")} <span aria-hidden>*</span>
              </label>
              <input id="f-nome" name="nome" type="text" required autoComplete="name" className={campo} />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="f-telefone" className="block text-sm font-medium text-[#191919]">
                  {t("WhatsApp com DDD")} <span aria-hidden>*</span>
                </label>
                <input id="f-telefone" name="telefone" type="tel" required autoComplete="tel" className={campo} />
              </div>
              <div>
                <label htmlFor="f-email" className="block text-sm font-medium text-[#191919]">
                  {t("E-mail")}
                </label>
                <input id="f-email" name="email" type="email" autoComplete="email" className={campo} />
              </div>
            </div>
            {perguntas.map((p) => (
              <Pergunta key={p.key} field={p} t={t} />
            ))}
            <button
              type="submit"
              className="w-full rounded-md bg-[#006FBC] px-4 py-3.5 text-base font-semibold text-white shadow-sm transition-colors hover:bg-[#005A99] focus:ring-2 focus:ring-[#006FBC]/40 focus:outline-hidden"
            >
              {t("Enviar cadastro")}
            </button>
            <p className="text-xs leading-relaxed text-[#616A70]">
              {t("Ao enviar, você autoriza a Climabrisa a usar estas informações para avaliar o seu cadastro e entrar em contato.")}
            </p>
          </form>
        </Cartao>
        <Selos />
      </main>
      <Rodape />
    </div>
  );
}
