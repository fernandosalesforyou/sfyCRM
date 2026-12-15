"use client";

import { useSoConsulta } from "@/hooks/sfy/SoConsulta";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useEffect, useRef, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { useActiveOrg, usePermission, useUser } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLeadTimeline } from "@/hooks/leads/useLeadTimeline";
import type { Lead } from "@/lib/types/leads";
import type { Stage } from "@/lib/kanban/types";
import { ContatoDoNegocio } from "./ContatoDoNegocio";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import { EmpresaDoNegocio } from "./EmpresaDoNegocio";
import { origemLegivel } from "@/lib/sfy/origem-legivel";
import { AtalhosDoNegocio } from "./AtalhosDoCard";
import { ConversaNoDossie } from "./ConversaNoDossie";
import { EscreverEmailDoUsuario } from "./EscreverEmailDoUsuario";
import { PosVendaDoNegocio } from "./PosVendaDoNegocio";
import { LeadFieldsForm, type ControleDosCamposDoNegocio } from "./LeadFieldsForm";
import { RevisaoDoDocumento } from "./RevisaoDoDocumento";
import { ScoreSlot } from "./ScoreSlot";
import { LeadTimeline } from "./LeadTimeline";
import { PropostasDoNegocio } from "./PropostasDoNegocio";
import { TarefasDoNegocio } from "./TarefasDoNegocio";
import { OwnerBadge } from "./OwnerBadge";
import { EtapaNoDossie } from "./EtapaNoDossie";
import { SecaoDoDossie, useSecoesRecolhidas } from "./SecaoDoDossie";
import { resolveLeadOwner } from "@/lib/kanban/owner";
import type { AtalhoDoCard } from "@/lib/leads/atalhos-do-card";
import { formatValorDoNegocio, MOEDA_PADRAO } from "@/lib/money";
import type { CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  lead: Lead;
  pipelineId: string;
  fieldDefs?: CustomFieldDef[];
  stageName: string;
  ownerNames?: Map<string, string | null>;
  /**
   * As etapas do funil e quem move. Presentes (o quadro passa), o cabeçalho
   * troca o nome da etapa por um seletor — ver `EtapaNoDossie`. Ausentes (o
   * calendário, por enquanto), fica o texto de antes.
   */
  etapas?: Pick<Stage, "id" | "name">[];
  onMudarEtapa?: (stageId: string) => void;
  /**
   * OS ATALHOS DO CARD (#3487): o que está em `crm_pipelines.settings.atalhos`,
   * já lido por `atalhosDoFunil`. Quem monta o dossiê tem o funil em mão — o
   * quadro, a lista e o calendário recebem `pipeline`/`funil` inteiros —, então
   * a lista vem por prop em vez de o dossiê sair buscando por conta própria.
   * Ausente = nenhum botão, que é o comportamento de antes da entrega.
   */
  atalhos?: AtalhoDoCard[];
}

function formatValor(cents: number | null, currency: string | null): string {
  // Mesma régua e mesmo locale do card e do total da coluna (`formatValorDoNegocio`).
  if (cents === null) return "—";
  return formatValorDoNegocio(cents, currency ?? MOEDA_PADRAO, { semCentavos: true });
}

