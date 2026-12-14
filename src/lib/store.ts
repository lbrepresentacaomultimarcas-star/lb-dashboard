"use client";

import { useSyncExternalStore } from "react";
import { falhasDeRede, supabaseBrowser, supabaseEnabled } from "./supabase/client";
import { reportarErro } from "./erros-cliente";
import { notify as notifyToast } from "./notify";
import { falhaTemporaria } from "./falha-temporaria";
import { bumpSync } from "./sync-bus";
import { conferirDistribuicao, leadAtivo, type VerificacaoDistribuicao } from "./antiduplicidade";
import { resultadosApi, type Contemplacao } from "./resultados";
import {
  auditFromDb,
  auditToDb,
  centralEventoFromDb,
  centralLeadFromDb,
  centralLeadToDb,
  notificacaoFromDb,
  clienteFromDb,
  clienteToDb,
  configProducaoFromDb,
  configProducaoToDb,
  dashboardConfigFromDb,
  dashboardConfigToDb,
  equipeFromDb,
  feriadoFromDb,
  feriadoToDb,
  leadFromDb,
  leadToDb,
  metaFromDb,
  metaToDb,
  profileFromDb,
  performanceConfigFromDb,
  performanceConfigToDb,
  performanceSnapFromDb,
  performanceSnapToDb,
  temaFromDb,
  temaToDb,
  vendaFromDb,
  vendaToDb,
  vendedorFromDb,
  vendedorToDb,
  type DbAuditLog,
  type DbCentralLead,
  type DbCentralLeadEvento,
  type DbNotificacao,
  type DbCliente,
  type DbConfigProducao,
  type DbDashboardConfig,
  type DbEquipe,
  type DbFeriado,
  type DbLead,
  type DbMeta,
  type DbProfile,
  type DbPerformanceConfig,
  type DbPerformanceHistorico,
  type DbTema,
  type DbVenda,
  type DbVendedor,
  mensagemFromDb,
  perfilClienteFromDb,
  perfilHistoricoFromDb,
  type DbPerfilCliente,
  type DbPerfilHistorico,
  mensagemToDb,
  tentativaFromDb,
  tentativaToDb,
  type DbMensagemPronta,
  type DbTentativa,
} from "./repo/mappers";
import type {
  AuditLog,
  CentralDashboard,
  CentralLead,
  CentralLeadEvento,
  CentralRankingRow,
  Cliente,
  DashboardConfig,
  Equipe,
  Feriado,
  Lead,
  LeadStatus,
  MensagemPronta,
  PerfilHistorico,
  Meta,
  NivelRecuperacao,
  Notificacao,
  PerformanceSnapshot,
  Prioridade,
  Profile,
  SessionUser,
  Tentativa,
  Venda,
  Vendedor,
} from "./types";
import { DASHBOARD_CONFIG_PADRAO, LEAD_STATUS_INFO, NIVEL_RECUPERACAO_INFO } from "./types";
import { calcularEscopo, noEscopo, type Escopo } from "./scope";
import { CONFIG_PRODUCAO_PADRAO, type ConfigProducao } from "./ciclo";
import { CONFIG_PERFORMANCE_PADRAO, type ConfigPerformance } from "./performance";
import {
  TEMA_LB_PREMIUM,
  TEMAS_PADRAO,
  temaAtivoDe,
  slugUnico,
  type StatusTema,
  type Tema,
} from "./temas";
import { uid } from "./utils";
import { PERFIS_PADRAO, type PerfilCliente } from "./perfil-cliente";
import { desafioFromDb, desafioToDb, type DbDesafio, type Desafio } from "./desafio";
import { siteBaseUrl } from "./site-url";

// ============================================================
// Storage keys (modo local)
// ============================================================
const K_VENDEDORES = "lb:vendedores";
const K_VENDAS = "lb:vendas";
const K_CLIENTES = "lb:clientes";
const K_LEADS = "lb:leads";
const K_METAS = "lb:metas";
const K_AUDIT = "lb:audit";
const K_FERIADOS = "lb:feriados";
const K_CONFIG_PROD = "lb:config_producao";
const K_PERF_CONFIG = "lb:performance_config";
const K_PERF_HIST = "lb:performance_historico";
const K_TEMAS = "lb:temas";
const K_MENSAGENS = "lb:mensagens_prontas";
const K_DESAFIOS = "lb:desafios";
const K_TENTATIVAS = "lb:tentativas";
const K_SESSION = "lb:session";
/** "Entrar como consultor" — sessionStorage (vale só nesta aba e some ao fechá-la). */
const K_IMPERSONA = "lb:impersonando";

// ============================================================
// Estado em memória + observers
// ============================================================
type State = {
  vendedores: Vendedor[];
  vendas: Venda[];
  clientes: Cliente[];
  leads: Lead[];
  metas: Meta[];
  feriados: Feriado[];
  configProducao: ConfigProducao;
  dashboardConfig: DashboardConfig;
  performanceConfig: ConfigPerformance;
  performanceHistorico: PerformanceSnapshot[];
  temas: Tema[];
  temaAtivo: Tema;
  /** Biblioteca de Mensagens Prontas da etapa "Não responde" (admin gerencia). */
  mensagensProntas: MensagemPronta[];
  /** Perfis comportamentais do cliente (Pipeline). Vazio = recurso desligado. */
  perfisCliente: PerfilCliente[];
  /** Desafios configurados pelo admin (tela Gerenciar desafios). */
  desafios: Desafio[];
  /** Modo demonstração: histórico de perfis em memória. */
  perfilHistoricoLocal: PerfilHistorico[];
  audit: AuditLog[];
  /** Contemplações oficiais (Resultados LB) — mesma mecânica dos demais. */
  resultados: Contemplacao[];
  /** Elenco da empresa (profiles) — base do motor de escopo do RBAC. */
  roster: Profile[];
  /** Equipes da empresa (nome/cor/líder/supervisor) — p/ a tela Minha Equipe. */
  equipes: Equipe[];
  /** Central de Leads — fila ativa (não encerrados) + notificações internas. */
  centralLeads: CentralLead[];
  notificacoes: Notificacao[];
  session: SessionUser | null;
  /**
   * "Entrar como consultor": guarda a sessão REAL do admin enquanto ele está
   * visualizando o sistema como outra pessoa. `session` passa a ser a do
   * consultor (papel/escopo), então TODAS as telas filtram sozinhas — e a
   * sessão do Supabase (o login de verdade) continua intacta.
   * null = ninguém está impersonando.
   */
  sessionAdmin: SessionUser | null;
  ready: boolean;
};

const state: State = {
  vendedores: [],
  vendas: [],
  clientes: [],
  leads: [],
  metas: [],
  feriados: [],
  configProducao: CONFIG_PRODUCAO_PADRAO,
  dashboardConfig: DASHBOARD_CONFIG_PADRAO,
  performanceConfig: CONFIG_PERFORMANCE_PADRAO,
  performanceHistorico: [],
  temas: [],
  mensagensProntas: [],
  perfisCliente: [],
  desafios: [],
  perfilHistoricoLocal: [],
  temaAtivo: TEMA_LB_PREMIUM,
  audit: [],
  resultados: [],
  roster: [],
  equipes: [],
  centralLeads: [],
  notificacoes: [],
  session: null,
  sessionAdmin: null,
  ready: false,
};
// força recompilação completa quando types/seed mudam

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

// ============================================================
// Seed (modo demo) — usado quando Supabase não está habilitado
// ============================================================
const SEED_VENDEDORES: Vendedor[] = [
  {
    id: "v-ana",
    nome: "Ana Souza",
    email: "ana@empresa.com",
    metaMensal: 50000,
    comissaoPct: 5,
    ativo: true,
    criadoEm: new Date().toISOString(),
  },
  {
    id: "v-bruno",
    nome: "Bruno Lima",
    email: "bruno@empresa.com",
    metaMensal: 40000,
    comissaoPct: 5,
    ativo: true,
    criadoEm: new Date().toISOString(),
  },
  {
    id: "v-carla",
    nome: "Carla Dias",
    email: "carla@empresa.com",
    metaMensal: 60000,
    comissaoPct: 6,
    ativo: true,
    criadoEm: new Date().toISOString(),
  },
];

const SEED_CLIENTES: Cliente[] = [
  {
    id: "c-1",
    nome: "Acme Industrial",
    email: "contato@acme.com",
    telefone: "(11) 99999-0001",
    empresa: "Acme S.A.",
    notas: "Cliente desde 2023",
    criadoEm: new Date().toISOString(),
  },
  {
    id: "c-2",
    nome: "Beta Tech",
    email: "vendas@beta.com",
    telefone: "(11) 99999-0002",
    empresa: "Beta Tech Ltda",
    criadoEm: new Date().toISOString(),
  },
];

const SEED_LEADS: Lead[] = [
  {
    id: "l-1",
    nome: "Delta Logística",
    email: "joao@delta.com",
    telefone: "(11) 90000-1234",
    valorEstimado: 25000,
    status: "acompanhamento",
    vendedorId: "v-ana",
    origem: "Indicação",
    criadoEm: new Date().toISOString(),
  },
  {
    id: "l-2",
    nome: "Epsilon Foods",
    email: "compras@epsilon.com",
    telefone: "(11) 90000-5678",
    valorEstimado: 12000,
    status: "oportunidade",
    origem: "Site",
    criadoEm: new Date().toISOString(),
  },
  {
    id: "l-3",
    nome: "Gama Móveis",
    email: "marcio@gama.com",
    telefone: "(11) 90000-9999",
    valorEstimado: 8500,
    status: "primeiro_contato",
    vendedorId: "v-bruno",
    origem: "Cold call",
    criadoEm: new Date().toISOString(),
  },
];

function seedSampleSales(): Venda[] {
  const out: Venda[] = [];
  const now = new Date();
  for (let i = 0; i < 30; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - Math.floor(Math.random() * 60));
    const v = SEED_VENDEDORES[i % SEED_VENDEDORES.length];
    out.push({
      id: uid(),
      vendedorId: v.id,
      cliente: `Cliente ${String.fromCharCode(65 + (i % 26))}${i}`,
      valor: Math.round((1500 + Math.random() * 8000) * 100) / 100,
      data: d.toISOString(),
    });
  }
  return out;
}

// ============================================================
// LocalStorage helpers
// ============================================================
function lsRead<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function lsWrite<T>(key: string, value: T) {
  if (typeof window === "undefined") return;
  localStorage.setItem(key, JSON.stringify(value));
}

// ============================================================
// AUDIT — registra ações
// ============================================================
async function logAudit(input: {
  acao: string;
  entidade: string;
  entidadeId?: string;
  detalhes?: string;
}) {
  const entry: Omit<AuditLog, "id" | "criadoEm"> = {
    acao: input.acao,
    entidade: input.entidade,
    entidadeId: input.entidadeId,
    usuarioEmail: state.session?.email,
    detalhes: input.detalhes,
  };
  if (supabaseEnabled) {
    try {
      const sb = supabaseBrowser();
      const { data } = await sb.from("audit_log").insert(auditToDb(entry)).select().single();
      if (data) {
        state.audit = [auditFromDb(data as DbAuditLog), ...state.audit].slice(0, 500);
        notify();
      }
    } catch {
      /* não bloquear ação por falha de log */
    }
  } else {
    const novo: AuditLog = {
      ...entry,
      id: uid(),
      criadoEm: new Date().toISOString(),
    };
    state.audit = [novo, ...state.audit].slice(0, 500);
    lsWrite(K_AUDIT, state.audit);
    notify();
  }
}

// ============================================================
// Hidratação inicial — chame uma vez no app
// ============================================================
let initPromise: Promise<void> | null = null;
let realtimeAttached = false;
let timerReconciliar: ReturnType<typeof setInterval> | null = null;
const canaisEsperados = new Set<string>();
const canaisConectados = new Set<string>();

/** Todos os canais estão conectados? Então os dados já chegam sozinhos. */
export function tempoRealSaudavel(): boolean {
  return realtimeAttached && canaisEsperados.size > 0 && canaisConectados.size === canaisEsperados.size;
}

/**
 * Monta a sessão buscando o papel REAL + vínculo de vendedor do profile.
 * (antes o papel vinha hardcoded como "admin" — bug que furava o RBAC no client)
 */
async function buildSession(
  u: { id: string; email?: string; user_metadata?: Record<string, unknown> },
): Promise<SessionUser> {
  const sb = supabaseBrowser();
  const fallbackNome =
    (u.user_metadata?.nome as string | undefined) ??
    u.email?.split("@")[0] ??
    "Usuário";
  try {
    // IMPORTANTE: a coluna `profiles.vendedor_id` NAO aponta pra tabela
    // vendedores — ela guarda o UUID do admin dono da org, usado SOMENTE
    // pela current_org_id() na RLS server-side.
    //
    // Pra UI (form de criar negocio, "(voce)" em selects), precisamos do id
    // REAL na tabela vendedores. Como nao ha FK direta entre auth.users e
    // vendedores, o vinculo e por EMAIL. Lookup extra abaixo resolve.
    const { data: prof } = await sb
      .from("profiles")
      .select("nome, papel, equipe_id, vendedor_ref")
      .eq("id", u.id)
      .single();

    // vendedorId = vínculo DIRETO com a tabela vendedores (profiles.vendedor_ref).
    // Fallback pelo email (compat com quem ainda não tem o ref preenchido — o
    // auto-sync do RBAC vai preencher). Sem registro → undefined (admin puro).
    let vendedorRecordId: string | undefined =
      (prof?.vendedor_ref as string | undefined) ?? undefined;
    if (!vendedorRecordId && u.email) {
      const { data: vRow } = await sb
        .from("vendedores")
        .select("id")
        .ilike("email", u.email) // case-insensitive: casa "Fulano@X" com "fulano@x"
        .eq("ativo", true)
        .maybeSingle();
      vendedorRecordId = (vRow?.id as string | undefined) ?? undefined;
    }

    return {
      id: u.id,
      nome: prof?.nome ?? fallbackNome,
      email: u.email ?? "",
      papel: (prof?.papel as SessionUser["papel"]) ?? "vendedor",
      vendedorId: vendedorRecordId,
      equipeId: (prof?.equipe_id as string | undefined) ?? undefined,
    };
  } catch {
    // Se falhar (ex: coluna ainda não migrada), assume vendedor (mais restrito)
    return {
      id: u.id,
      nome: fallbackNome,
      email: u.email ?? "",
      papel: "vendedor",
    };
  }
}

