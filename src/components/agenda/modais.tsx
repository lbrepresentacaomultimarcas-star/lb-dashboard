"use client";

import { useState } from "react";
import { CalendarPlus, ClipboardCheck, Loader2, MessageCircle } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import { linkWhatsapp } from "@/lib/telefone";
import { cn } from "@/lib/utils";
import { agendaApi, type NovoAgendamento } from "@/lib/agenda-api";
import {
  MIN_OBS, STATUS_AGENDA, TIPO_AGENDA, dataCurtaBR, diaBR, horaBR, horarioChegou, instanteBR,
  type Agendamento, type StatusAgenda, type TipoAgenda,
} from "@/lib/agenda";

const CAMPO = "w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-sm";

function amanhaAs10() {
  return { dia: diaBR(new Date(Date.now() + 86_400_000)), hora: "10:00" };
}

/** Campos de dia, hora e tipo — usados no agendar e no remarcar. */
export function CamposHorario({
  dia, hora, onDia, onHora,
}: { dia: string; hora: string; onDia: (v: string) => void; onHora: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <Label>Dia</Label>
        <Input type="date" value={dia} min={diaBR(new Date())} onChange={(e) => onDia(e.target.value)} />
      </div>
      <div>
        <Label>Horário</Label>
        <Input type="time" step={300} value={hora} onChange={(e) => onHora(e.target.value)} />
      </div>
    </div>
  );
}

