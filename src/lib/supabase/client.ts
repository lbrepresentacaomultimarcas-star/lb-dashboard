"use client";

import { createBrowserClient } from "@supabase/ssr";
import { reportarErro } from "@/lib/erros-cliente";

/**
 * NENHUMA BUSCA ESPERA PARA SEMPRE.
 *
 * O `fetch` do navegador não tem prazo: com a internet engasgada, uma busca ao
 * banco podia ficar pendurada indefinidamente — e como a tela só abre depois
 * que TODAS as buscas iniciais terminam, o colaborador ficava preso em
 * "Carregando…" sem erro nenhum.
 *
 * Agora cada busca ao banco (`/rest/v1/`) e ao login (`/auth/v1/`) tem
 * 30 segundos. Passou disso, ela é cancelada e volta como erro comum — que o
 * resto do código já sabe tratar. Envio de arquivos (`/storage/`) fica de fora:
 * foto e PDF podem levar mais tempo de verdade.
 *
 * Falha de rede e erro do servidor (5xx) também viram registro para o admin.
 */
const PRAZO_MS = 30_000;
const COM_PRAZO = /\/(rest|auth)\/v1\//;

/** Quantas buscas ao banco falharam desde que a página abriu. */
let contadorFalhas = 0;
export const falhasDeRede = () => contadorFalhas;

function rota(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname;
  } catch {
    return url.split("?")[0];
  }
}

const fetchComPrazo: typeof fetch = async (entrada, init) => {
  const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
  if (!COM_PRAZO.test(url)) return fetch(entrada, init);

  const controle = new AbortController();
  const original = init?.signal;
  if (original) {
    if (original.aborted) controle.abort(original.reason);
    else original.addEventListener("abort", () => controle.abort(original.reason), { once: true });
  }
  let estourou = false;
  const prazo = setTimeout(() => {
    estourou = true;
    controle.abort(new DOMException("Tempo esgotado", "TimeoutError"));
  }, PRAZO_MS);

  try {
    const res = await fetch(entrada, { ...init, signal: controle.signal });
    if (res.status >= 500) {
      contadorFalhas++;
      reportarErro({
        tipo: "rede",
        mensagem: `Servidor respondeu ${res.status} em ${rota(url)}`,
      });
    }
    return res;
  } catch (e) {
    // Cancelamento pedido pelo próprio código não é erro.
    const cancelouPorConta = !estourou && original?.aborted;
    if (!cancelouPorConta) contadorFalhas++;
    if (!cancelouPorConta && navigator.onLine) {
      reportarErro({
        tipo: "rede",
        mensagem: estourou
          ? `Banco não respondeu em ${PRAZO_MS / 1000}s: ${rota(url)}`
          : `Falha de conexão: ${rota(url)}`,
        detalhe: e instanceof Error ? e.message : String(e),
      });
    }
    throw e;
  } finally {
    clearTimeout(prazo);
  }
};

export function supabaseBrowser() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { fetch: fetchComPrazo } },
  );
}

export const supabaseEnabled =
  !!process.env.NEXT_PUBLIC_SUPABASE_URL &&
  !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
