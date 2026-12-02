"use client";

/*
 * AGENDA + CORRIDA DE AGENDAMENTOS.
 *
 * Agenda: o que está marcado, o que espera resultado e o que já aconteceu.
 * Corrida: quem mais agenda e — o que vale ponto — quem mais faz o cliente
 * comparecer. A corrida é só leitura e não mexe no Ranking, nas metas nem no
 * Índice de Performance.
 */
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, ClipboardCheck, Loader2, MessageCircle, Search, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { ModalPerfil, usePerfis } from "@/components/leads/perfil-cliente";
import { ModalAgendar, ModalResultado } from "@/components/agenda/modais";
import { notify } from "@/lib/notify";
import { temPermissao } from "@/lib/permissions";
import { exigePerfil } from "@/lib/perfil-cliente";
import { leadsApi, useLeadsEscopo, useSession } from "@/lib/store";
import { linkWhatsapp, telefoneBonito } from "@/lib/telefone";
import { LEAD_STATUS_INFO, type Lead } from "@/lib/types";
import { cn } from "@/lib/utils";
import { agendaApi, buscarAgenda, buscarCorrida, useAgora, useVersaoAgenda } from "@/lib/agenda-api";
import {
  ETAPAS_ANTES_DO_AGENDAMENTO, STATUS_AGENDA, TIPO_AGENDA, dataCurtaBR, devendoResultado, diaBR, horaBR, horarioChegou,
  ordenarCorrida, periodo, taxaComparecimento, type Agendamento, type LinhaCorrida, type ModoPeriodo,
} from "@/lib/agenda";

const CAMPO = "rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-sm";
const pctTxt = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

