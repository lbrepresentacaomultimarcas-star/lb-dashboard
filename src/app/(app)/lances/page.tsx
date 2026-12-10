"use client";

/*
 * LANCES E ASSEMBLEIAS.
 *
 * Mostra quem tem lance para ofertar e quando. As datas vêm das tabelas
 * oficiais; os clientes, dos negócios fechados e das propostas aprovadas. O CRM
 * só AVISA: a oferta é feita pelo consultor no sistema do consórcio.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, Check, FileText, Gavel, Loader2, MessageCircle, Pencil, RefreshCw, RotateCcw, Trophy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { notify } from "@/lib/notify";
import { temPermissao } from "@/lib/permissions";
import { notificacoesApi, useNotificacoes, useSession, useVendedores } from "@/lib/store";
import { brl, cn, parseNumBR } from "@/lib/utils";
import { lancesApi, recarregarLances, rodarRotina, useLances } from "@/lib/lances-api";
import {
  ESTADO_LANCE, PRAZO_LANCE, agoraBrasilia, dataBR, diasAte, estadoDoLance, ordenarLances, pendenciasDoItem,
  telefoneTela, textoPrazo, whatsappDe, type EstadoLance, type ItemLance,
} from "@/lib/lances";

type Filtro = "ofertar" | "hoje" | "semana" | "feitos" | "pendencias" | "contemplados" | "todos";
const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: "ofertar", rotulo: "A ofertar" },
  { id: "hoje", rotulo: "Hoje" },
  { id: "semana", rotulo: "Próximos 7 dias" },
  { id: "feitos", rotulo: "Já marcados" },
  { id: "pendencias", rotulo: "Pendências" },
  { id: "contemplados", rotulo: "Contemplados" },
  { id: "todos", rotulo: "Todos" },
];
const ABERTOS: EstadoLance[] = ["hoje", "amanha", "em_breve", "futuro"];

type Agora = ReturnType<typeof agoraBrasilia>;

function passa(f: Filtro, i: ItemLance, agora: Agora): boolean {
  const e = estadoDoLance(i, agora);
  const d = i.assembleia ? diasAte(i.assembleia, agora.dia) : -1;
  switch (f) {
    case "ofertar": return ABERTOS.includes(e);
    case "hoje": return d === 0 && e !== "contemplado";
    case "semana": return d >= 0 && d <= 7 && e !== "contemplado";
    case "feitos": return e === "ofertado" || e === "nao_quis";
    case "pendencias": return e !== "contemplado" && (pendenciasDoItem(i).length > 0 || e === "perdeu_prazo");
    case "contemplados": return e === "contemplado";
    default: return true;
  }
}

const CAMPO = "w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-sm";
const erro = (t: string, e: unknown) => notify.error(t, e instanceof Error ? e.message : undefined);

export default function LancesPage() {
  const session = useSession();
  const admin = temPermissao(session, "admin");
  const { itens, carregado, erro: falha } = useLances();
  const vendedores = useVendedores();
  const [filtro, setFiltro] = useState<Filtro>("ofertar");
  const [busca, setBusca] = useState("");
  const [consultor, setConsultor] = useState("");
  const [atualizando, setAtualizando] = useState(false);
  const [agora, setAgora] = useState<Agora>(() => agoraBrasilia());
  const [marcar, setMarcar] = useState<ItemLance | null>(null);
  const [editar, setEditar] = useState<ItemLance | null>(null);

  const eu = session?.id;

  // a tela vira o prazo das 11:30 sozinha
  useEffect(() => {
    const t = setInterval(() => setAgora(agoraBrasilia()), 30_000);
    return () => clearInterval(t);
  }, []);

  // abrir a tela é ter visto os avisos de lance: saem do "não lido" do sino
  const notificacoes = useNotificacoes();
  useEffect(() => {
    if (!eu) return;
    for (const n of notificacoes)
      if (n.userId === eu && !n.lida && n.entidade === "lance") void notificacoesApi.marcarLida(n.id).catch(() => undefined);
  }, [eu, notificacoes]);

  // ao abrir, junta os fechados e propostas que entraram depois da rotina da manhã
  useEffect(() => {
    if (!eu) return;
    lancesApi.montar().catch(() => undefined).finally(() => void recarregarLances(eu));
  }, [eu]);

  const base = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return itens.filter(
      (i) =>
        (!consultor || (consultor === "-" ? !i.vendedorId : i.vendedorId === consultor)) &&
        (!q || [i.nome, i.grupo, i.cota, i.telefone, i.vendedorNome].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [itens, busca, consultor]);

  const total = useMemo(
    () => Object.fromEntries(FILTROS.map((f) => [f.id, base.filter((i) => passa(f.id, i, agora)).length])) as Record<Filtro, number>,
    [base, agora],
  );
  const lista = useMemo(() => ordenarLances(base.filter((i) => passa(filtro, i, agora)), agora), [base, filtro, agora]);
  const opcoes = useMemo(() => {
    const m = new Map<string, string>();
    itens.forEach((i) => i.vendedorId && m.set(i.vendedorId, i.vendedorNome ?? "—"));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [itens]);
  const alertas = useMemo(
    () => [...new Map(itens.filter((i) => i.alerta && i.grupo).map((i) => [i.grupo!, i.alerta!]))],
    [itens],
  );

  // próximas assembleias, para ver o mês de uma vez
  const agenda = useMemo(() => {
    const m = new Map<string, { grupos: Set<string>; qtd: number; feitos: number }>();
    for (const i of base) {
      if (!i.assembleia || i.contempladoEm || diasAte(i.assembleia, agora.dia) < 0) continue;
      const a = m.get(i.assembleia) ?? { grupos: new Set<string>(), qtd: 0, feitos: 0 };
      a.grupos.add(i.grupo ?? "");
      a.qtd++;
      if (i.situacao) a.feitos++;
      m.set(i.assembleia, a);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [base, agora]);

  async function atualizar() {
    setAtualizando(true);
    try {
      const r = await rodarRotina();
      if (r.erroTabelas) notify.error("Carteira atualizada, mas não li as tabelas", r.erroTabelas);
      else notify.success("Tudo atualizado", `${r.tabelas?.lidos ?? 0} tabela(s) lida(s).`);
      if (eu) await recarregarLances(eu);
    } catch (e) {
      erro("Não foi possível atualizar", e);
    } finally {
      setAtualizando(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Gavel className="h-6 w-6" /> Lances e Assembleias</h1>
          <p className="text-sm text-[var(--color-text-dim)]">
            O lance pode ser ofertado até <b>{PRAZO_LANCE}</b> do dia da assembleia (horário de Brasília).
          </p>
        </div>
        {admin && (
          <Button variant="secondary" onClick={() => void atualizar()} disabled={atualizando}>
            {atualizando ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Atualizar agora
          </Button>
        )}
      </header>

      {total.hoje > 0 && base.some((i) => estadoDoLance(i, agora) === "hoje") && (
        <button
          onClick={() => setFiltro("hoje")}
          className="flex w-full items-center gap-3 rounded-xl border-2 border-red-500 bg-red-500/10 p-4 text-left"
        >
          <AlertTriangle className="h-6 w-6 shrink-0 text-red-500" />
          <span>
            <b className="block">{base.filter((i) => estadoDoLance(i, agora) === "hoje").length} lance(s) para ofertar HOJE</b>
            <span className="text-sm">Só até {PRAZO_LANCE}. Toque para ver.</span>
          </span>
        </button>
      )}

      {admin && alertas.length > 0 && (
        <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
          <b>Tabelas que precisam de conferência:</b>
          <ul className="mt-1 list-disc pl-5">
            {alertas.map(([g, a]) => <li key={g}>Grupo {g}: {a}</li>)}
          </ul>
        </div>
      )}

      {agenda.length > 0 && (
        <section className="flex gap-2 overflow-x-auto pb-1" aria-label="Próximas assembleias">
          {agenda.map(([d, a]) => (
            <div key={d} className="min-w-[128px] shrink-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
              <p className="text-base font-bold tabular-nums">{dataBR(d)}</p>
              <p className="text-xs text-[var(--color-text-dim)]">Grupo {[...a.grupos].join(", ")}</p>
              <p className="mt-1 text-xs">{a.feitos} de {a.qtd} marcado(s)</p>
            </div>
          ))}
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFiltro(f.id)}
            aria-pressed={filtro === f.id}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm",
              filtro === f.id
                ? "border-[var(--color-brand)] bg-[var(--color-brand)]/15 font-semibold"
                : "border-[var(--color-border)] text-[var(--color-text-dim)]",
            )}
          >
            {f.rotulo} <span className="tabular-nums">({total[f.id]})</span>
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input placeholder="Buscar cliente, grupo, cota ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar" />
        {(opcoes.length > 1 || admin) && (
          <select className={CAMPO} value={consultor} onChange={(e) => setConsultor(e.target.value)} aria-label="Consultor">
            <option value="">Todos os consultores</option>
            {admin && <option value="-">Sem consultor</option>}
            {opcoes.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        )}
      </div>

      {falha && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">Não consegui carregar os lances agora: {falha}</p>}
      {!carregado ? (
        <p className="flex items-center gap-2 p-6 text-sm text-[var(--color-text-dim)]"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
      ) : lista.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--color-border)] p-8 text-center text-sm text-[var(--color-text-dim)]">
          Nenhum cliente neste filtro.
        </p>
      ) : (
        <ul className="space-y-2">
          {lista.map((i) => <Cartao key={i.id} i={i} agora={agora} admin={admin} onMarcar={() => setMarcar(i)} onEditar={() => setEditar(i)} />)}
        </ul>
      )}

      {marcar && <ModalOfertado item={marcar} onClose={() => setMarcar(null)} />}
      {editar && <ModalEditar item={editar} admin={admin} vendedores={vendedores} onClose={() => setEditar(null)} />}
    </div>
  );
}

function Cartao({ i, agora, admin, onMarcar, onEditar }: { i: ItemLance; agora: Agora; admin: boolean; onMarcar: () => void; onEditar: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const e = estadoDoLance(i, agora);
  const visual = ESTADO_LANCE[e];
  const pend = pendenciasDoItem(i);
  const wa = whatsappDe(i.telefone);
  const podeMarcar = Boolean(i.assembleia && i.grupo && !i.contempladoEm);
  const lance = [i.lancePct ? `${i.lancePct.toLocaleString("pt-BR")}%` : "", i.lanceValor ? brl(i.lanceValor) : ""].filter(Boolean).join(" · ");
  async function fazer(p: () => Promise<void>, ok: string) {
    setOcupado(true);
    try {
      await p();
      notify.success(ok);
    } catch (err) {
      erro("Não foi possível salvar", err);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <li className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4" style={{ borderLeft: `4px solid ${visual.cor}` }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-bold">{i.nome}</p>
          <p className="text-sm text-[var(--color-text-dim)]">
            Grupo <b className="text-[var(--color-text)]">{i.grupo ?? "—"}</b> · Cota <b className="text-[var(--color-text)]">{i.cota ?? "—"}</b>
            {" · "}{i.vendedorNome ?? "sem consultor"}
          </p>
        </div>
        <span className="rounded-full px-2.5 py-1 text-xs font-bold" style={{ border: `1px solid ${visual.cor}`, background: `${visual.cor}26` }}>{visual.rotulo}</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <Dado t="Assembleia" v={i.contempladoEm ? "—" : dataBR(i.assembleia)} sub={i.contempladoEm ? "" : textoPrazo(i, agora)} />
        <Dado t="Crédito" v={i.credito ? brl(i.credito) : "—"} />
        <Dado t="Lance da proposta" v={lance || (i.comLance ? "com lance" : "—")} />
        <Dado t="Telefone" v={telefoneTela(i.telefone)} />
      </dl>

      {i.contempladoEm && <p className="mt-2 text-sm">Contemplado em {dataBR(i.contempladoEm)}.</p>}
      {i.situacao && !i.contempladoEm && (
        <p className="mt-2 text-sm text-[var(--color-text-dim)]">
          {i.situacao === "ofertado" ? "Ofertado" : "Cliente não quis"}
          {i.ofertaPct ? ` · ${i.ofertaPct.toLocaleString("pt-BR")}%` : ""}
          {i.ofertaPor ? ` · por ${i.ofertaPor}` : ""}
          {i.ofertaEm ? ` em ${new Date(i.ofertaEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}` : ""}
          {i.ofertaObs ? ` · ${i.ofertaObs}` : ""}
        </p>
      )}
      {!i.contempladoEm && (pend.length > 0 || i.alerta) && (
        <div className="mt-2 space-y-1 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {pend.map((p) => <span key={p} className="rounded-full bg-amber-500/20 px-2 py-0.5 font-semibold">{p}</span>)}
          </div>
          {i.conferir && !i.conferido && <p className="text-[var(--color-text-dim)]">{i.conferir}</p>}
          {i.alerta && <p className="text-[var(--color-text-dim)]">Tabela: {i.alerta}</p>}
          {i.resultadoOficial && <p>O resultado oficial mostra esta cota contemplada em {dataBR(i.resultadoOficial)}.</p>}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {wa && (
          <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white">
            <MessageCircle className="h-4 w-4" /> WhatsApp
          </a>
        )}
        {podeMarcar && !i.situacao && (
          <>
            <Button size="sm" onClick={onMarcar} disabled={ocupado}><Check className="h-4 w-4" /> Ofertado</Button>
            <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => void fazer(() => lancesApi.marcar(i, "nao_quis"), "Marcado: cliente não quis")}>
              <X className="h-4 w-4" /> Cliente não quis
            </Button>
          </>
        )}
        {podeMarcar && i.situacao && (
          <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => void fazer(() => lancesApi.marcar(i, "a_ofertar"), "Voltou para A ofertar")}>
            <RotateCcw className="h-4 w-4" /> Desfazer
          </Button>
        )}
        {i.pdfUrl && (
          <a href={i.pdfUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-sm">
            <FileText className="h-4 w-4" /> Tabela do grupo
          </a>
        )}
        {(admin || !i.grupo || !i.cota) && (
          <Button size="sm" variant="secondary" onClick={onEditar}><Pencil className="h-4 w-4" /> {admin ? "Ajustar" : "Completar grupo e cota"}</Button>
        )}
        {admin && i.conferir && !i.conferido && (
          <Button size="sm" variant="secondary" disabled={ocupado} onClick={() => void fazer(() => lancesApi.admin(i.id, "conferido"), "Conferido")}>
            <Check className="h-4 w-4" /> Já conferi
          </Button>
        )}
        {admin && !i.contempladoEm && i.resultadoOficial && (
          <Button size="sm" disabled={ocupado} onClick={() => void fazer(() => lancesApi.admin(i.id, "contemplado", i.resultadoOficial), "Contemplação confirmada")}>
            <Trophy className="h-4 w-4" /> Confirmar contemplação
          </Button>
        )}
      </div>
    </li>
  );
}

function Dado({ t, v, sub }: { t: string; v: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--color-text-dim)]">{t}</dt>
      <dd className="break-words font-semibold tabular-nums">{v}</dd>
      {sub && <dd className="text-xs">{sub}</dd>}
    </div>
  );
}

function ModalOfertado({ item, onClose }: { item: ItemLance; onClose: () => void }) {
  const [pct, setPct] = useState(item.lancePct ? String(item.lancePct).replace(".", ",") : "");
  const [obs, setObs] = useState("");
  const [salvando, setSalvando] = useState(false);
  async function salvar() {
    const n = pct.trim() ? parseNumBR(pct) : undefined;
    if (n !== undefined && (!(n > 0) || n > 100)) return notify.error("Percentual inválido", "Use um número de 0,01 a 100.");
    setSalvando(true);
    try {
      await lancesApi.marcar(item, "ofertado", n, obs.trim() || undefined);
      notify.success("Lance marcado como ofertado");
      onClose();
    } catch (e) {
      erro("Não foi possível salvar", e);
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={`Lance ofertado — ${item.nome}`} subtitle={`Grupo ${item.grupo} · cota ${item.cota ?? "—"} · assembleia ${dataBR(item.assembleia)}`} icon={<Gavel className="h-5 w-5" />}>
      <div className="space-y-3">
        <p className="text-sm text-[var(--color-text-dim)]">Marque só depois de ofertar no sistema do consórcio.</p>
        <div>
          <Label>Percentual ofertado (opcional)</Label>
          <Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="Ex.: 35,5" />
        </div>
        <div>
          <Label>Observação (opcional)</Label>
          <textarea rows={2} maxLength={300} className={CAMPO} value={obs} onChange={(e) => setObs(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Confirmar"}</Button>
        </div>
      </div>
    </Modal>
  );
}

function ModalEditar({ item, admin, vendedores, onClose }: { item: ItemLance; admin: boolean; vendedores: { id: string; nome: string }[]; onClose: () => void }) {
  const [grupo, setGrupo] = useState(item.grupo ?? "");
  const [cota, setCota] = useState(item.cota ?? "");
  const [vend, setVend] = useState(item.vendedorId ?? "");
  const [data, setData] = useState(item.assembleia ?? "");
  const [contemplado, setContemplado] = useState(item.contempladoEm ?? "");
  const [salvando, setSalvando] = useState(false);
  async function salvar() {
    setSalvando(true);
    try {
      if (grupo !== (item.grupo ?? "") || cota !== (item.cota ?? "")) await lancesApi.completar(item.id, grupo, cota);
      if (admin) {
        if (vend && vend !== item.vendedorId) await lancesApi.consultor(item.id, vend);
        if (data && data !== item.assembleia) await lancesApi.assembleia(grupo, data);
        if (contemplado !== (item.contempladoEm ?? "")) await lancesApi.admin(item.id, contemplado ? "contemplado" : "nao_contemplado", contemplado || undefined);
      }
      notify.success("Salvo");
      onClose();
    } catch (e) {
      erro("Não foi possível salvar", e);
    } finally {
      setSalvando(false);
    }
  }
  const trava = (v?: string) => !admin && Boolean(v);
  return (
    <Modal open onClose={onClose} title={`Ajustar — ${item.nome}`} subtitle="Não altera a venda nem a proposta: vale só para o aviso de lance." icon={<CalendarClock className="h-5 w-5" />}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Grupo</Label><Input inputMode="numeric" value={grupo} disabled={trava(item.grupo)} onChange={(e) => setGrupo(e.target.value)} /></div>
          <div><Label>Cota</Label><Input inputMode="numeric" value={cota} disabled={trava(item.cota)} onChange={(e) => setCota(e.target.value)} /></div>
        </div>
        {admin && (
          <>
            <div>
              <Label>Consultor</Label>
              <select className={CAMPO} value={vend} onChange={(e) => setVend(e.target.value)}>
                <option value="">Sem consultor</option>
                {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
              </select>
            </div>
            <div>
              <Label>Data da assembleia do grupo</Label>
              <Input type="date" value={data} onChange={(e) => setData(e.target.value)} />
              <p className="mt-1 text-xs text-[var(--color-text-dim)]">Vale para todos os clientes do grupo. Depois que a data passa, volta a seguir a tabela oficial.</p>
            </div>
            <div>
              <Label>Contemplado em (vazio = não contemplado)</Label>
              <Input type="date" value={contemplado} onChange={(e) => setContemplado(e.target.value)} />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Button>
        </div>
      </div>
    </Modal>
  );
}