export function initStore(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();

      /*
       * DUAS TENTATIVAS ANTES DE CONCLUIR "NÃO ESTÁ LOGADO".
       *
       * `getUser()` devolve `{ user: null, error }` quando não CONSEGUE
       * verificar — e o AuthGuard, vendo sessão nula, manda para o login.
       * Recarregar a página durante um soluço de rede jogava o usuário na tela
       * de login como se ele tivesse sido desconectado.
       *
       * Usuário nulo SEM erro é outra coisa: aí ele realmente não está logado,
       * e nem tentamos de novo.
       */
      type DadosUsuario = Awaited<ReturnType<typeof sb.auth.getUser>>["data"];
      let userData: DadosUsuario = { user: null };
      for (let tentativa = 1; tentativa <= 3; tentativa++) {
        const r = await sb.auth.getUser();
        userData = r.data;
        const erro = r.error;
        // deslogado de verdade (sem sessão / token inválido) não se retenta:
        // seria 1,2s de espera à toa em cada visita à tela de login.
        if (r.data.user || !falhaTemporaria(erro)) break;
        console.warn(
          `[store] não deu para verificar a sessão (tentativa ${tentativa}/3): ${erro?.message ?? "sem detalhe"}`,
        );
        if (tentativa < 3) await new Promise((pronto) => setTimeout(pronto, 400 * tentativa));
      }

      if (userData.user) {
        state.session = await buildSession(userData.user);
        // se o admin recarregou a página no meio de um "entrar como consultor",
        // volta pro modo de visualização em vez de cair na conta dele sem avisar
        restaurarImpersonacao();
        await cargaInicial([
          ["vendedores", reloadVendedores],
          ["vendas", reloadVendas],
          ["clientes", reloadClientes],
          ["negócios", reloadLeads],
          ["metas", reloadMetas],
          ["feriados", reloadFeriados],
          ["config. de produção", reloadConfigProducao],
          ["config. do dashboard", reloadDashboardConfig],
          ["config. de performance", reloadPerformanceConfig],
          ["histórico de performance", reloadPerformanceHistorico],
          ["temas", reloadTemas],
          ["mensagens prontas", reloadMensagensProntas],
          ["perfis de cliente", reloadPerfisCliente],
          ["desafios", reloadDesafios],
          ["auditoria", reloadAudit],
          ["resultados", reloadResultados],
          ["equipe", reloadRoster],
          ["Central de leads", reloadCentralLeads],
          ["notificações", reloadNotificacoes],
        ]);
        attachRealtime();
      }
    } else {
      if (!localStorage.getItem(K_VENDEDORES)) lsWrite(K_VENDEDORES, SEED_VENDEDORES);
      if (!localStorage.getItem(K_VENDAS)) lsWrite(K_VENDAS, seedSampleSales());
      if (!localStorage.getItem(K_CLIENTES)) lsWrite(K_CLIENTES, SEED_CLIENTES);
      if (!localStorage.getItem(K_LEADS)) lsWrite(K_LEADS, SEED_LEADS);
      state.vendedores = lsRead<Vendedor[]>(K_VENDEDORES, []);
      state.vendas = lsRead<Venda[]>(K_VENDAS, []);
      state.clientes = lsRead<Cliente[]>(K_CLIENTES, []);
      state.leads = lsRead<Lead[]>(K_LEADS, []);
      state.metas = lsRead<Meta[]>(K_METAS, []);
      state.feriados = lsRead<Feriado[]>(K_FERIADOS, []);
      state.configProducao = lsRead<ConfigProducao>(K_CONFIG_PROD, CONFIG_PRODUCAO_PADRAO);
      state.performanceConfig = lsRead<ConfigPerformance>(K_PERF_CONFIG, CONFIG_PERFORMANCE_PADRAO);
      state.performanceHistorico = lsRead<PerformanceSnapshot[]>(K_PERF_HIST, []);
      state.temas = lsRead<Tema[]>(K_TEMAS, []);
      state.temaAtivo = temaAtivoDe(state.temas);
      state.perfisCliente = PERFIS_PADRAO;
      state.desafios = lsRead<Desafio[]>(K_DESAFIOS, []);
      state.audit = lsRead<AuditLog[]>(K_AUDIT, []);
      state.session = lsRead<SessionUser | null>(K_SESSION, null);
    }
    state.ready = true;
    notify();
  })();
  return initPromise;
}

/**
 * CARGA INICIAL — com progresso, e sem prender ninguém.
 *
 * A tela só abre depois que os dados iniciais chegam (as telas contam com
 * eles). Antes, uma busca engasgada segurava o colaborador em "Carregando…"
 * para sempre, sem pista nenhuma. Agora:
 *   - cada busca ao banco tem prazo (ver `supabase/client.ts`);
 *   - cada etapa também tem um prazo-limite próprio, de reserva: passou dele,
 *     a etapa é dada como falha e a tela abre com o que chegou;
 *   - o progresso ("12 de 19") aparece na tela de carregamento;
 *   - carga lenta (mais de 15s) e etapas que falharam viram registro para o
 *     admin, e a pessoa recebe um aviso para atualizar os dados.
 */
const PRAZO_ETAPA_MS = 45_000;
const CARGA_LENTA_MS = 15_000;

export type Carga = { feitas: number; total: number; inicio: number };
let carga: Carga | null = null;
const ouvintesCarga = new Set<() => void>();
const avisarCarga = () => ouvintesCarga.forEach((l) => l());

export function useCarga(): Carga | null {
  return useSyncExternalStore(
    (l) => {
      ouvintesCarga.add(l);
      return () => {
        ouvintesCarga.delete(l);
      };
    },
    () => carga,
    () => null,
  );
}

async function cargaInicial(etapas: [string, () => Promise<unknown>][]): Promise<void> {
  const inicio = Date.now();
  carga = { feitas: 0, total: etapas.length, inicio };
  avisarCarga();
  const falhas: string[] = [];
  // As buscas engolem o próprio erro (a tela segue com o que tinha); o
  // contador de falhas de rede é como ficamos sabendo que algo não veio.
  const falhasAntes = falhasDeRede();

  await Promise.all(
    etapas.map(async ([nome, fn]) => {
      let prazo: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          fn(),
          new Promise((_, recusa) => {
            prazo = setTimeout(() => recusa(new Error("prazo esgotado")), PRAZO_ETAPA_MS);
          }),
        ]);
      } catch {
        falhas.push(nome);
      } finally {
        clearTimeout(prazo);
        carga = { feitas: (carga?.feitas ?? 0) + 1, total: etapas.length, inicio };
        avisarCarga();
      }
    }),
  );

  const duracao = Date.now() - inicio;
  const deRede = falhasDeRede() - falhasAntes;
  const incompleta = falhas.length > 0 || deRede > 0;
  if (falhas.length > 0) {
    reportarErro({
      tipo: "carga",
      mensagem: `Carga inicial incompleta: ${falhas.join(", ")}`,
      detalhe: `levou ${Math.round(duracao / 1000)}s`,
    });
  } else if (duracao > CARGA_LENTA_MS) {
    reportarErro({
      tipo: "lentidao",
      mensagem: `Carga inicial lenta: ${Math.round(duracao / 1000)}s`,
    });
  }
  carga = null;
  avisarCarga();
  if (incompleta) {
    // depois que a tela abrir (o toast precisa do layout montado)
    setTimeout(
      () =>
        notifyToast.error(
          "Alguns dados não carregaram",
          "A conexão está instável. Toque em Atualizar dados ou recarregue a página.",
        ),
      500,
    );
  }
}

/**
 * Busca TODAS as linhas, de 1.000 em 1.000. O Supabase corta a resposta em 1.000
 * sem avisar: passando disso, os registros mais antigos sumiam das telas e dos
 * indicadores sem nenhum erro.
 */
const TAMANHO_PAGINA = 1000;
async function buscarTodas<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[] | null; error: unknown }> {
  const todas: T[] = [];
  for (let de = 0; ; de += TAMANHO_PAGINA) {
    const { data, error } = await pagina(de, de + TAMANHO_PAGINA - 1);
    if (error || !data) return { data: null, error: error ?? new Error("Resposta vazia") };
    todas.push(...data);
    if (data.length < TAMANHO_PAGINA) return { data: todas, error: null };
  }
}

/** O banco recusa por regra de acesso com "0 linhas", sem erro: isto vira erro visível. */
function exigirGravacao(data: unknown[] | null) {
  if (!data?.length) {
    throw new Error("A alteração não foi salva: registro indisponível ou sem permissão. Atualize a tela.");
  }
}

async function reloadVendedores() {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("vendedores").select("*").order("criado_em");
  if (!error && data) {
    state.vendedores = (data as DbVendedor[]).map(vendedorFromDb);
    notify();
  }
}
async function reloadVendas() {
  const sb = supabaseBrowser();
  const { data, error } = await buscarTodas<DbVenda>((de, ate) =>
    sb.from("vendas").select("*").order("data", { ascending: false }).order("id").range(de, ate),
  );
  if (!error && data) {
    state.vendas = (data as DbVenda[]).map(vendaFromDb);
    notify();
  }
}
/** Exportada: a página de Resultados chama após salvar uma importação
 *  (o realtime cobre os OUTROS aparelhos; o próprio fica instantâneo).
 *  Igual aos demais reloads: só substitui em caso de sucesso — um hiccup de
 *  rede/auth NÃO pode zerar o que já estava carregado. */
export async function reloadResultados() {
  const { data, error } = await resultadosApi.listarSafe();
  if (error) return; // preserva o estado anterior (mesmo padrão de reloadVendas)
  state.resultados = data;
  notify();
}
/** Elenco da empresa (base do escopo do RBAC). Preserva em caso de erro. */
export async function reloadRoster() {
  try {
    const res = await fetch("/api/roster");
    if (!res.ok) return;
    const j = (await res.json()) as { roster?: DbProfile[]; equipes?: DbEquipe[] };
    if (j.roster) {
      state.roster = j.roster.map(profileFromDb);
      if (j.equipes) state.equipes = j.equipes.map(equipeFromDb);
      notify();
    }
  } catch {
    /* mantém o roster anterior — um hiccup não pode zerar o escopo */
  }
}

/** Central de Leads — fila ATIVA (não encerrados). Histórico e métricas vêm por
 *  RPC (central_dashboard/central_ranking), não pelo cliente → escala. */
const COLUNAS_CENTRAL = [
  "id", "org_id", "nome", "telefone", "produto", "origem", "observacoes", "prioridade", "vendedor_id",
  "distribuido_por", "status", "recebido_em", "distribuido_em", "ligacao_iniciada_em", "atendido_em",
  "mensagem_enviada_em", "convertido_em", "encerrado_em", "motivo_perda", "lead_id", "external_id",
  "criado_em", "atualizado_em", "excluido_em", "excluido_por", "excluido_motivo", "teste",
  "prazo_interesse", "cidade", "subproduto", "faixa_credito", "objetivo",
  "formulario_campos:wa_contato->lead->field_data",
].join(",");

async function reloadCentralLeads() {
  if (!supabaseEnabled) return;
  const sb = supabaseBrowser();
  const buscar = (colunas: string) =>
    buscarTodas<DbCentralLead>((de, ate) =>
      sb
        .from("central_leads")
        .select(colunas)
        .is("encerrado_em", null)
        .is("excluido_em", null) // lead excluído sai da fila (continua no banco)
        .order("recebido_em", { ascending: false })
        .order("id")
        .range(de, ate) as unknown as PromiseLike<{ data: DbCentralLead[] | null; error: unknown }>,
    );
  // Sem o payload bruto da Meta: a tela só usa as respostas do formulário.
  let { data, error } = await buscar(COLUNAS_CENTRAL);
  if (error) ({ data, error } = await buscar("*")); // coluna nova ainda não migrada
  if (!error && data) {
    state.centralLeads = data.map(centralLeadFromDb);
    notify();
  }
}
async function reloadNotificacoes() {
  if (!supabaseEnabled) return;
  const sb = supabaseBrowser();
  const { data, error } = await sb
    .from("notificacoes")
    .select("*")
    .order("criado_em", { ascending: false })
    .limit(100);
  if (!error && data) {
    state.notificacoes = (data as DbNotificacao[]).map(notificacaoFromDb);
    notify();
  }
}

/** produto (texto) → LeadTipo do Pipeline, quando reconhecido. */
function produtoParaTipo(produto?: string): Lead["tipo"] {
  if (!produto) return undefined;
  const map: Record<string, Lead["tipo"]> = {
    "imóvel": "imovel", imovel: "imovel", carro: "carro", moto: "moto",
    "caminhão": "caminhao", caminhao: "caminhao", terreno: "terreno",
    "maquinário": "maquinario", maquinario: "maquinario",
    "serviço": "servico", servico: "servico",
  };
  return map[produto.trim().toLowerCase()];
}

/** Grava um evento na timeline/auditoria de um lead da Central. */
async function logEventoCentral(
  centralLeadId: string,
  ev: { tipo: string; campo?: string; valorAnterior?: string; valorNovo?: string; detalhe?: string },
) {
  if (!supabaseEnabled) return;
  const sb = supabaseBrowser();
  await sb.from("central_leads_eventos").insert({
    central_lead_id: centralLeadId,
    tipo: ev.tipo,
    campo: ev.campo ?? null,
    valor_anterior: ev.valorAnterior ?? null,
    valor_novo: ev.valorNovo ?? null,
    detalhe: ev.detalhe ?? null,
    autor_nome: state.session?.nome ?? null,
    // org_id + autor_id: defaults do banco (current_org_id / auth.uid)
  });
}

/**
 * Texto do aviso de lead novo.
 *
 * Vem com nome, telefone e interesse no corpo de propósito: o consultor precisa
 * conseguir decidir se atende AGORA olhando só o aviso, sem abrir o sistema.
 * "Você recebeu um lead" obrigaria a abrir para saber se vale a pressa.
 */
function avisoDeLead(leads: CentralLead[]): { titulo: string; mensagem: string } {
  const rodape = "\n\n⚡ Aguardando seu atendimento.";
  if (leads.length === 1) {
    const l = leads[0];
    const dados = [
      `👤 ${l.nome}`,
      l.telefone ? `📱 ${l.telefone}` : "",
      l.produto ? `🎯 ${l.produto}` : "",
      l.cidade ? `📍 ${l.cidade}` : "",
    ].filter(Boolean);
    return { titulo: "🚨 NOVO LEAD RECEBIDO", mensagem: dados.join("\n") + rodape };
  }
  const nomes = leads.slice(0, 3).map((l) => l.nome).join(", ");
  const resto = leads.length > 3 ? ` e mais ${leads.length - 3}` : "";
  return {
    titulo: `🚨 ${leads.length} NOVOS LEADS RECEBIDOS`,
    mensagem: `👤 ${nomes}${resto}` + rodape,
  };
}

/** Reexporta o que a tela consome — a regra mora em lib/antiduplicidade. */
export type { BloqueioDistribuicao, VerificacaoDistribuicao } from "./antiduplicidade";

/** Cria uma notificação interna p/ um usuário (destinatário = profiles.id). */
async function notificarUsuario(
  userId: string | undefined,
  n: { tipo: string; titulo: string; mensagem?: string; link?: string; entidadeId?: string },
) {
  if (!supabaseEnabled || !userId) return;
  const sb = supabaseBrowser();
  await sb.from("notificacoes").insert({
    user_id: userId,
    tipo: n.tipo,
    titulo: n.titulo,
    mensagem: n.mensagem ?? null,
    link: n.link ?? null,
    entidade: "central_lead",
    entidade_id: n.entidadeId ?? null,
  });
}