export default function AgendaPage() {
  const [aba, setAba] = useState<"agenda" | "corrida">("agenda");
  const [modo, setModo] = useState<ModoPeriodo>("mes");
  const [passo, setPasso] = useState(0);
  const per = useMemo(() => periodo(modo, diaBR(new Date()), passo), [modo, passo]);
  const [novo, setNovo] = useState(false);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><CalendarDays className="h-6 w-6" /> Agenda</h1>
          <p className="text-sm text-[var(--color-text-dim)]">Todo atendimento marcado, com o resultado de cada um.</p>
        </div>
        <Button onClick={() => setNovo(true)}><CalendarPlus className="h-4 w-4" /> Novo agendamento</Button>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-[var(--color-border)] p-1">
          {(["agenda", "corrida"] as const).map((a) => (
            <button
              key={a}
              onClick={() => setAba(a)}
              aria-pressed={aba === a}
              className={cn("flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold", aba === a ? "bg-[var(--color-brand)] text-white" : "text-[var(--color-text-dim)]")}
            >
              {a === "agenda" ? <CalendarDays className="h-4 w-4" /> : <Trophy className="h-4 w-4" />}
              {a === "agenda" ? "Agenda" : "Corrida"}
            </button>
          ))}
        </div>
        <div className="flex rounded-xl border border-[var(--color-border)] p-1">
          {(["dia", "semana", "mes"] as const).map((m) => (
            <button
              key={m}
              onClick={() => { setModo(m); setPasso(0); }}
              aria-pressed={modo === m}
              className={cn("rounded-lg px-3 py-1.5 text-sm", modo === m ? "bg-[var(--color-surface-2)] font-semibold" : "text-[var(--color-text-dim)]")}
            >
              {m === "dia" ? "Dia" : m === "semana" ? "Semana" : "Mês"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => setPasso((p) => p - 1)} className="rounded-lg p-2 hover:bg-[var(--color-surface-2)]" aria-label="Período anterior"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-[9rem] text-center text-sm font-semibold">{per.rotulo}</span>
          <button onClick={() => setPasso((p) => p + 1)} className="rounded-lg p-2 hover:bg-[var(--color-surface-2)]" aria-label="Próximo período"><ChevronRight className="h-4 w-4" /></button>
          {passo !== 0 && <button onClick={() => setPasso(0)} className="text-xs text-[var(--color-brand)]">voltar para hoje</button>}
        </div>
      </div>

      {aba === "agenda" ? <ListaAgenda ini={per.ini} fim={per.fim} /> : <Corrida ini={per.ini} fim={per.fim} rotulo={per.rotulo} />}
      {novo && <NovoAgendamento onClose={() => setNovo(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ agenda */

function useBusca<T>(fn: () => Promise<T>, deps: unknown[], vazio: T) {
  const versao = useVersaoAgenda();
  const [r, setR] = useState<{ dados: T; carregando: boolean; erro: string | null }>({ dados: vazio, carregando: true, erro: null });
  useEffect(() => {
    let vivo = true;
    fn()
      .then((dados) => vivo && setR({ dados, carregando: false, erro: null }))
      .catch((e) => vivo && setR((x) => ({ ...x, carregando: false, erro: e instanceof Error ? e.message : "Não consegui carregar." })));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, versao]);
  return r;
}

function ListaAgenda({ ini, fim }: { ini: string; fim: string }) {
  const session = useSession();
  const gestor = temPermissao(session, "supervisor");
  const agora = useAgora();
  const { dados, carregando, erro } = useBusca(() => buscarAgenda(ini, fim), [ini, fim], [] as Agendamento[]);
  const [consultor, setConsultor] = useState("");
  const [busca, setBusca] = useState("");
  const [resultado, setResultado] = useState<Agendamento | null>(null);

  const consultores = useMemo(() => {
    const m = new Map<string, string>();
    dados.forEach((a) => m.set(a.vendedorId, a.vendedorNome ?? "—"));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [dados]);
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return dados.filter((a) => (!consultor || a.vendedorId === consultor) && (!q || [a.nome, a.telefone, a.vendedorNome].some((v) => v?.toLowerCase().includes(q))));
  }, [dados, consultor, busca]);

  const noPeriodo = lista.filter((a) => a.inicio >= ini && a.inicio < fim);
  const devendo = lista.filter((a) => devendoResultado(a, agora));
  const hoje = diaBR(new Date(agora));
  const proximos = lista.filter((a) => a.status === "agendado" && !devendoResultado(a, agora) && a.inicio >= ini && a.inicio < fim);
  const feitos = noPeriodo.filter((a) => a.status !== "agendado").sort((a, b) => b.inicio.localeCompare(a.inicio));
  const conta = (s: Agendamento["status"]) => noPeriodo.filter((a) => a.status === s).length;
  const kpi = { marcados: noPeriodo.length, compareceu: conta("compareceu"), faltou: conta("nao_compareceu") };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Kpi t="Marcados" v={kpi.marcados} />
        <Kpi t="Compareceram" v={kpi.compareceu} cor={STATUS_AGENDA.compareceu.cor} />
        <Kpi t="Não compareceram" v={kpi.faltou} cor={STATUS_AGENDA.nao_compareceu.cor} />
        <Kpi t="Comparecimento" v={pctTxt(taxaComparecimento(kpi))} />
        <Kpi t="Sem resultado" v={devendo.length} cor={devendo.length ? "var(--color-danger)" : undefined} />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-dim)]" />
          <Input className="pl-9" placeholder="Buscar cliente ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar" />
        </div>
        {gestor && consultores.length > 1 && (
          <select className={CAMPO} value={consultor} onChange={(e) => setConsultor(e.target.value)} aria-label="Consultor">
            <option value="">Todos os consultores</option>
            {consultores.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        )}
      </div>

      {erro && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">Não consegui carregar a agenda: {erro}</p>}
      {carregando ? (
        <p className="flex items-center gap-2 p-6 text-sm text-[var(--color-text-dim)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
      ) : (
        <>
          <Secao titulo="Aguardando resultado" cor="var(--color-danger)" itens={devendo} vazio="" agora={agora} hoje={hoje} onResultado={setResultado} />
          <Secao titulo="Marcados" itens={proximos} vazio="Nenhum atendimento marcado neste período." agora={agora} hoje={hoje} onResultado={setResultado} />
          <Secao titulo="Concluídos" itens={feitos} vazio="" agora={agora} hoje={hoje} onResultado={setResultado} />
        </>
      )}
      {resultado && <ModalResultado a={resultado} onClose={() => setResultado(null)} />}
    </div>
  );
}

function Kpi({ t, v, cor }: { t: string; v: number | string; cor?: string }) {
  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
      <p className="text-xs text-[var(--color-text-dim)]">{t}</p>
      <p className="text-2xl font-bold tabular-nums" style={cor ? { color: cor } : undefined}>{v}</p>
    </div>
  );
}

function Secao({ titulo, cor, itens, vazio, agora, hoje, onResultado }: {
  titulo: string; cor?: string; itens: Agendamento[]; vazio: string; agora: number; hoje: string; onResultado: (a: Agendamento) => void;
}) {
  if (itens.length === 0 && !vazio) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-bold uppercase tracking-wider" style={cor ? { color: cor } : { color: "var(--color-text-dim)" }}>
        {titulo} ({itens.length})
      </h2>
      {itens.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--color-border)] p-6 text-center text-sm text-[var(--color-text-dim)]">{vazio}</p>
      ) : (
        <ul className="space-y-2">
          {itens.map((a) => <Cartao key={a.id} a={a} agora={agora} hoje={hoje} onResultado={() => onResultado(a)} />)}
        </ul>
      )}
    </section>
  );
}

