"use client";

/**
 * Dados da Agenda. Um cache pequeno (o que espera resultado + os próximos dias)
 * alimenta o menu, o sino e a janela que cobra o resultado; as telas pedem o
 * período que quiserem. Antes da migração tudo fica vazio, sem quebrar nada.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { supabaseBrowser, supabaseEnabled } from "./supabase/client";
import { leadsApi, useImpersonacao, useSession } from "./store";
import {
  agendamentoFromDb, corridaFromDb, devendoResultado,
  type Agendamento, type LinhaCorrida, type StatusAgenda, type TipoAgenda,
} from "./agenda";

type Cache = { itens: Agendamento[]; dono?: string; versao: number };
let cache: Cache = { itens: [], versao: 0 };
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());
const assinar = (f: () => void) => {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
};

/* ----------------------------- modo demonstração ----------------------------- */
const K_DEMO = "lb:agenda_demo";
type Demo = Record<string, unknown>;
const lerDemo = (): Demo[] => {
  try {
    return JSON.parse(localStorage.getItem(K_DEMO) ?? "[]");
  } catch {
    return [];
  }
};
const gravarDemo = (l: Demo[]) => localStorage.setItem(K_DEMO, JSON.stringify(l));

export async function buscarAgenda(ini: string, fim: string): Promise<Agendamento[]> {
  if (!supabaseEnabled) {
    return lerDemo()
      .filter((r) => (String(r.inicio) >= ini && String(r.inicio) < fim) || r.status === "agendado")
      .map(agendamentoFromDb)
      .sort((a, b) => a.inicio.localeCompare(b.inicio));
  }
  const { data, error } = await supabaseBrowser().rpc("lb_agenda_lista", { p_ini: ini, p_fim: fim });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(agendamentoFromDb);
}

export async function buscarCorrida(ini: string, fim: string): Promise<LinhaCorrida[]> {
  if (!supabaseEnabled) {
    const m = new Map<string, LinhaCorrida>();
    for (const a of lerDemo().map(agendamentoFromDb)) {
      if (a.inicio < ini || a.inicio >= fim) continue;
      const l = m.get(a.vendedorId) ?? { vendedorId: a.vendedorId, nome: a.vendedorNome ?? "—", marcados: 0, compareceu: 0, faltou: 0, remarcados: 0, cancelados: 0, pendentes: 0 };
      l.marcados++;
      if (a.status === "compareceu") l.compareceu++;
      if (a.status === "nao_compareceu") l.faltou++;
      if (a.status === "remarcado") l.remarcados++;
      if (a.status === "cancelado") l.cancelados++;
      if (a.status === "agendado" && a.inicio < new Date().toISOString()) l.pendentes++;
      m.set(a.vendedorId, l);
    }
    return [...m.values()];
  }
  const { data, error } = await supabaseBrowser().rpc("lb_agenda_corrida", { p_ini: ini, p_fim: fim });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(corridaFromDb);
}

/** Janela do cache: ontem até daqui a 7 dias (+ tudo que espera resultado). */
async function recarregar(dono: string) {
  const ini = new Date(Date.now() - 86_400_000).toISOString();
  const fim = new Date(Date.now() + 7 * 86_400_000).toISOString();
  try {
    const itens = await buscarAgenda(ini, fim);
    cache = { itens, dono, versao: cache.versao + 1 };
  } catch {
    cache = { ...cache, versao: cache.versao + 1 };
  }
  avisar();
}
const recarregarSeHouver = async () => {
  if (cache.dono) await recarregar(cache.dono);
  else {
    cache = { ...cache, versao: cache.versao + 1 };
    avisar();
  }
};

export type NovoAgendamento = { inicio: string; tipo: TipoAgenda; obs?: string };