/** Update parcial de um central_lead + sincroniza o estado local. */
async function patchCentral(id: string, patch: Partial<CentralLead>) {
  if (supabaseEnabled) {
    const sb = supabaseBrowser();
    const { data, error } = await sb.from("central_leads").update(centralLeadToDb(patch)).eq("id", id).select("id");
    if (error) throw error;
    exigirGravacao(data);
  }
  state.centralLeads = state.centralLeads.map((c) => (c.id === id ? { ...c, ...patch } : c));
  notify();
}
async function reloadClientes() {
  const sb = supabaseBrowser();
  const { data, error } = await buscarTodas<DbCliente>((de, ate) =>
    sb.from("clientes").select("*").order("criado_em", { ascending: false }).order("id").range(de, ate),
  );
  if (!error && data) {
    state.clientes = (data as DbCliente[]).map(clienteFromDb);
    notify();
  }
}
async function reloadLeads() {
  const sb = supabaseBrowser();
  const { data, error } = await buscarTodas<DbLead>((de, ate) =>
    sb.from("leads").select("*").order("criado_em", { ascending: false }).order("id").range(de, ate),
  );
  if (!error && data) {
    state.leads = (data as DbLead[]).map(leadFromDb);
    notify();
  }
}
async function reloadAudit() {
  const sb = supabaseBrowser();
  const { data, error } = await sb
    .from("audit_log")
    .select("*")
    .order("criado_em", { ascending: false })
    .limit(500);
  if (!error && data) {
    state.audit = (data as DbAuditLog[]).map(auditFromDb);
    notify();
  }
}
async function reloadMetas() {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("metas").select("*").order("ano_mes", { ascending: false });
  if (!error && data) {
    state.metas = (data as DbMeta[]).map(metaFromDb);
    notify();
  }
}
async function reloadFeriados() {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("feriados").select("*").order("data", { ascending: true });
  if (!error && data) {
    state.feriados = (data as DbFeriado[]).map(feriadoFromDb);
    notify();
  }
}
async function reloadConfigProducao() {
  const sb = supabaseBrowser();
  // 1 linha por org (ou nenhuma). Sem linha → mantém o padrão SEGURO (desligado).
  const { data, error } = await sb.from("config_producao").select("*").maybeSingle();
  if (!error) {
    state.configProducao = data
      ? configProducaoFromDb(data as DbConfigProducao)
      : CONFIG_PRODUCAO_PADRAO;
    notify();
  }
}
async function reloadDashboardConfig() {
  const sb = supabaseBrowser();
  // 1 linha por org (ou nenhuma). Sem linha → usa os defaults.
  const { data, error } = await sb.from("dashboard_config").select("*").maybeSingle();
  if (!error) {
    state.dashboardConfig = data
      ? dashboardConfigFromDb(data as DbDashboardConfig)
      : DASHBOARD_CONFIG_PADRAO;
    notify();
  }
}
async function reloadPerformanceConfig() {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("performance_config").select("*").maybeSingle();
  if (!error) {
    state.performanceConfig = data
      ? performanceConfigFromDb(data as DbPerformanceConfig)
      : CONFIG_PERFORMANCE_PADRAO;
    notify();
  }
}
async function reloadPerformanceHistorico() {
  const sb = supabaseBrowser();
  const { data, error } = await sb
    .from("performance_historico")
    .select("*")
    .order("ciclo", { ascending: false });
  if (!error && data) {
    state.performanceHistorico = (data as DbPerformanceHistorico[]).map(performanceSnapFromDb);
    notify();
  }
}
async function reloadTemas() {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("temas").select("*").order("criado_em", { ascending: true });
  if (!error && data) {
    state.temas = (data as DbTema[]).map(temaFromDb);
    state.temaAtivo = temaAtivoDe(state.temas); // ativo ou LB Premium (visual atual)
    notify();
  }
}

/** Sem a tabela (antes da migração), o recurso fica desligado e nada é exigido. */
/** Sem a tabela (antes da migração), a lista fica vazia e nada quebra. */
async function reloadDesafios() {
  const { data, error } = await supabaseBrowser().from("desafios").select("*").order("inicio", { ascending: false });
  if (!error && data) {
    state.desafios = (data as DbDesafio[]).map(desafioFromDb);
    notify();
  }
}

async function reloadPerfisCliente() {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("perfis_cliente").select("*").order("ordem", { ascending: true });
  if (!error && data) {
    state.perfisCliente = (data as DbPerfilCliente[]).map(perfilClienteFromDb);
    notify();
  }
}

async function reloadMensagensProntas() {
  const sb = supabaseBrowser();
  const { data, error } = await sb
    .from("mensagens_prontas")
    .select("*")
    .order("categoria", { ascending: true })
    .order("ordem", { ascending: true });
  // a tabela é nova: antes da migration o erro é esperado e simplesmente
  // deixa a biblioteca vazia — nenhuma tela quebra por causa disso.
  if (!error && data) {
    state.mensagensProntas = (data as DbMensagemPronta[]).map(mensagemFromDb);
    notify();
  }
}

/**
 * Re-busca todos os datasets do store em paralelo. Usado pelo botão
 * "Atualizar Dados" e pelo auto-refresh. Sem efeito em modo demo
 * (localStorage não muda sozinho — não há fonte externa pra refazer).
 */
export async function reloadAllData(): Promise<void> {
  if (!supabaseEnabled) return;
  await Promise.all([
    reloadVendedores(),
    reloadVendas(),
    reloadClientes(),
    reloadLeads(),
    reloadMetas(),
    reloadFeriados(),
    reloadConfigProducao(),
    reloadDashboardConfig(),
    reloadPerformanceConfig(),
    reloadPerformanceHistorico(),
    reloadTemas(),
    reloadMensagensProntas(),
    reloadPerfisCliente(),
    reloadDesafios(),
    reloadAudit(),
    reloadResultados(),
    reloadRoster(),
    reloadCentralLeads(),
    reloadNotificacoes(),
  ]);
}

function attachRealtime() {
  if (realtimeAttached) return;
  realtimeAttached = true;
  const sb = supabaseBrowser();
  // Além de recarregar o dataset no store, bumpa o sync-bus: hooks com fetch
  // próprio (ranking via RPC) refazem a busca na hora — venda registrada em
  // outro aparelho aparece sem recarregar a página.
  /*
   * UM EVENTO = UMA RECARGA. RAJADA = UMA RECARGA SÓ.
   *
   * Um único lead do WhatsApp gera TRÊS escritas seguidas — INSERT em
   * `central_leads`, UPDATE da distribuição automática e INSERT em
   * `notificacoes` — e cada uma disparava uma recarga COMPLETA da tabela em
   * TODA aba aberta. Cliente que manda 5 mensagens gera 5 UPDATEs, logo 5
   * recargas. No dia 10/09/2026 entraram 12 leads em 100 minutos.
   *
   * Não era laço infinito (recarregar não escreve, então não se realimenta),
   * mas era tráfego multiplicado — e requisição concorrente é justamente o
   * cenário em que a renovação de sessão falha.
   *
   * Agora: no máximo uma recarga por tabela a cada 400ms, e nunca deixa de
   * recarregar. O dado é o mesmo; só para de ser buscado várias vezes seguidas
   * para chegar no mesmo resultado.
   */
  const JANELA_MS = 400;
  const ultimaVez = new Map<string, number>();
  const pendentes = new Map<string, ReturnType<typeof setTimeout>>();

  const agendarRecarga = (table: string, reload: () => Promise<void>) => {
    // já existe uma recarga a caminho: este evento entra nela
    if (pendentes.has(table)) return;
    const desdeUltima = new Date().getTime() - (ultimaVez.get(table) ?? 0);
    const espera = Math.max(0, JANELA_MS - desdeUltima);
    pendentes.set(
      table,
      setTimeout(() => {
        pendentes.delete(table);
        ultimaVez.set(table, new Date().getTime());
        void reload().then(() => bumpSync());
      }, espera),
    );
  };

  /*
   * Eventos emitidos enquanto a conexão estava caída não são reenviados. Quando
   * o canal volta, recarrega a tabela para recuperar o que passou nesse intervalo.
   */
  const caiu = new Set<string>();
  const aoMudarStatus = (table: string, reload: () => Promise<void>) => {
    canaisEsperados.add(table);
    return (status: string) => {
      if (status === "SUBSCRIBED") {
        canaisConectados.add(table);
        if (caiu.delete(table)) agendarRecarga(table, reload);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        canaisConectados.delete(table);
        caiu.add(table);
      }
    };
  };

  const sub = (table: string, reload: () => Promise<void>) =>
    sb.channel(`lb-${table}`)
      .on("postgres_changes", { event: "*", schema: "public", table }, () => {
        agendarRecarga(table, reload);
      })
      .subscribe(aoMudarStatus(table, reload));

  /*
   * A LINHA QUE MUDOU JÁ VEM NO EVENTO — não precisa baixar a tabela de novo.
   *
   * Era assim: alguém salva um negócio → todo navegador aberto baixava os 960
   * KB da tabela de leads inteira, mais a auditoria. Com quatro consultores
   * trabalhando, um clique de um custava uns 4 MB. Foi isso que estourou a
   * cota de tráfego do Supabase.
   *
   * Agora o evento traz a própria linha (`new`/`old`) e ela é aplicada em
   * memória. Quando o evento não dá para aproveitar — DELETE sem id, payload
   * cortado, tabela com filtro que mudou — cai na recarga completa de antes.
   * Nunca fica desatualizado: na dúvida, recarrega.
   */
  type Evento = {
    eventType: "INSERT" | "UPDATE" | "DELETE";
    new: Record<string, unknown> | null;
    old: Record<string, unknown> | null;
  };

  const subDelta = <T extends { id: string }>(
    table: string,
    reload: () => Promise<void>,
    aplicar: (lista: T[], ev: Evento) => T[] | null,
    ler: () => T[],
    gravar: (lista: T[]) => void,
  ) =>
    sb.channel(`lb-${table}`)
      .on("postgres_changes", { event: "*", schema: "public", table }, (payload) => {
        let nova: T[] | null = null;
        // Linha grande demais chega com os campos longos cortados e `errors`
        // preenchido: aplicar isso apagaria observações da tela.
        const cortado = ((payload as { errors?: unknown[] | null }).errors?.length ?? 0) > 0;
        try {
          nova = cortado ? null : aplicar(ler(), payload as unknown as Evento);
        } catch {
          nova = null; // qualquer surpresa no formato → recarrega inteiro
        }
        if (nova) {
          gravar(nova);
          notify();
          bumpSync();
          return;
        }
        agendarRecarga(table, reload);
      })
      .subscribe(aoMudarStatus(table, reload));

  /** Troca a linha se já existe, senão põe na frente. Devolve null quando não dá. */
  function aplicarLinha<T extends { id: string }>(
    lista: T[],
    ev: Evento,
    mapear: (linha: Record<string, unknown>) => T,
    /** `false` = a linha não pertence mais a esta lista (filtro do reload). */
    pertence: (linha: Record<string, unknown>) => boolean = () => true,
    limite = 0,
  ): T[] | null {
    if (ev.eventType === "DELETE") {
      const id = (ev.old as { id?: string } | null)?.id;
      if (!id) return null;
      return lista.filter((x) => x.id !== id);
    }
    const linha = ev.new;
    if (!linha || typeof (linha as { id?: string }).id !== "string") return null;
    const id = (linha as { id: string }).id;
    if (!pertence(linha)) return lista.filter((x) => x.id !== id);
    const item = mapear(linha);
    const existe = lista.some((x) => x.id === id);
    const nova = existe ? lista.map((x) => (x.id === id ? item : x)) : [item, ...lista];
    return limite > 0 ? nova.slice(0, limite) : nova;
  }

  // As quatro tabelas pesadas (960 KB + 258 KB + 149 KB + 44 KB por recarga).
  subDelta<Lead>(
    "leads",
    reloadLeads,
    (lista, ev) => aplicarLinha(lista, ev, (l) => leadFromDb(l as unknown as DbLead)),
    () => state.leads,
    (l) => {
      state.leads = l;
    },
  );
  subDelta<CentralLead>(
    "central_leads",
    reloadCentralLeads,
    (lista, ev) =>
      aplicarLinha(
        lista,
        ev,
        (l) => centralLeadFromDb(l as unknown as DbCentralLead),
        // a fila só mostra o que não foi encerrado nem excluído
        (l) => !l.encerrado_em && !l.excluido_em,
      ),
    () => state.centralLeads,
    (l) => {
      state.centralLeads = l;
    },
  );
  subDelta<AuditLog>(
    "audit_log",
    reloadAudit,
    (lista, ev) => aplicarLinha(lista, ev, (l) => auditFromDb(l as unknown as DbAuditLog), () => true, 500),
    () => state.audit,
    (l) => {
      state.audit = l;
    },
  );
  subDelta<Notificacao>(
    "notificacoes",
    reloadNotificacoes,
    (lista, ev) => aplicarLinha(lista, ev, (l) => notificacaoFromDb(l as unknown as DbNotificacao), () => true, 100),
    () => state.notificacoes,
    (l) => {
      state.notificacoes = l;
    },
  );

  // As leves continuam recarregando inteiras: são poucos KB e o código é mais simples.
  sub("vendedores", reloadVendedores);
  sub("vendas", reloadVendas);
  sub("clientes", reloadClientes);
  sub("metas", reloadMetas);
  sub("feriados", reloadFeriados);
  sub("config_producao", reloadConfigProducao);
  sub("dashboard_config", reloadDashboardConfig);
  sub("performance_config", reloadPerformanceConfig);
  sub("performance_historico", reloadPerformanceHistorico);
  sub("temas", reloadTemas);
  sub("resultados_contemplacoes", reloadResultados);
  sub("mensagens_prontas", reloadMensagensProntas);
  sub("perfis_cliente", reloadPerfisCliente);
  sub("desafios", reloadDesafios);

  /*
   * LEAD TRANSFERIDO PARA OUTRA PESSOA.
   *
   * O tempo real respeita a regra de acesso: quando um lead deixa de ser do
   * consultor, o evento simplesmente NÃO chega para ele, e o card antigo ficava
   * na tela até recarregar. Quem vê a empresa inteira não tem esse problema.
   * Por isso só o consultor confere, a cada 2 minutos e com a aba visível, a
   * lista de ids (leve) do que ainda é dele.
   */
  const RECONCILIAR_MS = 120_000;
  timerReconciliar = setInterval(() => {
    const papel = state.session?.papel;
    if (document.visibilityState !== "visible" || papel === "admin" || papel === "coordenador") return;
    void reconciliarEscopo(() => agendarRecarga("leads", reloadLeads), () => agendarRecarga("central_leads", reloadCentralLeads));
  }, RECONCILIAR_MS);
}

async function reconciliarEscopo(recarregarLeads: () => void, recarregarCentral: () => void) {
  const sb = supabaseBrowser();
  const [l, c] = await Promise.all([
    buscarTodas<{ id: string }>((de, ate) => sb.from("leads").select("id").order("id").range(de, ate)),
    buscarTodas<{ id: string }>((de, ate) =>
      sb.from("central_leads").select("id").is("encerrado_em", null).is("excluido_em", null).order("id").range(de, ate),
    ),
  ]);
  let mudou = false;
  if (l.data) {
    const ids = new Set(l.data.map((x) => x.id));
    const ficam = state.leads.filter((x) => ids.has(x.id));
    if (ficam.length !== state.leads.length) {
      state.leads = ficam;
      mudou = true;
    }
    if (ids.size > ficam.length) recarregarLeads();
  }
  if (c.data) {
    const ids = new Set(c.data.map((x) => x.id));
    const ficam = state.centralLeads.filter((x) => ids.has(x.id));
    if (ficam.length !== state.centralLeads.length) {
      state.centralLeads = ficam;
      mudou = true;
    }
    if (ids.size > ficam.length) recarregarCentral();
  }
  if (mudou) {
    notify();
    bumpSync();
  }
}