function Cartao({ a, agora, hoje, onResultado }: { a: Agendamento; agora: number; hoje: string; onResultado: () => void }) {
  const st = STATUS_AGENDA[a.status];
  const devendo = devendoResultado(a, agora);
  const wa = linkWhatsapp(a.telefone);
  const ehHoje = diaBR(a.inicio) === hoje;
  return (
    <li className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4" style={{ borderLeft: `4px solid ${devendo ? "var(--color-danger)" : st.cor}` }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-bold">{a.nome}</p>
          <p className="text-sm text-[var(--color-text-dim)]">
            <b className={cn("text-[var(--color-text)]", ehHoje && "text-[var(--color-brand)]")}>{ehHoje ? "Hoje" : dataCurtaBR(a.inicio)} às {horaBR(a.inicio)}</b>
            {" · "}{TIPO_AGENDA[a.tipo]}{a.vendedorNome ? ` · ${a.vendedorNome}` : ""}
          </p>
          <p className="text-xs text-[var(--color-text-dim)]">
            {a.telefone ? telefoneBonito(a.telefone) : "sem telefone"}
            {a.etapa ? ` · Pipeline: ${LEAD_STATUS_INFO[a.etapa]?.label ?? a.etapa}` : ""}
            {a.remarcadoDe ? " · remarcado" : ""}
          </p>
        </div>
        <span className="rounded-full px-2.5 py-1 text-xs font-bold" style={{ border: `1px solid ${devendo ? "var(--color-danger)" : st.cor}` }}>
          {devendo ? "Falta o resultado" : st.rotulo}
        </span>
      </div>
      {a.obs && <p className="mt-2 text-sm text-[var(--color-text-dim)]">{a.obs}</p>}
      {a.resultadoObs && (
        <p className="mt-2 rounded-lg bg-[var(--color-surface-2)] p-2 text-sm">
          “{a.resultadoObs}”
          <span className="block text-xs text-[var(--color-text-dim)]">
            {a.resultadoPorNome ? `${a.resultadoPorNome} · ` : ""}{a.resultadoEm ? `${dataCurtaBR(a.resultadoEm)} ${horaBR(a.resultadoEm)}` : ""}
          </span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {wa && (
          <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white">
            <MessageCircle className="h-4 w-4" /> WhatsApp
          </a>
        )}
        {a.status === "agendado" && (
          <Button size="sm" variant={horarioChegou(a, agora) ? "primary" : "secondary"} onClick={onResultado}>
            <ClipboardCheck className="h-4 w-4" /> {horarioChegou(a, agora) ? "Registrar resultado" : "Remarcar ou cancelar"}
          </Button>
        )}
      </div>
    </li>
  );
}

/* ----------------------------------------------------------------- corrida */

function Corrida({ ini, fim, rotulo }: { ini: string; fim: string; rotulo: string }) {
  const session = useSession();
  const { dados, carregando, erro } = useBusca(() => buscarCorrida(ini, fim), [ini, fim], [] as LinhaCorrida[]);
  const linhas = useMemo(() => ordenarCorrida(dados), [dados]);
  const total = linhas.reduce((s, l) => ({ m: s.m + l.marcados, c: s.c + l.compareceu }), { m: 0, c: 0 });
  const medalha = ["🥇", "🥈", "🥉"];
  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--color-text-dim)]">
        Sobe quem faz o cliente <b>comparecer</b>. Empate: maior taxa de comparecimento, depois mais marcados.
        Equipe em {rotulo.toLowerCase()}: {total.m} marcados, {total.c} compareceram.
      </p>
      {erro && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">Não consegui carregar a corrida: {erro}</p>}
      {carregando ? (
        <p className="flex items-center gap-2 p-6 text-sm text-[var(--color-text-dim)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
      ) : linhas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--color-border)] p-8 text-center text-sm text-[var(--color-text-dim)]">Ninguém agendou neste período ainda.</p>
      ) : (
        <ol className="space-y-2">
          {linhas.map((l, i) => {
            const eu = l.vendedorId === session?.vendedorId;
            const max = Math.max(1, linhas[0].compareceu);
            return (
              <li key={l.vendedorId} className={cn("rounded-xl border bg-[var(--color-surface)] p-3", eu ? "border-[var(--color-brand)]" : "border-[var(--color-border)]")}>
                <div className="flex items-center gap-3">
                  <span className="w-8 text-center text-xl font-black tabular-nums">{medalha[i] ?? `${i + 1}º`}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold">{l.nome}{eu ? " (você)" : ""}</p>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--color-surface-2)]">
                      <div className="h-full rounded-full" style={{ width: `${(l.compareceu / max) * 100}%`, background: STATUS_AGENDA.compareceu.cor }} />
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-black tabular-nums" style={{ color: STATUS_AGENDA.compareceu.cor }}>{l.compareceu}</p>
                    <p className="text-[10px] uppercase text-[var(--color-text-dim)]">compareceram</p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-11 text-xs text-[var(--color-text-dim)]">
                  <span>Marcados <b className="text-[var(--color-text)]">{l.marcados}</b></span>
                  <span>Faltaram <b className="text-[var(--color-text)]">{l.faltou}</b></span>
                  <span>Remarcados <b className="text-[var(--color-text)]">{l.remarcados}</b></span>
                  <span>Cancelados <b className="text-[var(--color-text)]">{l.cancelados}</b></span>
                  <span>Comparecimento <b className="text-[var(--color-text)]">{pctTxt(taxaComparecimento(l))}</b></span>
                  {l.pendentes > 0 && <span style={{ color: "var(--color-danger)" }}>Sem resultado <b>{l.pendentes}</b></span>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/* ---------------------------------------------------------- novo agendamento */

function NovoAgendamento({ onClose }: { onClose: () => void }) {
  const leads = useLeadsEscopo();
  const { ativos: perfis } = usePerfis();
  const [busca, setBusca] = useState("");
  const [lead, setLead] = useState<Lead | null>(null);
  const [pedePerfil, setPedePerfil] = useState<Lead | null>(null);
  const opcoes = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const dig = q.replace(/\D/g, "");
    return leads
      .filter((l) => l.status !== "perdido" && (!q || l.nome.toLowerCase().includes(q) || (dig.length >= 4 && l.telefone.replace(/\D/g, "").includes(dig))))
      .slice(0, 30);
  }, [leads, busca]);

  async function moverCard(l: Lead, perfil?: { perfilClienteId: string; perfilObservacao?: string }) {
    try {
      await leadsApi.update(l.id, { status: "reuniao_agendada", ...perfil });
      notify.success("Agendado", "O card foi para Reunião agendada no Pipeline.");
    } catch {
      notify.info("Agendado", "Não consegui mover o card; mova no Pipeline.");
    }
    onClose();
  }

  if (pedePerfil)
    return (
      <ModalPerfil
        aberto
        nomeCliente={pedePerfil.nome}
        obrigatorio
        onConfirmar={(perfilId, obs) => void moverCard(pedePerfil, { perfilClienteId: perfilId, perfilObservacao: obs || undefined })}
        onCancelar={() => {
          notify.info("Agendado", "O card ficou na mesma etapa: escolha o perfil no Pipeline para movê-lo.");
          onClose();
        }}
      />
    );

  if (lead)
    return (
      <ModalAgendar
        nomeCliente={lead.nome}
        subtitulo={ETAPAS_ANTES_DO_AGENDAMENTO.has(lead.status) ? "O card vai para Reunião agendada no Pipeline." : undefined}
        onCancelar={() => setLead(null)}
        onConfirmar={async (n) => {
          try {
            await agendaApi.criar(lead, n);
          } catch (e) {
            notify.error("Não foi possível agendar", e instanceof Error ? e.message : undefined);
            return;
          }
          if (!ETAPAS_ANTES_DO_AGENDAMENTO.has(lead.status)) {
            notify.success("Agendado");
            return onClose();
          }
          if (perfis.length > 0 && exigePerfil(lead.status, "reuniao_agendada", Boolean(lead.perfilClienteId))) setPedePerfil(lead);
          else await moverCard(lead);
        }}
      />
    );

  return (
    <Modal open onClose={onClose} title="Novo agendamento" subtitle="Escolha o cliente do Pipeline." icon={<CalendarPlus className="h-5 w-5" />}>
      <div className="space-y-3">
        <Input autoFocus placeholder="Nome ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {opcoes.length === 0 ? (
            <li className="p-4 text-center text-sm text-[var(--color-text-dim)]">Nenhum cliente encontrado. Cadastre no Pipeline primeiro.</li>
          ) : (
            opcoes.map((l) => (
              <li key={l.id}>
                <button
                  onClick={() => (l.vendedorId ? setLead(l) : notify.error("Este negócio está sem consultor", "Atribua um consultor no Pipeline antes de agendar."))}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-[var(--color-surface-2)]"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{l.nome}</span>
                    <span className="block text-xs text-[var(--color-text-dim)]">{telefoneBonito(l.telefone)}</span>
                  </span>
                  <span className="shrink-0 text-xs text-[var(--color-text-dim)]">{LEAD_STATUS_INFO[l.status]?.label}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </Modal>
  );
}