/**
 * O dossiê do negócio: cabeçalho vivo → Contato → Dados do negócio → Linha do
 * tempo (issue #3181).
 *
 * ─── A ORDEM, e por que ela inverteu ────────────────────────────────────────
 *
 * A ordem antiga era Contato → Linha do tempo → Dados do negócio, e o argumento
 * dela era bom: quem abre um lead quer primeiro saber O QUE ACONTECEU. O que ela
 * não previu foi o crescimento da linha do tempo. Com uso real, mensagens,
 * mudanças de etapa, automações e follow-ups empurram os CAMPOS DO FUNIL para
 * baixo de uma parede de rolagem — e os campos são justamente o que se preenche
 * durante o atendimento (destino, datas, passageiros, produtos vendidos). A
 * ordem dos campos já segue a lógica do atendimento; com a linha do tempo no
 * meio, essa lógica se perdia e os campos ficavam vazios.
 *
 * A inversão não joga a linha do tempo fora: ela passa a ser a CONSULTA, depois
 * do que se PREENCHE. E as três seções viraram recolhíveis, com o estado
 * lembrado, para quem quiser o contrário de volta.
 *
 * ─── O estado lembrado é POR NAVEGADOR ──────────────────────────────────────
 *
 * A preferência que já existe (`interface_settings`) é da ORGANIZAÇÃO e exige
 * papel de admin para ser escrita — reclinar uma seção mudaria a tela de todo
 * mundo. O pedido foi "por usuário", então o estado vai para o `localStorage`
 * (ver `SecaoDoDossie.tsx`, que declara o custo). Não nasceu schema novo.
 *
 * Fora deste PR: a sugestão 3 do autor (ordem das seções configurável por
 * funil) — ela pede uma preferência por FUNIL, que hoje não existe em lugar
 * nenhum, e não caberia sem inventar schema.
 *
 * SALVAR NÃO FECHA. Quem edita precisa ver a atividade que acabou de gerar
 * entrar na timeline; fechar esconderia o registro justamente de quem o
 * produziu, e a funcionalidade que prova "sua ação fica registrada" provaria
 * isso para todo mundo menos para o autor.
 */

/** Quantas entradas a linha do tempo mostra com a seção recolhida (#3181). */
const ENTRADAS_COM_A_LINHA_RECOLHIDA = 3;

