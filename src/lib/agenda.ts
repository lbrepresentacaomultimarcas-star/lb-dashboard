/**
 * AGENDA — regras puras (sem React, sem banco).
 * Horários sempre em Brasília (sem horário de verão desde 2019: UTC-3).
 */
import type { LeadStatus } from "./types";

export type TipoAgenda = "presencial" | "online" | "ligacao" | "visita";
export type StatusAgenda = "agendado" | "compareceu" | "nao_compareceu" | "remarcado" | "cancelado";

export type Agendamento = {
  id: string;
  leadId: string;
  nome: string;
  telefone?: string;
  etapa?: LeadStatus;
  vendedorId: string;
  vendedorNome?: string;
  inicio: string;
  tipo: TipoAgenda;
  obs?: string;
  status: StatusAgenda;
  resultadoObs?: string;
  resultadoEm?: string;
  resultadoPorNome?: string;
  remarcadoDe?: string;
  criadoPorNome?: string;
  criadoEm: string;
};

export type LinhaCorrida = {
  vendedorId: string;
  nome: string;
  marcados: number;
  compareceu: number;
  faltou: number;
  remarcados: number;
  cancelados: number;
  pendentes: number;
};

export const TIPO_AGENDA: Record<TipoAgenda, string> = {
  presencial: "Presencial na loja",
  online: "Online / vídeo",
  ligacao: "Ligação",
  visita: "Visita ao cliente",
};

export const STATUS_AGENDA: Record<StatusAgenda, { rotulo: string; cor: string }> = {
  agendado: { rotulo: "Agendado", cor: "#38bdf8" },
  compareceu: { rotulo: "Compareceu", cor: "#22c55e" },
  nao_compareceu: { rotulo: "Não compareceu", cor: "#ef4444" },
  remarcado: { rotulo: "Remarcado", cor: "#eab308" },
  cancelado: { rotulo: "Cancelado", cor: "#94a3b8" },
};

/** Depois do horário, quanto tempo até cobrar o resultado (duração do atendimento). */
export const MINUTOS_PARA_COBRAR = 60;
export const MIN_OBS = 10;

/** Passou do horário + 1h e ninguém disse o que aconteceu. */
export function devendoResultado(a: Pick<Agendamento, "status" | "inicio">, agora = Date.now()): boolean {
  return a.status === "agendado" && new Date(a.inicio).getTime() + MINUTOS_PARA_COBRAR * 60_000 <= agora;
}
/** Já dá para dizer se compareceu (o horário chegou). */
export function horarioChegou(a: Pick<Agendamento, "inicio">, agora = Date.now()): boolean {
  return new Date(a.inicio).getTime() <= agora;
}

const TZ = "America/Sao_Paulo";
export const diaBR = (d: Date | string) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
export const horaBR = (d: Date | string) =>
  new Date(d).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
export const dataCurtaBR = (d: Date | string) =>
  new Date(d).toLocaleDateString("pt-BR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit" });
/** "AAAA-MM-DD" + "HH:MM" de Brasília → ISO. */
export const instanteBR = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-03:00`).toISOString();

export type ModoPeriodo = "dia" | "semana" | "mes";
const somaDias = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Período de Brasília que contém `ref` (dia AAAA-MM-DD), deslocado `passo` vezes. */
export function periodo(modo: ModoPeriodo, ref: string, passo = 0): { ini: string; fim: string; rotulo: string; diaIni: string } {
  let a: string, b: string;
  if (modo === "dia") {
    a = somaDias(ref, passo);
    b = somaDias(a, 1);
  } else if (modo === "semana") {
    const dow = (new Date(`${ref}T12:00:00Z`).getUTCDay() + 6) % 7; // segunda = 0
    a = somaDias(ref, -dow + passo * 7);
    b = somaDias(a, 7);
  } else {
    const d = new Date(`${ref.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + passo);
    a = d.toISOString().slice(0, 10);
    d.setUTCMonth(d.getUTCMonth() + 1);
    b = d.toISOString().slice(0, 10);
  }
  const br = (x: string) => x.split("-").reverse().slice(0, 2).join("/");
  const rotulo =
    modo === "dia"
      ? new Date(`${a}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "long", day: "2-digit", month: "2-digit" })
      : modo === "semana"
        ? `${br(a)} a ${br(somaDias(b, -1))}`
        : new Date(`${a}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC", month: "long", year: "numeric" });
  return { ini: instanteBR(a, "00:00"), fim: instanteBR(b, "00:00"), rotulo: rotulo.charAt(0).toUpperCase() + rotulo.slice(1), diaIni: a };
}

/** Comparecimento sobre o que já tem resposta (compareceu + faltou). */
export function taxaComparecimento(l: Pick<LinhaCorrida, "compareceu" | "faltou">): number | null {
  const base = l.compareceu + l.faltou;
  return base > 0 ? l.compareceu / base : null;
}

/** Quem sobe na corrida: comparecimento; desempate pela taxa e depois por marcados. */
export function ordenarCorrida(l: LinhaCorrida[]): LinhaCorrida[] {
  return [...l].sort(
    (a, b) =>
      b.compareceu - a.compareceu ||
      (taxaComparecimento(b) ?? -1) - (taxaComparecimento(a) ?? -1) ||
      b.marcados - a.marcados ||
      a.nome.localeCompare(b.nome),
  );
}

/** Etapas em que agendar move o card para "Reunião agendada". */
export const ETAPAS_ANTES_DO_AGENDAMENTO = new Set<LeadStatus>(["oportunidade", "primeiro_contato", "nao_responde"]);

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null || v === "" ? undefined : String(v));
export function agendamentoFromDb(r: Row): Agendamento {
  return {
    id: String(r.id), leadId: String(r.lead_id), nome: String(r.nome ?? ""), telefone: s(r.telefone),
    etapa: s(r.etapa) as LeadStatus | undefined, vendedorId: String(r.vendedor_id), vendedorNome: s(r.vendedor_nome),
    inicio: String(r.inicio), tipo: (s(r.tipo) ?? "presencial") as TipoAgenda, obs: s(r.obs),
    status: (s(r.status) ?? "agendado") as StatusAgenda, resultadoObs: s(r.resultado_obs), resultadoEm: s(r.resultado_em),
    resultadoPorNome: s(r.resultado_por_nome), remarcadoDe: s(r.remarcado_de), criadoPorNome: s(r.criado_por_nome),
    criadoEm: String(r.criado_em ?? r.inicio),
  };
}
export function corridaFromDb(r: Row): LinhaCorrida {
  const n = (v: unknown) => Number(v ?? 0);
  return {
    vendedorId: String(r.vendedor_id), nome: String(r.nome ?? "—"), marcados: n(r.marcados), compareceu: n(r.compareceu),
    faltou: n(r.faltou), remarcados: n(r.remarcados), cancelados: n(r.cancelados), pendentes: n(r.pendentes),
  };
}