// ============================================================
// Hooks
// ============================================================
export function useVendedores(): Vendedor[] {
  return useSyncExternalStore(subscribe, () => state.vendedores, () => state.vendedores);
}
// Vendas CANCELADAS não entram em NENHUM indicador (faturamento, ranking, IA,
// metas, gamificação…). Cache por referência: só recomputa quando state.vendas
// troca — mantém a referência estável exigida pelo useSyncExternalStore.
let _vendasSrc: Venda[] | null = null;
let _vendasAtivas: Venda[] = [];
function vendasContabilizaveis(): Venda[] {
  if (state.vendas !== _vendasSrc) {
    _vendasSrc = state.vendas;
    _vendasAtivas = state.vendas.filter((v) => (v.status ?? "Confirmada") !== "Cancelada");
  }
  return _vendasAtivas;
}

/** Vendas que CONTAM nos indicadores (exclui Canceladas). Use em todo módulo
 *  de métrica — é o default. */
export function useVendas(): Venda[] {
  return useSyncExternalStore(subscribe, vendasContabilizaveis, vendasContabilizaveis);
}

/** TODAS as vendas, inclusive Canceladas. Só pra gestão (tela de Vendas),
 *  checagem de idempotência (fechamento de lead) e linha do tempo. */
export function useVendasAll(): Venda[] {
  return useSyncExternalStore(subscribe, () => state.vendas, () => state.vendas);
}
export function useClientes(): Cliente[] {
  return useSyncExternalStore(subscribe, () => state.clientes, () => state.clientes);
}
export function useLeads(): Lead[] {
  return useSyncExternalStore(subscribe, () => state.leads, () => state.leads);
}
export function useAudit(): AuditLog[] {
  return useSyncExternalStore(subscribe, () => state.audit, () => state.audit);
}
export function useResultados(): Contemplacao[] {
  return useSyncExternalStore(subscribe, () => state.resultados, () => state.resultados);
}

// ============================================================
// RBAC — escopo por cargo/equipe (motor puro em lib/scope.ts)
// Admin/Coordenador = tudo; Supervisor/Líder = a equipe; Vendedor = só o seu.
// ============================================================
let _escSrcS: SessionUser | null = null;
let _escSrcR: Profile[] = [];
let _escCache: Escopo = calcularEscopo(null, []);
function escopoAtual(): Escopo {
  if (state.session !== _escSrcS || state.roster !== _escSrcR) {
    _escSrcS = state.session;
    _escSrcR = state.roster;
    _escCache = calcularEscopo(state.session, state.roster);
  }
  return _escCache;
}
export function useRoster(): Profile[] {
  return useSyncExternalStore(subscribe, () => state.roster, () => state.roster);
}
/** Equipes da empresa (Minha Equipe / seletor de equipe do admin). */
export function useEquipes(): Equipe[] {
  return useSyncExternalStore(subscribe, () => state.equipes, () => state.equipes);
}
/**
 * Central de Leads — fila ativa, SEM recorte.
 *
 * Use só onde a intenção é ver a empresa inteira. Para a tela de quem atende,
 * use `useCentralLeadsEscopo`.
 */
export function useCentralLeads(): CentralLead[] {
  return useSyncExternalStore(subscribe, () => state.centralLeads, () => state.centralLeads);
}
/** Notificações internas do usuário logado. */
export function useNotificacoes(): Notificacao[] {
  return useSyncExternalStore(subscribe, () => state.notificacoes, () => state.notificacoes);
}
export function useEscopo(): Escopo {
  return useSyncExternalStore(subscribe, escopoAtual, escopoAtual);
}

/** Snapshot escopado com REFERÊNCIA ESTÁVEL (exigência do useSyncExternalStore):
 *  só recomputa quando a fonte OU o escopo trocam. verTudo → devolve a fonte. */
function snapEscopo<T>(getSource: () => T[], getVendedorId: (x: T) => string | undefined) {
  let src: T[] | null = null;
  let esc: Escopo | null = null;
  let out: T[] = [];
  return (): T[] => {
    const s = getSource();
    const e = escopoAtual();
    if (s !== src || e !== esc) {
      src = s;
      esc = e;
      out = e.vendedorIdsVisiveis === null ? s : s.filter((x) => noEscopo(e, getVendedorId(x)));
    }
    return out;
  };
}
const leadsEscSnap = snapEscopo<Lead>(() => state.leads, (l) => l.vendedorId);
/*
 * A Central também precisa de recorte — e não dava para depender só da RLS.
 *
 * Quando o admin usa "ACESSAR COMO" um consultor, quem conversa com o banco
 * continua sendo o admin: a RLS entrega a fila inteira e a tela do consultor
 * mostrava os leads de todos. O recorte do app é o que faz a tela contar a
 * mesma história que o crachá no topo.
 *
 * Para quem vê tudo de verdade, `snapEscopo` devolve a própria fonte — nada
 * muda para o administrador.
 */
const centralLeadsEscSnap = snapEscopo<CentralLead>(
  () => state.centralLeads,
  (l) => l.vendedorId,
);
const vendasEscSnap = snapEscopo<Venda>(vendasContabilizaveis, (v) => v.vendedorId);
const vendasAllEscSnap = snapEscopo<Venda>(() => state.vendas, (v) => v.vendedorId);
const metasEscSnap = snapEscopo<Meta>(() => state.metas, (m) => m.vendedorId);
const vendedoresEscSnap = snapEscopo<Vendedor>(() => state.vendedores, (v) => v.id);

/** Leads visíveis pelo escopo do usuário logado (admin/coordenador = todos). */
/** Central de Leads recortada por quem está olhando (respeita ACESSAR COMO). */
export function useCentralLeadsEscopo(): CentralLead[] {
  return useSyncExternalStore(subscribe, centralLeadsEscSnap, centralLeadsEscSnap);
}
export function useLeadsEscopo(): Lead[] {
  return useSyncExternalStore(subscribe, leadsEscSnap, leadsEscSnap);
}
/** Vendas contabilizáveis (exclui Canceladas) já escopadas. */
export function useVendasEscopo(): Venda[] {
  return useSyncExternalStore(subscribe, vendasEscSnap, vendasEscSnap);
}
/** TODAS as vendas (inclui Canceladas) já escopadas. */
export function useVendasAllEscopo(): Venda[] {
  return useSyncExternalStore(subscribe, vendasAllEscSnap, vendasAllEscSnap);
}
export function useMetasEscopo(): Meta[] {
  return useSyncExternalStore(subscribe, metasEscSnap, metasEscSnap);
}
export function useVendedoresEscopo(): Vendedor[] {
  return useSyncExternalStore(subscribe, vendedoresEscSnap, vendedoresEscSnap);
}
export function useMetas(): Meta[] {
  return useSyncExternalStore(subscribe, () => state.metas, () => state.metas);
}
export function useFeriados(): Feriado[] {
  return useSyncExternalStore(subscribe, () => state.feriados, () => state.feriados);
}
export function useConfigProducao(): ConfigProducao {
  return useSyncExternalStore(subscribe, () => state.configProducao, () => state.configProducao);
}
export function useDashboardConfig(): DashboardConfig {
  return useSyncExternalStore(subscribe, () => state.dashboardConfig, () => state.dashboardConfig);
}
export function usePerformanceConfig(): ConfigPerformance {
  return useSyncExternalStore(subscribe, () => state.performanceConfig, () => state.performanceConfig);
}
export function usePerformanceHistorico(): PerformanceSnapshot[] {
  return useSyncExternalStore(subscribe, () => state.performanceHistorico, () => state.performanceHistorico);
}
export function useDesafios(): Desafio[] {
  return useSyncExternalStore(subscribe, () => state.desafios, () => state.desafios);
}

/** Criar, editar, ativar/desativar e excluir desafios. O banco só deixa o administrador. */
export const desafiosApi = {
  async criar(input: Omit<Desafio, "id" | "criadoEm">): Promise<Desafio> {
    let criado: Desafio;
    if (supabaseEnabled) {
      const { data, error } = await supabaseBrowser().from("desafios").insert(desafioToDb(input)).select().single();
      if (error) throw error;
      criado = desafioFromDb(data as DbDesafio);
    } else {
      criado = { ...input, id: uid(), criadoEm: new Date().toISOString() };
    }
    state.desafios = [criado, ...state.desafios.filter((d) => d.id !== criado.id)];
    if (!supabaseEnabled) lsWrite(K_DESAFIOS, state.desafios);
    notify();
    return criado;
  },
  async atualizar(id: string, patch: Partial<Omit<Desafio, "id" | "criadoEm">>): Promise<void> {
    if (supabaseEnabled) {
      const { data, error } = await supabaseBrowser()
        .from("desafios")
        .update({ ...desafioToDb(patch), atualizado_em: new Date().toISOString() })
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("Sem permissão para alterar este desafio.");
    }
    state.desafios = state.desafios.map((d) => (d.id === id ? { ...d, ...patch } : d));
    if (!supabaseEnabled) lsWrite(K_DESAFIOS, state.desafios);
    notify();
  },
  async excluir(id: string): Promise<void> {
    if (supabaseEnabled) {
      const { data, error } = await supabaseBrowser().from("desafios").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("Sem permissão para excluir este desafio.");
    }
    state.desafios = state.desafios.filter((d) => d.id !== id);
    if (!supabaseEnabled) lsWrite(K_DESAFIOS, state.desafios);
    notify();
  },
};

export function usePerfisCliente(): PerfilCliente[] {
  return useSyncExternalStore(subscribe, () => state.perfisCliente, () => state.perfisCliente);
}

/** Histórico de perfil de um negócio, do mais recente para o mais antigo. */
export const perfilHistoricoApi = {
  async listar(negocioId: string): Promise<PerfilHistorico[]> {
    if (!supabaseEnabled) {
      return state.perfilHistoricoLocal
        .filter((h) => h.negocioId === negocioId)
        .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
    }
    const { data, error } = await supabaseBrowser()
      .from("negocio_perfil_historico")
      .select("*")
      .eq("negocio_id", negocioId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return ((data ?? []) as DbPerfilHistorico[]).map(perfilHistoricoFromDb);
  },
};

export function useMensagensProntas(): MensagemPronta[] {
  return useSyncExternalStore(
    subscribe,
    () => state.mensagensProntas,
    () => state.mensagensProntas,
  );
}
export function useTemas(): Tema[] {
  return useSyncExternalStore(subscribe, () => state.temas, () => state.temas);
}
export function useTemaAtivo(): Tema {
  return useSyncExternalStore(subscribe, () => state.temaAtivo, () => state.temaAtivo);
}
export function useSession(): SessionUser | null {
  return useSyncExternalStore(subscribe, () => state.session, () => state.session);
}
/** Sessão REAL do admin enquanto ele visualiza como consultor (null = não está). */
export function useImpersonacao(): SessionUser | null {
  return useSyncExternalStore(subscribe, () => state.sessionAdmin, () => state.sessionAdmin);
}
export function useReady(): boolean {
  return useSyncExternalStore(subscribe, () => state.ready, () => false);
}

// ============================================================
// API — "Entrar como consultor" (visualização com a visão dele)
// ============================================================

/** Lê a impersonação salva nesta aba (sessionStorage). */
function impersonaSalva(): SessionUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(K_IMPERSONA);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

/** Reaplica a impersonação depois de um F5, sem perder o vínculo com o admin. */
function restaurarImpersonacao() {
  const alvo = impersonaSalva();
  if (!alvo || !state.session) return;
  // só reaplica se quem está logado de verdade é admin (segurança em profundidade)
  if (state.session.papel !== "admin") {
    try {
      window.sessionStorage.removeItem(K_IMPERSONA);
    } catch {
      /* ignora */
    }
    return;
  }
  state.sessionAdmin = state.session;
  state.session = alvo;
}

export const impersonacaoApi = {
  /**
   * Passa a ver o sistema como o consultor. NÃO mexe na sessão do Supabase:
   * o login continua sendo o do admin — o que muda é o papel/escopo que o app
   * usa para montar as telas. A ação é validada e auditada no servidor.
   */
  async entrar(profileId: string): Promise<void> {
    const r = await fetch("/api/admin/acesso", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ acao: "impersonar", profileId }),
    });
    const json = (await r.json()) as { sessao?: SessionUser; error?: string };
    if (!r.ok || !json.sessao) throw new Error(json.error ?? "Não foi possível entrar como o consultor");

    state.sessionAdmin = state.session;
    state.session = json.sessao;
    try {
      window.sessionStorage.setItem(K_IMPERSONA, JSON.stringify(json.sessao));
    } catch {
      /* segue mesmo sem persistir */
    }
    notify();
  },

  /** Volta imediatamente para a conta de administrador. */
  async sair(): Promise<void> {
    const alvoId = state.session?.id;
    state.session = state.sessionAdmin ?? state.session;
    state.sessionAdmin = null;
    try {
      window.sessionStorage.removeItem(K_IMPERSONA);
    } catch {
      /* ignora */
    }
    notify();
    // auditoria depois de já ter voltado — a volta nunca pode depender da rede
    if (alvoId) {
      try {
        await fetch("/api/admin/acesso", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ acao: "encerrar-impersonacao", profileId: alvoId }),
        });
      } catch {
        /* ignora */
      }
    }
  },
};

// ============================================================
// API — vendedores
// ============================================================
export type EncerramentoConsultor = {
  simulado: boolean;
  acao: "excluido" | "inativado";
  nome: string;
  pipeline: number;
  central: number;
  porConsultor: { vendedorId: string; nome: string; quantos: number }[];
  mantidos: { vendas: number; metas: number; negocios: number; central: number; analises: number; performance: number };
  acessoBloqueado: number;
};