export const agendaApi = {
  async criar(lead: { id: string; nome: string; telefone?: string; vendedorId?: string; status?: string }, n: NovoAgendamento): Promise<string> {
    let id: string;
    if (!supabaseEnabled) {
      const l = lerDemo();
      if (l.some((x) => x.lead_id === lead.id && x.status === "agendado")) throw new Error("Este cliente já tem agendamento aberto.");
      id = crypto.randomUUID();
      l.push({ id, lead_id: lead.id, nome: lead.nome, telefone: lead.telefone, etapa: lead.status, vendedor_id: lead.vendedorId ?? "demo", vendedor_nome: "Consultor demo", inicio: n.inicio, tipo: n.tipo, obs: n.obs, status: "agendado", criado_em: new Date().toISOString() });
      gravarDemo(l);
    } else {
      const { data, error } = await supabaseBrowser().rpc("lb_agenda_criar", { p_lead: lead.id, p_inicio: n.inicio, p_tipo: n.tipo, p_obs: n.obs ?? null });
      if (error) throw new Error(error.message);
      id = String(data);
    }
    await recarregarSeHouver();
    return id;
  },
  /**
   * Resultado. Compareceu e o card ainda está em "Reunião agendada" → vai para
   * "Reunião" (o passo natural; nenhuma outra etapa é tocada).
   */
  async resultado(a: Agendamento, status: Exclude<StatusAgenda, "agendado">, obs: string, nova?: string): Promise<{ moveu: boolean }> {
    if (!supabaseEnabled) {
      const l = lerDemo();
      const i = l.find((x) => x.id === a.id);
      if (i) Object.assign(i, { status, resultado_obs: obs, resultado_em: new Date().toISOString(), resultado_por_nome: "Teste" });
      if (status === "remarcado" && nova && i) l.push({ ...i, id: crypto.randomUUID(), inicio: nova, status: "agendado", resultado_obs: null, remarcado_de: a.id });
      gravarDemo(l);
    } else {
      const { error } = await supabaseBrowser().rpc("lb_agenda_resultado", { p_id: a.id, p_status: status, p_obs: obs, p_nova: nova ?? null });
      if (error) throw new Error(error.message);
    }
    let moveu = false;
    // etapa de AGORA (a da lista pode ser de antes de o card ter sido movido)
    let etapa = a.etapa as string | undefined;
    if (status === "compareceu" && supabaseEnabled) {
      const { data } = await supabaseBrowser().from("leads").select("status").eq("id", a.leadId).maybeSingle();
      etapa = (data as { status?: string } | null)?.status ?? etapa;
    }
    if (status === "compareceu" && etapa === "reuniao_agendada") {
      try {
        await leadsApi.update(a.leadId, { status: "reuniao" });
        moveu = true;
      } catch {
        /* o resultado está salvo; o card fica onde está */
      }
    }
    await recarregarSeHouver();
    return { moveu };
  },
};

/** Agendamento ainda aberto deste negócio (o cache guarda todos os abertos). */
export function agendamentoAbertoDe(leadId: string): Agendamento | undefined {
  return cache.itens.find((a) => a.leadId === leadId && a.status === "agendado");
}

const VAZIO: Agendamento[] = [];
function useCache(): Cache {
  return useSyncExternalStore(assinar, () => cache, () => cache);
}
/** Muda sempre que algo é gravado: as telas usam para buscar de novo. */
export function useVersaoAgenda(): number {
  return useCache().versao;
}

/** Agendamentos DESTA pessoa (como consultor) que passaram da hora sem resultado. */
export function useMeusDevendo(): Agendamento[] {
  const c = useCache();
  const session = useSession();
  const id = session?.id;
  const vend = session?.vendedorId;
  const agora = useAgora();
  return useMemo(
    () => (c.dono === id && vend ? c.itens.filter((a) => a.vendedorId === vend && devendoResultado(a, agora)) : VAZIO),
    [c, id, vend, agora],
  );
}

/** Relógio que anda de minuto em minuto (o prazo vira sem recarregar a página). */
export function useAgora(passo = 60_000): number {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), passo);
    return () => clearInterval(t);
  }, [passo]);
  return agora;
}

/** Para a "Entrar como consultor": o admin olhando não é cobrado. */
export function useCobrarAgora(): boolean {
  return !useImpersonacao();
}

/** Fica no layout: mantém o cache vivo (abre, a cada 5 min e ao voltar para a aba). */
export function useManterAgenda(): void {
  const id = useSession()?.id;
  useEffect(() => {
    if (!id) return;
    void recarregar(id);
    const t = setInterval(() => document.visibilityState === "visible" && void recarregar(id), 5 * 60_000);
    const volta = () => document.visibilityState === "visible" && void recarregar(id);
    document.addEventListener("visibilitychange", volta);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", volta);
    };
  }, [id]);
}
