"use client";

/**
 * Dados do Aviso de Lance. Um só cache para a tela, o menu e o sino. Tudo passa
 * por funções do banco que conferem quem está pedindo; antes da migração a
 * lista fica vazia e nada aparece quebrado.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { supabaseBrowser, supabaseEnabled } from "./supabase/client";
import { useImpersonacao, useNotificacoes, useSession } from "./store";
import { agoraBrasilia, itemFromDb, pedeAcao, type ItemLance } from "./lances";

type Estado = { itens: ItemLance[]; carregado: boolean; erro: string | null; dono?: string };
let estado: Estado = { itens: [], carregado: false, erro: null };
const VAZIO: Estado = { itens: [], carregado: false, erro: null };
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());
const assinar = (f: () => void) => {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
};

const K_DEMO = "lb:lances_demo";
let pedido = 0;

async function buscar(): Promise<ItemLance[]> {
  if (!supabaseEnabled) {
    try {
      return (JSON.parse(localStorage.getItem(K_DEMO) ?? "[]") as Record<string, unknown>[]).map(itemFromDb);
    } catch {
      return [];
    }
  }
  const { data, error } = await supabaseBrowser().rpc("lb_lance_lista");
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(itemFromDb);
}

export async function recarregarLances(dono: string): Promise<void> {
  const meu = ++pedido;
  try {
    const itens = await buscar();
    if (meu === pedido) estado = { itens, carregado: true, erro: null, dono };
  } catch (e) {
    // rede ruim não apaga o que já estava na tela
    if (meu === pedido) estado = { ...(estado.dono === dono ? estado : VAZIO), carregado: true, erro: e instanceof Error ? e.message : "Não consegui carregar.", dono };
  }
  avisar();
}

async function rpc(nome: string, args: Record<string, unknown>): Promise<void> {
  if (!supabaseEnabled) {
    const l = JSON.parse(localStorage.getItem(K_DEMO) ?? "[]") as Record<string, unknown>[];
    const i = l.find((x) => x.id === args.p_id);
    if (i && nome === "lb_lance_marcar")
      Object.assign(i, { situacao: args.p_situacao === "a_ofertar" ? null : args.p_situacao, oferta_pct: args.p_pct, oferta_obs: args.p_obs, oferta_por: "Teste", oferta_em: new Date().toISOString() });
    if (i && nome === "lb_lance_completar") Object.assign(i, { grupo: args.p_grupo, cota: args.p_cota });
    if (i && nome === "lb_lance_admin" && args.p_acao === "conferido") i.conferido = true;
    if (i && nome === "lb_lance_admin" && args.p_acao === "contemplado") i.contemplado_em = agoraBrasilia().dia;
    if (i && nome === "lb_lance_admin" && args.p_acao === "nao_contemplado") i.contemplado_em = null;
    localStorage.setItem(K_DEMO, JSON.stringify(l));
  } else {
    const { error } = await supabaseBrowser().rpc(nome, args);
    if (error) throw new Error(error.message);
  }
  if (estado.dono) await recarregarLances(estado.dono);
}

export const lancesApi = {
  marcar: (i: ItemLance, situacao: "ofertado" | "nao_quis" | "a_ofertar", pct?: number, obs?: string) =>
    rpc("lb_lance_marcar", { p_id: i.id, p_data: i.assembleia, p_situacao: situacao, p_pct: pct ?? null, p_obs: obs ?? null }),
  completar: (id: string, grupo: string, cota: string) => rpc("lb_lance_completar", { p_id: id, p_grupo: grupo, p_cota: cota }),
  consultor: (id: string, vendedor: string) => rpc("lb_lance_admin", { p_id: id, p_acao: "consultor", p_vendedor: vendedor }),
  admin: (id: string, acao: "conferido" | "contemplado" | "nao_contemplado", data?: string) =>
    rpc("lb_lance_admin", { p_id: id, p_acao: acao, p_data: data ?? null }),
  assembleia: (grupo: string, data: string) => rpc("lb_lance_assembleia", { p_grupo: grupo, p_data: data }),
  /** Remonta a carteira com os fechados e propostas de agora. */
  montar: () => rpc("lb_lance_atualizar", {}),
};

/** Admin: relê as tabelas oficiais, remonta a carteira e gera os avisos do dia. */
export async function rodarRotina(): Promise<{ ok: boolean; erroTabelas?: string | null; tabelas?: { lidos: number; alertas: string[] } | null; carteira?: number }> {
  const r = await fetch("/api/lances/rotina", { method: "POST" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? "Não foi possível atualizar agora.");
  return j;
}

export async function lembretesLance(): Promise<void> {
  if (supabaseEnabled) await supabaseBrowser().rpc("lb_lance_lembretes");
}

/** Lista do usuário logado (nunca mostra o cache de outra pessoa). */
export function useLances(): Estado {
  const e = useSyncExternalStore(assinar, () => estado, () => VAZIO);
  const session = useSession();
  // "Entrar como consultor": o banco responde como admin; a tela mostra só a carteira dele
  const real = useImpersonacao();
  const so = real && session?.papel !== "admin" ? (session?.vendedorId ?? "-") : null;
  const id = session?.id;
  return useMemo(() => {
    if (!e.dono || e.dono !== id) return VAZIO;
    return so ? { ...e, itens: e.itens.filter((i) => i.vendedorId === so) } : e;
  }, [e, id, so]);
}

/** Quantos lances pedem ação agora: o número vermelho de "Lances" e do sino. */
export function usePendentesLances(): number {
  const { itens } = useLances();
  return useMemo(() => {
    const agora = agoraBrasilia();
    return itens.filter((i) => pedeAcao(i, agora)).length;
  }, [itens]);
}

/** Fica no layout: carrega a lista, renova a cada 10 min e quando chega aviso de lance. */
export function useManterLances(): void {
  const id = useSession()?.id;
  const avisos = useNotificacoes().filter((n) => n.entidade === "lance" && n.userId === id).length;
  useEffect(() => {
    if (!id) return;
    void recarregarLances(id);
    const t = setInterval(() => document.visibilityState === "visible" && void recarregarLances(id), 10 * 60_000);
    return () => clearInterval(t);
  }, [id, avisos]);
}