export const vendedoresApi = {
  async add(input: Omit<Vendedor, "id" | "criadoEm">) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("vendedores").insert(vendedorToDb(input)).select().single();
      if (error) throw error;
      state.vendedores = [...state.vendedores, vendedorFromDb(data as DbVendedor)];
    } else {
      const novo: Vendedor = { ...input, id: uid(), criadoEm: new Date().toISOString() };
      state.vendedores = [...state.vendedores, novo];
      lsWrite(K_VENDEDORES, state.vendedores);
    }
    notify();
    void logAudit({ acao: "criar", entidade: "vendedor", detalhes: input.nome });
  },
  async update(id: string, patch: Partial<Vendedor>) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("vendedores").update(vendedorToDb(patch)).eq("id", id).select("id");
      if (error) throw error;
      exigirGravacao(data);
    }
    state.vendedores = state.vendedores.map((v) => (v.id === id ? { ...v, ...patch } : v));
    if (!supabaseEnabled) lsWrite(K_VENDEDORES, state.vendedores);
    notify();
    void logAudit({ acao: "editar", entidade: "vendedor", entidadeId: id, detalhes: patch.nome });
  },
  /**
   * NÃO REMOVE QUEM AINDA TEM GENTE NA MÃO.
   *
   * Isto era um DELETE seco. Os leads, as vendas e os clientes do consultor
   * continuavam no banco apontando para um id que deixou de existir, e
   * desapareciam de TODA tela que agrupa por consultor — sem erro, sem aviso,
   * sem ninguém levar o crédito.
   *
   * Aconteceu de verdade: ao remover uma consultora em 10/09/2026, 8 clientes
   * da Central ficaram órfãos, 7 deles já convertidos. Só apareceram um mês
   * depois, porque alguém estranhou os números da fila.
   *
   * Agora a remoção é RECUSADA enquanto existir registro no nome dele, com a
   * lista do que falta. O admin transfere primeiro e remove depois — que é a
   * ordem certa, e a única que não perde informação.
   */
  async remove(id: string) {
    const nome = state.vendedores.find((v) => v.id === id)?.nome;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const tabelas: [string, string][] = [
        ["leads", "negócio(s) no Pipeline"],
        ["central_leads", "lead(s) na Central"],
        ["vendas", "venda(s)"],
        ["metas", "meta(s)"],
      ];
      const pendencias: string[] = [];
      for (const [tabela, rotulo] of tabelas) {
        const { count, error: cerr } = await sb
          .from(tabela)
          .select("id", { count: "exact", head: true })
          .eq("vendedor_id", id);
        // Na dúvida, não remove: falha de leitura não pode virar permissão.
        if (cerr) throw new Error(`Não consegui conferir ${tabela} antes de remover: ${cerr.message}`);
        if (count) pendencias.push(`${count} ${rotulo}`);
      }
      if (pendencias.length > 0) {
        throw new Error(
          `${nome ?? "Este consultor"} ainda tem ${pendencias.join(", ")}. ` +
            "Transfira para outro consultor antes de remover — senão esses registros ficam sem dono.",
        );
      }
      const { error } = await sb.from("vendedores").delete().eq("id", id);
      if (error) throw error;
    }
    state.vendedores = state.vendedores.filter((v) => v.id !== id);
    state.vendas = state.vendas.filter((s) => s.vendedorId !== id);
    if (!supabaseEnabled) {
      lsWrite(K_VENDEDORES, state.vendedores);
      lsWrite(K_VENDAS, state.vendas);
    }
    notify();
    void logAudit({ acao: "remover", entidade: "vendedor", entidadeId: id, detalhes: nome });
  },
  /**
   * Transfere os contatos ativos e encerra o consultor numa transação só (função
   * `encerrar_consultor`). Com `simular`, o banco executa e desfaz: é a prévia.
   * Vendas, metas e negócios encerrados nunca mudam de dono.
   */
  async encerrar(
    id: string,
    destinos: string[],
    opts: { bloquearAcesso: boolean; simular: boolean },
  ): Promise<EncerramentoConsultor> {
    if (supabaseEnabled) {
      const { data, error } = await supabaseBrowser().rpc("encerrar_consultor", {
        p_vendedor: id,
        p_destinos: destinos,
        p_bloquear_acesso: opts.bloquearAcesso,
        p_simular: opts.simular,
      });
      if (error) {
        throw new Error(
          /encerrar_consultor|schema cache/i.test(error.message)
            ? "Falta rodar o SQL de transferência no Supabase."
            : error.message,
        );
      }
      const r = data as EncerramentoConsultor & { erro?: string };
      if (r.erro) throw new Error(r.erro);
      if (!opts.simular) {
        await Promise.all([reloadVendedores(), reloadLeads(), reloadCentralLeads(), reloadRoster()]);
        notify();
        bumpSync();
      }
      return r;
    }

    // Modo demonstração: mesma regra, sobre os dados locais.
    const atual = state.vendedores.find((v) => v.id === id);
    if (!atual) throw new Error("Consultor não encontrado.");
    const abertos = state.leads.filter((l) => l.vendedorId === id && l.status !== "fechamento" && l.status !== "perdido");
    const ativos = state.centralLeads.filter((c) => c.vendedorId === id && !c.encerradoEm && !c.excluidoEm);
    const negocios = state.leads.filter((l) => l.vendedorId === id).length - abertos.length;
    const centralHist = state.centralLeads.filter((c) => c.vendedorId === id).length - ativos.length;
    const vendas = state.vendas.filter((v) => v.vendedorId === id).length;
    const metasDele = state.metas.filter((m) => m.vendedorId === id).length;
    const mantidos = { vendas, metas: metasDele, negocios, central: centralHist, analises: 0, performance: 0 };
    const acao: EncerramentoConsultor["acao"] = vendas + metasDele + negocios + centralHist > 0 ? "inativado" : "excluido";
    const total = abertos.length + ativos.length;
    if (total > 0 && destinos.length === 0 && !opts.simular) throw new Error("Escolha quem vai receber os contatos.");
    const contagem = new Map<string, number>();
    const donoDe = new Map<string, string>();
    if (destinos.length > 0) {
      [...abertos, ...ativos].forEach((c, i) => {
        const d = destinos[i % destinos.length];
        donoDe.set(c.id, d);
        contagem.set(d, (contagem.get(d) ?? 0) + 1);
      });
    }
    if (!opts.simular) {
      state.leads = state.leads.map((l) => (donoDe.has(l.id) ? { ...l, vendedorId: donoDe.get(l.id) } : l));
      state.centralLeads = state.centralLeads.map((c) => (donoDe.has(c.id) ? { ...c, vendedorId: donoDe.get(c.id) } : c));
      state.vendedores = acao === "excluido"
        ? state.vendedores.filter((v) => v.id !== id)
        : state.vendedores.map((v) => (v.id === id ? { ...v, ativo: false } : v));
      lsWrite(K_LEADS, state.leads);
      lsWrite(K_VENDEDORES, state.vendedores);
      notify();
      bumpSync();
      void logAudit({ acao: acao === "excluido" ? "remover" : "editar", entidade: "vendedor", entidadeId: id, detalhes: `${atual.nome} · ${total} contato(s) transferido(s)` });
    }
    return {
      simulado: opts.simular,
      acao,
      nome: atual.nome,
      pipeline: abertos.length,
      central: ativos.length,
      porConsultor: [...contagem].map(([vendedorId, quantos]) => ({
        vendedorId,
        quantos,
        nome: state.vendedores.find((v) => v.id === vendedorId)?.nome ?? vendedorId,
      })),
      mantidos,
      acessoBloqueado: 0,
    };
  },
};

// ============================================================
// API — vendas
// ============================================================
export const vendasApi = {
  async add(input: Omit<Venda, "id">) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("vendas").insert(vendaToDb(input)).select().single();
      if (error) throw error;
      state.vendas = [vendaFromDb(data as DbVenda), ...state.vendas];
    } else {
      const nova: Venda = { ...input, id: uid() };
      state.vendas = [nova, ...state.vendas];
      lsWrite(K_VENDAS, state.vendas);
    }
    notify();
    bumpSync(); // ranking usa a RPC ranking_dados → refetch imediato nesta máquina
    void logAudit({
      acao: "criar",
      entidade: "venda",
      detalhes: `${input.cliente} — ${input.valor}`,
    });
  },
  /** Correção administrativa. `detalhesAudit` já vem formatado da tela (com
   *  valores/datas anterior→novo e motivo) — quem/quando o logAudit carimba.
   *  NUNCA toca em criado_em (imutável). A data efetiva editada (`data`) é a
   *  que TODOS os módulos usam, então a correção reflete em tudo. */
  async update(id: string, patch: Partial<Venda>, detalhesAudit?: string) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("vendas").update(vendaToDb(patch)).eq("id", id).select("id");
      if (error) throw error;
      exigirGravacao(data);
    }
    state.vendas = state.vendas.map((s) => (s.id === id ? { ...s, ...patch } : s));
    if (!supabaseEnabled) lsWrite(K_VENDAS, state.vendas);
    notify();
    bumpSync(); // edição de venda → ranking (RPC) recalcula na hora, sem esperar o realtime
    void logAudit({
      acao: "editar",
      entidade: "venda",
      entidadeId: id,
      detalhes: detalhesAudit ?? `${patch.cliente ?? ""} — ${patch.valor ?? ""}`,
    });
  },
  async remove(id: string) {
    const v = state.vendas.find((s) => s.id === id);
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("vendas").delete().eq("id", id);
      if (error) throw error;
    }
    state.vendas = state.vendas.filter((s) => s.id !== id);
    if (!supabaseEnabled) lsWrite(K_VENDAS, state.vendas);
    notify();
    bumpSync(); // remoção de venda → ranking (RPC) recalcula na hora
    void logAudit({ acao: "remover", entidade: "venda", entidadeId: id, detalhes: v?.cliente });
  },
};

// ============================================================
// API — clientes
// ============================================================
export const clientesApi = {
  async add(input: Omit<Cliente, "id" | "criadoEm">) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("clientes").insert(clienteToDb(input)).select().single();
      if (error) throw error;
      state.clientes = [clienteFromDb(data as DbCliente), ...state.clientes];
    } else {
      const novo: Cliente = { ...input, id: uid(), criadoEm: new Date().toISOString() };
      state.clientes = [novo, ...state.clientes];
      lsWrite(K_CLIENTES, state.clientes);
    }
    notify();
    void logAudit({ acao: "criar", entidade: "cliente", detalhes: input.nome });
  },
  async update(id: string, patch: Partial<Cliente>) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("clientes").update(clienteToDb(patch)).eq("id", id).select("id");
      if (error) throw error;
      exigirGravacao(data);
    }
    state.clientes = state.clientes.map((c) => (c.id === id ? { ...c, ...patch } : c));
    if (!supabaseEnabled) lsWrite(K_CLIENTES, state.clientes);
    notify();
    void logAudit({ acao: "editar", entidade: "cliente", entidadeId: id, detalhes: patch.nome });
  },
  async remove(id: string) {
    const nome = state.clientes.find((c) => c.id === id)?.nome;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("clientes").delete().eq("id", id);
      if (error) throw error;
    }
    state.clientes = state.clientes.filter((c) => c.id !== id);
    if (!supabaseEnabled) lsWrite(K_CLIENTES, state.clientes);
    notify();
    void logAudit({ acao: "remover", entidade: "cliente", entidadeId: id, detalhes: nome });
  },
};

// ============================================================
// API — leads
// ============================================================
export const leadsApi = {
  /**
   * Reflete na tela uma mudança que o SERVIDOR já confirmou.
   *
   * Existe para quem gravou por outro caminho (a função `distribuir_leads`,
   * por exemplo) e não precisa gravar de novo — só quer o card no lugar certo
   * sem esperar o tempo real chegar. Nunca use isto antes de ter confirmação:
   * mexer na tela sem certeza foi exatamente o que escondeu a transferência
   * que falhava calada.
   */
  aplicarLocal(id: string, patch: Partial<Lead>) {
    state.leads = state.leads.map((l) => (l.id === id ? { ...l, ...patch } : l));
    notify();
  },
  /** Devolve o lead criado (o fechamento direto no cadastro precisa do id). */
  async add(input: Omit<Lead, "id" | "criadoEm">): Promise<Lead> {
    let criado: Lead;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("leads").insert(leadToDb(input)).select().single();
      if (error) throw error;
      criado = leadFromDb(data as DbLead);
      state.leads = [criado, ...state.leads];
    } else {
      criado = { ...input, id: uid(), criadoEm: new Date().toISOString() };
      state.leads = [criado, ...state.leads];
      lsWrite(K_LEADS, state.leads);
    }
    notify();
    void logAudit({ acao: "criar", entidade: "lead", detalhes: input.nome });
    return criado;
  },
  async update(id: string, patch: Partial<Lead>) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      /*
       * `.select("id")` não é enfeite: é o que transforma um fracasso mudo
       * em erro.
       *
       * Quando a regra de acesso do banco recusa a alteração, ela não devolve
       * ERRO — devolve "0 linhas alteradas". Sem pedir as linhas de volta,
       * `error` vem nulo, o código dá a gravação como certa, a tela muda o
       * card de lugar e aparece "transferido para Fulano". O negócio some da
       * vista e não chegou em ninguém: nada foi gravado.
       *
       * Era assim que uma transferência recusada parecia ter funcionado.
       */
      const { data, error } = await sb
        .from("leads")
        .update(leadToDb(patch))
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error(
          "A alteração não foi gravada. O banco recusou (permissão) ou este negócio não existe mais. Atualize a página.",
        );
      }
    }
    const mudouPerfil = patch.perfilClienteId !== undefined || patch.perfilObservacao !== undefined;
    const anterior = state.leads.find((l) => l.id === id);
    // O banco carimba quem e quando; aqui só antecipa na tela até o tempo real chegar.
    const carimbo: Partial<Lead> = mudouPerfil
      ? { perfilDefinidoPor: state.session?.id, perfilDefinidoEm: new Date().toISOString() }
      : {};
    state.leads = state.leads.map((l) => (l.id === id ? { ...l, ...patch, ...carimbo } : l));
    if (!supabaseEnabled) {
      lsWrite(K_LEADS, state.leads);
      if (mudouPerfil) {
        state.perfilHistoricoLocal = [
          {
            id: uid(),
            negocioId: id,
            perfilAnterior: anterior?.perfilClienteId,
            perfilNovo: patch.perfilClienteId ?? anterior?.perfilClienteId,
            observacao: patch.perfilObservacao ?? anterior?.perfilObservacao,
            usuarioId: state.session?.id,
            usuarioNome: state.session?.nome,
            criadoEm: new Date().toISOString(),
          },
          ...state.perfilHistoricoLocal,
        ];
      }
    }
    notify();
    const detalhes = patch.status ? `status → ${patch.status}` : mudouPerfil ? "perfil do cliente" : patch.nome;
    void logAudit({ acao: "editar", entidade: "lead", entidadeId: id, detalhes });
  },
  async remove(id: string) {
    const nome = state.leads.find((l) => l.id === id)?.nome;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("leads").delete().eq("id", id);
      if (error) throw error;
    }
    state.leads = state.leads.filter((l) => l.id !== id);
    if (!supabaseEnabled) lsWrite(K_LEADS, state.leads);
    notify();
    void logAudit({ acao: "remover", entidade: "lead", entidadeId: id, detalhes: nome });
  },
};