export function LeadDossier({
  open,
  onOpenChange,
  lead,
  pipelineId,
  fieldDefs = [],
  stageName,
  ownerNames,
  etapas,
  onMudarEtapa,
  atalhos,
}: Props) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  // Sem prop, nenhum botão: quem abre o dossiê TEM o funil em mão (o quadro, a
  // lista e o calendário passam `atalhos`) e é de lá que sai o `settings`. Ler
  // o cache do react-query aqui dentro custaria um `QueryClientProvider`
  // obrigatório em todo teste que monta o dossiê — inclusive os que existiam
  // antes desta entrega — para economizar uma prop que o chamador já tem.
  const atalhosDoCard = atalhos ?? [];
  const campos = useRef<HTMLDivElement | null>(null);
  const formulario = useRef<ControleDosCamposDoNegocio | null>(null);
  const timeline = useLeadTimeline(open ? lead.id : null, lead.contact_id);
  const { fechadas, alternar, abrir } = useSecoesRecolhidas();
  const timelineRecolhida = fechadas.has("linha-do-tempo");
  // As três MAIS RECENTES: a rota devolve `performed_at` decrescente, então o
  // corte é no início da lista, não no fim.
  const itensDaTimeline = timelineRecolhida
    ? timeline.itens.slice(0, ENTRADAS_COM_A_LINHA_RECOLHIDA)
    : timeline.itens;
  const temMaisNaTimeline = timeline.itens.length > ENTRADAS_COM_A_LINHA_RECOLHIDA;
  // O atalho do cabeçalho precisa rolar DEPOIS de a seção estar aberta: rolar
  // num mesmo tique mediria a altura de antes, com os campos ainda escondidos.
  const [pedidoDeRolagem, setPedidoDeRolagem] = useState(0);
  useEffect(() => {
    if (pedidoDeRolagem === 0) return;
    campos.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [pedidoDeRolagem]);
  const owner = resolveLeadOwner(lead, ownerNames);
  const score = lead.score ?? null;
  // N1 — o atalho "Nova proposta" é manager+ (mesmo gate do envio, mesma
  // régua do BulkActionBar). O dossiê não tinha nenhuma checagem de papel;
  // esta é a primeira, no padrão já estabelecido do kanban.
  const soConsulta = useSoConsulta();
  const user = useUser();
  const activeOrg = useActiveOrg();
  const podeCriarProposta =
    user.is_platform_admin ||
    (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager) ||
    false;
  // A MESMA régua do arrasto e do "Mover para…" do card (`KanbanCardActions`).
  const podeMoverCard = usePermission("pipeline.move_card");
  const podeCriarContato = usePermission("contact.create");
  // Tarefas são `agent`+, a mesma régua da tela de Tarefas e da rota — e o
  // suporte temporário só lê, como lá (`requireSupportWrite`).
  const podeEditarTarefas =
    (user.is_platform_admin && !user.support) ||
    (activeOrg ? ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent : false);
  // Confirmar o que o documento disse é EDITAR O CARD: `agent`+, a MESMA régua
  // que a rota de decisão exige (`requireRole("agent")`). Abaixo disso a fila
  // ainda aparece — ler o que a IA leu é informação —, mas sem os botões.
  const podeConfirmarDoDocumento = podeEditarTarefas;

  /**
   * As props da linha do tempo, montadas UMA vez e usadas nos dois estados da
   * seção. Duplicar o bloco seria a maneira mais fácil de os dois divergirem —
   * e o recolhido é justamente o estado menos olhado por quem revisa.
   *
   * São as props, e não o elemento da linha do tempo já montado numa variável
   * lá em cima: `tests/unit/dossie-atalho-conversa` prova que o bloco da
   * conversa aparece ANTES da linha do tempo lendo a posição do primeiro
   * elemento dela no arquivo, e uma variável içada para o topo do componente
   * inverteria essa leitura sem nada ter mudado na tela — o teste passaria a
   * medir a posição de uma variável, e não da seção.
   */
  const propsDaLinhaDoTempo = {
    itens: itensDaTimeline,
    chegouAoVivo: timeline.chegouAoVivo,
    isLoading: timeline.isLoading,
    isError: timeline.isError,
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-md"
        // Observável pelo mesmo motivo do board: "a assinatura morreu" e "nada
        // aconteceu" têm a mesma aparência, que é silêncio.
        data-realtime-status={timeline.realtimeStatus.toLowerCase()}
        // Observável como no board: "a entrega morreu" e "nada aconteceu"
        // têm a mesma aparência, e no dossiê a segunda é ainda mais crível —
        // negócio sem novidade é um estado normal.
        data-refetch-divergencias={timeline.seguranca.divergencias}
      >
        <SheetHeader className="pb-3">
          <SheetTitle className="text-base leading-6">{lead.title}</SheetTitle>
        </SheetHeader>

        {/* ① cabeçalho vivo */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border pb-3 text-xs">
          <span className="font-medium text-text tabular-nums">
            {formatValor(lead.value_cents, lead.currency)}
          </span>
          {etapas && onMudarEtapa ? (
            <EtapaNoDossie
              etapaAtual={lead.stage_id}
              etapas={etapas}
              podeMover={podeMoverCard}
              onMudar={onMudarEtapa}
            />
          ) : (
            <span className="text-text-muted">{stageName}</span>
          )}
          <OwnerBadge
            ownerKind={owner.kind}
            ownerName={owner.name}
            agentVersion={owner.agentVersion}
          />
          {score && (
            // O MESMO componente do card, não uma cópia do medidor.
            // "Superfície nova herda as decisões da antiga" só vale como
            // mecanismo: herdar por cópia é como as duas listas do evidence —
            // funciona hoje e diverge no mês em que alguém mudar um dos dois.
            // De brinde, o rótulo honesto da âncora ("registro que sustenta",
            // nunca "momento da conversa") vem junto, sem eu reescrever nada.
            <ScoreSlot
              probability={score.probability}
              band={score.band}
              reason={score.reason}
              factors={score.factors.slice(0, 3)}
            />
          )}

          {/* sfy (Climabrisa): quando o negócio nasceu e quando fechou, à vista (pedido da Mariana). */}
          <span className="text-text-muted" data-testid="datas-do-negocio">
            {t("Criado em")}{" "}
            {lead.created_at
              ? new Intl.DateTimeFormat(tagDoIdioma, { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(lead.created_at))
              : "—"}
          </span>
          <DataDeFechamento lead={lead} pipelineId={pipelineId} podeEditar={!soConsulta} />
          {/* sfy (pedidos 14 e 16): categoria (Climabrisa x Agro) e origem automática, à vista. */}
          {typeof lead.custom_fields?.categoria === "string" && lead.custom_fields.categoria ? (
            <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900" data-testid="categoria-do-negocio" title={t("Categoria (mude em Editar campos)")}>
              {lead.custom_fields.categoria}
            </span>
          ) : null}
          {origemLegivel(lead.source, lead.source_metadata) ? (
            <span className="text-text-muted" data-testid="origem-automatica">
              {t("Origem automática")}: {origemLegivel(lead.source, lead.source_metadata)}
            </span>
          ) : null}

          {!soConsulta && (
            <button
              type="button"
              onClick={() => {
                // Se os campos estiverem recolhidos, o clique também os abre:
                // rolar até um título fechado entregaria um destino vazio.
                abrir("dados-do-negocio");
                setPedidoDeRolagem((n) => n + 1);
              }}
              className="ml-auto text-text-muted underline-offset-2 hover:text-text hover:underline"
            >
              {t("Editar campos")}
            </button>
          )}
        </div>

        {/* O score NÃO aparece na timeline: recálculo é telemetria e não emite
            atividade (silêncio para telemetria, pulso para mudança de estado).
            Sem esta linha, quem visse o número mudando no cabeçalho e nunca na
            timeline concluiria que a timeline está incompleta. */}
        {score?.at && (
          <p className="pt-2 text-[11px] text-text-muted">
            {t("Probabilidade recalculada automaticamente")} ·{" "}
            {new Date(score.at).toLocaleString(tagDoIdioma)}
          </p>
        )}

        {/* OS ATALHOS DO CARD (#3487) — logo abaixo do cabeçalho, ANTES de
            tudo que rola. A entrega inteira existe para o atendente não sair do
            card: um botão que exige rolar até o fim é o mesmo que copiar o
            telefone e colar no softphone. Sem atalho configurado, nada é
            desenhado — nem separador, nem faixa vazia. */}
        <AtalhosDoNegocio atalhos={atalhosDoCard} lead={lead} contactId={lead.contact_id} />

        <EscreverEmailDoUsuario leadId={lead.id} emailDoContato={lead.contact_email} podeEnviar={podeEditarTarefas} />

        <PosVendaDoNegocio leadId={lead.id} podeAgir={podeEditarTarefas} />

        <ConversaNoDossie
          conversa={lead.conversa}
          contactId={lead.contact_id}
          phone={lead.contact_phone}
        />

        {/* ① Contato — os dados do CLIENTE: telefone e e-mail numa aba, links
            (Instagram, site, Google Meu Negócio…) na outra. Vêm do contato, não
            do lead. Primeira porque é o contexto de quem está falando. */}
        <SecaoDoDossie
          id="contato"
          titulo={t("Contato")}
          recolhida={fechadas.has("contato")}
          aoAlternar={alternar}
        >
          <ContatoDoNegocio
            contactId={lead.contact_id}
            pipelineId={pipelineId}
            leadId={lead.id}
            lead={lead}
            podeCriarContato={podeCriarContato}
          />
        </SecaoDoDossie>

        {/* sfy (Climabrisa) — a empresa do contato: 90% das vendas são B2B. Some com o módulo
            "Empresas e pessoas" desligado. */}
        <EmpresaNoDossie contactId={lead.contact_id} />

        {/* ② Dados do negócio — o que se PREENCHE, agora ANTES da linha do
            tempo (#3181). */}
        <SecaoDoDossie
          id="dados-do-negocio"
          titulo={t("Dados do negócio")}
          recolhida={fechadas.has("dados-do-negocio")}
          aoAlternar={alternar}
        >
          <div ref={campos}>
            {/* ⚠️ A REVISÃO FICA AQUI, dentro do card, e é esta linha que o
                mantenedor cobrou no #3415: a fila existia como API e não tinha
                consumidor na tela — o mesmo que não existir. Acima do
                formulário porque é o histórico do que o documento disse, e o
                formulário é o destino do que for confirmado. */}
            <RevisaoDoDocumento
              leadId={lead.id}
              podeDecidir={podeConfirmarDoDocumento}
              aoDecidir={(confirmado) => formulario.current?.confirmarCampo(confirmado)}
            />
            <LeadFieldsForm
              lead={lead}
              pipelineId={pipelineId}
              fieldDefs={fieldDefs}
              controle={formulario}
            />
          </div>
        </SecaoDoDossie>

        {/* As tarefas SEGUEM antes da linha do tempo: a timeline conta o que já
            aconteceu, a tarefa é o que ainda falta fazer — e quem abre o card
            para agir procura o próximo passo primeiro. Não entram no
            recolhimento deste PR: o autor citou as três seções acima, e tarefa
            é trabalho em curso, não consulta. */}
        <TarefasDoNegocio
          leadId={lead.id}
          contactId={lead.contact_id}
          podeEditar={podeEditarTarefas}
          aberto={open}
        />

        {/* ③ Linha do tempo — a CONSULTA, por último. Recolhida, mostra as três
            entradas mais recentes e o "ver tudo" (pedido do autor): a seção
            fecha sem deixar a pergunta "e o que aconteceu por último?" sem
            resposta. */}
        <SecaoDoDossie
          id="linha-do-tempo"
          titulo={t("Linha do tempo")}
          recolhida={timelineRecolhida}
          aoAlternar={alternar}
          className="flex-1"
          conteudoRecolhido={
            <>
              <LeadTimeline {...propsDaLinhaDoTempo} />
              {/* Só quando há o que ver: "ver tudo" numa lista de três seria um
                  botão que não leva a lugar nenhum. */}
              {temMaisNaTimeline && (
                <button
                  type="button"
                  onClick={() => alternar("linha-do-tempo")}
                  className="mt-2 text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
                >
                  {t("Ver tudo")}
                </button>
              )}
            </>
          }
        >
          <LeadTimeline {...propsDaLinhaDoTempo} />
        </SecaoDoDossie>

        {/* N1 — seção "Propostas", depois da linha do tempo. Some sozinha
            (null) quando a capacidade está desligada — ver PropostasDoNegocio. */}
        <PropostasDoNegocio
          leadId={lead.id}
          pipelineId={pipelineId}
          podeCriar={podeCriarProposta}
        />
      </SheetContent>
    </Sheet>
  );
}

/** sfy — embrulho que só desenha a seção quando há contato (o bloco some sozinho com o módulo desligado). */
function EmpresaNoDossie({ contactId }: { contactId: string | null }) {
  const t = useT();
  const soConsulta = useSoConsulta();
  if (!contactId) return null;
  return <EmpresaDoNegocio contactId={contactId} podeEditar={!soConsulta} titulo={t("Empresa")} />;
}

/**
 * sfy: o campo de data em edição. Componente à parte para que a mutação (react-query) só exista
 * quando alguém clica para corrigir a data — ler o dossiê não paga o provider.
 */
function EditorDaDataDeFechamento({
  lead,
  pipelineId,
  iso,
  aoSair,
}: {
  lead: Lead;
  pipelineId: string;
  iso: string;
  aoSair: () => void;
}) {
  const t = useT();
  const editar = useEditLead(pipelineId);
  return (
    <input
      type="date"
      autoFocus
      defaultValue={iso}
      className="rounded-md border px-1 text-xs"
      aria-label={t("Data de fechamento (faturamento)")}
      // Grava ao sair do campo ou no Enter (não a cada tecla: digitar o ano passaria por "0002").
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") aoSair();
      }}
      onBlur={(e) => {
        const v = e.currentTarget.value;
        aoSair();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v === iso || Number(v.slice(0, 4)) < 2000) return;
        editar.mutate({ leadId: lead.id, patch: { closed_at: v } });
      }}
    />
  );
}

/**
 * sfy (Climabrisa) — "Fechado em" do negócio ganho ou perdido. Para a Climabrisa é a data do
 * FATURAMENTO, que nem sempre é o dia em que o card foi movido: quem pode editar clica e corrige.
 */
function DataDeFechamento({ lead, pipelineId, podeEditar }: { lead: Lead; pipelineId: string; podeEditar: boolean }) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const [editando, setEditando] = useState(false);
  if (!lead.closed_at) return null;
  const fechado = new Date(lead.closed_at);
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(fechado);
  const texto = new Intl.DateTimeFormat(tagDoIdioma, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" }).format(fechado);
  if (editando) {
    return <EditorDaDataDeFechamento lead={lead} pipelineId={pipelineId} iso={iso} aoSair={() => setEditando(false)} />;
  }
  return (
    <span className="text-text-muted" data-testid="data-de-fechamento">
      {t("Fechado em")}{" "}
      {podeEditar && (lead.status === "won" || lead.status === "lost") ? (
        <button
          type="button"
          className="underline decoration-dotted hover:text-primary"
          title={t("Clique para informar a data do faturamento")}
          onClick={() => setEditando(true)}
        >
          {texto}
        </button>
      ) : (
        texto
      )}
    </span>
  );
}
