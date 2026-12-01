/**
 * AVISO DE LANCE — regras puras da tela (sem React, sem banco).
 * O lance pode ser ofertado até 11:30 do dia da assembleia, hora de Brasília.
 */
import { telefoneBonito } from "./telefone";

export const PRAZO_LANCE = "11:30";

export type ItemLance = {
  id: string;
  nome: string;
  telefone?: string;
  grupo?: string;
  cota?: string;
  vendedorId?: string;
  vendedorNome?: string;
  conferir?: string;
  conferido: boolean;
  contempladoEm?: string;
  origem: "proposta" | "negocio";
  credito?: number;
  comLance: boolean;
  lanceValor?: number;
  lancePct?: number;
  assembleia?: string;
  pdfUrl?: string;
  alerta?: string;
  situacao?: "ofertado" | "nao_quis";
  ofertaPct?: number;
  ofertaObs?: string;
  ofertaPor?: string;
  ofertaEm?: string;
  resultadoOficial?: string;
};

export type EstadoLance =
  | "hoje" | "amanha" | "em_breve" | "futuro" | "perdeu_prazo"
  | "ofertado" | "nao_quis" | "contemplado" | "sem_data" | "sem_grupo";

export const ESTADO_LANCE: Record<EstadoLance, { rotulo: string; cor: string; ordem: number }> = {
  hoje: { rotulo: "OFERTAR HOJE", cor: "#ef4444", ordem: 0 },
  amanha: { rotulo: "Amanhã", cor: "#f97316", ordem: 1 },
  em_breve: { rotulo: "A ofertar", cor: "#eab308", ordem: 2 },
  futuro: { rotulo: "A ofertar", cor: "#38bdf8", ordem: 3 },
  perdeu_prazo: { rotulo: "Prazo encerrado sem marcação", cor: "#b91c1c", ordem: 4 },
  sem_data: { rotulo: "Aguardando próxima data", cor: "#94a3b8", ordem: 5 },
  sem_grupo: { rotulo: "Falta grupo ou cota", cor: "#a78bfa", ordem: 6 },
  ofertado: { rotulo: "Ofertado", cor: "#22c55e", ordem: 7 },
  nao_quis: { rotulo: "Cliente não quis", cor: "#94a3b8", ordem: 8 },
  contemplado: { rotulo: "Contemplado", cor: "#C9A227", ordem: 9 },
};

/** { dia: "AAAA-MM-DD", hora: "HH:MM" } em Brasília. */
export function agoraBrasilia(d = new Date()): { dia: string; hora: string } {
  return {
    dia: d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
    hora: d.toLocaleTimeString("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }),
  };
}

export function diasAte(data: string, hoje: string): number {
  const utc = (k: string) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
  return Math.round((utc(data) - utc(hoje)) / 86_400_000);
}

export function estadoDoLance(i: ItemLance, agora = agoraBrasilia()): EstadoLance {
  if (i.contempladoEm) return "contemplado";
  // sem grupo não há assembleia; sem cota ainda há data, então o aviso vale
  if (!i.grupo) return "sem_grupo";
  if (!i.assembleia) return "sem_data";
  const d = diasAte(i.assembleia, agora.dia);
  if (d >= 0 && i.situacao) return i.situacao;
  if (d < 0) return "sem_data";
  if (d === 0) return agora.hora < PRAZO_LANCE ? "hoje" : "perdeu_prazo";
  if (d === 1) return "amanha";
  return d <= 3 ? "em_breve" : "futuro";
}

/** O que acende o número vermelho: assembleia em até 3 dias, ainda sem marcação. */
export function pedeAcao(i: ItemLance, agora = agoraBrasilia()): boolean {
  const e = estadoDoLance(i, agora);
  return e === "hoje" || e === "amanha" || e === "em_breve";
}

export function textoPrazo(i: ItemLance, agora = agoraBrasilia()): string {
  if (!i.assembleia) return "";
  const d = diasAte(i.assembleia, agora.dia);
  if (d < 0) return "";
  if (d === 0) return agora.hora < PRAZO_LANCE ? `Hoje, até ${PRAZO_LANCE}` : `Encerrou às ${PRAZO_LANCE}`;
  return d === 1 ? `Amanhã, até ${PRAZO_LANCE}` : `Faltam ${d} dias`;
}

export function pendenciasDoItem(i: ItemLance): string[] {
  return [
    !i.grupo && "Sem grupo",
    !i.cota && "Sem cota",
    !i.vendedorId && "Sem consultor",
    i.conferir && !i.conferido && "Conferir",
    i.resultadoOficial && !i.contempladoEm && "Pode ter sido contemplado",
  ].filter(Boolean) as string[];
}

export function ordenarLances(lista: ItemLance[], agora = agoraBrasilia()): ItemLance[] {
  return [...lista].sort(
    (a, b) =>
      ESTADO_LANCE[estadoDoLance(a, agora)].ordem - ESTADO_LANCE[estadoDoLance(b, agora)].ordem ||
      (a.assembleia ?? "9").localeCompare(b.assembleia ?? "9") ||
      a.nome.localeCompare(b.nome),
  );
}

/** Link do WhatsApp só com número brasileiro válido; senão, null. */
export function whatsappDe(telefone?: string): string | null {
  let d = (telefone ?? "").replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? `https://wa.me/55${d}` : null;
}

export const telefoneTela = (t?: string) => (t ? telefoneBonito(t) : "sem telefone");
export const dataBR = (d?: string) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");

type Row = Record<string, unknown>;
const s = (v: unknown) => (v == null || v === "" ? undefined : String(v));
const n = (v: unknown) => (v == null ? undefined : Number(v));

export function itemFromDb(r: Row): ItemLance {
  return {
    id: String(r.id), nome: String(r.nome ?? ""), telefone: s(r.telefone), grupo: s(r.grupo), cota: s(r.cota),
    vendedorId: s(r.vendedor_id), vendedorNome: s(r.vendedor_nome), conferir: s(r.conferir), conferido: Boolean(r.conferido),
    contempladoEm: s(r.contemplado_em), origem: r.origem === "negocio" ? "negocio" : "proposta",
    credito: n(r.credito), comLance: Boolean(r.com_lance), lanceValor: n(r.lance_valor), lancePct: n(r.lance_pct),
    assembleia: s(r.assembleia), pdfUrl: s(r.pdf_url), alerta: s(r.alerta),
    situacao: s(r.situacao) as ItemLance["situacao"], ofertaPct: n(r.oferta_pct), ofertaObs: s(r.oferta_obs),
    ofertaPor: s(r.oferta_por), ofertaEm: s(r.oferta_em), resultadoOficial: s(r.resultado_oficial),
  };
}