// ============================================================
// API — Etapa "Não responde": tentativas + biblioteca de mensagens
// Módulo ADITIVO. Não altera leadsApi, nem o funil, nem o "Perdido".
// Os contadores do lead (tentativas / última tentativa) são mantidos pelo
// GATILHO do banco a cada tentativa registrada — o app só insere a linha.
// ============================================================
export const tentativasApi = {
  /** Histórico completo de tentativas de um lead (mais recente primeiro). */
  async listar(leadId: string): Promise<Tentativa[]> {
    if (!supabaseEnabled) {
      return lsRead<Tentativa[]>(`${K_TENTATIVAS}:${leadId}`, []);
    }
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from("lead_tentativas")
      .select("*")
      .eq("lead_id", leadId)
      .order("criado_em", { ascending: false });
    if (error) throw error;
    return (data as DbTentativa[]).map(tentativaFromDb);
  },

  /** Registra uma tentativa (manual ou disparada pelo envio no WhatsApp). */
  async registrar(
    lead: Lead,
    input: {
      canal: Tentativa["canal"];
      acao: string;
      resultado?: Tentativa["resultado"];
      observacao?: string;
      mensagemId?: string;
      mensagemTitulo?: string;
      categoria?: string;
      automatica?: boolean;
    },
  ): Promise<Tentativa> {
    const base = {
      leadId: lead.id,
      vendedorId: lead.vendedorId,
      usuarioEmail: state.session?.email,
      canal: input.canal,
      acao: input.acao,
      resultado: input.resultado ?? "sem_resposta",
      observacao: input.observacao,
      mensagemId: input.mensagemId,
      mensagemTitulo: input.mensagemTitulo,
      categoria: input.categoria,
      automatica: input.automatica ?? false,
    } satisfies Omit<Tentativa, "id" | "criadoEm">;

    let criada: Tentativa;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb
        .from("lead_tentativas")
        .insert(tentativaToDb(base))
        .select()
        .single();
      if (error) throw error;
      criada = tentativaFromDb(data as DbTentativa);
    } else {
      criada = { ...base, id: uid(), criadoEm: new Date().toISOString() };
      const chave = `${K_TENTATIVAS}:${lead.id}`;
      lsWrite(chave, [criada, ...lsRead<Tentativa[]>(chave, [])]);
    }

    // espelha os contadores no lead que já está em memória, para o card
    // atualizar na hora (o banco já gravou pelo gatilho).
    state.leads = state.leads.map((l) =>
      l.id === lead.id
        ? {
            ...l,
            tentativas: (l.tentativas ?? 0) + 1,
            ultimaTentativaEm: criada.criadoEm,
            ultimaTentativaAcao: criada.acao,
          }
        : l,
    );
    if (!supabaseEnabled) lsWrite(K_LEADS, state.leads);
    notify();

    void logAudit({
      acao: "tentativa",
      entidade: "lead",
      entidadeId: lead.id,
      detalhes: `Recuperação: "${lead.nome}" · ${input.acao}`,
    });
    return criada;
  },
};

export const mensagensProntasApi = {
  async add(input: Omit<MensagemPronta, "id">): Promise<MensagemPronta> {
    let criada: MensagemPronta;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb
        .from("mensagens_prontas")
        .insert(mensagemToDb(input))
        .select()
        .single();
      if (error) throw error;
      criada = mensagemFromDb(data as DbMensagemPronta);
    } else {
      criada = { ...input, id: uid() };
    }
    state.mensagensProntas = [...state.mensagensProntas, criada];
    if (!supabaseEnabled) lsWrite(K_MENSAGENS, state.mensagensProntas);
    notify();
    void logAudit({ acao: "criar", entidade: "mensagem_pronta", detalhes: input.titulo });
    return criada;
  },

  async update(id: string, patch: Partial<MensagemPronta>) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb
        .from("mensagens_prontas")
        .update({ ...mensagemToDb(patch), atualizado_em: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    }
    state.mensagensProntas = state.mensagensProntas.map((m) =>
      m.id === id ? { ...m, ...patch } : m,
    );
    if (!supabaseEnabled) lsWrite(K_MENSAGENS, state.mensagensProntas);
    notify();
    void logAudit({
      acao: "editar",
      entidade: "mensagem_pronta",
      entidadeId: id,
      detalhes: patch.ativo === undefined ? patch.titulo : patch.ativo ? "ativada" : "desativada",
    });
  },

  async remove(id: string) {
    const titulo = state.mensagensProntas.find((m) => m.id === id)?.titulo;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("mensagens_prontas").delete().eq("id", id);
      if (error) throw error;
    }
    state.mensagensProntas = state.mensagensProntas.filter((m) => m.id !== id);
    if (!supabaseEnabled) lsWrite(K_MENSAGENS, state.mensagensProntas);
    notify();
    void logAudit({ acao: "remover", entidade: "mensagem_pronta", entidadeId: id, detalhes: titulo });
  },
};

// ============================================================
// API — Central de Recuperação de Leads (redistribuição de perdidos)
// Não altera nada do funil existente; só age nos campos aditivos do lead.
// ============================================================
export const recuperacaoApi = {
  /** Transfere leads perdidos para um novo consultor, reiniciando cada um na
   *  etapa escolhida pelo gestor. Preserva o histórico (audit_log) e marca
   *  `emRecuperacao`. Quando o lead fechar, a venda já sai no nome do NOVO
   *  responsável (registrarVendaDoFechamento usa o vendedorId atual do lead). */
  async transferir(
    leadIds: string[],
    opts: { novoVendedorId: string; etapa: LeadStatus; motivo: string },
  ) {
    const novo = state.vendedores.find((v) => v.id === opts.novoVendedorId);
    const patch: Partial<Lead> = {
      vendedorId: opts.novoVendedorId,
      status: opts.etapa,
      emRecuperacao: true,
    };
    for (const id of leadIds) {
      const lead = state.leads.find((l) => l.id === id);
      if (!lead) continue;
      const anterior = state.vendedores.find((v) => v.id === lead.vendedorId);
      if (supabaseEnabled) {
        const sb = supabaseBrowser();
        const { error } = await sb.from("leads").update(leadToDb(patch)).eq("id", id);
        if (error) throw error;
      }
      state.leads = state.leads.map((l) => (l.id === id ? { ...l, ...patch } : l));
      void logAudit({
        acao: "transferir",
        entidade: "lead",
        entidadeId: id,
        detalhes:
          `Recuperação: "${lead.nome}" · de ${anterior?.nome ?? "sem consultor"} → ` +
          `${novo?.nome ?? "?"} · início em "${LEAD_STATUS_INFO[opts.etapa].label}"` +
          (opts.motivo ? ` · motivo: ${opts.motivo}` : ""),
      });
    }
    if (!supabaseEnabled) lsWrite(K_LEADS, state.leads);
    notify();
    bumpSync(); // responsável mudou → ranking/indicadores refazem na hora
  },

  /** Define (ou limpa, com null) o Nível de Recuperação. Manual — gestor. */
  async definirNivel(id: string, nivel: NivelRecuperacao | null) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("leads").update({ nivel_recuperacao: nivel }).eq("id", id);
      if (error) throw error;
    }
    state.leads = state.leads.map((l) =>
      l.id === id ? { ...l, nivelRecuperacao: nivel ?? undefined } : l,
    );
    if (!supabaseEnabled) lsWrite(K_LEADS, state.leads);
    notify();
    void logAudit({
      acao: "editar",
      entidade: "lead",
      entidadeId: id,
      detalhes: `nível de recuperação → ${nivel ? NIVEL_RECUPERACAO_INFO[nivel].label : "—"}`,
    });
  },

  /** Registra/edita o motivo da perda de um lead. */
  async definirMotivo(id: string, motivo: string) {
    const val = motivo.trim();
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("leads").update({ motivo_perda: val || null }).eq("id", id);
      if (error) throw error;
    }
    state.leads = state.leads.map((l) =>
      l.id === id ? { ...l, motivoPerda: val || undefined } : l,
    );
    if (!supabaseEnabled) lsWrite(K_LEADS, state.leads);
    notify();
  },

  /** Remove leads da Central de Recuperação (banco) SEM excluir do CRM: apenas
   *  carimba `recuperacao_removido_em`. O lead e todo o histórico ficam intactos
   *  (segue na coluna Perdidos do funil). Registra "Removido da Central de
   *  Recuperação." no histórico de cada cliente (autor + data/hora). */
  async limpar(leadIds: string[]) {
    if (leadIds.length === 0) return;
    const agora = new Date().toISOString();
    const email = state.session?.email;
    const DETALHE = "Removido da Central de Recuperação.";
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb
        .from("leads")
        .update({ recuperacao_removido_em: agora })
        .in("id", leadIds);
      if (error) throw error;
      // Histórico por cliente (insert em lote — não bloqueia a limpeza se falhar).
      try {
        const rows = leadIds.map((id) =>
          auditToDb({ acao: "editar", entidade: "lead", entidadeId: id, usuarioEmail: email, detalhes: DETALHE }),
        );
        const { data } = await sb.from("audit_log").insert(rows).select();
        if (data) state.audit = [...(data as DbAuditLog[]).map(auditFromDb), ...state.audit].slice(0, 500);
      } catch {
        /* falha de log não desfaz a limpeza */
      }
    } else {
      const novos: AuditLog[] = leadIds.map((id) => ({
        id: uid(),
        acao: "editar",
        entidade: "lead",
        entidadeId: id,
        usuarioEmail: email,
        detalhes: DETALHE,
        criadoEm: agora,
      }));
      state.audit = [...novos, ...state.audit].slice(0, 500);
      lsWrite(K_AUDIT, state.audit);
    }
    const alvo = new Set(leadIds);
    state.leads = state.leads.map((l) => (alvo.has(l.id) ? { ...l, recuperacaoRemovidoEm: agora } : l));
    if (!supabaseEnabled) lsWrite(K_LEADS, state.leads);
    notify();
    bumpSync();
  },
};