/** "Quando é o atendimento?" — pedido ao mover o card ou ao agendar pela Agenda. */
export function ModalAgendar({
  nomeCliente, subtitulo, onConfirmar, onCancelar,
}: {
  nomeCliente: string;
  subtitulo?: string;
  onConfirmar: (n: NovoAgendamento) => void | Promise<void>;
  onCancelar: () => void;
}) {
  const ini = amanhaAs10();
  const [dia, setDia] = useState(ini.dia);
  const [hora, setHora] = useState(ini.hora);
  const [tipo, setTipo] = useState<TipoAgenda>("presencial");
  const [obs, setObs] = useState("");
  const [salvando, setSalvando] = useState(false);
  async function confirmar() {
    if (!dia || !hora) return notify.error("Informe o dia e o horário");
    const inicio = instanteBR(dia, hora);
    if (new Date(inicio).getTime() < Date.now() - 30 * 60_000) return notify.error("Esse horário já passou");
    setSalvando(true);
    try {
      await onConfirmar({ inicio, tipo, obs: obs.trim() || undefined });
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Modal open onClose={onCancelar} title={`Agendar — ${nomeCliente}`} subtitle={subtitulo ?? "Dia e horário combinados com o cliente."} icon={<CalendarPlus className="h-5 w-5" />}>
      <div className="space-y-3">
        <CamposHorario dia={dia} hora={hora} onDia={setDia} onHora={setHora} />
        <div>
          <Label>Tipo de atendimento</Label>
          <select className={CAMPO} value={tipo} onChange={(e) => setTipo(e.target.value as TipoAgenda)}>
            {Object.entries(TIPO_AGENDA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          <Label>Observação (opcional)</Label>
          <textarea rows={2} maxLength={300} className={CAMPO} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: vem com a esposa; quer carta de 80 mil" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancelar} disabled={salvando}>Cancelar</Button>
          <Button onClick={() => void confirmar()} disabled={salvando}>
            {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />} Agendar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const OPCOES: { id: Exclude<StatusAgenda, "agendado">; rotulo: string; precisaHora: boolean }[] = [
  { id: "compareceu", rotulo: "Compareceu", precisaHora: true },
  { id: "nao_compareceu", rotulo: "Não compareceu", precisaHora: true },
  { id: "remarcado", rotulo: "Remarcou", precisaHora: false },
  { id: "cancelado", rotulo: "Cancelou", precisaHora: false },
];

/** Formulário do resultado (dentro de um modal comum ou da janela que trava). */
export function FormResultado({ a, onFeito, onErro, extra }: { a: Agendamento; onFeito: () => void; onErro?: () => void; extra?: React.ReactNode }) {
  const [status, setStatus] = useState<Exclude<StatusAgenda, "agendado"> | null>(null);
  const [obs, setObs] = useState("");
  const ini = amanhaAs10();
  const [dia, setDia] = useState(ini.dia);
  const [hora, setHora] = useState(ini.hora);
  const [salvando, setSalvando] = useState(false);
  const chegou = horarioChegou(a);
  const wa = a.telefone ? linkWhatsapp(a.telefone) : null;
  async function salvar() {
    if (!status) return notify.error("Escolha o que aconteceu");
    if (obs.trim().length < MIN_OBS) return notify.error("Conte o que o cliente falou", `Pelo menos ${MIN_OBS} letras.`);
    const nova = status === "remarcado" ? instanteBR(dia, hora) : undefined;
    if (nova && new Date(nova).getTime() < Date.now()) return notify.error("A nova data precisa ser daqui para frente");
    setSalvando(true);
    try {
      const r = await agendaApi.resultado(a, status, obs.trim(), nova);
      notify.success(
        status === "remarcado" ? "Remarcado" : "Resultado registrado",
        r.moveu ? "O card foi para Reunião no Pipeline." : status === "remarcado" ? `Novo horário: ${dataCurtaBR(nova!)} às ${horaBR(nova!)}` : undefined,
      );
      onFeito();
    } catch (e) {
      notify.error("Não foi possível salvar", e instanceof Error ? e.message : undefined);
      onErro?.();
    } finally {
      setSalvando(false);
    }
  }
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-2)] p-3 text-sm">
        <p className="font-bold">{a.nome}</p>
        <p className="text-[var(--color-text-dim)]">
          {dataCurtaBR(a.inicio)} às {horaBR(a.inicio)} · {TIPO_AGENDA[a.tipo]}
          {a.vendedorNome ? ` · ${a.vendedorNome}` : ""}
        </p>
        {a.obs && <p className="mt-1 text-xs text-[var(--color-text-dim)]">{a.obs}</p>}
        {wa && (
          <a href={wa} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-500">
            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp do cliente
          </a>
        )}
      </div>
      <div>
        <Label>O que aconteceu?</Label>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {OPCOES.map((o) => {
            const travado = o.precisaHora && !chegou;
            return (
              <button
                key={o.id}
                type="button"
                disabled={travado}
                aria-pressed={status === o.id}
                onClick={() => setStatus(o.id)}
                title={travado ? "Ainda não chegou o horário" : undefined}
                className={cn(
                  "rounded-lg border px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-40",
                  status === o.id ? "text-white" : "border-[var(--color-border)]",
                )}
                style={status === o.id ? { background: STATUS_AGENDA[o.id].cor, borderColor: STATUS_AGENDA[o.id].cor } : undefined}
              >
                {o.rotulo}
              </button>
            );
          })}
        </div>
      </div>
      {status === "remarcado" && <CamposHorario dia={dia} hora={hora} onDia={setDia} onHora={setHora} />}
      <div>
        <Label>O que o cliente falou? (obrigatório)</Label>
        <textarea
          rows={3}
          maxLength={600}
          className={CAMPO}
          value={obs}
          onChange={(e) => setObs(e.target.value)}
          placeholder={status === "nao_compareceu" ? "Ex.: não atendeu; mandei mensagem perguntando se quer remarcar" : "Ex.: gostou da carta de 80 mil, vai conversar com a esposa e responde sexta"}
        />
        <p className="mt-1 text-right text-[11px] text-[var(--color-text-dim)]">{obs.trim().length}/{MIN_OBS} mínimo</p>
      </div>
      {status === "compareceu" && a.etapa === "reuniao_agendada" && (
        <p className="text-xs text-[var(--color-text-dim)]">O card do Pipeline vai para <b>Reunião</b>.</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {extra}
        <Button onClick={() => void salvar()} disabled={salvando}>
          {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4" />} Salvar resultado
        </Button>
      </div>
    </div>
  );
}

export function ModalResultado({ a, onClose }: { a: Agendamento; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title="Resultado do atendimento" subtitle="Registre o que aconteceu. Isso conta na corrida." icon={<ClipboardCheck className="h-5 w-5" />}>
      <FormResultado a={a} onFeito={onClose} extra={<Button variant="secondary" onClick={onClose}>Cancelar</Button>} />
    </Modal>
  );
}