// ============================================================
// API — Central de Leads (intake/distribuição → promove pro Pipeline)
// ============================================================
export const centralLeadsApi = {
  /** Cadastro manual de 1 lead cru. */
  async add(input: {
    nome: string;
    telefone?: string;
    produto?: string;
    origem?: string;
    observacoes?: string;
    prioridade?: Prioridade;
    vendedorId?: string;
  }): Promise<CentralLead> {
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from("central_leads")
      .insert(
        centralLeadToDb({
          ...input,
          prioridade: input.prioridade ?? "normal",
          status: input.vendedorId ? "aguardando" : "novo",
          distribuidoEm: input.vendedorId ? new Date().toISOString() : undefined,
          distribuidoPor: input.vendedorId ? state.session?.id : undefined,
        }),
      )
      .select()
      .single();
    if (error) throw error;
    const cl = centralLeadFromDb(data as DbCentralLead);
    state.centralLeads = [cl, ...state.centralLeads];
    notify();
    void logEventoCentral(cl.id, { tipo: "criado", detalhe: input.nome });
    return cl;
  },

  /** Importação em lote (Excel/CSV/colar). Entra como NOVO. */
  async importar(
    rows: Array<{ nome: string; telefone?: string; produto?: string; origem?: string; prioridade?: Prioridade }>,
  ): Promise<number> {
    const validos = rows.filter((r) => (r.nome ?? "").trim());
    if (validos.length === 0) return 0;
    const sb = supabaseBrowser();
    const payload = validos.map((r) =>
      centralLeadToDb({
        nome: r.nome.trim(),
        telefone: r.telefone,
        produto: r.produto,
        origem: r.origem || "Importação",
        prioridade: r.prioridade ?? "normal",
        status: "novo",
      }),
    );
    const { data, error } = await sb.from("central_leads").insert(payload).select();
    if (error) throw error;
    const novos = (data as DbCentralLead[]).map(centralLeadFromDb);
    state.centralLeads = [...novos, ...state.centralLeads];
    notify();
    await sb.from("central_leads_eventos").insert(
      novos.map((cl) => ({
        central_lead_id: cl.id,
        tipo: "criado",
        detalhe: "Importação",
        autor_nome: state.session?.nome ?? null,
      })),
    );
    void logAudit({ acao: "importar", entidade: "central_lead", detalhes: `${novos.length} leads` });
    return novos.length;
  },

  /** Distribui leads a um consultor (só admin no app). Registra e notifica. */
  /**
   * PRIMEIRA verificação: antes de mostrar o botão de confirmar.
   *
   * Roda sobre o que está na tela, então é instantânea e serve para explicar ao
   * administrador o que vai e o que não vai. A segunda verificação, a que
   * realmente impede, está dentro de `distribuir` — esta aqui é a que informa.
   */
  verificarDistribuicao(centralLeadIds: string[], vendedorId: string): VerificacaoDistribuicao {
    const selecionados = centralLeadIds
      .map((id) => state.centralLeads.find((c) => c.id === id))
      .filter((l): l is CentralLead => !!l);
    return conferirDistribuicao(
      selecionados,
      state.centralLeads.filter(leadAtivo),
      vendedorId,
      (id) => state.vendedores.find((v) => v.id === id)?.nome ?? "outro consultor",
    );
  },

  async distribuir(centralLeadIds: string[], vendedorId: string): Promise<{ enviados: number; perdidos: number }> {
    if (centralLeadIds.length === 0 || !vendedorId) return { enviados: 0, perdidos: 0 };
    const agora = new Date().toISOString();
    let idsQueForam = centralLeadIds;

    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      /*
       * SEGUNDA verificação — e é esta que impede de verdade.
       *
       * A condição vai junto do UPDATE: só grava se o lead AINDA estiver sem
       * dono (ou já for do mesmo destino). Se outro administrador distribuiu
       * enquanto esta tela estava aberta, a linha não casa e simplesmente não
       * é atualizada — em vez de sobrescrever o trabalho do outro.
       *
       * `select()` devolve o que realmente mudou; a diferença é o que a corrida
       * levou, e é isso que a tela informa.
       */
      const { data, error } = await sb
        .from("central_leads")
        .update(
          centralLeadToDb({
            vendedorId,
            distribuidoPor: state.session?.id,
            status: "aguardando",
            distribuidoEm: agora,
          }),
        )
        .in("id", centralLeadIds)
        .or(`vendedor_id.is.null,vendedor_id.eq.${vendedorId}`)
        .select("id");
      if (error) throw error;
      idsQueForam = ((data ?? []) as { id: string }[]).map((r) => r.id);
    }

    const perdidos = centralLeadIds.length - idsQueForam.length;
    if (idsQueForam.length === 0) return { enviados: 0, perdidos };

    state.centralLeads = state.centralLeads.map((c) =>
      idsQueForam.includes(c.id)
        ? { ...c, vendedorId, distribuidoPor: state.session?.id, status: "aguardando" as const, distribuidoEm: agora }
        : c,
    );
    notify();
    const nomeVend = state.vendedores.find((v) => v.id === vendedorId)?.nome ?? "consultor";
    for (const id of idsQueForam) void logEventoCentral(id, { tipo: "distribuido", detalhe: `→ ${nomeVend}` });
    const prof = state.roster.find((p) => p.vendedorRef === vendedorId);
    void notificarUsuario(prof?.id, {
      tipo: "central_distribuicao",
      ...avisoDeLead(state.centralLeads.filter((c) => idsQueForam.includes(c.id))),
      link: "/central",
    });
    void logAudit({ acao: "distribuir", entidade: "central_lead", detalhes: `${idsQueForam.length} → ${nomeVend}` });
    return { enviados: idsQueForam.length, perdidos };
  },

  /**
   * Troca o consultor responsável por um lead JÁ distribuído.
   *
   * Muda SÓ o responsável: mesmo lead, mesmo cadastro, mesmo status. Como
   * `vendedor_id` é um campo único, não existe instante em que dois consultores
   * fiquem com o mesmo lead — sai de um e entra no outro na mesma escrita.
   *
   * O histórico não se perde: o evento guarda quem era, quem passou a ser e o
   * motivo, e a ficha do lead já sabe exibir "campo: antes → depois".
   *
   * `distribuidoEm` passa a marcar quando o RESPONSÁVEL ATUAL recebeu — senão o
   * card diria que o Edvan recebeu num horário em que o lead ainda era da Ana.
   * O horário do primeiro envio continua no histórico.
   */
  async redistribuir(id: string, novoVendedorId: string, motivo?: string): Promise<void> {
    const cl = state.centralLeads.find((c) => c.id === id);
    if (!cl || !novoVendedorId || cl.vendedorId === novoVendedorId) return;

    const anterior = state.vendedores.find((v) => v.id === cl.vendedorId)?.nome ?? "sem consultor";
    const nomeNovo = state.vendedores.find((v) => v.id === novoVendedorId)?.nome ?? "consultor";
    const agora = new Date().toISOString();

    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb
        .from("central_leads")
        .update(
          centralLeadToDb({
            vendedorId: novoVendedorId,
            distribuidoPor: state.session?.id,
            distribuidoEm: agora,
          }),
        )
        .eq("id", id)
        .select("id");
      if (error) throw error;
      exigirGravacao(data);
    }

    state.centralLeads = state.centralLeads.map((c) =>
      c.id === id
        ? { ...c, vendedorId: novoVendedorId, distribuidoPor: state.session?.id, distribuidoEm: agora }
        : c,
    );
    notify();

    void logEventoCentral(id, {
      tipo: "redistribuido",
      campo: "Consultor",
      valorAnterior: anterior,
      valorNovo: nomeNovo,
      detalhe: motivo?.trim() || undefined,
    });
    const prof = state.roster.find((p) => p.vendedorRef === novoVendedorId);
    const av = avisoDeLead([cl]);
    void notificarUsuario(prof?.id, {
      tipo: "central_distribuicao",
      titulo: "🔁 LEAD REDISTRIBUÍDO PARA VOCÊ",
      mensagem: av.mensagem,
      link: "/central",
    });
    void logAudit({
      acao: "redistribuir",
      entidade: "central_lead",
      detalhes: `${cl.nome}: ${anterior} → ${nomeNovo}${motivo ? ` (${motivo})` : ""}`,
    });
  },

  /** Consultor iniciou o atendimento (botão LIGAR — não faz a ligação). */
  async iniciarLigacao(id: string): Promise<void> {
    await patchCentral(id, { status: "em_atendimento", ligacaoIniciadaEm: new Date().toISOString() });
    void logEventoCentral(id, { tipo: "ligar", detalhe: "Iniciou atendimento" });
  },

  /** ATENDEU → cria o negócio no Pipeline na ETAPA escolhida pelo consultor
   *  (nunca fixa) e encerra na Central (sai da fila na hora). A etapa vem do
   *  modal, que lê STATUS_ORDER — a decisão da etapa é exclusiva do consultor. */
  async atendeu(id: string, observacoes: string, etapa: LeadStatus): Promise<void> {
    const cl = state.centralLeads.find((c) => c.id === id);
    if (!cl) return;
    const agora = new Date().toISOString();
    const histBase = cl.observacoes ? cl.observacoes + "\n" : "";
    const obs = observacoes.trim() ? `Atendimento: ${observacoes.trim()}` : "Enviado ao Pipeline pela Central de Leads";
    // 1) cria o negócio no Pipeline na etapa escolhida, no nome do consultor
    const lead = await leadsApi.add({
      nome: cl.nome,
      email: "",
      telefone: cl.telefone ?? "",
      valorEstimado: 0,
      status: etapa,
      tipo: produtoParaTipo(cl.produto),
      vendedorId: cl.vendedorId,
      origem: cl.origem ?? "Central de Leads",
      observacao: `${histBase}${obs}`,
    });
    // 2) encerra o registro na Central (convertido)
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb
        .from("central_leads")
        .update(
          centralLeadToDb({
            status: "convertido",
            atendidoEm: cl.atendidoEm ?? agora,
            convertidoEm: agora,
            encerradoEm: agora,
            leadId: lead.id,
            observacoes: `${histBase}${obs}`,
          }),
        )
        .eq("id", id);
      if (error) throw error;
    }
    // 3) sai da fila da Central NA HORA (encerrado não fica na fila ativa)
    state.centralLeads = state.centralLeads.filter((c) => c.id !== id);
    notify();
    void logEventoCentral(id, { tipo: "atendeu", detalhe: observacoes.trim() || undefined });
    void logEventoCentral(id, {
      tipo: "convertido",
      campo: "etapa",
      valorNovo: etapa,
      detalhe: `Enviado para "${LEAD_STATUS_INFO[etapa].label}"`,
    });
  },

  /** NÃO ATENDEU (segue na Central; depois "mensagem enviada"). */
  async naoAtendeu(id: string, observacoes: string): Promise<void> {
    const cl = state.centralLeads.find((c) => c.id === id);
    const nova =
      (cl?.observacoes ? cl.observacoes + "\n" : "") +
      (observacoes.trim() ? `Não atendeu: ${observacoes.trim()}` : "Não atendeu");
    await patchCentral(id, { status: "nao_atendeu", observacoes: nova });
    void logEventoCentral(id, { tipo: "nao_atendeu", detalhe: observacoes.trim() || undefined });
  },

  /** Mensagem enviada no WhatsApp → aguardando resposta. */
  async mensagemEnviada(id: string): Promise<void> {
    await patchCentral(id, { status: "aguardando_resposta", mensagemEnviadaEm: new Date().toISOString() });
    void logEventoCentral(id, { tipo: "mensagem", detalhe: "Mensagem enviada no WhatsApp" });
  },

  /** PERDIDO (não vai pro Pipeline) — com motivo. */
  async perder(id: string, motivo: string): Promise<void> {
    await patchCentral(id, { status: "perdido", motivoPerda: motivo, encerradoEm: new Date().toISOString() });
    void logEventoCentral(id, { tipo: "perdido", campo: "motivo_perda", valorNovo: motivo, detalhe: motivo });
  },

  /** Muda a prioridade (auditado). */
  async mudarPrioridade(id: string, prioridade: Prioridade): Promise<void> {
    const antes = state.centralLeads.find((c) => c.id === id)?.prioridade;
    await patchCentral(id, { prioridade });
    void logEventoCentral(id, { tipo: "prioridade", campo: "prioridade", valorAnterior: antes, valorNovo: prioridade });
  },

  /** Adiciona uma observação (auditada). */
  async addObservacao(id: string, texto: string): Promise<void> {
    const t = texto.trim();
    if (!t) return;
    const cl = state.centralLeads.find((c) => c.id === id);
    const nova = (cl?.observacoes ? cl.observacoes + "\n" : "") + t;
    await patchCentral(id, { observacoes: nova });
    void logEventoCentral(id, { tipo: "observacao", detalhe: t });
  },

  /**
   * Quantas mensagens do cliente cada lead tem — para o card mostrar "3 mensagens".
   *
   * UMA consulta para a lista inteira, e so os ids visiveis. Contar por lead
   * seria uma consulta por card. Le so a coluna do vinculo: nao traz texto de
   * mensagem para a listagem.
   */
  async contagemMensagens(ids: string[]): Promise<Record<string, number>> {
    if (!supabaseEnabled || ids.length === 0) return {};
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from("central_leads_eventos")
      .select("central_lead_id")
      .in("central_lead_id", ids)
      .in("campo", ["wamid", "leadgen"]);
    if (error || !data) return {};
    const conta: Record<string, number> = {};
    for (const r of data as { central_lead_id: string }[]) {
      conta[r.central_lead_id] = (conta[r.central_lead_id] ?? 0) + 1;
    }
    return conta;
  },

  /** Timeline completa de um lead (lida sob demanda). */
  async historico(centralLeadId: string): Promise<CentralLeadEvento[]> {
    if (!supabaseEnabled) return [];
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from("central_leads_eventos")
      .select("*")
      .eq("central_lead_id", centralLeadId)
      .order("criado_em", { ascending: true });
    if (error || !data) return [];
    return (data as DbCentralLeadEvento[]).map(centralEventoFromDb);
  },

  /** Métricas do painel do gestor (RPC — agrega no banco, por período). */
  async dashboard(from: string, to: string): Promise<CentralDashboard | null> {
    if (!supabaseEnabled) return null;
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("central_dashboard", { p_from: from, p_to: to });
    if (error) return null;
    return data as CentralDashboard;
  },

  /** Ranking de produtividade por consultor (RPC), por período. */
  async ranking(from: string, to: string): Promise<CentralRankingRow[]> {
    if (!supabaseEnabled) return [];
    const sb = supabaseBrowser();
    const { data, error } = await sb.rpc("central_ranking", { p_from: from, p_to: to });
    if (error || !data) return [];
    return data as CentralRankingRow[];
  },

  /**
   * Leads de um PERÍODO — inclusive os já encerrados (convertidos/perdidos),
   * que não ficam na fila do dia a dia. É o que permite consultar meses
   * passados sem mexer no carregamento normal da Central.
   *
   * O escopo por consultor continua valendo: quem filtra é a RLS do banco.
   */
  async doPeriodo(fromISO: string, toISO: string): Promise<CentralLead[]> {
    if (!supabaseEnabled) {
      return state.centralLeads.filter(
        (l) => l.recebidoEm >= fromISO && l.recebidoEm < toISO && !l.excluidoEm,
      );
    }
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from("central_leads")
      .select("*")
      .gte("recebido_em", fromISO)
      .lt("recebido_em", toISO)
      .is("excluido_em", null)
      .order("recebido_em", { ascending: false })
      .limit(2000);
    if (error || !data) return [];
    return (data as DbCentralLead[]).map(centralLeadFromDb);
  },

  /**
   * Exclusão LÓGICA (ou restauração). Passa pelo servidor porque só lá dá para
   * garantir que quem executou é administrador — esconder o botão não garante.
   * O lead continua no banco, com a timeline registrando quem removeu.
   */
  async excluir(ids: string[], opts?: { motivo?: string; restaurar?: boolean }): Promise<number> {
    const r = await fetch("/api/central-leads/excluir", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids, motivo: opts?.motivo, restaurar: opts?.restaurar }),
    });
    const json = (await r.json()) as { afetados?: number; error?: string };
    if (!r.ok) throw new Error(json.error ?? "Não consegui excluir.");

    // some da fila na hora, sem esperar o próximo carregamento
    if (!opts?.restaurar) {
      state.centralLeads = state.centralLeads.filter((l) => !ids.includes(l.id));
      notify();
    } else {
      await reloadCentralLeads();
    }
    void logAudit({
      acao: opts?.restaurar ? "restaurar" : "remover",
      entidade: "central_lead",
      detalhes: `${json.afetados ?? ids.length} lead(s) da Central`,
    });
    return json.afetados ?? 0;
  },
};

/** Notificações internas (badges / central de avisos). */
export const notificacoesApi = {
  async marcarLida(id: string): Promise<void> {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      await sb.from("notificacoes").update({ lida: true, lida_em: new Date().toISOString() }).eq("id", id);
    }
    state.notificacoes = state.notificacoes.map((n) => (n.id === id ? { ...n, lida: true } : n));
    notify();
  },
  async marcarTodasLidas(): Promise<void> {
    const ids = state.notificacoes.filter((n) => !n.lida).map((n) => n.id);
    if (ids.length === 0) return;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      await sb.from("notificacoes").update({ lida: true, lida_em: new Date().toISOString() }).in("id", ids);
    }
    state.notificacoes = state.notificacoes.map((n) => ({ ...n, lida: true }));
    notify();
  },
};

// ============================================================
// API — metas
// ============================================================
export const metasApi = {
  async upsert(vendedorId: string, anoMes: string, valor: number) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb
        .from("metas")
        .upsert(metaToDb({ vendedorId, anoMes, valor }), {
          onConflict: "vendedor_id,ano_mes",
        })
        .select()
        .single();
      if (error) throw error;
      const nova = metaFromDb(data as DbMeta);
      const idx = state.metas.findIndex(
        (m) => m.vendedorId === vendedorId && m.anoMes === anoMes,
      );
      if (idx >= 0) state.metas = state.metas.map((m, i) => (i === idx ? nova : m));
      else state.metas = [nova, ...state.metas];
    } else {
      const idx = state.metas.findIndex(
        (m) => m.vendedorId === vendedorId && m.anoMes === anoMes,
      );
      if (idx >= 0) {
        state.metas = state.metas.map((m, i) =>
          i === idx ? { ...m, valor } : m,
        );
      } else {
        state.metas = [
          {
            id: uid(),
            vendedorId,
            anoMes,
            valor,
            criadoEm: new Date().toISOString(),
          },
          ...state.metas,
        ];
      }
      lsWrite(K_METAS, state.metas);
    }
    notify();
    bumpSync(); // meta afeta a % do ranking (RPC) → recalcula na hora
    void logAudit({
      acao: "editar",
      entidade: "meta",
      entidadeId: vendedorId,
      detalhes: `${anoMes} → ${valor}`,
    });
  },
  async remove(vendedorId: string, anoMes: string) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb
        .from("metas")
        .delete()
        .eq("vendedor_id", vendedorId)
        .eq("ano_mes", anoMes);
      if (error) throw error;
    }
    state.metas = state.metas.filter(
      (m) => !(m.vendedorId === vendedorId && m.anoMes === anoMes),
    );
    if (!supabaseEnabled) lsWrite(K_METAS, state.metas);
    notify();
    bumpSync(); // meta removida → ranking (RPC) recalcula na hora
  },
};

// ============================================================
// API — feriados (regra de fechamento)
// ============================================================
export const feriadosApi = {
  async add(input: { data: string; descricao?: string }) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("feriados").insert(feriadoToDb(input)).select().single();
      if (error) throw error;
      state.feriados = [...state.feriados, feriadoFromDb(data as DbFeriado)].sort((a, b) =>
        a.data.localeCompare(b.data),
      );
    } else {
      const novo: Feriado = {
        id: uid(),
        data: input.data,
        descricao: input.descricao,
        criadoEm: new Date().toISOString(),
      };
      state.feriados = [...state.feriados, novo].sort((a, b) => a.data.localeCompare(b.data));
      lsWrite(K_FERIADOS, state.feriados);
    }
    notify();
    void logAudit({
      acao: "criar",
      entidade: "feriado",
      detalhes: `${input.data}${input.descricao ? ` — ${input.descricao}` : ""}`,
    });
  },
  async remove(id: string) {
    const f = state.feriados.find((x) => x.id === id);
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("feriados").delete().eq("id", id);
      if (error) throw error;
    }
    state.feriados = state.feriados.filter((x) => x.id !== id);
    if (!supabaseEnabled) lsWrite(K_FERIADOS, state.feriados);
    notify();
    void logAudit({ acao: "remover", entidade: "feriado", entidadeId: id, detalhes: f?.data });
  },
};

// ============================================================
// API — config de produção (1 linha por org)
// ============================================================
export const configProducaoApi = {
  async save(cfg: ConfigProducao) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      // Existe linha? Atualiza. Senão, insere (org_id preenchido pelo default da tabela).
      const { data: existing } = await sb.from("config_producao").select("org_id").maybeSingle();
      if (existing) {
        const { error } = await sb
          .from("config_producao")
          .update({ ...configProducaoToDb(cfg), atualizado_em: new Date().toISOString() })
          .eq("org_id", (existing as { org_id: string }).org_id);
        if (error) throw error;
      } else {
        const { error } = await sb.from("config_producao").insert(configProducaoToDb(cfg));
        if (error) throw error;
      }
      state.configProducao = cfg;
    } else {
      state.configProducao = cfg;
      lsWrite(K_CONFIG_PROD, cfg);
    }
    notify();
    void logAudit({
      acao: "editar",
      entidade: "config_producao",
      detalhes: `dia ${cfg.diaBase} · início ${cfg.dataInicioRegra}`,
    });
  },
};

// ============================================================
// API — config do Painel do Dashboard (1 linha por org, admin)
// ============================================================
export const dashboardConfigApi = {
  async save(cfg: DashboardConfig) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data: existing } = await sb.from("dashboard_config").select("org_id").maybeSingle();
      if (existing) {
        const { error } = await sb
          .from("dashboard_config")
          .update({ ...dashboardConfigToDb(cfg), atualizado_em: new Date().toISOString() })
          .eq("org_id", (existing as { org_id: string }).org_id);
        if (error) throw error;
      } else {
        const { error } = await sb.from("dashboard_config").insert(dashboardConfigToDb(cfg));
        if (error) throw error;
      }
    }
    state.dashboardConfig = cfg;
    notify();
    bumpSync();
    void logAudit({ acao: "editar", entidade: "dashboard_config", detalhes: "Painel do Dashboard" });
  },
};

// ============================================================
// API — config de performance (1 linha por org)
// ============================================================
export const performanceConfigApi = {
  async save(cfg: ConfigPerformance) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data: existing } = await sb.from("performance_config").select("org_id").maybeSingle();
      if (existing) {
        const { error } = await sb
          .from("performance_config")
          .update({ ...performanceConfigToDb(cfg), atualizado_em: new Date().toISOString() })
          .eq("org_id", (existing as { org_id: string }).org_id);
        if (error) throw error;
      } else {
        const { error } = await sb.from("performance_config").insert(performanceConfigToDb(cfg));
        if (error) throw error;
      }
      state.performanceConfig = cfg;
    } else {
      state.performanceConfig = cfg;
      lsWrite(K_PERF_CONFIG, cfg);
    }
    notify();
    void logAudit({ acao: "editar", entidade: "performance_config", detalhes: "pesos/metas" });
  },
};

// ============================================================
// API — histórico de performance (snapshot por vendedor/ciclo)
// ============================================================
/**
 * Toda a movimentação de leads desde `inicio`. O store guarda só os 500 eventos
 * mais recentes, o que deixava o índice de performance abaixo do real.
 */
export async function carregarAuditDeLeads(inicio: Date): Promise<AuditLog[]> {
  if (!supabaseEnabled) return state.audit;
  const sb = supabaseBrowser();
  const { data, error } = await buscarTodas<DbAuditLog>((de, ate) =>
    sb
      .from("audit_log")
      .select("id,acao,entidade,entidade_id,usuario_email,detalhes,criado_em")
      .eq("entidade", "lead")
      .gte("criado_em", inicio.toISOString())
      .order("criado_em", { ascending: false })
      .order("id")
      .range(de, ate),
  );
  if (error || !data) throw new Error("Não consegui carregar a movimentação do ciclo.");
  return data.map(auditFromDb);
}

export const performanceHistoricoApi = {
  async upsert(snap: Omit<PerformanceSnapshot, "id" | "criadoEm">) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb
        .from("performance_historico")
        .upsert(performanceSnapToDb(snap), { onConflict: "org_id,vendedor_id,ciclo" })
        .select()
        .single();
      if (error) throw error;
      const novo = performanceSnapFromDb(data as DbPerformanceHistorico);
      const idx = state.performanceHistorico.findIndex(
        (h) => h.vendedorId === snap.vendedorId && h.ciclo === snap.ciclo,
      );
      if (idx >= 0) state.performanceHistorico = state.performanceHistorico.map((h, i) => (i === idx ? novo : h));
      else state.performanceHistorico = [novo, ...state.performanceHistorico];
    } else {
      const idx = state.performanceHistorico.findIndex(
        (h) => h.vendedorId === snap.vendedorId && h.ciclo === snap.ciclo,
      );
      const existenteId = idx >= 0 ? state.performanceHistorico[idx].id : uid();
      const novo: PerformanceSnapshot = { ...snap, id: existenteId, criadoEm: new Date().toISOString() };
      if (idx >= 0) state.performanceHistorico = state.performanceHistorico.map((h, i) => (i === idx ? novo : h));
      else state.performanceHistorico = [novo, ...state.performanceHistorico];
      lsWrite(K_PERF_HIST, state.performanceHistorico);
    }
    notify();
  },
};

// ============================================================
// API — temas (Temporadas / camada VISUAL). Não toca em nenhum cálculo.
// ============================================================
function recomputeTemaAtivo() {
  state.temaAtivo = temaAtivoDe(state.temas);
}

export const temasApi = {
  async add(input: Omit<Tema, "id" | "criadoEm">) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.from("temas").insert(temaToDb(input)).select().single();
      if (error) throw error;
      state.temas = [...state.temas, temaFromDb(data as DbTema)];
    } else {
      const novo: Tema = { ...input, id: uid(), criadoEm: new Date().toISOString() };
      state.temas = [...state.temas, novo];
      lsWrite(K_TEMAS, state.temas);
    }
    recomputeTemaAtivo();
    notify();
    void logAudit({ acao: "criar", entidade: "tema", detalhes: input.nome });
  },
  async update(id: string, patch: Partial<Tema>) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb
        .from("temas")
        .update({ ...temaToDb(patch), atualizado_em: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    }
    state.temas = state.temas.map((t) => (t.id === id ? { ...t, ...patch } : t));
    if (!supabaseEnabled) lsWrite(K_TEMAS, state.temas);
    recomputeTemaAtivo();
    notify();
    void logAudit({ acao: "editar", entidade: "tema", entidadeId: id, detalhes: patch.nome });
  },
  async remove(id: string) {
    const nome = state.temas.find((t) => t.id === id)?.nome;
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { error } = await sb.from("temas").delete().eq("id", id);
      if (error) throw error;
    }
    state.temas = state.temas.filter((t) => t.id !== id);
    if (!supabaseEnabled) lsWrite(K_TEMAS, state.temas);
    recomputeTemaAtivo();
    notify();
    void logAudit({ acao: "remover", entidade: "tema", entidadeId: id, detalhes: nome });
  },
  async duplicar(id: string) {
    const orig = state.temas.find((t) => t.id === id);
    if (!orig) return;
    const slug = slugUnico(`${orig.slug}-copia`, state.temas.map((t) => t.slug));
    await temasApi.add({
      nome: `${orig.nome} (cópia)`,
      slug,
      status: "rascunho",
      estilo: orig.estilo,
      dataInicio: orig.dataInicio,
      dataFim: orig.dataFim,
    });
  },
  async ativar(id: string) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      // desativa o ativo atual (índice único garante 1) e ativa o novo
      await sb.from("temas").update({ status: "inativo" }).eq("status", "ativo");
      const { data, error } = await sb.from("temas").update({ status: "ativo" }).eq("id", id).select("id");
      if (error) throw error;
      // O RLS recusa em silêncio (0 linhas, sem erro): sem isto a tela diria que trocou.
      if (!data?.length) throw new Error("Apenas o administrador pode alterar o tema.");
    }
    state.temas = state.temas.map((t) => ({
      ...t,
      status: t.id === id ? "ativo" : t.status === "ativo" ? "inativo" : t.status,
    }));
    if (!supabaseEnabled) lsWrite(K_TEMAS, state.temas);
    recomputeTemaAtivo();
    notify();
    void logAudit({ acao: "ativar", entidade: "tema", entidadeId: id });
  },
  async setStatus(id: string, status: StatusTema) {
    await temasApi.update(id, { status });
  },
  /** Devolve o tema do slug, criando a partir do pacote padrão se ainda não existir. */
  async garantir(slug: string): Promise<Tema> {
    const existente = state.temas.find((t) => t.slug === slug);
    if (existente) return existente;
    const seed = TEMAS_PADRAO.find((t) => t.slug === slug);
    if (!seed) throw new Error(`Tema "${slug}" não encontrado`);
    await temasApi.add({ nome: seed.nome, slug: seed.slug, status: "inativo", estilo: seed.estilo });
    const criado = state.temas.find((t) => t.slug === slug);
    if (!criado) throw new Error(`Não foi possível criar o tema "${slug}"`);
    return criado;
  },
  /** Consultor escolhe entre os apelidos autorizados (a validação fica no banco). */
  async escolherMeuApelido(slug: string, vendedorId: string, apelido?: string, preferencia?: string) {
    if (supabaseEnabled) {
      const { error } = await supabaseBrowser().rpc("escolher_meu_apelido", {
        p_slug: slug,
        p_apelido: apelido ?? null,
        p_preferencia: preferencia ?? null,
      });
      if (error) throw error;
    }
    state.temas = state.temas.map((t) => {
      if (t.slug !== slug) return t;
      const atual = t.estilo.apelidos?.[vendedorId] ?? {};
      if (apelido && !atual.opcoes?.includes(apelido)) throw new Error("Apelido não autorizado");
      const entrada = { ...atual, ...(apelido ? { apelido } : {}), ...(preferencia !== undefined ? { preferencia } : {}) };
      return { ...t, estilo: { ...t.estilo, apelidos: { ...t.estilo.apelidos, [vendedorId]: entrada } } };
    });
    if (!supabaseEnabled) lsWrite(K_TEMAS, state.temas);
    recomputeTemaAtivo();
    notify();
  },
  async ativarPorSlug(slug: string) {
    const tema = await temasApi.garantir(slug);
    if (tema.status !== "ativo") await temasApi.ativar(tema.id);
  },
  /** Semeia os 5 temas padrão (só se ainda não houver tema). */
  async seedPadrao() {
    if (state.temas.length > 0) return;
    for (const seed of TEMAS_PADRAO) {
      await temasApi.add({ nome: seed.nome, slug: seed.slug, status: seed.status, estilo: seed.estilo });
    }
  },
};

// ============================================================
// API — sessão
// ============================================================
export const sessionApi = {
  async signIn(email: string, senha: string) {
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
      if (error) throw error;
      const u = data.user;
      if (!u) throw new Error("Sessão inválida");
      state.session = await buildSession(u);
      // Mesma carga de quem abre o app: antes faltavam mensagens e resultados.
      await reloadAllData();
      attachRealtime();
    } else {
      state.session = {
        id: "u-admin",
        nome: email.split("@")[0],
        email,
        papel: "admin",
      };
      lsWrite(K_SESSION, state.session);
      // Recarrega dados do localStorage (signOut anterior pode ter limpado o state)
      state.vendedores = lsRead<Vendedor[]>(K_VENDEDORES, []);
      state.vendas = lsRead<Venda[]>(K_VENDAS, []);
      state.clientes = lsRead<Cliente[]>(K_CLIENTES, []);
      state.leads = lsRead<Lead[]>(K_LEADS, []);
      state.metas = lsRead<Meta[]>(K_METAS, []);
      state.feriados = lsRead<Feriado[]>(K_FERIADOS, []);
      state.configProducao = lsRead<ConfigProducao>(K_CONFIG_PROD, CONFIG_PRODUCAO_PADRAO);
      state.performanceConfig = lsRead<ConfigPerformance>(K_PERF_CONFIG, CONFIG_PERFORMANCE_PADRAO);
      state.performanceHistorico = lsRead<PerformanceSnapshot[]>(K_PERF_HIST, []);
      state.temas = lsRead<Tema[]>(K_TEMAS, []);
      state.temaAtivo = temaAtivoDe(state.temas);
      state.perfisCliente = PERFIS_PADRAO;
      state.desafios = lsRead<Desafio[]>(K_DESAFIOS, []);
      state.audit = lsRead<AuditLog[]>(K_AUDIT, []);
    }
    notify();
    void logAudit({ acao: "login", entidade: "sessao", detalhes: email });
  },
  async signUp(email: string, senha: string, nome: string) {
    if (!supabaseEnabled) return sessionApi.signIn(email, senha);
    const sb = supabaseBrowser();
    const { error } = await sb.auth.signUp({
      email,
      password: senha,
      options: { data: { nome } },
    });
    if (error) throw error;
    await sessionApi.signIn(email, senha);
  },
  async signOut() {
    const email = state.session?.email;
    // sair do sistema encerra também qualquer "entrar como consultor" em aberto
    state.sessionAdmin = null;
    try {
      window.sessionStorage.removeItem(K_IMPERSONA);
    } catch {
      /* ignora */
    }
    if (supabaseEnabled) {
      const sb = supabaseBrowser();
      // Fecha o tempo real desta pessoa: quem entrar depois abre os próprios canais.
      if (timerReconciliar) clearInterval(timerReconciliar);
      timerReconciliar = null;
      realtimeAttached = false;
      canaisEsperados.clear();
      canaisConectados.clear();
      await sb.removeAllChannels();
      await sb.auth.signOut();
    } else {
      lsWrite(K_SESSION, null);
    }
    state.session = null;
    state.vendedores = [];
    state.vendas = [];
    state.clientes = [];
    state.leads = [];
    state.metas = [];
    state.feriados = [];
    state.configProducao = CONFIG_PRODUCAO_PADRAO;
    state.performanceConfig = CONFIG_PERFORMANCE_PADRAO;
    state.performanceHistorico = [];
    state.temas = [];
    state.temaAtivo = TEMA_LB_PREMIUM;
    // Em aparelho compartilhado, nada do usuário anterior fica na memória.
    state.dashboardConfig = DASHBOARD_CONFIG_PADRAO;
    state.mensagensProntas = [];
    state.perfisCliente = [];
    state.perfilHistoricoLocal = [];
    state.desafios = [];
    state.audit = [];
    state.resultados = [];
    state.roster = [];
    state.equipes = [];
    state.centralLeads = [];
    state.notificacoes = [];
    notify();
    void logAudit({ acao: "logout", entidade: "sessao", detalhes: email });
  },
  /** Envia email com link de recuperação de senha. */
  async resetPasswordForEmail(email: string) {
    if (!supabaseEnabled) {
      throw new Error("Recuperação de senha exige Supabase configurado.");
    }
    const sb = supabaseBrowser();
    // Produção usa NEXT_PUBLIC_SITE_URL (domínio oficial); local usa o origin.
    const base =
      typeof window !== "undefined" ? siteBaseUrl(window.location.origin) : undefined;
    const redirectTo = base ? `${base}/auth/callback?next=/redefinir-senha` : undefined;
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
  },
  /** Define uma nova senha (usuário já autenticado via link de recuperação). */
  async updatePassword(novaSenha: string) {
    if (!supabaseEnabled) {
      throw new Error("Troca de senha exige Supabase configurado.");
    }
    const sb = supabaseBrowser();
    const { error } = await sb.auth.updateUser({ password: novaSenha });
    if (error) throw error;
  },
};
